/**
 * Felles oppsett for diagrammene i dashbordet og popupen. Selve tegningen
 * står i charts.js.
 */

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
 * Kaller fn når systemet bytter mellom lys og mørk modus. Diagrammene følger
 * modusen selv, men varmekartet er tegnet på canvas og må tegnes på nytt.
 */
export function onColorSchemeChange(fn) {
  globalThis.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", fn);
}
