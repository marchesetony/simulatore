import type { StructuredBillExtraction } from "../ingestion/structured-bill";
import type { MarketArchiveRecord } from "./types";
import type { ElectricityMonthlyPunRecord } from "../energy/market-data";
import { authorizedPunIndex } from "./pun-index-source";

export type BillPunStructure = "MONO" | "F1_F2_F3" | "F1_F23" | "HOURLY";
export type BillSpreadBand = "F0" | "F1" | "F2" | "F3" | "F23";

export interface BillSpreadLine {
  readonly band: BillSpreadBand;
  /** Energy price applied on the bill, in EUR/kWh (null when the bill prints the spread itself). */
  readonly billPrice: number | null;
  /** Official GME PUN of the same months and band, in EUR/kWh. */
  readonly officialPun: number | null;
  readonly spread: number;
  /** The bill row the spread was read from (e.g. "Contributo sui consumi"). */
  readonly label?: string;
  /** The sale-of-energy rows that add up to the applied price (e.g. Prezzo Netto + Contributo sui consumi). */
  readonly components?: readonly { readonly label: string; readonly price: number }[];
}

/** The spread the current supplier applies, never printed on the bill: applied energy price minus the official PUN. */
export interface BillCurrentSpread {
  readonly status: "CALCULATED" | "PUN_MISSING" | "PUN_NOT_PUBLISHED" | "PUN_EXPIRED" | "PRICE_MISSING";
  /** For PUN_NOT_PUBLISHED: the date by which GME publishes the official value. */
  readonly publishedBy?: string;
  readonly structure: BillPunStructure;
  readonly months: readonly string[];
  readonly lines: readonly BillSpreadLine[];
  /** Consumption-weighted spread over the bands, EUR/kWh. */
  readonly spread: number | null;
  /** Official GME PUN of the billed months for the bill's structure (EUR/kWh), weighted on the bill's consumption. */
  readonly referencePun?: number | null;
  /** The official PUN of each band (GME), as the bill's structure lists them. */
  readonly referenceBands?: readonly { readonly band: BillSpreadBand; readonly pun: number }[];
  /** BILL: the sale-of-energy table prints the spread; CALCULATED: applied price minus official PUN. */
  readonly source?: "BILL" | "CALCULATED";
  /** Official GME monthly (monorario) PUN of the billed months, EUR/kWh: shown apart from the band values, never derived from them. */
  readonly referenceMonthly?: number | null;
  /** The approved archive records the official PUN comes from, one per billed month. */
  readonly referenceSources?: readonly OfficialPunSource[];
  /** The PUN the seller prints on the bill, EUR/kWh: for comparison only, never used in place of the GME value (Tony 20/11/2026). */
  readonly declaredPun?: readonly DeclaredPun[];
}

export interface OfficialPunSource {
  readonly month: string;
  readonly recordId: string | null;
  readonly version: string | null;
  readonly authority: string | null;
  readonly sourceId: string | null;
  readonly name: string | null;
  readonly url: string | null;
  readonly status: "APPROVED";
}
export interface DeclaredPun { readonly band: BillSpreadBand; readonly pun: number; readonly label: string }

type MarketRates = { readonly f1: number | null; readonly f2: number | null; readonly f3: number | null; readonly monthly: number | null };

const NOT_ENERGY = /rete|trasport|distribu|oneri|arim|asos|\buc\d|dispacciament|perdit|sbilanc|capacit|accis|impost|\biva\b|misura|potenza|\bkw\b(?!h)|quota fissa|pcv|commercializ|contribut|spesa per|totale|quota per consumi|quadro sintetico/i;
const PER_KWH = /(€|eur[o]?)\s*\/\s*kwh|\/\s*kwh/i;

function decimal(value: string | null | undefined): number | null {
  if (!value) return null;
  const plain = value.replace(/[^\d,.-]/g, "");
  if (!plain) return null;
  const parsed = Number(plain.includes(",") ? plain.replace(/\./g, "").replace(",", ".") : plain);
  return Number.isFinite(parsed) ? parsed : null;
}
// Bills print energy prices in EUR/kWh; a value above 1 is EUR/MWh.
function perKwh(value: number | null): number | null { return value === null ? null : value > 1 ? value / 1000 : value; }

