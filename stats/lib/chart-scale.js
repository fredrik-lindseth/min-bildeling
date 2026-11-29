// Regnestykkene bak diagrammene i charts.js: verdiakse med pene trinn,
// hvilke kategorietiketter som får plass, og buene i smultringene. Rene
// funksjoner uten DOM, så de kan testes med node --test.

// Trinnene en akse kan gå i, ganget med en tierpotens: 1, 2, 5, 10, 20 ...
const NICE = [1, 2, 5, 10];

function niceStep(rough) {
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / magnitude;
  // Avrundet til nærmeste pene trinn, ikke alltid opp. Da gir 44 turer på
  // sju mellomrom trinn på 5 (0–45), ikke 10 (0–50).
  const nice = fraction < 1.5 ? 1 : fraction < 3 ? 2 : fraction < 7 ? 5 : 10;
  return nice * magnitude;
}

function nextNiceStep(step) {
  const magnitude = 10 ** Math.floor(Math.log10(step) + 1e-9);
  const fraction = Math.round(step / magnitude);
  const i = NICE.indexOf(fraction);
  return (i >= 0 && i < NICE.length - 1 ? NICE[i + 1] : 20) * magnitude;
}

// Flyttall som 0.1 + 0.2 skal ikke bli 0.30000000000000004 på aksen.
function clean(value) {
  return Number.parseFloat(value.toPrecision(12));
}

/**
 * Pene trinn på en verdiakse som starter på null.
 * @param {number} max      Største verdi som skal vises.
 * @param {number} count    Omtrent hvor mange mellomrom aksen har plass til.
 * @param {object} [options]
 * @param {boolean} [options.integer]  Bare hele tall, for antall.
 * @returns {{ step: number, max: number, ticks: number[] }}
 *   max er toppen av aksen, alltid minst like stor som verdien.
 */
export function niceTicks(max, count, { integer = false } = {}) {
  const spaces = Math.max(1, Math.floor(count));
  // Uten noe å vise står aksen fra 0 til 1, så rutenettet ikke faller sammen.
  const top = Number.isFinite(max) && max > 0 ? max : 1;
  let step = niceStep(top / spaces);
  if (integer && step < 1) step = 1;
  // Avrunding nedover kan gi flere trinn enn det er plass til. Halvannen
  // gang så mange er grensen før neste pene trinn tar over.
  while (Math.ceil(clean(top / step)) > Math.max(spaces * 1.5, spaces + 1)) {
    step = nextNiceStep(step);
  }
  step = clean(step);
  const n = Math.max(1, Math.ceil(clean(top / step)));
  const ticks = Array.from({ length: n + 1 }, (_, i) => clean(i * step));
  return { step, max: ticks[ticks.length - 1], ticks };
}

/**
 * Lineær skala fra [0, domainMax] til [rangeStart, rangeEnd]. rangeStart kan
 * være større enn rangeEnd, som på en loddrett akse der null står nederst.
 */
export function linearScale(domainMax, rangeStart, rangeEnd) {
  const span = domainMax > 0 ? domainMax : 1;
  return (value) => rangeStart + ((value || 0) / span) * (rangeEnd - rangeStart);
}

/**
 * Hvilke kategorietiketter som får stå når de deler en akse. Gir indeksene
 * som vises: hver k-te fra den første, med k så lite som mulig uten at
 * etikettene går i hverandre.
 * @param {string[]} labels
 * @param {number} slot      Bredden hver kategori har på aksen, i px.
 * @param {(text: string) => number} measure  Bredden av en etikett i px.
 * @param {object} [options]
 * @param {number} [options.padding=4]  Minste luft mellom to etiketter.
 * @param {number} [options.maxCount=Infinity]  Høyst så mange etiketter.
 * @returns {number[]}
 */
export function thinLabels(labels, slot, measure, { padding = 4, maxCount = Infinity } = {}) {
  const n = labels.length;
  if (n === 0) return [];
  const widest = Math.max(...labels.map((label) => measure(label)));
  let every = 1;
  if (slot > 0) {
    every = Math.max(1, Math.ceil((widest + padding) / slot));
  } else {
    every = n;
  }
  while (Math.ceil(n / every) > maxCount) every++;
  const shown = [];
  for (let i = 0; i < n; i += every) shown.push(i);
  return shown;
}

/**
 * Deler en etikett på mellomrommet nærmest midten, så «15–30 dager» kan stå
 * på to linjer under en smal søyle. Etiketter uten mellomrom står som de er.
 * @param {string} label
 * @returns {string[]}
 */
