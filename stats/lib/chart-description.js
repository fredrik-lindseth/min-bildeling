// Tekstalternativet til et diagram. Et canvas er bare et bilde for en
// skjermleser, så alt diagrammet viser, må også stå som tekst: tittelen, og
// hver verdi med etiketten sin. Ren funksjon, slik at den kan testes uten
// nettleser.

const formatSmall = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 });
const formatLarge = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 });

// Desimaler betyr bare noe for små tall. «2 588,7 kr» er støy når det leses opp.
function formatNumber(value) {
  return (Math.abs(value) >= 100 ? formatLarge : formatSmall).format(value);
}

// «Antall» er en aksetittel, ikke en enhet, og blir bare «4 antall» lest opp.
const NOT_UNITS = new Set(["antall", "antall turer"]);

/**
 * @param {object} chart
 * @param {string} [chart.title]   Overskriften over diagrammet.
 * @param {string} [chart.unit]    Aksetittelen, som «Kr» eller «Km».
 * @param {Array<string|string[]>} chart.labels
 * @param {Array<{label?: string, data: Array<number|null>}>} chart.datasets
 * @param {boolean} [chart.estimate]  Tallene er anslag (CO₂, eierkostnad) og
 *   får «ca.» foran, slik de har det ellers på siden.
 * @returns {string}
 */
export function describeChart({ title, unit, labels, datasets, estimate = false }) {
  const names = labels.map((label) => (Array.isArray(label) ? label.join(" ") : String(label)));
  const suffix = unit && !NOT_UNITS.has(unit.toLowerCase()) ? ` ${unit.toLowerCase()}` : "";
  const prefix = estimate ? "ca. " : "";
  const series = datasets.map((dataset) => {
    const values = names
      .map((name, i) => {
        const value = dataset.data[i];
        return value == null || Number.isNaN(value) ? null : `${name} ${prefix}${formatNumber(value)}${suffix}`;
      })
      .filter(Boolean)
      .join(", ");
    // Med én serie sier tittelen alt, og serienavnet blir bare støy.
    return datasets.length > 1 && dataset.label ? `${dataset.label}: ${values}` : values;
  });
  const body = series.filter(Boolean).join(". ");
  // En tittel som alt slutter med tegn, som «Når booker du?», får ikke punktum.
  const lead = title ? (/[.?!:]$/.test(title) ? `${title} ` : `${title}. `) : "";
  return body ? `${lead}${body}.` : `${lead}Ingen data.`;
}

const DAY_NAMES = ["søndag", "mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag"];

/**
 * Tekstalternativ for varmekartet: turer per ukedag (søndag først) og time.
 * Et rutenett på 7 × 24 er for mye å lese opp, så teksten gir turene per
 * dag og de tre travleste timene.
 * @param {number[][]} heatmap  heatmap[dag][time]
 * @returns {string}
 */
export function describeHeatmap(heatmap) {
  const perDay = heatmap.map((hours, day) => ({ day, count: hours.reduce((a, b) => a + b, 0) }));
  const total = perDay.reduce((a, d) => a + d.count, 0);
  if (!total) return "Turer per ukedag og klokkeslett. Ingen data.";
  const busiest = heatmap
    .flatMap((hours, day) => hours.map((count, hour) => ({ day, hour, count })))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count || a.day - b.day || a.hour - b.hour)
    .slice(0, 3)
    .map((c) => `${DAY_NAMES[c.day]} kl. ${String(c.hour).padStart(2, "0")} (${c.count})`);
  const days = perDay.map((d) => `${DAY_NAMES[d.day]} ${d.count}`).join(", ");
  return `Turer per ukedag og klokkeslett. Per dag: ${days}. Travlest: ${busiest.join(", ")}.`;
}
