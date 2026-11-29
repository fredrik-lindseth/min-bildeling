import { test } from "node:test";
import assert from "node:assert/strict";
import { monthlyTotalsForYear } from "../lib/chart-helpers.js";

const trip = (start, total) => ({ start, price: { total } });
const now = new Date(2026, 3, 15); // midt i april 2026

test("i året som går er månedene etter denne null, ikke 0", () => {
  const months = monthlyTotalsForYear([trip("2026-02-10T10:00:00", 500), trip("2025-03-01T10:00:00", 99)], 2026, now);
  assert.deepEqual(months, [0, 500, 0, 0, null, null, null, null, null, null, null, null]);
});

test("et tidligere år har tall for alle tolv månedene", () => {
  const months = monthlyTotalsForYear([trip("2025-12-20T10:00:00", 200), trip("2025-12-21T10:00:00", 100)], 2025, now);
  assert.equal(months.length, 12);
  assert.ok(months.every((v) => v !== null));
  assert.equal(months[11], 300);
});
