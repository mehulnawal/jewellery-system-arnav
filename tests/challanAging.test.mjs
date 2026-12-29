import assert from "node:assert/strict";
import test from "node:test";
import { challanAging, challanDateStart } from "../src/utils/challanAging.js";
import { buildDashboardAnalytics } from "../src/utils/dashboardAnalytics.js";

test("Challan ageing uses the selected date before the punch timestamp", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  const record = { date: "2026-12-19", createdAt: now - 60000 };
  assert.equal(challanDateStart(record), new Date(2026, 11, 19).getTime());
  assert.equal(challanAging(record, now).status, "red");
  assert.equal(challanAging(record, now).elapsedLabel, "5 days");
});

test("legacy records without a valid date use their creation timestamp", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  const record = { date: "2026-02-31", createdAtMs: now - 25 * 3600000 };
  assert.equal(challanAging(record, now).status, "yellow");
  assert.equal(challanAging(record, now).elapsedLabel, "1 day");
});

test("future dates do not produce negative ageing", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  assert.equal(challanAging({ date: "2026-12-25" }, now).elapsed, 0);
});

test("today stays Today at any hour and yesterday is one calendar day", () => {
  const late = new Date(2026, 11, 24, 23, 59).getTime();
  assert.equal(challanAging({ date: "2026-12-24" }, late).elapsedLabel, "Today");
  assert.equal(challanAging({ date: "2026-12-24" }, late).status, "green");
  assert.equal(challanAging({ date: "2026-12-23" }, late).elapsedLabel, "1 day");
  assert.equal(challanAging({ date: "2026-12-21" }, late).days, 3);
  assert.equal(challanAging({ date: "2026-12-19" }, late).status, "red");
});

test("calendar ageing crosses month and year boundaries", () => {
  const now = new Date(2027, 0, 1, 1).getTime();
  assert.equal(challanAging({ date: "2026-12-31" }, now).days, 1);
  assert.equal(challanAging({ date: "2026-11-30" }, now).days, 32);
});

test("dashboard age buckets use calendar days and exclude today's Challans", () => {
  const now = new Date(2026, 11, 24, 23, 59).getTime();
  const challans = [24, 23, 22, 21, 20, 19].map((day) => ({
    date: `2026-12-${day}`,
    createdAtMs: now - 60000,
    stage: 1,
    items: [],
  }));
  const { oldChallans } = buildDashboardAnalytics({ challans, now });
  assert.deepEqual(oldChallans, { d1: 2, d3: 2, d5: 1 });
});
