import { getFunctions, httpsCallable } from "firebase/functions";
import { doc, serverTimestamp } from "firebase/firestore";
import { runTransaction } from "../firebase/businessWrites.js";
import { prepareNumberClaim } from "./numberRegistry.js";
import { canEditChallan } from "./challanEditWindow.js";
import { challanStockRestoration } from "./challanCalculations.js";

import { advancedEditSnapshot, advancedEditUpdate, advancedStockChanges } from "../../functions/shared/challanAdvanced.js";
export { advancedEditRows, advancedEditPreview, advancedEditSnapshot, advancedEditUpdate, advancedStockChanges } from "../../functions/shared/challanAdvanced.js";
const stable = (value) => value?.toMillis ? value.toMillis() : Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const equal = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

export async function saveAdvancedChallanEdit(db, previous, form, user, now) {
  const repeated = rows => {
    const ids = (rows || []).map(row => row.inventoryId || row.sourceInventoryId).filter(Boolean);
    return new Set(ids).size !== ids.length;
  };
  if (repeated(previous.items) || repeated(form.items)) {
    const reviewed = advancedEditSnapshot(previous);
    const clean = value => JSON.parse(JSON.stringify(value));
    const { update } = advancedEditUpdate(previous, form);
    await httpsCallable(getFunctions(db.app), "repeatedChallanEdit")({
      id: previous.id, reviewed: clean(reviewed), form: clean(form),
    });
    return { ...previous, ...update };
  }

  const reviewed = advancedEditSnapshot(previous);
  const editId = crypto.randomUUID();
  return runTransaction(db, async (tx) => {
    const ref = doc(db, "challans", previous.id);
    const snapshot = await tx.get(ref);
    if (!snapshot.exists())
      throw new Error("This Challan is no longer available.");
    const current = snapshot.data();
    if (!equal(reviewed, advancedEditSnapshot(current)))
      throw new Error(
        "This Challan changed while you were editing. Reopen it and try again.",
      );
    if (!canEditChallan(current, user, typeof now === "function" ? now() : now))
      throw new Error("This Challan is no longer editable.");
    const { update, financialChange } = advancedEditUpdate(current, form);
    const claimNumber =
      update.number !== current.number
        ? await prepareNumberClaim(
            tx,
            db,
            "challan",
            update.number,
            previous.id,
            current.number,
          )
        : () => {};
    let changes = [];
    if (financialChange) {
      const after = { ...current, ...update };
      const ids = [
        ...new Set(
          [
            ...challanStockRestoration(current).items,
            ...challanStockRestoration(after).items,
          ].map((row) => row.inventoryId),
        ),
      ];
      const snapshots = await Promise.all(
        ids.map((id) => tx.get(doc(db, "inventory", id))),
      );
      const stocks = new Map(
        snapshots
          .filter((stock) => stock.exists())
          .map((stock) => [stock.id, stock.data()]),
      );
      changes = advancedStockChanges(current, after, stocks, previous.id);
      update.stockEdit = {
        id: editId,
        actorUid: user.uid,
        at: serverTimestamp(),
        inventoryIds: update.items.map((item) => item.inventoryId),
      };
    }
    // All reads (including number reservations) finish before the first write.
    claimNumber();
    for (const change of changes) {
      if (!change.changed) continue;
      tx.update(doc(db, "inventory", change.inventoryId), {
        weight: change.weight,
        pieces: change.pieces,
        challanReservations: change.reservations,
        updatedAt: serverTimestamp(),
        challanEdit: {
          id: editId,
          challanId: previous.id,
          oldIndex: change.oldIndex,
          newIndex: change.newIndex,
        },
      });
    }
    tx.update(ref, { ...update, updatedAt: serverTimestamp() });
    return { ...current, ...update, id: previous.id };
  });
}
