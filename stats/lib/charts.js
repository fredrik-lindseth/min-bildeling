// Diagrammene i dashbordet og popupen, tegnet som SVG i et vanlig element.
//
// Fargene står som var(--color-…) i charts.css og i style-attributter, så
// nettleseren løser light-dark() selv og et bytte mellom lys og mørk modus
// slår inn uten ny opptegning. Regnestykkene (akser, trinn, buer) står i
// chart-scale.js, som kan testes uten nettleser.
//
// Tilgjengelighet: tegningen er ett bilde (role="img") med hele innholdet som
// tekstalternativ fra describeChart. Diagrammer med tooltip kan få fokus, og
// piltastene går fra verdi til verdi. Hver verdi leses da opp via en skjult
// aria-live-region, og Escape skjuler tooltipen.

import { describeChart } from "./chart-description.js";
import { niceTicks, linearScale, thinLabels, fitAllLabels, truncateText, donutArcs, arcPath } from "./chart-scale.js";

const SVG_NS = "http://www.w3.org/2000/svg";

// Søylene fyller 80 % av plassen til kategorien, og hver søyle 90 % av sin
// del av den. Samme mål som diagrammene hadde før.
const GROUP_SHARE = 0.8;
const BAR_SHARE = 0.9;
// Luft mellom verdiaksens trinn i px, og mellom aksetekst og akse.
const TICK_SPACING = 32;
const TICK_GAP = 8;
// Høyst så mange etiketter på kategoriaksen, også når de får plass.
const MAX_CATEGORY_LABELS = 14;
// Smultringens hull, som andel av radien.
const DONUT_CUTOUT = 0.55;

const formatDefault = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 2 });

/**
 * Tegner et diagram i container. Finnes det alt et diagram i samme element,
 * oppdateres det. Ellers lages et nytt, og det gamle fjernes.
 *
 * @param {Chart|null|undefined} existing
 * @param {HTMLElement} container  Elementet diagrammet fyller. Høyden kommer
 *   fra CSS-en rundt (.chart-frame).
 * @param {ChartSpec} spec
 * @returns {Chart}
 *
 * @typedef {object} Series
 * @property {string} [label]
 * @property {Array<number|null>} data
 * @property {string} [color]  Tokennavn, som "--color-chart-1".
 * @property {boolean} [hollow]  Tegnes som omriss, for sammenligningsserier.
 *
 * @typedef {object} ChartSpec
 * @property {"bar"|"line"|"donut"} type
 * @property {string[]} labels
 * @property {Series[]} [series]  Søyler og linjer.
 * @property {number[]} [values]  Smultring: én verdi per etikett.
 * @property {string[]} [colors]  Smultring: ett tokennavn per etikett.
 * @property {boolean} [horizontal]  Liggende søyler med etikettene til venstre.
 * @property {string} [valueTitle]  Aksetittelen, som «Kr».
 * @property {string} [unit]  Enheten i tekstalternativet, når den ikke står på en akse.
 * @property {boolean} [allLabels]  Alle kategorietikettene skal stå, på to
 *   linjer om nødvendig. Ellers hoppes det over etiketter når de går i hverandre.
 * @property {(value: number, context: TooltipContext) => string} [tooltip]
 *   Teksten for én verdi i tooltipen. Standard er «Serie: 1 234».
 * @property {(value: number) => string} [valueLabels]  Skriver verdien over
 *   hver søyle og tar bort verdiaksen og tooltipen (popupen).
 * @property {string} [ariaLabel]  Ferdig tekstalternativ i stedet for describeChart.
 * @property {boolean} [estimate]  Verdiene er anslag og får «ca.» i tekstalternativet.
 *
 * @typedef {object} TooltipContext
 * @property {Series} series
 * @property {number} index
 * @property {string} label
 * @property {number} total  Summen av alle verdiene i serien.
 */
export function drawChart(existing, container, spec) {
  if (existing && existing.container === container && !existing.destroyed) {
    existing.update(spec);
    return existing;
  }
  existing?.destroy();
  return new Chart(container, spec);
}