function bandOf(text: string): BillSpreadBand | null {
  if (/\bF23\b|F2\s*[-+/]\s*F3/i.test(text)) return "F23";
  if (/\bF1\b/i.test(text)) return "F1";
  if (/\bF2\b/i.test(text)) return "F2";
  if (/\bF3\b/i.test(text)) return "F3";
  if (/monorari|fascia unica|\bF0\b/i.test(text)) return "F0";
  return null;
}

// The seller's markup on the index: HERA and others print it as "Contributo sui consumi" (Tony, 26/10).
const CONTRIBUTION_LINE = /contributo (sui|ai) consumi/i;
const SPREAD_LINE = /contributo (sui|ai) consumi|spread|maggiorazion|corrispettivo (di |per la )?(vendita|commerciale) variabile|componente commerciale variabile|\balfa\b|\bα\b/i;
const PUN_LINE_CODES = new Set(["PUN_SINGLE", "PUN_F1", "PUN_F2", "PUN_F3", "ENERGY_INDEX"]);
function lineText(line: StructuredBillExtraction["economicChargeLines"][number]): string { return `${line.description} ${line.rawDescription ?? ""}`; }
// Formula tables print the unit once in the header ("prezzo unitario €/kWh"): a row with no unit and a price below 1 is per kWh.
function perKwhLine(line: StructuredBillExtraction["economicChargeLines"][number]): boolean {
  if (PER_KWH.test(`${line.unit} ${line.rawUnit ?? ""} ${line.unitPrice}`)) return true;
  const price = decimal(line.unitPrice);
  return !`${line.unit ?? ""}${line.rawUnit ?? ""}`.trim() && price !== null && price > 0 && price < 1;
}
// The energy price rows: the spread is measured on them alone, without contributions or other seller charges.
const SELLER_KWH = /prezzo nett|prezzo (dell')?energia/i;
const HOURLY = /orari[oa]\b(?!.*(unico|fasc))|pun orario|prezzo orario|su base oraria|per ogni ora/i;
/** The index is applied hour by hour (PUN Index GME orario): consumption is still read in F1, F2, F3. */
export function hourlyIndex(extraction: StructuredBillExtraction): boolean {
  const facts = ["PRICE_TIME_STRUCTURE_RAW", "PRICE_MECHANISM_RAW", "PRICE_FORMULA_RAW", "INDEX_NAME"].map((code) => extraction.extendedFacts.find((item) => item.code === code && item.status === "FOUND")?.value ?? "").join(" ");
  return HOURLY.test(facts) && !/monorari|fascia unica|\bF23\b|biorari/i.test(facts);
}
/** How the bill applies the index over time: one monthly PUN, PUN per band, or hour by hour; null when the bill does not say. */
export function billIndexStructure(extraction: StructuredBillExtraction): "MONO" | "BANDS" | "HOURLY" | null {
  if (hourlyIndex(extraction)) return "HOURLY";
  const stated = extraction.extendedFacts.find((item) => item.code === "PRICE_TIME_STRUCTURE_RAW" && item.status === "FOUND")?.value ?? "";
  if (/monorari|fascia unica|prezzo unico/i.test(String(stated))) return "MONO";
  if (/fasc|biorari|\bF1\b|\bF23\b/i.test(String(stated))) return "BANDS";
  const prices = billEnergyPrices(extraction);
  if (prices.F2 !== undefined || prices.F3 !== undefined || prices.F23 !== undefined) return "BANDS";
  return prices.F0 !== undefined ? "MONO" : null;
}
function isSpreadLine(line: StructuredBillExtraction["economicChargeLines"][number]): boolean { return (line.code === "SPREAD" || line.code === "ENERGY_SPREAD" || SPREAD_LINE.test(lineText(line))) && perKwhLine(line) && !/dispacciament|perdit|capacit/i.test(lineText(line)); }

/** The spread when the sale-of-energy table prints it as its own row (index and markup billed apart). */
export function printedSpread(extraction: StructuredBillExtraction): Partial<Record<BillSpreadBand, { readonly spread: number; readonly quantity: number }>> {
  const result: Partial<Record<BillSpreadBand, { spread: number; quantity: number }>> = {};
  for (const line of extraction.economicChargeLines.filter(isSpreadLine)) {
    const spread = perKwh(decimal(line.unitPrice));
    if (spread === null) continue;
    const band = bandOf(lineText(line)) ?? "F0";
    const quantity = decimal(line.quantity) ?? 0;
    const current = result[band];
    result[band] = current ? { spread: current.quantity + quantity > 0 ? (current.spread * current.quantity + spread * quantity) / (current.quantity + quantity) : spread, quantity: current.quantity + quantity } : { spread, quantity };
  }
  return result;
}

/** The energy price per band the bill applies: stated prices first, then the unit price of the energy lines. */
export function billEnergyPrices(extraction: StructuredBillExtraction): Partial<Record<BillSpreadBand, number>> {
  return billEnergyPriceDetail(extraction).prices;
}
type PriceComponents = Partial<Record<BillSpreadBand, { label: string; price: number }[]>>;
export function billEnergyPriceDetail(extraction: StructuredBillExtraction): { readonly prices: Partial<Record<BillSpreadBand, number>>; readonly components: PriceComponents } {
  // The formula table read from the PDF text layer is the bill itself: it wins over the AI reading.
  const documentRows = (extraction.documentPriceRows ?? []).map((row) => ({ code: "ENERGY_INDEX", description: row.label, quantity: "", unit: "€/kWh", unitPrice: row.unitPrice, amount: "", periodRaw: row.period ?? "", status: "FOUND" }) as StructuredBillExtraction["economicChargeLines"][number]);
  const fromDocument = linePrices(documentRows);
  if (Object.keys(fromDocument.prices).length) return fromDocument;
  const prices: Partial<Record<BillSpreadBand, number>> = {};
  const fact = (code: string) => perKwh(decimal(extraction.extendedFacts.find((item) => item.code === code && item.status === "FOUND")?.value));
  ([["F1", "PRICE_F1"], ["F2", "PRICE_F2"], ["F3", "PRICE_F3"], ["F23", "PRICE_F23"], ["F0", "MONORARIO_PRICE"]] as const).forEach(([band, code]) => { const value = fact(code); if (value !== null && value > 0) prices[band] = value; });
  // An F23 price next to separate F2/F3 prices, or on an hourly index, contradicts the bill: the F23 reading is dropped.
  if (prices.F23 !== undefined && (prices.F2 !== undefined || prices.F3 !== undefined || hourlyIndex(extraction))) delete prices.F23;
  if (Object.keys(prices).length) return { prices, components: {} };
  return linePrices(extraction.economicChargeLines);
}
function linePrices(source: StructuredBillExtraction["economicChargeLines"]): { readonly prices: Partial<Record<BillSpreadBand, number>>; readonly components: PriceComponents } {
  const prices: Partial<Record<BillSpreadBand, number>> = {};
  const components: PriceComponents = {};
  const lines = source.filter((line) => {
    const text = `${line.description} ${line.rawDescription ?? ""}`;
    return perKwhLine(line) && !NOT_ENERGY.test(text) && (PUN_LINE_CODES.has(line.code) || isSpreadLine(line) || SELLER_KWH.test(text) || /energia|materia|prezzo|pun|componente|quota (variabile|energia)|F[0-3]/i.test(text));
  });
  const sums = new Map<BillSpreadBand, { amount: number; quantity: number; price: number | null; unitSum: number; quantities: Set<number> }>();
  for (const line of lines) {
    const band = bandOf(`${line.description} ${line.rawDescription ?? ""}`) ?? "F0";
    const price = perKwh(decimal(line.unitPrice));
    const quantity = decimal(line.quantity) ?? 0;
    const amount = decimal(line.amount) ?? (price !== null ? price * quantity : 0);
    const current = sums.get(band) ?? { amount: 0, quantity: 0, price: null, unitSum: 0, quantities: new Set<number>() };
    // Index and markup rows bill the same kWh: those kWh count once.
    const repeated = current.quantities.has(quantity);
    current.quantities.add(quantity);
    sums.set(band, { amount: current.amount + amount, quantity: current.quantity + (repeated ? 0 : quantity), price: current.price ?? price, unitSum: current.unitSum + (price ?? 0), quantities: current.quantities });
    if (price !== null) (components[band] ??= []).push({ label: line.description || line.rawDescription || line.code, price });
  }
  // Several lines of one band (PUN and its markup printed apart) add up to the price applied to each kWh;
  // a formula table prints only unit prices, which then add up directly.
  sums.forEach((value, band) => { const price = value.quantity > 0 && value.amount > 0 ? value.amount / value.quantity : value.unitSum > 0 ? value.unitSum : value.price; if (price !== null && price > 0) prices[band] = price; });
  return { prices, components };
}

function officialRecord(records: readonly MarketArchiveRecord[], month: string, isOfficial: (record: MarketArchiveRecord) => boolean): MarketArchiveRecord | null {
  return records.filter((record) => record.status === "APPROVED" && record.vector === "EE" && record.index === "PUN" && record.month === month && isOfficial(record)).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] ?? null;
}
function ratesFor(records: readonly MarketArchiveRecord[], month: string, isOfficial: (record: MarketArchiveRecord) => boolean): MarketRates | null {
  const candidate = officialRecord(records, month, isOfficial);
  if (!candidate || candidate.record.vector !== "EE") return null;
  const market = candidate.record;
  const rate = (value: { readonly value: number } | undefined) => value && Number.isFinite(value.value) ? value.value / 1000 : null;
  // Tony 17/12/2026: the monthly PUN Index only from an authorised source (none today: «Fonte non configurata»).
  return { f1: rate(market.f1), f2: rate(market.f2), f3: rate(market.f3), monthly: rate(authorizedPunIndex(market as ElectricityMonthlyPunRecord) ?? undefined) };
}
function average(values: readonly (number | null)[]): number | null { const known = values.filter((value): value is number => value !== null); return known.length === values.length && known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null; }
function weighted(pairs: readonly (readonly [number | null, number])[]): number | null {
  if (pairs.some(([value]) => value === null)) return null;
  const weight = pairs.reduce((sum, [, w]) => sum + w, 0);
  return weight > 0 ? pairs.reduce((sum, [value, w]) => sum + (value as number) * w, 0) / weight : average(pairs.map(([value]) => value));
}