export function splitLabel(label) {
  const spaces = [...label.matchAll(/ /g)].map((m) => m.index);
  if (spaces.length === 0) return [label];
  const middle = label.length / 2;
  const at = spaces.reduce((best, i) => (Math.abs(i - middle) < Math.abs(best - middle) ? i : best));
  return [label.slice(0, at), label.slice(at + 1)];
}

/**
 * Etikettene på en kategoriakse der alle skal stå («Når booker du?»). En
 * etikett som er for bred, deles på to linjer. Er selv linjene for brede, som
 * på en smal mobil, tynnes etikettene likevel jevnt fra den første, så de
 * ikke går i hverandre. Hele teksten står i tooltipen og tekstalternativet.
 * @param {string[]} labels
 * @param {number} slot  Bredden hver kategori har på aksen, i px.
 * @param {(text: string) => number} measure
 * @param {object} [options]
 * @param {number} [options.padding=4]  Minste luft mellom to etiketter.
 * @returns {{ lines: string[][], shown: number[] }}  Linjene per etikett og
 *   indeksene som vises.
 */
export function fitAllLabels(labels, slot, measure, { padding = 4 } = {}) {
  const split = (room) => labels.map((label) => (measure(label) + padding > room ? splitLabel(label) : [label]));
  const widest = (parts) => Math.max(...parts.map((part) => measure(part)));
  const shown = thinLabels(split(slot), slot, widest, { padding });
  // Står bare hver k-te, har hver etikett k kategorier å bre seg over, og
  // det som da får plass på én linje, deles ikke.
  const every = shown.length > 1 ? shown[1] - shown[0] : Math.max(1, labels.length);
  return { lines: split(slot * every), shown };
}

/**
 * Forkorter en tekst med «…» til den er høyst max px bred. Klipper mellom
 * hele tegn (grafemer), så en emoji eller en å med kombinerende ring ikke
 * deles i to.
 * @param {string} label
 * @param {number} max
 * @param {(text: string) => number} measure
 * @returns {string}
 */
export function truncateText(label, max, measure) {
  if (measure(label) <= max) return label;
  const graphemes = Array.from(new Intl.Segmenter("nb", { granularity: "grapheme" }).segment(label), (s) => s.segment);
  while (graphemes.length > 1 && measure(`${graphemes.join("")}…`) > max) graphemes.pop();
  return `${graphemes.join("").trimEnd()}…`;
}

/**
 * Vinklene til hvert stykke i en smultring, med klokken fra klokken tolv.
 * Stykker uten verdi får null bredde og blir stående i listen, så indeksene
 * følger etikettene.
 * @param {number[]} values
 * @returns {{ start: number, end: number, fraction: number }[]}  Radianer.
 */
export function donutArcs(values) {
  const total = values.reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
  let angle = -Math.PI / 2;
  return values.map((value) => {
    const fraction = total > 0 && value > 0 ? value / total : 0;
    const start = angle;
    angle += fraction * 2 * Math.PI;
    return { start, end: angle, fraction };
  });
}

function point(cx, cy, r, angle) {
  return `${clean(cx + r * Math.cos(angle))} ${clean(cy + r * Math.sin(angle))}`;
}

/**
 * SVG-stien for ett stykke av en smultring. Et stykke på hele sirkelen
 * tegnes som to halvbuer, siden én bue med samme start og slutt er tom.
 * @returns {string}  Verdien til d på en <path>.
 */
export function arcPath(cx, cy, outer, inner, start, end) {
  const sweep = end - start;
  if (sweep <= 0) return "";
  if (sweep >= 2 * Math.PI - 1e-9) {
    const mid = start + Math.PI;
    return [
      `M ${point(cx, cy, outer, start)}`,
      `A ${outer} ${outer} 0 1 1 ${point(cx, cy, outer, mid)}`,
      `A ${outer} ${outer} 0 1 1 ${point(cx, cy, outer, start)}`,
      `M ${point(cx, cy, inner, start)}`,
      `A ${inner} ${inner} 0 1 0 ${point(cx, cy, inner, mid)}`,
      `A ${inner} ${inner} 0 1 0 ${point(cx, cy, inner, start)}`,
      "Z",
    ].join(" ");
  }
  const large = sweep > Math.PI ? 1 : 0;
  return [
    `M ${point(cx, cy, outer, start)}`,
    `A ${outer} ${outer} 0 ${large} 1 ${point(cx, cy, outer, end)}`,
    `L ${point(cx, cy, inner, end)}`,
    `A ${inner} ${inner} 0 ${large} 0 ${point(cx, cy, inner, start)}`,
    "Z",
  ].join(" ");
}