export class Chart {
  constructor(container, spec) {
    this.container = container;
    this.destroyed = false;
    this.active = -1;
    // Valgt med tastaturet: da blir tooltipen stående når pekeren går ut.
    this.viaKeyboard = false;
    this.geometry = null;
    this.renderedSize = "";
    this.frame = 0;

    container.replaceChildren();
    container.classList.add("chart");

    this.plot = document.createElement("div");
    this.plot.className = "chart__plot";
    this.plot.setAttribute("role", "img");
    this.svg = svg("svg", { "aria-hidden": "true", focusable: "false" });
    this.plot.append(this.svg);

    // Tooltipen er bare for øyet. Det skjermleseren skal høre ved
    // piltastene, står i live-regionen.
    this.tooltip = document.createElement("div");
    this.tooltip.className = "chart__tooltip";
    this.tooltip.hidden = true;
    this.tooltip.setAttribute("aria-hidden", "true");
    this.tooltip.dataset.exportIgnore = "";

    this.live = document.createElement("div");
    this.live.className = "visually-hidden";
    this.live.setAttribute("aria-live", "polite");
    this.live.dataset.exportIgnore = "";

    this.legend = null;
    container.append(this.plot, this.tooltip, this.live);

    this.plot.addEventListener("pointermove", (e) => this.onPointer(e));
    this.plot.addEventListener("pointerdown", (e) => this.onPointer(e));
    this.plot.addEventListener("pointerleave", (e) => {
      // På berøringsskjerm kommer pointerleave rett etter at fingeren løftes.
      // Da blir tooltipen stående til noe annet trykkes og blur skjuler den.
      if (e.pointerType === "touch" || this.viaKeyboard) return;
      this.setActive(-1);
    });
    // Et sveip som blir til rulling, avbrytes før pointerleave. Plottet får
    // aldri fokus av et sveip, så blur ville ikke skjult tooltipen.
    this.plot.addEventListener("pointercancel", () => {
      if (!this.viaKeyboard) this.setActive(-1);
    });
    this.plot.addEventListener("keydown", (e) => this.onKey(e));
    this.plot.addEventListener("focus", () => {
      // Bare ved tastatur. Et klikk viser verdien under pekeren uansett.
      if (!this.plot.matches(":focus-visible")) return;
      const start = this.active >= 0 && !this.skipped(this.active) ? this.active : this.nearest(0, 1);
      if (start < 0) return;
      this.viaKeyboard = true;
      this.setActive(start);
    });
    this.plot.addEventListener("blur", () => this.setActive(-1));

    // Et panel som er skjult, måler 0 i bredden. Da tegnes det ikke, og
    // observeren tegner når panelet blir synlig eller endrer størrelse.
    this.observer = new ResizeObserver(() => {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (this.size() !== this.renderedSize) this.render();
      });
    });
    this.observer.observe(container);

    this.update(spec);
  }

  update(spec) {
    this.spec = normalize(spec);
    const { type } = this.spec;
    this.container.classList.toggle("chart--donut", type === "donut");

    this.plot.setAttribute("aria-label", this.spec.ariaLabel ?? describeChart({
      title: this.container.closest(".panel")?.querySelector(".panel__title")?.textContent.trim(),
      unit: this.spec.unit ?? this.spec.valueTitle ?? this.container.dataset.unit,
      labels: this.spec.labels,
      datasets: this.spec.series,
      estimate: this.spec.estimate,
    }));
    if (this.interactive()) this.plot.tabIndex = 0;
    else this.plot.removeAttribute("tabindex");

    if (type === "donut") this.renderLegend();
    else if (this.legend) {
      this.legend.remove();
      this.legend = null;
    }
    if (this.active >= this.count()) this.setActive(-1);
    this.render();
  }

  destroy() {
    this.destroyed = true;
    this.observer.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.container.replaceChildren();
    this.container.classList.remove("chart", "chart--donut");
  }

  interactive() {
    return !this.spec.valueLabels;
  }

  count() {
    return this.spec.labels.length;
  }

  size() {
    return `${this.plot.clientWidth}x${this.plot.clientHeight}`;
  }

  render() {
    const width = this.plot.clientWidth;
    const height = this.plot.clientHeight;
    this.renderedSize = `${width}x${height}`;
    this.svg.replaceChildren();
    this.geometry = null;
    if (!width || !height) return;
    this.svg.setAttribute("width", String(width));
    this.svg.setAttribute("height", String(height));
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const fontSize = Number.parseFloat(getComputedStyle(this.svg).fontSize) || 12;
    const ctx = {
      width,
      height,
      fontSize,
      lineHeight: Math.round(fontSize * 1.25),
      measure: textMeasurer(this.svg, fontSize),
    };
    const { type, horizontal } = this.spec;
    if (type === "donut") this.geometry = this.renderDonut(ctx);
    else if (horizontal) this.geometry = this.renderHorizontal(ctx);
    else this.geometry = this.renderVertical(ctx);

    // Et valgt kakestykke kan ha blitt 0 i en oppdatering og er da ikke tegnet.
    if (this.active >= 0) this.setActive(this.skipped(this.active) ? -1 : this.active, { announce: false });
  }

  // ---------- Stående søyler og linjer ----------

  renderVertical({ width, height, fontSize, lineHeight, measure }) {
    const { labels, series, type, valueTitle, valueLabels, allLabels, formatTick } = this.spec;
    const isLine = type === "line";
    const n = labels.length;
    const maxValue = maxOf(series);
    const integer = allIntegers(series);

    const top = valueLabels ? lineHeight + 4 : Math.ceil(fontSize / 2) + 2;
    let labelLines = 1;
    let bottom = TICK_GAP / 2 + 2 + labelLines * lineHeight;

    const titleWidth = valueTitle && !valueLabels ? lineHeight + 4 : 0;
    const widestLabel = n ? Math.max(...labels.map((l) => measure(l))) : 0;
    // En linje har første og siste punkt helt ute ved kanten, og etiketten
    // under står midt på punktet.
    const edge = isLine ? Math.ceil(widestLabel / 2) : 0;

    const axisFor = (plotHeight) => {
      if (valueLabels) return { ticks: niceTicks(maxValue, 1, { integer }), left: 0 };
      const ticks = niceTicks(maxValue, Math.max(1, Math.floor(plotHeight / TICK_SPACING)), { integer });
      const tickWidth = Math.max(...ticks.ticks.map((t) => measure(formatTick(t))));
      return { ticks, left: Math.max(Math.ceil(titleWidth + tickWidth + TICK_GAP), edge) };
    };

    let { ticks, left } = axisFor(height - top - bottom);
    const right = isLine ? Math.max(edge, 4) : valueLabels ? 0 : 4;
    let plotWidth = Math.max(1, width - left - right);
    const slot = isLine ? plotWidth / Math.max(1, n - 1) : plotWidth / Math.max(1, n);

    let categoryLabels = labels.map((l) => [l]);
    const crowded = allLabels && widestLabel + 4 > slot;
    if (crowded) {
      labelLines = Math.max(...fitAllLabels(labels, slot, measure).lines.map((l) => l.length));
      bottom = TICK_GAP / 2 + 2 + labelLines * lineHeight;
      ({ ticks, left } = axisFor(height - top - bottom));
      plotWidth = Math.max(1, width - left - right);
    }

    const plotTop = top;
    const plotBottom = Math.max(plotTop + 1, height - bottom);
    const y = linearScale(ticks.max, plotBottom, plotTop);
    const band = plotWidth / Math.max(1, n);
    const step = n > 1 ? plotWidth / (n - 1) : 0;
    const centerX = (i) => (isLine ? (n > 1 ? left + i * step : left + plotWidth / 2) : left + (i + 0.5) * band);

    const grid = svg("g", { class: "chart__grid" }, this.svg);
    const tickText = svg("g", { class: "chart__tick" }, this.svg);
    if (!valueLabels) {
      for (const t of ticks.ticks) {
        const ty = crisp(y(t));
        svg("line", { x1: left, x2: width - right, y1: ty, y2: ty }, grid);
        text(tickText, formatTick(t), { x: left - TICK_GAP, y: ty + fontSize / 3, "text-anchor": "end" });
      }
      if (valueTitle) {
        const cx = Math.ceil(fontSize / 2) + 1;
        const cy = (plotTop + plotBottom) / 2;
        text(tickText, valueTitle, {
          x: cx,
          y: cy,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          transform: `rotate(-90 ${cx} ${cy})`,
        });
      }
    }

    // Uthevingen av valgt kategori ligger under søylene, punktet over linjen.
    const under = svg("g", {}, this.svg);
    const marks = svg("g", {}, this.svg);
    const anchors = [];

    if (isLine) {
      for (const s of series) {
        let d = "";
        let pen = "M";
        s.data.forEach((v, i) => {
          if (v == null || Number.isNaN(v)) {
            pen = "M";
            return;
          }
          d += `${pen} ${round(centerX(i))} ${round(y(v))} `;
          pen = "L";
        });
        const path = svg("path", { class: "chart__line", d: d.trim() }, marks);
        path.style.stroke = `var(${s.color})`;
        // Et punkt uten nabo gir ingen strek, så det tegnes som en prikk.
        const missing = (i) => i < 0 || i >= n || s.data[i] == null || Number.isNaN(s.data[i]);
        s.data.forEach((v, i) => {
          if (missing(i) || !missing(i - 1) || !missing(i + 1)) return;
          const dot = svg("circle", { class: "chart__dot", cx: centerX(i), cy: y(v), r: 3 }, marks);
          dot.style.fill = `var(${s.color})`;
        });
      }
      for (let i = 0; i < n; i++) {
        const highest = Math.min(...series.map((s) => (s.data[i] == null ? plotBottom : y(s.data[i]))));
        anchors.push({ x: centerX(i), y: highest });
      }
    } else {
      const groupWidth = band * GROUP_SHARE;
      const slice = groupWidth / Math.max(1, series.length);
      const barWidth = slice * BAR_SHARE;
      for (let i = 0; i < n; i++) {
        let barTop = plotBottom;
        series.forEach((s, si) => {
          const v = s.data[i];
          if (v == null || !(v > 0)) return;
          const x = left + i * band + (band - groupWidth) / 2 + si * slice + (slice - barWidth) / 2;
          const yTop = y(v);
          barTop = Math.min(barTop, yTop);
          bar(marks, s, x, yTop, barWidth, plotBottom - yTop);
        });
        // Tooltipen står ved siden av kategorien, så søylene den gjelder, synes.
        anchors.push({ x: centerX(i), y: barTop, left: left + i * band, right: left + (i + 1) * band });
        if (valueLabels) {
          const v = series[0].data[i];
          if (v != null) text(marks, valueLabels(v), { class: "chart__value", x: centerX(i), y: barTop - 5, "text-anchor": "middle" });
        }
      }
    }

    const axisY = crisp(plotBottom);
    svg("line", { class: "chart__axis", x1: left, x2: width - right, y1: axisY, y2: axisY }, this.svg);

    const categorySlot = isLine ? step || plotWidth : band;
    let shown;
    if (crowded) {
      // Delingen regnes på nytt med den endelige bredden, men aldri på flere
      // linjer enn det er satt av plass til under aksen.
      const fitted = fitAllLabels(labels, categorySlot, measure);
      categoryLabels = fitted.lines.map((l) => (l.length > labelLines ? [l.join(" ")] : l));
      shown = fitted.shown;
    } else if (allLabels) {
      shown = labels.map((_, i) => i);
    } else {
      shown = thinLabels(labels, categorySlot, measure, { maxCount: MAX_CATEGORY_LABELS });
    }
    const categories = svg("g", { class: "chart__tick" }, this.svg);
    for (const i of shown) {
      const lines = categoryLabels[i];
      const t = text(categories, "", { x: centerX(i), y: plotBottom + TICK_GAP / 2 + 2 + fontSize, "text-anchor": "middle" });
      lines.forEach((line, li) => {
        const span = svg("tspan", { x: round(centerX(i)), dy: li === 0 ? 0 : lineHeight }, t);
        span.textContent = line;
      });
    }

    return {
      kind: isLine ? "line" : "bar",
      under: isLine ? marks : under,
      anchors,
      hit: (px) => {
        if (px < left - (isLine ? step / 2 : 0) || px > width - right + (isLine ? step / 2 : 0)) return -1;
        const i = isLine ? Math.round((px - left) / (step || 1)) : Math.floor((px - left) / band);
        return n === 1 ? 0 : clampIndex(i, n);
      },
      band: (i) => ({ x: left + i * band, y: plotTop, width: band, height: plotBottom - plotTop }),
      point: (i, s) => ({ x: centerX(i), y: y(s.data[i]) }),
    };
  }

  // ---------- Liggende søyler ----------

  renderHorizontal({ width, height, fontSize, lineHeight, measure }) {
    const { labels, series, valueTitle, formatTick } = this.spec;
    const n = labels.length;
    const maxValue = maxOf(series);
    const integer = allIntegers(series);

    // Lange stasjonsnavn får høyst 45 % av bredden og forkortes med «…».
    // Hele navnet står i tooltipen og i tekstalternativet.
    const labelRoom = Math.floor(width * 0.45);
    const fitted = labels.map((l) => truncateText(l, labelRoom, measure));
    const labelWidth = n ? Math.max(...fitted.map((l) => measure(l))) : 0;
    const left = Math.ceil(labelWidth + TICK_GAP);
    const top = 4;
    const bottom = TICK_GAP / 2 + 2 + lineHeight + (valueTitle ? lineHeight + 4 : 0);
    const plotBottom = Math.max(top + 1, height - bottom);

    // Trinnene på verdiaksen må ha luft mellom tallene, så antallet følger
    // bredden på det bredeste tallet.
    let right = 0;
    let plotWidth = 0;
    let ticks = null;
    for (let count = 5; count >= 1; count--) {
      ticks = niceTicks(maxValue, count, { integer });
      const widest = Math.max(...ticks.ticks.map((t) => measure(formatTick(t))));
      right = Math.ceil(widest / 2) + 2;
      plotWidth = Math.max(1, width - left - right);
      if (plotWidth / Math.max(1, ticks.ticks.length - 1) >= widest + 12) break;
    }
    const x = linearScale(ticks.max, left, left + plotWidth);
    const band = (plotBottom - top) / Math.max(1, n);

    const grid = svg("g", { class: "chart__grid" }, this.svg);
    const tickText = svg("g", { class: "chart__tick" }, this.svg);
    for (const t of ticks.ticks) {
      const tx = crisp(x(t));
      svg("line", { x1: tx, x2: tx, y1: top, y2: plotBottom }, grid);
      text(tickText, formatTick(t), { x: tx, y: plotBottom + TICK_GAP / 2 + 2 + fontSize, "text-anchor": "middle" });
    }
    if (valueTitle) {
      text(tickText, valueTitle, {
        x: left + plotWidth / 2,
        y: plotBottom + TICK_GAP / 2 + 2 + lineHeight + 4 + fontSize,
        "text-anchor": "middle",
      });
    }

    const under = svg("g", {}, this.svg);
    const marks = svg("g", {}, this.svg);
    const anchors = [];
    const groupHeight = band * GROUP_SHARE;
    const slice = groupHeight / Math.max(1, series.length);
    const barHeight = slice * BAR_SHARE;
    for (let i = 0; i < n; i++) {
      let end = left;
      series.forEach((s, si) => {
        const v = s.data[i];
        if (v == null || !(v > 0)) return;
        const yTop = top + i * band + (band - groupHeight) / 2 + si * slice + (slice - barHeight) / 2;
        end = Math.max(end, x(v));
        bar(marks, s, left, yTop, x(v) - left, barHeight);
      });
      // Tooltipen står til høyre for søyleenden, eller over eller under raden
      // når den ikke får plass der, så søylen den gjelder, synes.
      anchors.push({ x: end, y: top + (i + 0.5) * band, top: top + i * band, bottom: top + (i + 1) * band });
    }

    // Etter uthevingen, som ellers dekker etiketten i raden under pekeren.
    const categories = svg("g", { class: "chart__tick" }, this.svg);
    for (let i = 0; i < n; i++) {
      const cy = top + (i + 0.5) * band;
      text(categories, fitted[i], { x: left - TICK_GAP, y: cy + fontSize / 3, "text-anchor": "end" });
    }

    const axisX = crisp(left);
    svg("line", { class: "chart__axis", x1: axisX, x2: axisX, y1: top, y2: plotBottom }, this.svg);

    return {
      kind: "bar",
      under,
      anchors,
      hit: (px, py) => (px < 0 || py < top || py > plotBottom ? -1 : clampIndex(Math.floor((py - top) / band), n)),
      band: (i) => ({ x: 0, y: top + i * band, width: left + plotWidth, height: band }),
    };
  }

  // ---------- Smultring ----------

  renderDonut({ width, height }) {
    const { series, colors } = this.spec;
    const values = series[0].data;
    const outer = Math.max(1, Math.min(width, height) / 2 - 2);
    const inner = outer * DONUT_CUTOUT;
    const cx = width / 2;
    const cy = height / 2;
    const arcs = donutArcs(values);

    const marks = svg("g", {}, this.svg);
    arcs.forEach((arc, i) => {
      const d = arcPath(cx, cy, outer, inner, arc.start, arc.end);
      if (!d) return;
      const path = svg("path", { class: "chart__slice", d, "fill-rule": "evenodd" }, marks);
      path.style.fill = `var(${colors[i]})`;
    });
    const over = svg("g", {}, this.svg);

    const anchors = arcs.map((arc) => {
      const mid = (arc.start + arc.end) / 2;
      const r = (outer + inner) / 2;
      return { x: cx + r * Math.cos(mid), y: cy + r * Math.sin(mid) };
    });

    return {
      kind: "donut",
      under: over,
      anchors,
      hit: (px, py) => {
        const dx = px - cx;
        const dy = py - cy;
        const r = Math.hypot(dx, dy);
        if (r < inner || r > outer) return -1;
        // Vinkelen regnet fra klokken tolv, med klokken, som buene.
        let angle = Math.atan2(dy, dx);
        if (angle < -Math.PI / 2) angle += 2 * Math.PI;
        return arcs.findIndex((a) => a.fraction > 0 && angle >= a.start && angle < a.end);
      },
      slice: (i) => arcPath(cx, cy, outer, inner, arcs[i].start, arcs[i].end),
      skip: (i) => !(arcs[i].fraction > 0),
    };
  }

  renderLegend() {
    if (!this.legend) {
      // Forklaringen gjentar det tekstalternativet alt sier.
      this.legend = document.createElement("ul");
      this.legend.className = "chart__legend";
      this.legend.setAttribute("aria-hidden", "true");
      this.container.append(this.legend);
    }
    const { labels, colors } = this.spec;
    this.legend.replaceChildren(...labels.map((label, i) => {
      const li = document.createElement("li");
      li.append(colorKey({ color: colors[i] }), label);
      return li;
    }));
  }

  // ---------- Peker, tastatur og tooltip ----------

  onPointer(e) {
    if (!this.interactive() || !this.geometry) return;
    this.viaKeyboard = false;
    const rect = this.svg.getBoundingClientRect();
    this.setActive(this.geometry.hit(e.clientX - rect.left, e.clientY - rect.top), { announce: false });
  }

  // Smultringstykker uten verdi har ingen bredde og hoppes over.
  skipped(i) {
    return Boolean(this.geometry?.skip?.(i));
  }

  // Første indeks fra start i retning dir som ikke hoppes over, eller -1.
  nearest(start, dir) {
    for (let i = start; i >= 0 && i < this.count(); i += dir) if (!this.skipped(i)) return i;
    return -1;
  }

  onKey(e) {
    // Alt+pil og Cmd+pil er nettleserens tilbake og fram.
    if (!this.interactive() || e.altKey || e.ctrlKey || e.metaKey) return;
    const n = this.count();
    if (n === 0) return;
    let next = this.active;
    const step = (dir) => {
      let i = next < 0 ? (dir > 0 ? -1 : n) : next;
      for (let tries = 0; tries < n; tries++) {
        i = (i + dir + n) % n;
        if (!this.skipped(i)) return i;
      }
      return -1;
    };
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = next >= n - 1 && this.spec.type !== "donut" ? next : step(1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = next === 0 && this.spec.type !== "donut" ? next : step(-1);
        break;
      case "Home":
        next = this.nearest(0, 1);
        break;
      case "End":
        next = this.nearest(n - 1, -1);
        break;
      case "Escape":
        if (this.active < 0) return;
        this.setActive(-1);
        e.preventDefault();
        return;
      default:
        return;
    }
    e.preventDefault();
    // Har ingen verdi noe å vise, som en smultring med bare nuller, blir
    // ingenting valgt.
    if (next < 0) return;
    this.viaKeyboard = true;
    this.setActive(next, { announce: true });
  }

  setActive(index, { announce = false } = {}) {
    this.active = index;
    const geometry = this.geometry;
    geometry?.under.querySelectorAll(".chart__band, .chart__point, .chart__focus").forEach((el) => el.remove());
    if (index < 0 || !geometry || index >= this.count()) {
      this.tooltip.hidden = true;
      if (index < 0) this.live.textContent = "";
      return;
    }

    const { series, type } = this.spec;
    if (geometry.kind === "bar") {
      const b = geometry.band(index);
      geometry.under.append(svg("rect", { class: "chart__band", x: b.x, y: b.y, width: b.width, height: b.height }));
    } else if (geometry.kind === "line") {
      for (const s of series) {
        if (s.data[index] == null) continue;
        const p = geometry.point(index, s);
        const dot = svg("circle", { class: "chart__point", cx: round(p.x), cy: round(p.y), r: 4 }, geometry.under);
        dot.style.fill = `var(${s.color})`;
      }
    } else if (type === "donut") {
      const d = geometry.slice(index);
      if (d) svg("path", { class: "chart__focus", d, "fill-rule": "evenodd" }, geometry.under);
    }

    const content = this.tooltipContent(index);
    this.fillTooltip(content);
    this.placeTooltip(geometry.anchors[index]);
    if (announce) this.live.textContent = [content.title, ...content.rows.map((r) => r.text)].filter(Boolean).join(", ");
  }

  tooltipContent(index) {
    const { labels, series, type, colors, tooltip } = this.spec;
    const label = labels[index];
    const rows = [];
    series.forEach((s, si) => {
      const value = s.data[index];
      if (value == null || Number.isNaN(value)) return;
      const total = s.data.reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
      const textValue = tooltip
        ? tooltip(value, { series: s, index, label, total })
        : s.label ? `${s.label}: ${formatDefault.format(value)}` : formatDefault.format(value);
      const color = type === "donut" ? colors[index] : s.color;
      rows.push({ text: textValue, color, hollow: s.hollow, key: si });
    });
    // I en smultring står etiketten i selve linjen, som «Jobb: 9 840 kr (10 %)».
    return { title: type === "donut" ? "" : label, rows };
  }

  fillTooltip({ title, rows }) {
    const children = [];
    if (title) {
      const t = document.createElement("div");
      t.className = "chart__tooltip-title";
      t.textContent = title;
      children.push(t);
    }
    for (const row of rows) {
      const r = document.createElement("div");
      r.className = "chart__tooltip-row";
      r.append(colorKey(row), row.text);
      children.push(r);
    }
    this.tooltip.replaceChildren(...children);
    this.tooltip.hidden = false;
  }

  placeTooltip(anchor) {
    const gap = 8;
    const containerWidth = this.container.clientWidth;
    const containerHeight = this.container.clientHeight;
    const offsetX = this.plot.offsetLeft;
    const offsetY = this.plot.offsetTop;
    const w = this.tooltip.offsetWidth;
    const h = this.tooltip.offsetHeight;
    const clampX = (x) => Math.max(0, Math.min(x, containerWidth - w));
    const clampY = (y) => Math.max(0, Math.min(y, containerHeight - h));
    let left = offsetX + (anchor.right ?? anchor.x) + gap;
    let top = clampY(offsetY + anchor.y - h / 2);

    if (left + w > containerWidth && anchor.top != null) {
      // Liggende søyle uten plass til høyre: over raden, ellers under, med
      // høyre kant ved søyleenden.
      left = clampX(offsetX + anchor.x - w);
      const above = offsetY + anchor.top - gap - h;
      const below = offsetY + anchor.bottom + gap;
      if (above >= 0) top = above;
      else if (below + h <= containerHeight) top = below;
    } else if (left + w > containerWidth) {
      left = offsetX + (anchor.left ?? anchor.x) - gap - w;
    }
    this.tooltip.style.translate = `${Math.round(clampX(left))}px ${Math.round(top)}px`;
  }
}