/** GME publishes the official PUN of a month by the 10th of the next one; the archive keeps about five closed months. */
export const PUN_PUBLICATION_DAY = 10;
export const PUN_ARCHIVE_MONTHS = 5;
function addMonths(month: string, count: number): string { const [year, number] = month.split("-").map(Number); return new Date(Date.UTC(year, number - 1 + count, 1)).toISOString().slice(0, 7); }
function missingReason(month: string, asOf: string): Pick<BillCurrentSpread, "status" | "publishedBy"> {
  const publishedBy = `${addMonths(month, 1)}-${String(PUN_PUBLICATION_DAY).padStart(2, "0")}`;
  if (asOf < publishedBy) return { status: "PUN_NOT_PUBLISHED", publishedBy };
  if (month < addMonths(asOf.slice(0, 7), -PUN_ARCHIVE_MONTHS)) return { status: "PUN_EXPIRED" };
  return { status: "PUN_MISSING" };
}

// Tony (20/11/2026, ELIOS settembre 2026): the bill's own time structure decides how the official PUN is shown. An unbanded
// markup row ("SPREAD 0,012 €/kWh") does not make an offer "a fasce" monorario: the stated structure and the band prices or
// band PUN printed on the bill decide; only a bill that states or prints nothing by band stays monorario.
function structureFor(extraction: StructuredBillExtraction, bands: readonly BillSpreadBand[]): BillPunStructure {
  if (bands.includes("F23")) return "F1_F23";
  if (bands.some((band) => band === "F2" || band === "F3")) return "F1_F2_F3";
  const stated = billIndexStructure(extraction);
  if (stated === "HOURLY") return "HOURLY";
  if (stated !== "BANDS") return "MONO";
  const prices = billEnergyPrices(extraction);
  const text = String(extraction.extendedFacts.find((item) => item.code === "PRICE_TIME_STRUCTURE_RAW" && item.status === "FOUND")?.value ?? "");
  return /\bF23\b|biorari/i.test(text) || (prices.F23 !== undefined && prices.F2 === undefined && prices.F3 === undefined) ? "F1_F23" : "F1_F2_F3";
}

