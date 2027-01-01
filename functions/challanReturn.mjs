import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import {
  movementFor, stageTwoPriceItem, stageOneFinancials, sameStageOneReturnSource,
  weightMillis, fromMillis, wholePieces,
} from "./shared/challanCalculations.js";
import { normalizeSize } from "./shared/dimensions.js";

export async function processRepeatedChallanReturn(db, auth, data) {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "Sign in again.");
  if (typeof data?.id !== "string" || !data.id || data.id.includes("/") ||
      !Array.isArray(data.items) || !Array.isArray(data.returns))
    throw new HttpsError("invalid-argument", "Invalid return request.");
  try {
    await db.runTransaction(async tx => {
      const profileRef = db.doc("employeeProfiles/" + auth.uid);
      const challanRef = db.doc("challans/" + data.id);
      const [profileSnap, challanSnap, stateSnap] = await tx.getAll(
        profileRef, challanRef, db.doc("systemState/business"));
      const profile = profileSnap.data() || {};
      const admin = auth.uid === "rK6ZhxFiauVodjzbssviy5sUyP03" || profile.role === "superadmin";
      const grace = profile.active === false && profile.accessRevokedAt?.toMillis?.() > Date.now() - 120000;
      if (!admin && (!(profile.active === true || grace) ||
          !profile.permissions?.includes("challan-stage-2")))
        throw new HttpsError("permission-denied", "Stage 2 permission is required.");
      const state = stateSnap.data() || {};
      if (state.locked) throw new HttpsError("failed-precondition", "Business data is locked.");
      const current = challanSnap.data();
      if (state.generation && current?.businessGeneration !== state.generation)
        throw new HttpsError("failed-precondition", "Business data changed. Reopen the Challan.");
      if (!current || current.stage !== 1 || !sameStageOneReturnSource(data.items, current.items))
        throw new HttpsError("failed-precondition", "Challan changed. Reopen the return.");
      if (data.returns.length !== current.items.length)
        throw new HttpsError("invalid-argument", "Return rows do not match.");
      const rows = current.items.map((item, index) => {
        const input = data.returns[index];
        const movement = movementFor(item, input.returnPieces, input.returnWeight);
        const priced = stageOneFinancials(stageTwoPriceItem(item, input.price ?? item.amount));
        const inventoryId = item.sourceInventoryId || item.inventoryId;
        if (!inventoryId || inventoryId.includes("/")) throw new Error("Inventory identity missing.");
        return {
          inventoryId, sourceInventoryId: inventoryId, sku: item.sku || "",
          type: item.type || "", shape: item.shape || "", size: normalizeSize(item.size),
          width: normalizeSize(item.width), ...movement, amount: priced.amount,
          stage1QuotedRate: item.amount, discount: priced.discount,
          grossAmount: priced.grossAmount, discountAmount: priced.discountAmount,
          netAmount: priced.netAmount,
          ...(priced.pricingVersion ? { pricingVersion: priced.pricingVersion } : {}),
        };
      });
      const groups = new Map();
      rows.forEach((row, index) => {
        const group = groups.get(row.inventoryId) || { sku: row.sku, issued: 0n, issuedPieces: 0, returned: 0n, pieces: 0, index };
        if (group.sku !== row.sku) throw new Error("Inventory SKU mismatch.");
        group.issued += weightMillis(row.issuedWeight);
        group.issuedPieces += row.issuedPieces;
        group.returned += weightMillis(row.returnWeight);
        group.pieces += row.returnPieces;
        if (!Number.isSafeInteger(group.issuedPieces) || !Number.isSafeInteger(group.pieces))
          throw new Error("Pieces total is too large.");
        groups.set(row.inventoryId, group);
      });
      const ids = [...groups.keys()];
      const stocks = await tx.getAll(...ids.map(id => db.doc("inventory/" + id)));
      for (const stockSnap of stocks) {
        const group = groups.get(stockSnap.id), stock = stockSnap.data();
        if (!stock || stock.sku !== group.sku) throw new Error("Linked Inventory changed.");
        const reservation = stock.challanReservations?.[data.id];
        if (reservation && (reservation.weightMillis !== Number(group.issued) || reservation.pieces !== group.issuedPieces))
          throw new Error("Inventory reservation changed.");
        const pieces = wholePieces(stock.pieces ?? stock.quantity ?? stock.qty ?? 0) + group.pieces;
        if (!Number.isSafeInteger(pieces)) throw new Error("Inventory Pieces are too large.");
        tx.update(stockSnap.ref, {
          weight: fromMillis(weightMillis(stock.weight || 0) + group.returned),
          pieces, updatedAt: FieldValue.serverTimestamp(),
          challanReturn: { challanId: data.id, index: group.index, id: randomUUID() },
          ...(state.generation ? { businessGeneration: state.generation } : {}),
          ...(reservation ? { challanReservations: { ...stock.challanReservations,
            [data.id]: { weightMillis: reservation.weightMillis - Number(group.returned), pieces: reservation.pieces - group.pieces } } } : {}),
        });
      }
      const now = Date.now();
      tx.update(challanRef, {
        stage: 2, stageHistory: { ...(current.stageHistory || {}), stage2: { enteredAtMs: now, enteredAt: FieldValue.serverTimestamp() } },
        stage2Return: { items: rows, notes: typeof data.notes === "string" ? data.notes : "",
          transitionedAtMs: now, actor: { uid: auth.uid, accessId: profile.accessId || "", role: profile.role || "employee" } },
        ...(state.generation ? { businessGeneration: state.generation } : {}),
      });
    });
    return { ok: true };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("failed-precondition", error.message || "Return could not be saved.");
  }
}
