import { fromMillis, weightMillis, wholePieces } from "./challanCalculations.js";

// Inventory is stored once per physical record. Display and pricing rows remain separate.
export function groupChallanStockItems(rows) {
  const groups = new Map();
  for (const row of rows) {
    const id = row.sourceInventoryId || row.inventoryId;
    if (!id) throw new Error("Inventory identity is missing.");
    if (!row.sku) throw new Error("Inventory SKU is missing.");
    const group = groups.get(id) || { inventoryId: id, sourceInventoryId: id, sku: row.sku,
      shape: row.shape || "", size: row.size || "", type: row.type || "", weight: 0n, pieces: 0,
      returned: 0n, returnedPieces: 0 };
    if (group.sku !== row.sku) throw new Error("Inventory SKU mismatch.");
    group.weight += weightMillis(row.issuedWeight ?? row.weight);
    group.pieces += wholePieces(row.issuedPieces ?? row.pieces);
    if (row.issuedWeight != null) {
      group.returned += weightMillis(row.returnWeight);
      group.returnedPieces += wholePieces(row.returnPieces);
    }
    if (!Number.isSafeInteger(group.pieces) || !Number.isSafeInteger(group.returnedPieces))
      throw new Error("Pieces total is too large.");
    groups.set(id, group);
  }
  return [...groups.values()].map(({ weight, returned, returnedPieces, ...row }) => ({
    ...row, weight: fromMillis(weight), pieces: row.pieces,
    ...(rows[0]?.issuedWeight != null ? { issuedWeight: fromMillis(weight), issuedPieces: row.pieces,
      returnWeight: fromMillis(returned), returnPieces: returnedPieces } : {}),
  }));
}

export function needsChallanStockSummary(record) {
  if (record.stockItems || !Array.isArray(record.items) || !record.items.length) return false;
  const ids = record.items.map(row => row.sourceInventoryId || row.inventoryId);
  return new Set(ids).size !== ids.length;
}

export function legacyChallanStockSummary(record) {
  const stockItems = groupChallanStockItems(record.items);
  if (Number(record.stage) > 1) {
    if (!Array.isArray(record.stage2Return?.items) || record.stage2Return.items.length !== record.items.length)
      throw new Error("Return history is incomplete.");
    return { stockItems, stage2Return: { ...record.stage2Return,
      stockItems: groupChallanStockItems(record.stage2Return.items) } };
  }
  return { stockItems };
}