// ---------- Hjelpere ----------

function normalize(spec) {
  const type = spec.type ?? "bar";
  const labels = (spec.labels ?? []).map(String);
  const series = type === "donut"
    ? [{ label: spec.label ?? "", data: spec.values ?? [], color: "--color-chart-1" }]
    : (spec.series ?? []).map((s) => ({ color: "--color-chart-1", ...s }));
  return {
    ...spec,
    type,
    labels,
    series,
    colors: spec.colors ?? [],
    formatTick: spec.formatTick ?? ((v) => formatDefault.format(v)),
  };
}

function svg(name, attrs = {}, parent) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) {
    if (value != null) el.setAttribute(key, typeof value === "number" ? String(round(value)) : value);
  }
  parent?.append(el);
  return el;
}

function text(parent, content, attrs) {
  const el = svg("text", attrs, parent);
  el.textContent = content;
  return el;
}

// Én søyle. En hul søyle har kanten innenfor målene, så den er like stor
// som en fylt.
function bar(parent, s, x, y, width, height) {
  if (s.hollow) {
    const rect = svg("rect", {
      class: "chart__bar chart__bar--hollow",
      x: x + 1,
      y: y + 1,
      width: Math.max(0, width - 2),
      height: Math.max(0, height - 2),
    }, parent);
    rect.style.stroke = `var(${s.color})`;
    return;
  }
  const rect = svg("rect", { class: "chart__bar", x, y, width, height }, parent);
  rect.style.fill = `var(${s.color})`;
}

