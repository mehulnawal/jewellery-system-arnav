import { groupChallanStockItems } from "../src/utils/challanStockItems.js";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, setDoc, updateDoc, writeBatch, serverTimestamp, Timestamp } from "firebase/firestore";
let env;
const sku = "5.35_Oval_CVD";
const row = (weight, pieces, width) => ({ inventoryId: "s1", sourceInventoryId: "s1", sku, shape: "Oval", size: "5.35", type: "CVD", weight, pieces, width });
const initial = () => { const items = [row(4.2, 22, "3"), row(2, 5, "3.2")]; return ({ id: "c1", number: "B3/1", stage: 1, createdAt: Timestamp.now(), createdBy: "u", party: "Test",
  items, stockItems: groupChallanStockItems(items), stageHistory: { stage1: { enteredAtMs: 1 } } }); };
before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-challan-free", firestore: {
    host: "127.0.0.1", port: 8180, rules: readFileSync(process.env.CHALLAN_RULES_FILE || "firestore.rules", "utf8"),
  } });
});
after(async () => { await env?.cleanup(); });
async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, "employeeProfiles/u"), { role: "superadmin", active: true });
    await setDoc(doc(db, "challans/c1"), initial());
    await setDoc(doc(db, "inventory/s1"), { sku, shape: "Oval", size: "5.35", type: "CVD", weight: 93.8, pieces: 9956 });
  });
  return env.authenticatedContext("u").firestore();
}
function edit(db, stockWeight, uid = "u") {
  const b = writeBatch(db);
  const items = [row(4.1, 20, "3"), row(4.12, 5, "3.2")];
  b.update(doc(db, "challans/c1"), { items, stockItems: groupChallanStockItems(items), updatedAt: serverTimestamp(),
    stockEdit: { id: "e1", actorUid: uid, at: serverTimestamp(), inventoryIds: ["s1"] } });
  b.update(doc(db, "inventory/s1"), { weight: stockWeight, pieces: 9958, updatedAt: serverTimestamp(),
    challanEdit: { id: "e1", challanId: "c1", oldIndex: 0, newIndex: 0 },
    challanReservations: { c1: { weightMillis: 8220, pieces: 25 } } });
  return b.commit();
}
test("combined edit accepts correct stock and rejects inflated stock", async () => {
  let db = await seed();
  await assertFails(edit(db, 100));
  await assertSucceeds(edit(db, 91.78));
});
test("combined Stage 2 return validates all rows", async () => {
  const db = await seed();
  const rows = initial().items.map((r, i) => ({ ...r, issuedWeight: r.weight, issuedPieces: r.pieces,
    returnWeight: i ? 0.5 : 0.4, returnPieces: i ? 3 : 2 }));
  const b = writeBatch(db);
  b.update(doc(db, "challans/c1"), { stage: 2, stageHistory: { ...initial().stageHistory, stage2: { enteredAt: serverTimestamp() } },
    stage2Return: { items: rows, stockItems: groupChallanStockItems(rows) } });
  b.update(doc(db, "inventory/s1"), { weight: 94.7, pieces: 9961, updatedAt: serverTimestamp(),
    challanReturn: { challanId: "c1", index: 0, id: "r1" } });
  await assertSucceeds(b.commit());
});


test("only an administrator can add a legacy summary without changing original rows", async () => {
  const db = await seed();
  const legacy = initial();
  delete legacy.stockItems;
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), "challans/c1"), legacy));
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), "employeeProfiles/staff"),
    { role: "employee", active: true, permissions: ["challan-stage-1"] }));
  const summary = groupChallanStockItems(legacy.items);
  const staff = env.authenticatedContext("staff").firestore();
  await assertFails(updateDoc(doc(staff, "challans/c1"), { stockItems: summary }));
  await assertFails(updateDoc(doc(db, "challans/c1"), { stockItems: summary, party: "Changed" }));
  await assertSucceeds(updateDoc(doc(db, "challans/c1"), { stockItems: summary }));
});

test("combined Stage 2 edit preserves the net stock reservation", async () => {
  const db = await seed();
  const base = initial();
  const returns = base.items.map((r, i) => ({ ...r, issuedWeight: r.weight, issuedPieces: r.pieces,
    returnWeight: i ? 0.5 : 0.4, returnPieces: i ? 3 : 2 }));
  const record = { ...base, stage: 2, stageHistory: { ...base.stageHistory, stage2: { enteredAt: Timestamp.now() } }, stage2Return: { items: returns, stockItems: groupChallanStockItems(returns) } };
  await env.withSecurityRulesDisabled(async ctx => {
    const admin = ctx.firestore();
    await setDoc(doc(admin, "challans/c1"), record);
    await setDoc(doc(admin, "inventory/s1"), { sku, shape: "Oval", size: "5.35", type: "CVD", weight: 94.7, pieces: 9961 });
  });
  const items = [row(4.1, 20, "3"), row(4.12, 5, "3.2")];
  const nextReturns = items.map((r, i) => ({ ...r, issuedWeight: r.weight, issuedPieces: r.pieces,
    returnWeight: i ? 0.5 : 0.4, returnPieces: i ? 3 : 2 }));
  const b = writeBatch(db);
  b.update(doc(db, "challans/c1"), { items, stockItems: groupChallanStockItems(items),
    stage2Return: { ...record.stage2Return, items: nextReturns, stockItems: groupChallanStockItems(nextReturns) },
    stage2Prices: {}, updatedAt: serverTimestamp(),
    stockEdit: { id: "e2", actorUid: "u", at: serverTimestamp(), inventoryIds: ["s1"] } });
  b.update(doc(db, "inventory/s1"), { weight: 92.68, pieces: 9963, updatedAt: serverTimestamp(),
    challanEdit: { id: "e2", challanId: "c1", oldIndex: 0, newIndex: 0 },
    challanReservations: { c1: { weightMillis: 7320, pieces: 20 } } });
  await assertSucceeds(b.commit());
});

test("staff edits remain restricted to own challans within 60 minutes", async () => {
  await seed();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, "employeeProfiles/staff"), { role: "employee", active: true, permissions: ["challan-stage-1"] });
    await updateDoc(doc(db, "challans/c1"), { createdBy: "staff", createdByRole: "staff", createdAt: Timestamp.now() });
  });
  const staff = env.authenticatedContext("staff").firestore();
  await env.withSecurityRulesDisabled(async ctx => updateDoc(doc(ctx.firestore(), "challans/c1"), { createdBy: "other" }));
  await assertFails(edit(staff, 91.78, "staff"));
  await env.withSecurityRulesDisabled(async ctx => updateDoc(doc(ctx.firestore(), "challans/c1"), { createdBy: "staff", createdAt: Timestamp.fromMillis(Date.now() - 61 * 60000) }));
  await assertFails(edit(staff, 91.78, "staff"));
  await env.withSecurityRulesDisabled(async ctx => updateDoc(doc(ctx.firestore(), "challans/c1"), { createdAt: Timestamp.now() }));
  await assertSucceeds(edit(staff, 91.78, "staff"));
});
