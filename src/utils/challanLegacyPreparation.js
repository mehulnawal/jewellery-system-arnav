import { doc } from "firebase/firestore";
import { runTransaction } from "../firebase/businessWrites.js";
import { needsChallanStockSummary, legacyChallanStockSummary } from "./challanStockItems.js";

// Prepare only derived totals. Original rows and inventory balances stay unchanged.
export async function prepareLegacyChallan(db, record, user) {
  if (!needsChallanStockSummary(record)) return record;
  if (user?.role !== "superadmin" && user?.role !== "admin")
    throw new Error("An administrator must prepare this older Challan's stock summary first.");
  return runTransaction(db, async tx => {
    const ref = doc(db, "challans", record.id);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("This Challan is no longer available.");
    const current = { ...snap.data(), id: snap.id };
    if (!needsChallanStockSummary(current)) return current;
    const summary = legacyChallanStockSummary(current);
    tx.update(ref, summary);
    return { ...current, ...summary };
  });
}
