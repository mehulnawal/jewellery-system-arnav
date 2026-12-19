import { doc, serverTimestamp } from "firebase/firestore";
import { runTransaction } from "../firebase/businessWrites.js";
import { normalizeSize } from "./dimensions.js";
import {
  prepareNextChallanNumberClaim,
  prepareNumberClaim,
} from "./numberRegistry.js";
import {
  fromMillis,
  normalizeWeight,
  strictWeight,
  weightMillis,
  wholePieces,
} from "./challanCalculations.js";

export function stageOneInventoryDeduction(item, stock) {
  if (
    stock.sku !== item.sku ||
    stock.shape !== item.shape ||
    stock.type !== item.type ||
    normalizeSize(stock.size) !== normalizeSize(item.size)
  )
    throw new Error(
      "Inventory identity changed for SKU " +
        item.sku +
        ". Review this Challan again.",
    );
  const requestedWeight = strictWeight(item.weight, "Issued Weight");
  const requestedPieces = wholePieces(item.pieces, "Issued Pieces");
  const availableWeight = normalizeWeight(stock.weight || 0);
  const availablePieces = wholePieces(
    stock.pieces ?? stock.quantity ?? stock.qty ?? 0,
    "Inventory Pieces",
  );
  if (requestedWeight <= 0)
    throw new Error("Issued Weight must be greater than zero.");
  if (requestedWeight > availableWeight)
    throw new Error(
      "SKU " +
        item.sku +
        " has " +
        availableWeight.toFixed(3) +
        " ct available; requested " +
        requestedWeight.toFixed(3) +
        " ct.",
    );
  if (requestedPieces > availablePieces)
    throw new Error(
      "SKU " +
        item.sku +
        " has " +
        availablePieces +
        " Pieces available; requested " +
        requestedPieces +
        ".",
    );
  return {
    weight: fromMillis(
      weightMillis(stock.weight || 0) - weightMillis(requestedWeight),
    ),
    pieces: availablePieces - requestedPieces,
  };
}
// Manual creation and bulk import share this complete Stage 1 transaction.
// Repeated physical inventory lines are opt-in for manual creation only.
export async function createStageOneChallan(
  db,
  record,
  {
    allowRepeatedInventoryItems = false,
    autoGenerateNumber = false,
  } = {},
) {
  return runTransaction(db, async (tx) => {
    const now = Date.now();
    let challanRecord = record;
    let claimNumber;
    if (autoGenerateNumber) {
      const generated = await prepareNextChallanNumberClaim(
        tx,
        db,
        record.number,
        record.id,
      );
      challanRecord = { ...record, number: generated.number };
      claimNumber = generated.claim;
    } else {
      claimNumber = await prepareNumberClaim(
        tx,
        db,
        "challan",
        record.number,
        record.id,
      );
    }
    if (
      !allowRepeatedInventoryItems &&
      new Set(record.items.map((item) => item.inventoryId)).size !==
      record.items.length
    )
      throw new Error(
        "Each Challan line must use a different physical Inventory item.",
      );
    const inventoryItems = new Map();
    for (const item of record.items) {
      if (!item.inventoryId)
        throw new Error("Select an Inventory item for " + item.sku + ".");
      if (!inventoryItems.has(item.inventoryId))
        inventoryItems.set(item.inventoryId, []);
      inventoryItems.get(item.inventoryId).push(item);
    }
    const inventoryIds = [...inventoryItems.keys()];
    const snapshots = await Promise.all(
      inventoryIds.map((inventoryId) => {
        const item = inventoryItems.get(inventoryId)[0];
        if (!item.inventoryId)
          throw new Error("Select an Inventory item for " + item.sku + ".");
        return tx.get(doc(db, "inventory", inventoryId));
      }),
    );
    const snapshotsById = new Map(
      inventoryIds.map((id, index) => [id, snapshots[index]]),
    );
    const issuedItems = [];
    for (const [inventoryId, items] of inventoryItems) {
      const snapshot = snapshotsById.get(inventoryId);
      if (!snapshot.exists())
        throw new Error(
          "Inventory item " + items[0].sku + " is no longer available.",
        );
      const stock = snapshot.data();
      let requestedWeightMillis = 0n;
      let requestedPieces = 0;
      for (const item of items) {
        // Validate each line's inventory identity and required positive weight.
        stageOneInventoryDeduction(item, stock);
        requestedWeightMillis += weightMillis(item.weight, "Issued Weight");
        requestedPieces += wholePieces(item.pieces, "Issued Pieces");
      }
      if (!Number.isSafeInteger(requestedPieces))
        throw new Error("Issued Pieces is too large.");
      const deduction = stageOneInventoryDeduction(
        {
          ...items[0],
          weight: fromMillis(requestedWeightMillis),
          pieces: requestedPieces,
        },
        stock,
      );
      tx.update(doc(db, "inventory", inventoryId), {
        ...deduction,
        updatedAt: serverTimestamp(),
      });
    }
    for (const item of record.items)
      issuedItems.push({ ...item, sourceInventoryId: item.inventoryId });
    const savedRecord = {
      ...challanRecord,
      items: issuedItems,
      createdAt: serverTimestamp(),
      createdAtMs: now,
      stageHistory: { stage1: { enteredAtMs: now } },
    };
    claimNumber();
    tx.set(doc(db, "challans", challanRecord.id), savedRecord);
    return { ...savedRecord, createdAt: now };
  });
}
