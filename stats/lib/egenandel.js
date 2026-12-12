import { filterValid } from "./stats.js";

// Egenandelsreduksjon: hva den har kostet, og hvor ofte du måtte hatt en
// skade for at den skulle lønne seg. Beløpet er summen av prislinjene, så det
// er faktisk betalt. Lønnsomheten bygger på prislisten til Bildeleringen.
//
// Linjen heter «Egenandelsreduksjon» i price.lines og «Redusert egenandel»
// som produkt på fakturaen. Vi matcher på ordet egenandel, så et nytt navn
// på linjen ikke gir 0 kr uten at noen merker det.

const YEAR_MS = 365.25 * 24 * 3600000;

export const DEDUCTIBLE = {
  without: 15000,
  withPassengerCar: 2500,
  withVan: 5000,
  pricePerHour: 10,
};

// Mest du kan spare på én skade med personbil.
export const SAVING_PER_DAMAGE = DEDUCTIBLE.without - DEDUCTIBLE.withPassengerCar;

export function isDeductibleLine(line) {
  return /egenandel/i.test(line?.description ?? "");
}

export function deductiblePaid(reservation) {
  return (reservation.price?.lines ?? [])
    .filter(isDeductibleLine)
    .reduce((sum, l) => sum + (l.total ?? 0), 0);
}

/**
 * Hva egenandelsreduksjonen har kostet. Null når ingen turer har den.
 * perYear og yearsPerDamage er null før det har gått ett år siden første
 * tur med reduksjonen, for da er snittet en gjetning.
 */
export function deductibleStats(reservations, now = new Date()) {
  const valid = filterValid(reservations).filter((r) => new Date(r.start) <= now);
  const withWaiver = valid.filter((r) => deductiblePaid(r) > 0);
  if (withWaiver.length === 0) return null;

  const paid = withWaiver.reduce((sum, r) => sum + deductiblePaid(r), 0);
  const total = valid.reduce((sum, r) => sum + r.price.total, 0);

  const byYearMap = new Map();
  for (const r of withWaiver) {
    const year = new Date(r.start).getFullYear();
    byYearMap.set(year, (byYearMap.get(year) ?? 0) + deductiblePaid(r));
  }
  const byYear = [...byYearMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, sum]) => ({ year, paid: sum }));

  const since = withWaiver.reduce((first, r) =>
    new Date(r.start) < new Date(first) ? r.start : first, withWaiver[0].start);
  const years = (now - new Date(since)) / YEAR_MS;
  const perYear = years >= 1 ? paid / years : null;

  return {
    paid,
    shareOfTotal: total > 0 ? paid / total : 0,
    trips: withWaiver.length,
    totalTrips: valid.length,
    averagePerTrip: paid / withWaiver.length,
    damagedTrips: withWaiver.filter((r) => r.carWasDamaged === true).length,
    perYear,
    yearsPerDamage: perYear ? SAVING_PER_DAMAGE / perYear : null,
    since,
    byYear,
  };
}

const PRICE_SOURCE = "bildeleringenPriser";

export const DEDUCTIBLE_METHOD = {
  intro: "Det du har betalt, er summen av linjen for egenandelsreduksjon på hver tur. " +
    "Lønnsomheten sammenligner det med hva reduksjonen sparer deg ved én skade.",
  factors: [
    { label: "Egenandel uten reduksjon", value: DEDUCTIBLE.without, unit: "kr", note: "Opptil. En mindre skade kan koste mindre.", source: PRICE_SOURCE },
    { label: "Egenandel med reduksjon, personbil", value: DEDUCTIBLE.withPassengerCar, unit: "kr", source: PRICE_SOURCE },
    { label: "Egenandel med reduksjon, varebil", value: DEDUCTIBLE.withVan, unit: "kr", source: PRICE_SOURCE },
    { label: "Pris for reduksjonen", value: DEDUCTIBLE.pricePerHour, unit: "kr/time", source: PRICE_SOURCE },
    { label: "Spart ved én skade, personbil", value: SAVING_PER_DAMAGE, unit: "kr", note: "Lønnsomheten regnes med personbil. På varebil sparer du 10 000 kr." },
  ],
  notes: [
    "Snitt per år er det du har betalt delt på tiden siden første tur med reduksjonen.",
    "Turer med meldt skade er turer der Dele har registrert at bilen ble skadet. Det sier ikke hvem som skadet den.",
    "Er du uaktsom, kan du bli ansvarlig for hele skaden selv med reduksjonen.",
    "Andre bilkollektiv i Dele kan ha andre beløp.",
  ],
  sources: {
    [PRICE_SOURCE]: {
      name: "Bildeleringen: Priser, egenandel ved skade",
      url: "https://www.bildeleringen.no/priser",
      date: "2026-01",
      dateLabel: "gjelder fra",
    },
  },
};
