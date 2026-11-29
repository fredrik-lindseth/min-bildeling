import { test } from "node:test";
import assert from "node:assert/strict";
import { describeChart } from "../lib/chart-description.js";

test("én serie: tittel, etiketter, verdier og enhet", () => {
  assert.equal(
    describeChart({ title: "Månedlige kostnader", unit: "Kr", labels: ["jan", "feb"], datasets: [{ label: "Kostnad", data: [1200.4, 350.2] }] }),
    "Månedlige kostnader. jan 1 200 kr, feb 350 kr.",
  );
});

test("flere serier får serienavnet foran", () => {
  assert.equal(
    describeChart({ title: "År mot år", labels: ["jan"], datasets: [{ label: "2025", data: [3] }, { label: "2026", data: [4] }] }),
    "År mot år. 2025: jan 3. 2026: jan 4.",
  );
});

test("tomme verdier hoppes over, og helt tomt sier det", () => {
  assert.equal(describeChart({ labels: ["a", "b"], datasets: [{ data: [null, 2] }] }), "b 2.");
  assert.equal(describeChart({ title: "Kilometer", labels: [], datasets: [] }), "Kilometer. Ingen data.");
});

test("etiketter på flere linjer slås sammen", () => {
  assert.equal(describeChart({ labels: [["Regnbuetorget", "Bergen"]], datasets: [{ data: [7] }] }), "Regnbuetorget Bergen 7.");
});

test("varmekartet: turer per dag og de travleste timene", async () => {
  const { describeHeatmap } = await import("../lib/chart-description.js");
  const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));
  heatmap[0][13] = 5;
  heatmap[6][9] = 2;
  heatmap[1][8] = 2;
  assert.equal(
    describeHeatmap(heatmap),
    "Turer per ukedag og klokkeslett. Per dag: søndag 5, mandag 2, tirsdag 0, onsdag 0, torsdag 0, fredag 0, lørdag 2. Travlest: søndag kl. 13 (5), mandag kl. 08 (2), lørdag kl. 09 (2).",
  );
  assert.equal(describeHeatmap(Array.from({ length: 7 }, () => Array(24).fill(0))), "Turer per ukedag og klokkeslett. Ingen data.");
});

test("små tall beholder én desimal, antall er ingen enhet, og tittel med spørsmålstegn får ikke punktum", () => {
  assert.equal(
    describeChart({ title: "Når booker du?", unit: "Antall", labels: ["1 dag"], datasets: [{ data: [2.5] }] }),
    "Når booker du? 1 dag 2,5.",
  );
});

test("anslag får «ca.» foran hver verdi", () => {
  assert.equal(
    describeChart({ title: "CO₂ per måned", unit: "Kg", labels: ["jan", "feb"], datasets: [{ data: [12, 0] }], estimate: true }),
    "CO₂ per måned. jan ca. 12 kg, feb ca. 0 kg.",
  );
});
