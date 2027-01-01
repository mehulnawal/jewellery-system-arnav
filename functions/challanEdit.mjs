import { isDeepStrictEqual } from "node:util";
import { normalizeSize } from "./shared/dimensions.js";
import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { advancedEditSnapshot, advancedEditUpdate, advancedStockChanges } from "./shared/challanAdvanced.js";
import { challanStockRestoration } from "./shared/challanCalculations.js";
import { canEditChallan } from "./shared/challanEditWindow.js";
import { documentNumberError, numberRegistryKey } from "./shared/documentNumbers.js";
import { widthError } from "./shared/challanWidth.js";

export async function editRepeatedChallan(db, auth, data) {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "Sign in again.");
  if (typeof data?.id !== "string" || !data.id || data.id.includes("/") ||
      !data.form || !Array.isArray(data.form.items) || !data.reviewed)
    throw new HttpsError("invalid-argument", "Invalid edit request.");
  try {
    await db.runTransaction(async tx => {
      const [profileSnap, stateSnap, recordSnap] = await tx.getAll(
        db.doc("employeeProfiles/" + auth.uid), db.doc("systemState/business"), db.doc("challans/" + data.id));
      const profile = profileSnap.data() || {}, state = stateSnap.data() || {};
      const current = recordSnap.data();
      const grace = profile.active === false && profile.accessRevokedAt?.toMillis?.() > Date.now() - 120000;
      const superadmin = auth.uid === "rK6ZhxFiauVodjzbssviy5sUyP03" || profile.role === "superadmin";
      if (!superadmin && !(profile.active === true || grace))
        throw new HttpsError("permission-denied", "Active staff access is required.");
      if (state.locked || !current || (state.generation && current.businessGeneration !== state.generation))
        throw new HttpsError("failed-precondition", "Business data changed. Reopen the Challan.");
      const user = { uid: auth.uid, role: superadmin ? "superadmin" : profile.role, permissions: profile.permissions || [] };
      if (!canEditChallan(current, user, Date.now()))
        throw new HttpsError("permission-denied", "This Challan is no longer editable.");
      if (!isDeepStrictEqual(JSON.parse(JSON.stringify(advancedEditSnapshot(current))), data.reviewed))
        throw new HttpsError("failed-precondition", "Challan changed. Reopen it before saving.");
      const form = data.form;
      if (typeof form.party !== "string" || !form.party.trim() || typeof form.date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(form.date) || typeof form.notes !== "string" ||
          form.items.some(row => widthError(row.width)))
        throw new HttpsError("invalid-argument", "Check party, date and width.");
      const numberError = documentNumberError("challan", form.number);
      if (numberError) throw new HttpsError("invalid-argument", numberError);
      let claimRef, releaseRef, claimSnap, releaseSnap;
      if (form.number !== current.number) {
        if (!superadmin) throw new HttpsError("permission-denied", "Only Superadmin can change the Challan number.");
        const [ready, letters] = await tx.getAll(db.doc("numberingMigrations/manual-v1"), db.doc("numberingMigrations/letters-v1"));
        if (ready.data()?.ready !== true || (!form.number.startsWith("A") && letters.data()?.ready !== true))
          throw new HttpsError("failed-precondition", "Number registration is incomplete.");
        claimRef = db.doc("challanNumbers/" + numberRegistryKey("challan", form.number));
        releaseRef = db.doc("challanNumbers/" + numberRegistryKey("challan", current.number));
        [claimSnap, releaseSnap] = await tx.getAll(claimRef, releaseRef);
        if (claimSnap.exists && claimSnap.data().recordId !== data.id)
          throw new HttpsError("already-exists", "Challan number already exists.");
      }
      const { update, financialChange } = advancedEditUpdate(current, form);
      let changes = [];
      if (financialChange) {
        const after = { ...current, ...update };
        const ids = [...new Set([...challanStockRestoration(current).items, ...challanStockRestoration(after).items].map(row => row.inventoryId))];
        const snapshots = await tx.getAll(...ids.map(id => db.doc("inventory/" + id)));
        const stocks = new Map(snapshots.filter(snap => snap.exists).map(snap => [snap.id, snap.data()]));
        changes = advancedStockChanges(current, after, stocks, data.id);
        for (const row of after.items) {
          const stock = stocks.get(row.sourceInventoryId || row.inventoryId);
          if (!stock || stock.sku !== row.sku || stock.shape !== row.shape || stock.type !== row.type ||
              normalizeSize(stock.size) !== normalizeSize(row.size))
            throw new HttpsError("failed-precondition", "Selected Inventory identity changed.");
        }
        update.stockEdit = { id: randomUUID(), actorUid: auth.uid, at: FieldValue.serverTimestamp(),
          inventoryIds: update.items.map(item => item.inventoryId) };
      }
      // All reads are complete before writing.
      if (claimRef && !claimSnap.exists) tx.set(claimRef, { number: form.number, recordId: data.id });
      if (releaseRef && releaseSnap.data()?.recordId === data.id) tx.delete(releaseRef);
      for (const change of changes) {
        if (!change.changed) continue;
        tx.update(db.doc("inventory/" + change.inventoryId), {
          weight: change.weight, pieces: change.pieces, challanReservations: change.reservations,
          updatedAt: FieldValue.serverTimestamp(),
          challanEdit: { id: update.stockEdit.id, challanId: data.id, oldIndex: change.oldIndex, newIndex: change.newIndex },
          ...(state.generation ? { businessGeneration: state.generation } : {}),
        });
      }
      tx.update(recordSnap.ref, { ...update, updatedAt: FieldValue.serverTimestamp(),
        ...(state.generation ? { businessGeneration: state.generation } : {}) });
    });
    return { ok: true };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("failed-precondition", error.message || "Challan edit could not be saved.");
  }
}