const DECLARED_PUN_CODES: Readonly<Record<string, BillSpreadBand>> = { PUN_SINGLE: "F0", PUN_F1: "F1", PUN_F2: "F2", PUN_F3: "F3" };
/** The PUN the seller prints (formula table or energy rows), per band, in EUR/kWh: information only, never a calculation input. */
export function billDeclaredPun(extraction: StructuredBillExtraction): readonly DeclaredPun[] {
  const rows = [
    ...(extraction.documentPriceRows ?? []).map((row) => ({ code: "", label: row.label, price: row.unitPrice })),
    ...extraction.economicChargeLines.filter(perKwhLine).map((line) => ({ code: line.code, label: (line.description || line.rawDescription || "").trim(), price: line.unitPrice })),
  ];
  const found = new Map<BillSpreadBand, DeclaredPun>();
  for (const row of rows) {
    if (!(row.code in DECLARED_PUN_CODES) && !/\bpun\b/i.test(row.label)) continue;
    // A row that adds the markup or other charges to the index is not the index itself.
    if (/spread|maggiorazion|\+|dispacciament|perdit|capacit|sbilanc|prezzo energia/i.test(row.label)) continue;
    const pun = perKwh(decimal(row.price));
    if (pun === null || pun <= 0 || pun >= 1) continue;
    const band = bandOf(row.label) ?? DECLARED_PUN_CODES[row.code] ?? "F0";
    if (!found.has(band)) found.set(band, { band, pun, label: row.label || row.code });
  }
  return (["F0", "F1", "F2", "F3", "F23"] as const).flatMap((band) => found.get(band) ?? []);
}

