import assert from "node:assert/strict";
import test from "node:test";
import { challanAging, challanDateStart } from "../src/utils/challanAging.js";

test("Challan ageing uses the selected date before the punch timestamp", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  const record = { date: "2026-12-19", createdAt: now - 60000 };
  assert.equal(challanDateStart(record), new Date(2026, 11, 19).getTime());
  assert.equal(challanAging(record, now).status, "red");
  assert.equal(challanAging(record, now).elapsedLabel, "5d 12h");
});

test("legacy records without a valid date use their creation timestamp", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  const record = { date: "2026-02-31", createdAtMs: now - 25 * 3600000 };
  assert.equal(challanAging(record, now).status, "yellow");
  assert.equal(challanAging(record, now).elapsedLabel, "1d 1h");
});

test("future dates do not produce negative ageing", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  assert.equal(challanAging({ date: "2026-12-25" }, now).elapsed, 0);
});
