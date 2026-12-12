import { test } from "node:test";
import assert from "node:assert/strict";

import { methodModel } from "../lib/method-panel.js";
import {
  DEDUCTIBLE_METHOD,
  SAVING_PER_DAMAGE,
  deductiblePaid,
  deductibleStats,
  isDeductibleLine,
} from "../lib/egenandel.js";

const NOW = new Date("2026-12-12T12:00:00Z");

function trip(start, waiver, extra = {}) {
  const lines = [{ total: 200, description: "Timepris" }];
  if (waiver) lines.push({ total: waiver, description: "Egenandelsreduksjon" });
  const total = lines.reduce((s, l) => s + l.total, 0);
  return { start, canceled: null, noTrips: false, price: { total, lines }, ...extra };
}

test("SAVING_PER_DAMAGE er 15 000 minus 2 500", () => {
  assert.equal(SAVING_PER_DAMAGE, 12500);
});

test("isDeductibleLine kjenner både linjenavnet og produktnavnet", () => {
  assert.ok(isDeductibleLine({ description: "Egenandelsreduksjon" }));
  assert.ok(isDeductibleLine({ description: "Redusert egenandel" }));
  assert.ok(!isDeductibleLine({ description: "Timepris" }));
  assert.ok(!isDeductibleLine({}));
});

test("deductiblePaid summerer bare egenandelslinjene", () => {
  assert.equal(deductiblePaid(trip("2026-01-01T10:00:00Z", 80)), 80);
  assert.equal(deductiblePaid(trip("2026-01-01T10:00:00Z", 0)), 0);
  assert.equal(deductiblePaid({ price: { total: 0 } }), 0);
});

test("deductibleStats er null uten turer med reduksjon", () => {
  assert.equal(deductibleStats([trip("2026-01-01T10:00:00Z", 0)], NOW), null);
  assert.equal(deductibleStats([], NOW), null);
});

test("deductibleStats summerer, teller og fordeler per år", () => {
  const reservations = [
    trip("2024-12-12T12:00:00Z", 100),
    trip("2025-06-01T10:00:00Z", 50, { carWasDamaged: true }),
    trip("2026-03-01T10:00:00Z", 150),
    trip("2026-04-01T10:00:00Z", 0),
    // Avbestilte og framtidige turer teller ikke.
    trip("2026-05-01T10:00:00Z", 999, { canceled: "2026-04-30T10:00:00Z" }),
    trip("2027-01-01T10:00:00Z", 999),
  ];
  const s = deductibleStats(reservations, NOW);
  assert.equal(s.paid, 300);
  assert.equal(s.trips, 3);
  assert.equal(s.totalTrips, 4);
  assert.equal(s.averagePerTrip, 100);
  assert.equal(s.damagedTrips, 1);
  assert.equal(s.shareOfTotal, 300 / 1100);
  assert.deepEqual(s.byYear, [
    { year: 2024, paid: 100 },
    { year: 2025, paid: 50 },
    { year: 2026, paid: 150 },
  ]);
  // To år siden første tur med reduksjonen.
  assert.ok(Math.abs(s.perYear - 150) < 0.5);
  assert.ok(Math.abs(s.yearsPerDamage - 12500 / 150) < 0.5);
});

test("deductibleStats gir ikke snitt per år før det har gått ett år", () => {
  const s = deductibleStats([trip("2026-06-01T10:00:00Z", 100)], NOW);
  assert.equal(s.perYear, null);
  assert.equal(s.yearsPerDamage, null);
});

test("metoden har kilder for alle faktorene som viser til en", () => {
  assert.doesNotThrow(() => methodModel(DEDUCTIBLE_METHOD));
});