export function estimateBillSpread(extraction: StructuredBillExtraction | null, months: readonly string[], records: readonly MarketArchiveRecord[], isOfficial: (record: MarketArchiveRecord) => boolean, asOf = new Date().toISOString().slice(0, 10)): BillCurrentSpread | null {
  const spread = estimateSpread(extraction, months, records, isOfficial, asOf);
  if (!spread || !extraction) return spread;
  const candidates = months.map((month) => officialRecord(records, month, isOfficial));
  const official = candidates.every((record) => record !== null) ? candidates as MarketArchiveRecord[] : null;
  const monthly = official ? average(official.map((record) => { const value = record.record.vector === "EE" ? authorizedPunIndex(record.record as ElectricityMonthlyPunRecord) : null; return value ? value.value / 1000 : null; })) : null;
  const sources: OfficialPunSource[] = official ? official.map((record) => ({ month: record.month, recordId: record.record.recordId ?? null, version: record.record.version ?? null, authority: record.record.source?.authority ?? null, sourceId: record.record.source?.sourceId ?? null, name: record.record.source?.name ?? null, url: record.record.source?.url ?? null, status: "APPROVED" })) : [];
  const declared = billDeclaredPun(extraction);
  return { ...spread, referenceMonthly: monthly, referenceSources: sources, ...(declared.length ? { declaredPun: declared } : {}) };
}

