// Tegner et element på siden til en canvas, til «Last ned bilde».
//
// Nettleseren gjør selve tegningen: elementet klones med den beregnede
// stilen lagt inline, pakkes i en SVG <foreignObject> og lastes som bilde.
// Da er light-dark(), color-mix() og var() alt løst, og layouten blir den
// samme som på siden. Diagramcanvasene kommer ikke med i et SVG-bilde, så de
// tegnes oppå etterpå med drawImage.
//
// Bildet må lastes fra en data:-URL. Fra en blob:-URL blir canvasen
// «tainted» i Chrome, og toDataURL() feiler.

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

/**
 * @param {HTMLElement} element  Det som skal bli bilde.
 * @param {object} options
 * @param {string} options.background  Bakgrunnsfarge, ferdig løst (resolveColor).
 * @param {number} [options.scale=2]   Piksler per CSS-piksel i bildet.
 * @param {number} [options.margin=24] Luft rundt elementet i CSS-piksler.
 *   Uten den kuttes tegn som stikker litt utenfor boksen, som «kr» i
 *   høyrestilte tall helt ytterst.
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function renderElementImage(element, { background, scale = 2, margin = 24 }) {
  sandboxFrame = await loadSandbox();
  const { rect, clone, markerRules, canvases } = snapshot(element);
  const innerWidth = Math.ceil(rect.width);
  const innerHeight = Math.ceil(rect.height);
  const width = innerWidth + 2 * margin;
  const height = innerHeight + 2 * margin;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(width * scale));
  svg.setAttribute("height", String(height * scale));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const foreign = document.createElementNS(SVG_NS, "foreignObject");
  foreign.setAttribute("x", String(margin));
  foreign.setAttribute("y", String(margin));
  foreign.setAttribute("width", String(innerWidth));
  foreign.setAttribute("height", String(innerHeight));
  if (markerRules.length) {
    const style = document.createElementNS(XHTML_NS, "style");
    style.textContent = markerRules.join("\n");
    foreign.appendChild(style);
  }
  foreign.appendChild(clone);
  svg.appendChild(foreign);

  const markup = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await image.decode();

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0);

  ctx.scale(scale, scale);
  for (const { source, x, y, w, h } of canvases) {
    ctx.drawImage(source, margin + x, margin + y, w, h);
  }
  return canvas;
}

// Måler og kloner i ett synkront steg. Det som er merket data-export-ignore
// tas ut av layouten imens, så det ikke blir et tomt felt der det sto.
// Nettleseren tegner ikke skjermen før steget er ferdig, så brukeren ser
// ingenting av det.
function snapshot(element) {
  const ignored = [...element.querySelectorAll("[data-export-ignore]")];
  const saved = ignored.map((el) => el.style.getPropertyValue("display"));
  const priority = ignored.map((el) => el.style.getPropertyPriority("display"));
  for (const el of ignored) el.style.setProperty("display", "none", "important");
  try {
    const rect = element.getBoundingClientRect();
    const markerRules = [];
    const clone = cloneWithStyle(element, null, markerRules);
    // Marginen til elementet hører til siden rundt, ikke til bildet.
    clone.style.margin = "0";

    // Diagramcanvasene kommer ikke med i SVG-bildet og tegnes oppå, på
    // plassen de har her.
    const canvases = [];
    for (const source of element.querySelectorAll("canvas")) {
      if (source.closest("[hidden]")) continue;
      const r = source.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      canvases.push({ source, x: r.left - rect.left, y: r.top - rect.top, w: r.width, h: r.height });
    }
    return { rect, clone, markerRules, canvases };
  } finally {
    ignored.forEach((el, i) => el.style.setProperty("display", saved[i], priority[i]));
  }
}

// Egenskaper som er lik både standardverdien for taggen og forelderens
// verdi, kan droppes: arves den, får klonen den fra forelderen, og arves den
// ikke, får den standardverdien. Begge deler gir samme resultat, og bildet
// blir mange ganger mindre enn med full kopi av hvert element.
function cloneWithStyle(source, parentStyle, markerRules) {
  if (source instanceof SVGElement) return cloneSvg(source, true);
  const style = getComputedStyle(source);
  // Canvasene tegnes oppå til slutt. I klonen holder de bare plassen.
  const clone = source instanceof HTMLCanvasElement
    ? document.createElementNS(XHTML_NS, "div")
    : document.createElementNS(XHTML_NS, source.localName);
  const defaults = source instanceof HTMLCanvasElement ? defaultStyle("div") : defaultStyle(source.localName);

  const loseWidth = sizedByContent(source, style, parentStyle);
  for (const prop of style) {
    if (prop.startsWith("--")) continue;
    if (loseWidth && (prop === "width" || prop === "inline-size")) continue;
    const value = style.getPropertyValue(prop);
    if (parentStyle && value === defaults[prop] && value === parentStyle.getPropertyValue(prop)) continue;
    clone.style.setProperty(prop, value);
  }
  // Et bilde står stille, så overganger og animasjoner skal ikke tegne en
  // mellomtilstand.
  clone.style.setProperty("transition", "none");
  clone.style.setProperty("animation", "none");

  copyFormState(source, clone);
  if (style.display.includes("list-item")) addMarkerRule(source, clone, markerRules);

  const before = pseudoElement(source, "::before");
  if (before) clone.appendChild(before);
  for (const child of source.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      clone.appendChild(document.createTextNode(child.data));
    } else if (child.nodeType === Node.ELEMENT_NODE && included(child)) {
      clone.appendChild(cloneWithStyle(child, style, markerRules));
    }
  }
  const after = pseudoElement(source, "::after");
  if (after) clone.appendChild(after);
  return clone;
}

// Diagrammene er SVG. De klones i SVG-navnerommet med alle attributter,
// og med de egenskapene som styrer hvordan de tegnes, løst fra CSS. Fargene
// står som var(--color-chart-N) i stilarket, som ikke følger med i bildet.
const SVG_PROPS = [
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray",
  "stroke-linecap", "stroke-linejoin", "opacity", "color", "font-family", "font-size",
  "font-weight", "font-variant-numeric", "text-anchor", "dominant-baseline", "visibility",
];

function cloneSvg(source, isRoot) {
  const style = getComputedStyle(source);
  const clone = document.createElementNS(SVG_NS, source.localName);
  for (const { name, value } of source.attributes) {
    if (name === "class" || name === "id" || name === "style" || name === "tabindex" || name.startsWith("aria-") || name === "role") continue;
    clone.setAttribute(name, value);
  }
  for (const prop of SVG_PROPS) clone.style.setProperty(prop, style.getPropertyValue(prop));
  if (isRoot) {
    // Størrelsen på selve <svg> kommer fra CSS-en rundt.
    for (const prop of ["display", "width", "height", "overflow", "vertical-align"]) {
      clone.style.setProperty(prop, style.getPropertyValue(prop));
    }
  }
  for (const child of source.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      clone.appendChild(document.createTextNode(child.data));
    } else if (child instanceof SVGElement && style.display !== "none") {
      if (getComputedStyle(child).display === "none" || child.hasAttribute("data-export-ignore")) continue;
      clone.appendChild(cloneSvg(child, false));
    }
  }
  return clone;
}

// Tekst kan bli en brøkdel bredere i SVG-bildet enn på siden. Et
// flex-element som er så bredt som teksten sin, brekker da over to linjer
// hvis bredden låses, så det får finne bredden selv. Skjemafelt beholder
// bredden, den kommer ikke fra teksten, og det gjør heller ikke et tomt
// element som fargerutene i varmekartets forklaring.
const FORM_TAGS = new Set(["input", "select", "textarea", "button"]);
function sizedByContent(source, style, parentStyle) {
  if (!parentStyle || FORM_TAGS.has(source.localName)) return false;
  if (!parentStyle.display.includes("flex")) return false;
  if (!source.textContent.trim()) return false;
  return style.flexGrow === "0" && style.flexBasis === "auto";
}

// Turnotatene i «Sjekk forslag» og andre private deler er merket
// data-export-ignore og skal aldri med i bildet.
function included(el) {
  if (el.hasAttribute("data-export-ignore") || el.hidden) return false;
  if (el.localName === "script" || el.localName === "template") return false;
  return getComputedStyle(el).display !== "none";
}

function copyFormState(source, clone) {
  if (source instanceof HTMLInputElement) {
    if (source.type === "checkbox" || source.type === "radio") {
      if (source.checked) clone.setAttribute("checked", "");
    } else {
      clone.setAttribute("value", source.value);
    }
  } else if (source instanceof HTMLOptionElement) {
    if (source.selected) clone.setAttribute("selected", "");
  } else if (source instanceof HTMLTextAreaElement) {
    clone.textContent = source.value;
  }
  for (const name of ["type", "start", "reversed", "value", "colspan", "rowspan"]) {
    if (source.hasAttribute(name) && !clone.hasAttribute(name)) {
      clone.setAttribute(name, source.getAttribute(name));
    }
  }
}

// ::before og ::after finnes ikke i DOM-en, så de blir egne span-er med
// stilen og teksten de har på siden. Bare tekstinnhold støttes, og det er
// alt CSS-en bruker.
function pseudoElement(source, pseudo) {
  const style = getComputedStyle(source, pseudo);
  const text = contentText(style.content);
  if (text === null) return null;
  const span = document.createElementNS(XHTML_NS, "span");
  for (const prop of style) {
    if (prop.startsWith("--") || prop === "content") continue;
    span.style.setProperty(prop, style.getPropertyValue(prop));
  }
  span.textContent = text;
  return span;
}

function contentText(content) {
  if (!content || content === "none" || content === "normal") return null;
  const match = content.match(/^"((?:[^"\\]|\\.)*)"$/);
  return match ? match[1].replace(/\\(.)/g, "$1") : null;
}

// Listenummeret har egen farge via ::marker, som ikke kan settes inline.
// Det blir en regel i en <style> i bildet, knyttet til klonen med et
// data-attributt.
function addMarkerRule(source, clone, markerRules) {
  const marker = getComputedStyle(source, "::marker");
  const id = String(markerRules.length);
  clone.setAttribute("data-export-marker", id);
  markerRules.push(
    `[data-export-marker="${id}"]::marker { color: ${marker.color}; font: ${marker.font}; font-variant-numeric: ${marker.fontVariantNumeric}; }`,
  );
}

// Standardverdiene per tagg leses fra et tomt dokument i en usynlig iframe,
// der bare nettleserens egen stil gjelder, slik som i SVG-bildet. Dokumentet
// må ha doctype: en tom iframe står i quirks mode, der blant annet input har
// en annen box-sizing enn i bildet, og da blir feltene for brede.
const defaultsByTag = new Map();
let sandbox = null;
let sandboxFrame = null;

function loadSandbox() {
  sandbox ??= new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    Object.assign(frame.style, {
      position: "fixed", left: "-10000px", top: "0", width: "100px", height: "100px",
      visibility: "hidden", border: "0",
    });
    frame.addEventListener("load", () => resolve(frame), { once: true });
    frame.addEventListener("error", () => reject(new Error("section-image-blank.html lot seg ikke laste")), { once: true });
    frame.src = new URL("./section-image-blank.html", import.meta.url).href;
    document.body.appendChild(frame);
  });
  return sandbox;
}

function defaultStyle(tag) {
  let defaults = defaultsByTag.get(tag);
  if (defaults) return defaults;
  // loadSandbox() er ferdig før snapshot() kjører, så iframen finnes her.
  const frame = sandboxFrame;
  const doc = frame.contentDocument;
  const el = doc.createElement(tag);
  doc.body.appendChild(el);
  const style = frame.contentWindow.getComputedStyle(el);
  defaults = {};
  for (const prop of style) defaults[prop] = style.getPropertyValue(prop);
  el.remove();
  defaultsByTag.set(tag, defaults);
  return defaults;
}
