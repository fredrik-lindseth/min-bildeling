/**
 * Felles oppsett for diagrammene i dashbordet og popupen. Selve tegningen
 * står i charts.js.
 */

import { describeChart } from "./chart-description.js";

export { drawChart } from "./charts.js";

let probe = null;

/**
 * En ferdig beregnet farge for en CSS-verdi, for eksempel
 * "var(--color-accent)" eller "color-mix(in srgb, var(--color-accent) 40%,
 * var(--color-sunken))". Et tokennavn alene ("--color-text") går også.
 *
 * Til det som tegnes på canvas: varmekartet og bakgrunnen i «Last ned bilde».
 * Tokenene er skrevet med light-dark(), og getPropertyValue() gir da tilbake
 * selve light-dark(...)-teksten, som canvas ikke kan tegne. Et skjult
 * måleelement gir fargen for modusen som gjelder akkurat nå.
 */
export function resolveColor(value) {
  if (!probe) {
    probe = document.createElement("span");
    probe.hidden = true;
    document.body.appendChild(probe);
  }
  probe.style.color = value.startsWith("--") ? `var(${value})` : value;
  return getComputedStyle(probe).color;
}

/** Søyler med én serie i chart-1. */
export function barChartConfig(labels, data, label = "", { yTitle = "" } = {}) {
  return {
    type: "bar",
    labels,
    series: [{ label, data, color: "--color-chart-1" }],
    valueTitle: yTitle,
  };
}

/** Linje med én serie i chart-1. Tooltipen følger nærmeste måned. */
export function lineChartConfig(labels, data, label = "", { yTitle = "" } = {}) {
  return {
    type: "line",
    labels,
    series: [{ label, data, color: "--color-chart-1" }],
    valueTitle: yTitle,
  };
}

/**
 * Tekstalternativet for et diagram med anslåtte tall (CO₂, eierkostnad), med
 * «ca.» foran hver verdi. Tittel og enhet finnes på samme måte som i
 * charts.js, som bruker ariaLabel framfor sin egen beskrivelse.
 */
export function estimateChart(container, spec) {
  const datasets = spec.type === "donut"
    ? [{ label: spec.label ?? "", data: spec.values ?? [] }]
    : spec.series ?? [];
  return {
    ...spec,
    ariaLabel: describeChart({
      title: container.closest(".panel")?.querySelector(".panel__title")?.textContent.trim(),
      unit: spec.unit ?? spec.valueTitle ?? container.dataset.unit,
      labels: spec.labels ?? [],
      datasets,
      estimate: true,
    }),
  };
}

/**
 * Sum per måned (jan til des) for reservasjonene som startet i året. I året
 * som går er månedene etter denne null, ikke 0, så diagrammet hopper over dem
 * og ikke sier «0 kr» om en måned som ikke har kommet.
 * @param {Array<{start: string, price: {total: number}}>} reservations
 * @param {number} year
 * @param {Date} [now]
 * @returns {Array<number|null>}
 */
export function monthlyTotalsForYear(reservations, year, now = new Date()) {
  const lastMonth = year < now.getFullYear() ? 11 : year === now.getFullYear() ? now.getMonth() : -1;
  const byMonth = Array.from({ length: 12 }, (_, m) => (m <= lastMonth ? 0 : null));
  for (const r of reservations) {
    const start = new Date(r.start);
    if (start.getFullYear() !== year) continue;
    const m = start.getMonth();
    byMonth[m] = (byMonth[m] ?? 0) + r.price.total;
  }
  return byMonth;
}

/**
 * Kaller fn når systemet bytter mellom lys og mørk modus. Diagrammene følger
 * modusen selv, men varmekartet er tegnet på canvas og må tegnes på nytt.
 */
export function onColorSchemeChange(fn) {
  globalThis.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", fn);
}