function estimateSpread(extraction: StructuredBillExtraction | null, months: readonly string[], records: readonly MarketArchiveRecord[], isOfficial: (record: MarketArchiveRecord) => boolean, asOf: string): BillCurrentSpread | null {
  if (!extraction || extraction.vector.value !== "EE" || months.length === 0) return null;
  const kwh = (field: StructuredBillExtraction["f1Consumption"]) => field.status === "FOUND" && typeof field.value === "number" ? field.value : 0;
  const consumption = { F1: kwh(extraction.f1Consumption), F2: kwh(extraction.f2Consumption), F3: kwh(extraction.f3Consumption) };
  // A printed markup row is the spread only when the index itself is billed on its own row; otherwise
  // (e.g. "Prezzo Netto" + "Contributo sui consumi") the spread is the applied price minus the official PUN.
  const indexRow = extraction.economicChargeLines.some((line) => PUN_LINE_CODES.has(line.code) || /\bpun\b|indice|index/i.test(lineText(line)) || CONTRIBUTION_LINE.test(lineText(line)));
  const structureOf = (bands: readonly BillSpreadBand[]): BillPunStructure => structureFor(extraction, bands);
  // The formula table read from the PDF prints the markup row itself: that row is the spread.
  const markupRows = (extraction.documentPriceRows ?? []).filter((row) => SPREAD_LINE.test(row.label) && !/dispacciament|perdit|capacit|sbilanc|\bpun\b/i.test(row.label));
  if (markupRows.length) {
    const byBand = new Map<BillSpreadBand, { spread: number; label: string }>();
    for (const row of markupRows) {
      const value = decimal(row.unitPrice);
      if (value === null) continue;
      const band = bandOf(row.label) ?? "F0";
      const current = byBand.get(band);
      byBand.set(band, { spread: (current?.spread ?? 0) + perKwh(value)!, label: current ? `${current.label} + ${row.label}` : row.label });
    }
    const bands = [...byBand.keys()];
    if (bands.length) {
      const structure = structureOf(bands);
      const reference = punReference(months, records, isOfficial, consumption, structure);
      const lines = bands.map((band) => ({ band, billPrice: null, officialPun: null, spread: byBand.get(band)!.spread, label: byBand.get(band)!.label }));
      return { status: "CALCULATED", source: "BILL", structure, months, lines, ...reference, spread: weighted(lines.map((line) => [line.spread, line.band === "F0" ? 1 : line.band === "F23" ? consumption.F2 + consumption.F3 : consumption[line.band as "F1" | "F2" | "F3"]] as const)) };
    }
  }
  const printed = indexRow ? printedSpread(extraction) : {};
  const printedBands = Object.keys(printed) as BillSpreadBand[];
  if (printedBands.length) {
    const lines = printedBands.map((band) => ({ band, billPrice: null, officialPun: null, spread: printed[band]!.spread }));
    const structure = structureOf(printedBands);
    return { status: "CALCULATED", source: "BILL", structure, months, lines, ...punReference(months, records, isOfficial, consumption, structure), spread: weighted(printedBands.map((band) => [printed[band]!.spread, printed[band]!.quantity] as const)) };
  }
  const { prices, components } = billEnergyPriceDetail(extraction);
  const structure: BillPunStructure = prices.F23 !== undefined ? "F1_F23" : prices.F1 !== undefined && (prices.F2 !== undefined || prices.F3 !== undefined) ? "F1_F2_F3" : hourlyIndex(extraction) ? "HOURLY" : "MONO";
  const monthly = months.map((month) => ratesFor(records, month, isOfficial));
  const empty = { structure, months, lines: [], spread: null };
  const absent = months.find((_, index) => monthly[index] === null);
  if (absent) return { ...missingReason(absent, asOf), ...empty };
  const rates = monthly as MarketRates[];
  const pun = {
    F1: average(rates.map((rate) => rate.f1)), F2: average(rates.map((rate) => rate.f2)), F3: average(rates.map((rate) => rate.f3)),
    // GME does not publish F23: the F2 and F3 values weighted by the bill's own consumption.
    F23: average(rates.map((rate) => weighted([[rate.f2, consumption.F2], [rate.f3, consumption.F3]]))),
    // Tony 17/12/2026: the single-rate PUN is the monthly PUN Index only (no average of the bands in its place); an hourly index
    // is never approximated by the bands either: without an authorised source the spread is not determinable.
    F0: average(rates.map((rate) => rate.monthly)),
  };
  const referencePun = structure === "MONO" || structure === "HOURLY" ? pun.F0 : weighted([[pun.F1, consumption.F1], [pun.F2, consumption.F2], [pun.F3, consumption.F3]]) ?? pun.F0;
  const referenceBands = (structure === "F1_F23" ? (["F1", "F23"] as const) : (["F1", "F2", "F3"] as const)).flatMap((band) => pun[band] === null ? [] : [{ band, pun: pun[band] as number }]);
  const bands: readonly BillSpreadBand[] = structure === "F1_F23" ? ["F1", "F23"] : structure === "F1_F2_F3" ? (["F1", "F2", "F3"] as const).filter((band) => prices[band] !== undefined) : ["F0"];
  const lines: BillSpreadLine[] = [];
  for (const band of bands) {
    const billPrice = prices[band];
    const officialPun = pun[band];
    if (billPrice === undefined || officialPun === null) continue;
    const parts = components[band];
    lines.push({ band, billPrice, officialPun, spread: billPrice - officialPun, ...(parts && parts.length > 1 ? { components: parts } : {}) });
  }
  if (!lines.length) return { status: officialPunMissing(bands, pun) ? "PUN_MISSING" : "PRICE_MISSING", ...empty, referencePun, referenceBands };
  // The Box dell'offerta can print the index as the energy price and the spread on its own row ("Energia Attiva: F1
  // 0,206350 €/kWh; Spread: 0,020000 €/kWh"): price minus PUN is then zero and the printed spread is the one (Tony, 28/10).
  const printedMarkup = lines.every((line) => Math.abs(line.spread) < 0.0005) ? statedSpread(extraction) : null;
  if (printedMarkup !== null) return { status: "CALCULATED", source: "BILL", structure, months, lines: lines.map((line) => ({ band: line.band, billPrice: null, officialPun: null, spread: printedMarkup, label: "Spread" })), referencePun, referenceBands, spread: printedMarkup };
  const weightOf = (band: BillSpreadBand) => band === "F23" ? consumption.F2 + consumption.F3 : band === "F0" ? consumption.F1 + consumption.F2 + consumption.F3 : consumption[band];
  // Tony (1/11, "come può essere lo spreed negativo? errore? non può esistere senza importo"): a bill price below the official
  // PUN is not the energy price of the offer (another per-kWh row was read, or no energy amount at all): no spread is shown.
  const derived = weighted(lines.map((line) => [line.spread, weightOf(line.band)] as const));
  if (derived === null || derived < -0.005 || lines.some((line) => line.spread < -0.005)) return { status: "PRICE_MISSING", ...empty, referencePun, referenceBands };
  return { status: "CALCULATED", source: "CALCULATED", structure, months, lines, referencePun, referenceBands, spread: weighted(lines.map((line) => [line.spread, weightOf(line.band)] as const)) };
}
/** The spread the bill states on its own row or fact, in €/kWh. */
function statedSpread(extraction: StructuredBillExtraction): number | null {
  const fact = extraction.extendedFacts.find((item) => item.status === "FOUND" && /^(ENERGY_)?SPREAD$/.test(item.code));
  const line = extraction.economicChargeLines.find((item) => /^(ENERGY_)?SPREAD$/.test(item.code) || (/^\s*spread\b/i.test(lineText(item)) && !/dispacciament|perdit|capacit|sbilanc/i.test(lineText(item))));
  const value = perKwh(decimal(fact?.value ?? null) ?? decimal(line?.unitPrice ?? null) ?? (line && numberLike(line.amount) && (decimal(line.amount) ?? 1) < 1 ? decimal(line.amount) : null));
  return value !== null && value > 0 && value < 0.5 ? value : null;
}
const numberLike = (value: string | null | undefined): boolean => Boolean(value && /\d/.test(value));
/** The official PUN of the billed months for the bill's structure, when the archive has every month. */
function punReference(months: readonly string[], records: readonly MarketArchiveRecord[], isOfficial: (record: MarketArchiveRecord) => boolean, consumption: { readonly F1: number; readonly F2: number; readonly F3: number }, structure: BillPunStructure): Pick<BillCurrentSpread, "referencePun" | "referenceBands"> {
  const monthly = months.map((month) => ratesFor(records, month, isOfficial));
  if (monthly.some((rate) => rate === null)) return {};
  const rates = monthly as MarketRates[];
  const band = (pick: (rate: MarketRates) => number | null) => average(rates.map(pick));
  const pun = { F1: band((rate) => rate.f1), F2: band((rate) => rate.f2), F3: band((rate) => rate.f3), F23: band((rate) => weighted([[rate.f2, consumption.F2], [rate.f3, consumption.F3]])) };
  const profiled = band((rate) => weighted([[rate.f1, consumption.F1], [rate.f2, consumption.F2], [rate.f3, consumption.F3]]));
  // Tony 17/12/2026: a single-rate or hourly bill refers to the PUN Index, never replaced by the bands; banded bills keep the bands.
  const referencePun = structure === "MONO" || structure === "HOURLY" ? band((rate) => rate.monthly) : profiled;
  const referenceBands = (structure === "F1_F23" ? (["F1", "F23"] as const) : (["F1", "F2", "F3"] as const)).flatMap((item) => pun[item] === null ? [] : [{ band: item as BillSpreadBand, pun: pun[item] as number }]);
  return { referencePun, referenceBands };
}
function officialPunMissing(bands: readonly BillSpreadBand[], pun: Record<BillSpreadBand, number | null>): boolean { return bands.every((band) => pun[band] === null); }
