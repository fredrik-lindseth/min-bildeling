import { test } from "node:test";
import assert from "node:assert/strict";
import {
  niceTicks,
  linearScale,
  thinLabels,
  splitLabel,
  fitAllLabels,
  truncateText,
  donutArcs,
  arcPath,
} from "../lib/chart-scale.js";

test("niceTicks: null og bare nuller gir aksen 0 til 1", () => {
  assert.deepEqual(niceTicks(0, 7, { integer: true }), { step: 1, max: 1, ticks: [0, 1] });
  assert.deepEqual(niceTicks(0, 5).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.equal(niceTicks(Number.NaN, 5).max, 1);
});

test("niceTicks: 1 gir tideler, eller 0 og 1 for antall", () => {
  assert.deepEqual(niceTicks(1, 5).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(niceTicks(1, 7, { integer: true }).ticks, [0, 1]);
});

test("niceTicks: 7 turer på sju mellomrom går i enere", () => {
  assert.deepEqual(niceTicks(7, 7, { integer: true }).ticks, [0, 1, 2, 3, 4, 5, 6, 7]);
});

test("niceTicks: 12 400 kr går i totusener opp til 14 000", () => {
  const { step, max, ticks } = niceTicks(12400, 7);
  assert.equal(step, 2000);
  assert.equal(max, 14000);
  assert.equal(ticks.length, 8);
});

test("niceTicks: 44 turer avrundes til trinn på 5, ikke 10", () => {
  assert.deepEqual(niceTicks(44, 7, { integer: true }), {
    step: 5,
    max: 45,
    ticks: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45],
  });
});

test("niceTicks: aldri mer enn halvannen gang plassen", () => {
  for (const max of [1, 3, 9, 10.4, 99, 101, 1234, 77777, 999999]) {
    for (const count of [2, 3, 5, 7, 10]) {
      const { ticks, max: top } = niceTicks(max, count);
      assert.ok(top >= max, `${max}/${count}: toppen ${top} er under verdien`);
      assert.ok(ticks.length - 1 <= Math.max(count * 1.5, count + 1), `${max}/${count}: ${ticks.length - 1} mellomrom`);
    }
  }
});

test("niceTicks: antall gir bare hele tall", () => {
  for (const max of [1, 2, 3, 5, 9, 13]) {
    const { ticks } = niceTicks(max, 10, { integer: true });
    assert.ok(ticks.every(Number.isInteger), `${max}: ${ticks}`);
  }
});

test("niceTicks: ingen flyttallsrester", () => {
  assert.deepEqual(niceTicks(0.3, 3).ticks, [0, 0.1, 0.2, 0.3]);
});

test("linearScale: null nederst på en loddrett akse", () => {
  const y = linearScale(100, 200, 0);
  assert.equal(y(0), 200);
  assert.equal(y(50), 100);
  assert.equal(y(100), 0);
  assert.equal(y(null), 200);
  assert.equal(linearScale(0, 0, 10)(0), 0);
});

// Hvert tegn er 6 px bredt, så testen ikke trenger en nettleser.
const measure = (text) => text.length * 6;

test("thinLabels: alt står når det er plass", () => {
  assert.deepEqual(thinLabels(["jan", "feb", "mar"], 40, measure), [0, 1, 2]);
});

test("thinLabels: 35 måneder på smal akse viser hver k-te fra den første", () => {
  const labels = Array.from({ length: 35 }, (_, i) => `mnd ${2024 + Math.floor(i / 12)}`);
  const shown = thinLabels(labels, 14, measure);
  // «mnd 2024» er 48 px, pluss 4 px luft, på 14 px per kategori: hver fjerde.
  assert.equal(shown[0], 0);
  assert.equal(shown[1] - shown[0], 4);
  assert.equal(shown.length, 9);
});

test("thinLabels: maxCount og ett enkelt punkt", () => {
  const labels = Array.from({ length: 30 }, () => "x");
  assert.ok(thinLabels(labels, 100, measure, { maxCount: 6 }).length <= 6);
  assert.deepEqual(thinLabels(["jan 2024"], 300, measure), [0]);
  assert.deepEqual(thinLabels([], 10, measure), []);
});

test("splitLabel: deler på mellomrommet nærmest midten", () => {
  assert.deepEqual(splitLabel("15–30 dager"), ["15–30", "dager"]);
  assert.deepEqual(splitLabel("Regnbuetorget, Bergen"), ["Regnbuetorget,", "Bergen"]);
  assert.deepEqual(splitLabel("<24"), ["<24"]);
});

const leadLabels = ["<24 t", "1 dag", "2–3 dager", "4–7 dager", "8–14 dager", "15–30 dager", "31+ dager"];

test("fitAllLabels: alle står på én linje når det er plass", () => {
  const { lines, shown } = fitAllLabels(leadLabels, 80, measure);
  assert.ok(lines.every((l) => l.length === 1));
  assert.deepEqual(shown, [0, 1, 2, 3, 4, 5, 6]);
});

test("fitAllLabels: for brede etiketter deles på to linjer og alle står", () => {
  const { lines, shown } = fitAllLabels(leadLabels, 40, measure);
  assert.deepEqual(lines[5], ["15–30", "dager"]);
  assert.deepEqual(lines[0], ["<24 t"]);
  assert.deepEqual(shown, [0, 1, 2, 3, 4, 5, 6]);
});

test("fitAllLabels: på en smal mobil tynnes de delte etikettene", () => {
  // «15–30» er 30 px, pluss 4 px luft, på 30 px per kategori: hver andre.
  const { lines, shown } = fitAllLabels(leadLabels, 30, measure);
  assert.deepEqual(shown, [0, 2, 4, 6]);
  // Med to kategorier å bre seg over står «<24 t» på én linje.
  assert.deepEqual(lines[0], ["<24 t"]);
  assert.deepEqual(lines[5], ["15–30", "dager"]);
  assert.deepEqual(fitAllLabels([], 30, measure), { lines: [], shown: [] });
});

test("truncateText: kort tekst står urørt, lang forkortes med «…»", () => {
  assert.equal(truncateText("Bergen", 60, measure), "Bergen");
  assert.equal(truncateText("Regnbuetorget, Bergen", 60, measure), "Regnbueto…");
  // Mellomrom før «…» tas bort.
  assert.equal(truncateText("Ab cdefgh", 24, measure), "Ab…");
});

test("truncateText: deler aldri et tegn som består av flere kodeenheter", () => {
  // Måler i grafemer, så testen viser hvor det klippes uten nettleser.
  const graphemes = (text) => Array.from(new Intl.Segmenter("nb", { granularity: "grapheme" }).segment(text)).length * 6;
  const emoji = truncateText("Tur 🚗🚗🚗 til hytta", 36, graphemes);
  assert.equal(emoji, "Tur 🚗…");
  assert.ok(!/[\uD800-\uDBFF]…/.test(emoji), "halvt surrogatpar foran «…»");
  // «å» skrevet som a + kombinerende ring blir ikke en a.
  const decomposed = "Ha\u030Ae\u030Akon";
  assert.equal(truncateText(decomposed, 24, graphemes), "Ha\u030Ae\u030A…");
});

test("donutArcs: stykkene fyller sirkelen fra klokken tolv", () => {
  const arcs = donutArcs([1, 1, 2]);
  assert.equal(arcs[0].start, -Math.PI / 2);
  assert.equal(arcs[0].fraction, 0.25);
  assert.equal(arcs[2].fraction, 0.5);
  assert.ok(Math.abs(arcs[2].end - (1.5 * Math.PI)) < 1e-9);
});

test("donutArcs: null og tom liste gir ingen bredde", () => {
  const arcs = donutArcs([0, 5]);
  assert.equal(arcs[0].fraction, 0);
  assert.equal(arcs[0].start, arcs[0].end);
  assert.equal(arcs[1].fraction, 1);
  assert.deepEqual(donutArcs([0, 0]).map((a) => a.fraction), [0, 0]);
});

test("arcPath: et vanlig stykke og ett på hele sirkelen", () => {
  const quarter = arcPath(50, 50, 40, 20, -Math.PI / 2, 0);
  assert.match(quarter, /^M 50 10 A 40 40 0 0 1 90 50 L 70 50 A 20 20 0 0 0 50 30 Z$/);
  const full = arcPath(50, 50, 40, 20, -Math.PI / 2, 1.5 * Math.PI);
  assert.equal((full.match(/A /g) || []).length, 4);
  assert.equal(arcPath(50, 50, 40, 20, 1, 1), "");
});