// Fargeruten foran en etikett, fylt eller hul som serien.
function colorKey({ color, hollow }) {
  const key = document.createElement("span");
  key.className = hollow ? "chart__key chart__key--hollow" : "chart__key";
  key.style.color = `var(${color})`;
  return key;
}

function maxOf(series) {
  let max = 0;
  for (const s of series) for (const v of s.data) if (v > max) max = v;
  return max;
}

function allIntegers(series) {
  return series.every((s) => s.data.every((v) => v == null || Number.isInteger(v)));
}

function clampIndex(i, n) {
  return i < 0 || i >= n ? -1 : i;
}

function round(value) {
  return Math.round(value * 100) / 100;
}

// En 1 px linje på en halv piksel blir skarp i stedet for to grå.
function crisp(value) {
  return Math.round(value) + 0.5;
}

// Tekstbredde målt med canvas, uten å legge noe inn i siden.
let measureContext = null;
function textMeasurer(element, fontSize) {
  measureContext ??= document.createElement("canvas").getContext("2d");
  const font = `${fontSize}px ${getComputedStyle(element).fontFamily}`;
  const cache = new Map();
  return (value) => {
    let width = cache.get(value);
    if (width === undefined) {
      measureContext.font = font;
      width = measureContext.measureText(value).width;
      cache.set(value, width);
    }
    return width;
  };
}
