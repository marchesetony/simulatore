import type { OfferExcise } from "./offer-excise.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { invoiceReconciliation } from "./bill-reconciliation.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { amountToken } from "../foundation/amount-token.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { commercialDiscountAmount, type CommercialDiscountPolicy } from "../company/discount.ts";
import type { BillEconomicAnalysis, BillEconomicComponent } from "../foundation/bill-economic-analysis";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { billComponentLabel, isReactiveEnergy } from "../foundation/bill-economic-analysis.ts";
import type { BillRegulatoryAuditDTO } from "../foundation/bill-regulatory-audit";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { referenceDomainForComponent } from "../foundation/regulatory-domains.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { isSameOffer } from "./same-offer.ts";
export { isSameOffer };

/**
 * Bolletta 2.0 style "scontrino dell'energia" for one offer, side by side with the bill it was simulated on.
 *
 * The seller's part comes from the CTE. Transport and system charges of the simulated column are the official ARERA values
 * of the period computed by the engine on the same consumption, and the bill is checked against them quota by quota: the
 * two columns need not match (Tony, 26/10: "non è detto che la bolletta e la simulazione debbano essere uguali, verifica
 * sempre la CTE e i dati ufficiali ARERA o Terna"). Only when no official value was computed are the bill's carried over.
 * Excise is the bill's; VAT follows the new taxable amount.
 */
export type QuoteReceiptRowKey = "ENERGY" | "NETWORK" | "SYSTEM" | "BONUS" | "TAXES";
export interface QuoteReceiptRow { readonly key: QuoteReceiptRowKey; readonly label: string; readonly current: number | null; readonly offer: number | null; readonly difference?: number | null; readonly details?: readonly QuoteReceiptDetail[] }
export interface QuoteReceipt {
  readonly status: "COMPLETE" | "OFFER_ONLY";
  readonly rows: readonly QuoteReceiptRow[];
  readonly currentTotal: number | null;
  readonly offerTotal: number | null;
  readonly savings: number | null;
  readonly savingsPercent: number | null;
  readonly taxesIncluded: boolean;
  readonly vatRate: number | null;
  readonly vatRateEstimated: boolean;
  /** The VAT rate of the bill; vatRate is the one applied to the new offer. */
  readonly billVatRate?: number | null;
  readonly validUntil: string | null;
  /** The same totals split the way the ARERA "scontrino dell'energia" asks: by consumption, fixed and power quota, then taxes. */
  readonly quotas: readonly QuoteReceiptQuota[];
  /** The bill's transport and system charges checked against the official ARERA values computed on the same consumption. */
  readonly officialCheck?: Readonly<Record<"NETWORK" | "SYSTEM", OfficialCheck>>;
  /** Tony (19/11/2026, "prevalenza dettaglio per componenti, sintetica per totale"): how the bill column was split, and where
   *  the quadro sintetico and the fattura di dettaglio of the same document split the same total differently. */
  readonly summaryDetail?: SummaryDetailComparison;
  /** Bill items left out of the comparison (prior-period adjustments, late-payment interest, deposits, TV licence...). */
  readonly excluded?: readonly { readonly label: string; readonly amount: number }[];
  /** Lines of the bill the analysis could not classify: neither compared nor excluded, named so the reconciliation shows them. */
  readonly unclassified?: readonly { readonly label: string; readonly amount: number }[];
  /** Tony (3/11, Atlante delle voci): charges the CTE does not make determinable (losses, dispatching, capacity). While any
   *  is listed the offer total is not definitive and is shown as such. */
  readonly undetermined?: readonly string[];
  /** Tony (16/11/2026, "costi una tantum"): the CTE's one-off fees in this simulation (first bill of the new supply only), net,
   *  their VAT and the total. Already inside offerTotal; the recurring bill is offerTotal minus total. */
  readonly oneOff?: { readonly net: number; readonly taxes: number; readonly total: number } | null;
  /** Tony (18/12/2026, motore GAS): mandatory charges no official source in the archive makes determinable for this offer, each
   *  with its reason. While any is listed the saving is «Confronto non determinabile». Set for gas only. */
  readonly officialMissing?: readonly string[];
  /** Collaudo economico 23/12/2026 (D8): the bill's excise against the one computed by law for the same supply. A difference is
   *  a competitor anomaly: shown, never used to change the bill's amounts. */
  readonly exciseCheck?: { readonly bill: number | null; readonly computed: number; readonly difference: number | null; readonly source: string };
}
/** NOT_VERIFIABLE (Tony 19/11/2026): the bill's amount is not printed on its own but derived by difference from an aggregate
 *  of the quadro sintetico, so it is never compared with ARERA as if it were billed; the gap per quota is only exposed. */
export interface OfficialCheck { readonly status: "VERIFIED" | "DIFFERENCE" | "NOT_AVAILABLE" | "NOT_VERIFIABLE"; readonly official: number | null; readonly difference: number | null; readonly reason: string | null; readonly aggregateGaps?: readonly AggregateGap[] }
/** A quota of the quadro sintetico whose "rete e oneri" less the oneri differs from the ARERA transport of the same quota. */
export interface AggregateGap { readonly quota: "CONSUMPTION" | "FIXED" | "POWER"; readonly label: string; readonly derived: number; readonly official: number; readonly gap: number }
/** One quota where the quadro sintetico and the fattura di dettaglio split the same money differently. */
export interface SummaryDetailQuotaDifference { readonly quota: "CONSUMPTION" | "FIXED" | "POWER"; readonly label: string; readonly summarySeller: number | null; readonly detailSeller: number; readonly summaryNetworkAndSystem: number | null; readonly detailNetworkAndSystem: number }
export interface SummaryDetailComparison {
  /** DETAIL_PREVAILS: detail lines for vendita, trasporto and oneri whose sum equals the sintetica's; the detail gives the split.
   *  INCOHERENT: detail lines whose sum differs from the sintetica's: no association is assumed, the sintetica is kept.
   *  SUMMARY_ONLY: no detail lines for the three families: the sintetica as printed, nothing derived counts as printed. */
  readonly status: "DETAIL_PREVAILS" | "INCOHERENT" | "SUMMARY_ONLY";
  readonly summary: { readonly seller: number | null; readonly networkAndSystem: number | null };
  readonly detail: { readonly seller: number | null; readonly network: number | null; readonly system: number | null };
  readonly quotas: readonly SummaryDetailQuotaDifference[];
  readonly note: string | null;
}
export type QuoteReceiptQuotaKey = "CONSUMPTION" | "FIXED" | "POWER" | "REACTIVE" | "ONE_OFF" | "OTHER" | "BONUS" | "EXCISE" | "VAT" | "TAXES";
/** One line of the scontrino: what the bill paid, what the simulated CTE pays, and how much of it is the seller's. */
export interface QuoteReceiptQuota { readonly key: QuoteReceiptQuotaKey; readonly label: string; readonly basis: string; readonly current: number | null; readonly offer: number | null; readonly difference: number | null; readonly currentSeller: number | null; readonly offerSeller: number | null; readonly details: readonly QuoteReceiptDetail[] }
/** One named charge inside a quota (energia, dispacciamento, capacity, sbilanciamento, PCV, trasporto, oneri), bill against CTE. */
export interface QuoteReceiptDetail { readonly key: string; readonly label: string; readonly current: number | null; readonly offer: number | null; readonly difference: number | null; readonly missingReason?: string; /** Why the bill has no amount of its own for this charge (e.g. billed inside the energy price). */ readonly currentNote?: string; /** Why the CTE has no amount of its own for this charge (e.g. priced inside its spread). */ readonly offerNote?: string; /** Amounts whose €/kWh is shown on a line without amounts of its own (the energy comparison). */ readonly unitBasis?: { readonly current: number; readonly offer: number }; /** How the bill amount of this line was obtained when the bill prints it inside a larger line (e.g. PCV and Flex in one quota fissa di vendita). */ readonly currentDerived?: string }
export interface QuoteReceiptOfferComponent { readonly category: string; readonly sign: string; readonly label?: string; readonly formulaId?: string; readonly amount: { readonly amount: number }; readonly formulaInputs?: Readonly<Record<string, string | number | boolean>> }
/** The bill's analysis for the comparison column: its own lines, or, when the economic detail is hidden from the user, the
 *  priced lines the server keeps for the comparison only (Tony 12/11, Fase A). Never used for any other view. */
export function comparisonAnalysis<A extends Pick<BillEconomicAnalysis, "components" | "totals">>(economics: { readonly economicAnalysis: A; readonly comparisonComponents?: readonly BillEconomicComponent[] }): A {
  const analysis = economics.economicAnalysis;
  if (analysis.components.length > 0 || !economics.comparisonComponents?.length) return analysis;
  return { ...analysis, components: economics.comparisonComponents };
}

export interface QuoteReceiptInput {
  readonly vector: "EE" | "GAS";
  readonly offerSupplyCost: number;
  readonly analysis: Pick<BillEconomicAnalysis, "components" | "totals"> | null;
  readonly domestic: boolean;
  readonly validUntil: string | null;
  readonly offerComponents?: readonly QuoteReceiptOfferComponent[];
  /** VAT rate chosen for the new offer when the company qualifies for a reduced rate; excise stays the bill's (Tony, 26/10). */
  readonly offerVatRate?: number | null;
  /** The calculation's warnings: OFFICIAL_VALUE_MISSING:<kind>:<reason> marks a charge priced only from official values that were missing. */
  readonly warnings?: readonly string[];
  /** Household offer from 1/4/2026: one spread covers commercializzazione and sbilanciamento (delibera 386/2025, Tony 29/10). */
  readonly householdSpread?: boolean;
  /** Transport printed apart in the bill (its printed components), when the bill column can only derive it from the sintetica:
   *  the ARERA check is then made on this printed amount (Tony 19/11/2026). */
  readonly printedNetwork?: number | null;
  /** Tony 15/11/2026 («Accise calcolate autonomamente, mai dalla fattura»), collaudo economico 23/12/2026 (D8): the offer's
   *  excise computed from the law on the simulated supply (offer-excise.ts). When given, the offer's taxes are that excise plus
   *  IVA; when it is not determinable the offer's taxes are only a reference and the saving is not final. Left out only by
   *  callers without the supply data (older tests), which keep the bill-based estimate. */
  readonly offerExcise?: OfferExcise | null;
  /** The company's commercial discount for quotes costing slightly more than the bill (Tony, 1/11). */
  readonly commercialDiscount?: Pick<CommercialDiscountPolicy, "enabled" | "maxGapPercent" | "targetSavingPercent"> | null;
}

const VAT_RATES = [0.04, 0.05, 0.1, 0.22] as const;

// Tony (1/11): a quote costing more than the bill by at most the company's threshold gets the company's commercial discount,
// down to the saving the company chose. It is a real discount: its own line in the sale spending, with the IVA it saves,
// printed on the proposal; excise does not change.
export function withCommercialDiscount(receipt: QuoteReceipt, policy: QuoteReceiptInput["commercialDiscount"]): QuoteReceipt {
  if (receipt.status !== "COMPLETE") return receipt;
  const gross = commercialDiscountAmount(policy, receipt.currentTotal, receipt.offerTotal);
  if (gross <= 0) return receipt;
  const vat = receipt.taxesIncluded ? receipt.vatRate ?? 0 : 0;
  const net = cents(gross / (1 + vat));
  const vatPart = cents(gross - net);
  const less = (value: number | null, by: number) => value === null ? null : cents(value - by);
  const diff = (current: number | null, offer: number | null) => current === null || offer === null ? null : cents(offer - current);
  const label = `Sconto commerciale aziendale (preventivo portato al ${String(policy?.targetSavingPercent ?? 0).replace(".", ",")}% sotto la bolletta)`;
  const rows = receipt.rows.map((row) => {
    if (row.key === "ENERGY") { const offer = less(row.offer, net); return { ...row, offer, difference: diff(row.current, offer), details: [...(row.details ?? []), { key: "COMPANY_DISCOUNT", label, current: null, offer: -net, difference: -net, currentNote: "—" }] }; }
    if (row.key === "TAXES" && vatPart > 0) { const offer = less(row.offer, vatPart); return { ...row, offer, difference: diff(row.current, offer), details: (row.details ?? []).map((item) => item.key === "VAT" ? { ...item, offer: less(item.offer, vatPart), difference: diff(item.current, less(item.offer, vatPart)) } : item) }; }
    return row;
  });
  const quotas = receipt.quotas.map((quota) => quota.key === "CONSUMPTION" ? { ...quota, offer: less(quota.offer, net), offerSeller: less(quota.offerSeller, net), difference: diff(quota.current, less(quota.offer, net)) } : (quota.key === "VAT" || quota.key === "TAXES") && vatPart > 0 ? { ...quota, offer: less(quota.offer, vatPart), difference: diff(quota.current, less(quota.offer, vatPart)) } : quota);
  const offerTotal = cents((receipt.offerTotal ?? 0) - gross);
  const currentTotal = receipt.currentTotal ?? 0;
  const savings = cents(currentTotal - offerTotal);
  return { ...receipt, rows, quotas, offerTotal, savings, savingsPercent: currentTotal > 0 ? Math.round((savings / currentTotal) * 1000) / 10 : null };
}
const cents = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
const amountOf = (value: string | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const token = (amountToken(String(value)) ?? "").replace(/[^0-9,.-]/g, "");
  if (!token) return null;
  const parsed = Number(token.includes(",") ? token.replace(/\./g, "").replace(",", ".") : token);
  return Number.isFinite(parsed) ? parsed : null;
};
const sumKnown = (values: readonly (number | null)[]): number | null => values.some((value) => value !== null) ? cents(values.reduce<number>((total, value) => total + (value ?? 0), 0)) : null;

/** The VAT rate printed on the bill, else the one implied by its amounts, else null. */
export function billVatRate(analysis: Pick<BillEconomicAnalysis, "components" | "totals">): number | null {
  const vatLines = analysis.components.filter((item) => item.classification === "IVA" && !item.aggregate);
  for (const line of vatLines) {
    for (const text of [line.description, line.rawDescription, line.unitPrice ?? "", line.rawUnitPrice, line.rawValue]) {
      const match = /(\d{1,2}(?:[.,]\d+)?)\s*%/.exec(text ?? "");
      const rate = match ? Number(match[1].replace(",", ".")) / 100 : null;
      if (rate !== null && VAT_RATES.some((known) => Math.abs(known - rate) < 0.0001)) return rate;
    }
  }
  const vat = sumKnown(vatLines.map((line) => amountOf(line.amount)));
  const excise = sumKnown(analysis.components.filter((item) => item.classification === "ACCISE" && !item.aggregate).map((line) => amountOf(line.amount)));
  const totals = analysis.totals;
  const base = sumKnown([totals.sellerEnergyTotal, totals.sellerCommercializationTotal, totals.sellerOtherTotal, totals.regulatedNetworkTotal, totals.systemChargesTotal, excise]);
  if (vat === null || base === null || base <= 0) return null;
  const implied = vat / base;
  const nearest = VAT_RATES.find((known) => Math.abs(known - implied) <= 0.015);
  return nearest ?? null;
}

type Quota = "CONSUMPTION" | "FIXED" | "POWER";
const SUPPLY_GROUPS = new Set(["ENERGY_PRICE", "COMMERCIALIZATION", "DISPATCHING_OR_PASS_THROUGH", "CAPACITY_MARKET", "OTHER_SELLER_CHARGES", "REGULATED_NETWORK", "SYSTEM_CHARGES"]);
const SELLER_GROUPS = new Set(["ENERGY_PRICE", "COMMERCIALIZATION", "DISPATCHING_OR_PASS_THROUGH", "CAPACITY_MARKET", "OTHER_SELLER_CHARGES"]);
// ARERA scontrino: quota per consumi (kWh or Smc x unit prices), quota fissa (months x €/mese), quota potenza (kW x €/kW).
function billQuota(line: { readonly unit?: string | null; readonly rawUnit?: string | null; readonly description: string; readonly rawDescription?: string | null }): Quota | null {
  const unit = `${line.unit ?? ""} ${line.rawUnit ?? ""}`.toLowerCase();
  const text = `${line.description} ${line.rawDescription ?? ""}`.toLowerCase();
  if (/kwh|mwh|smc|\bmc\b/.test(unit) || /quota (?:energia|per consumi|variabile)|quote variabili/.test(text)) return "CONSUMPTION";
  if (/\bkw\b|kw\s*\/|\/\s*kw\b/.test(unit) || /quota potenza|potenza impegnata/.test(text)) return "POWER";
  if (/mese|mes\b|anno|giorn|\bgg\b|pod|pdr|cliente|month|year|day/.test(unit) || /quota fissa/.test(text)) return "FIXED";
  return null;
}
function offerQuota(component: QuoteReceiptOfferComponent): Quota | "ONE_OFF" {
  const unit = String(component.formulaInputs?.feeUnit ?? "");
  if (component.category === "ONE_OFF_FEE" || unit === "EUR_PER_CONTRACT") return "ONE_OFF";
  if (unit === "EUR_PER_MONTH" || unit === "EUR_PER_YEAR" || unit === "EUR_PER_POD" || unit === "EUR_PER_DAY") return "FIXED";
  if (unit === "EUR_PER_KW" || unit === "EUR_PER_KW_MONTH") return "POWER";
  return component.category === "FIXED_FEE" ? "FIXED" : "CONSUMPTION";
}
// Official regulated components computed by the engine (ARERA tariffs of the period). Bolletta 2.0 (delibera 501/2014/R/com)
// groups distribution, metering, transmission and UC3/UC6 under "trasporto e gestione del contatore" and ARIM/ASOS under
// "oneri di sistema", each split into quota fissa, quota potenza and quota energia: the bill may print only those
// aggregates, so the check is made on the same aggregates.
type RegulatedSide = "NETWORK" | "SYSTEM" | "DISPATCHING";
const euroText = (value: number): string => `${value.toFixed(2).replace(".", ",")} €`;
function regulatedSide(component: QuoteReceiptOfferComponent): RegulatedSide | null {
  if (!component.category.startsWith("REGULATED_")) return null;
  const code = String(component.formulaInputs?.componentCode ?? "");
  if (code === "ARIM" || code === "ASOS") return "SYSTEM";
  if (code === "DISPATCHING_TOTAL") return "DISPATCHING";
  return "NETWORK";
}
function regulatedQuota(component: QuoteReceiptOfferComponent): Quota {
  return component.category === "REGULATED_POWER" ? "POWER" : component.category === "REGULATED_FIXED" ? "FIXED" : "CONSUMPTION";
}
const signed = (component: QuoteReceiptOfferComponent): number => (component.sign === "DISCOUNT" ? -1 : 1) * component.amount.amount;
const sellerComponents = (input: QuoteReceiptInput) => (input.offerComponents ?? []).filter((component) => regulatedSide(component) === null || regulatedSide(component) === "DISPATCHING");
const officialOf = (input: QuoteReceiptInput, side: "NETWORK" | "SYSTEM") => (input.offerComponents ?? []).filter((component) => regulatedSide(component) === side);
// No resolution grants a tolerance: tariffs carry 6 decimals and each line is rounded to the cent, so the bill may differ
// from the official amount by at most 0,01 EUR per component summed (base di calcolo approvata da Tony, 26/10).
function officialCheck(bill: number | null, components: readonly QuoteReceiptOfferComponent[], hasOfficial: boolean, unavailable: string): OfficialCheck {
  if (!hasOfficial) return { status: "NOT_AVAILABLE", official: null, difference: null, reason: unavailable };
  const official = cents(components.reduce((total, component) => total + signed(component), 0));
  if (bill === null) return { status: "NOT_AVAILABLE", official, difference: null, reason: "importo non letto in bolletta" };
  const difference = cents(bill - official);
  // Tony 22/12/2026 18:02Z (regola 5): a non-zero gap within the cents of rounding stays visible with its documented cause.
  return Math.abs(difference) <= 0.01 * components.length + 1e-9 ? { status: "VERIFIED", official, difference, reason: difference === 0 ? null : `scostamento di ${difference.toFixed(2).replace(".", ",")} € dovuto all'arrotondamento al centesimo di ${components.length} righe della bolletta` } : { status: "DIFFERENCE", official, difference, reason: null };
}

// Why the ARERA transport/system tables could not be applied (engine warning OFFICIAL_VALUE_MISSING:REGULATED:<code>).
function regulatedUnavailable(input: QuoteReceiptInput): string {
  const code = (input.warnings ?? []).find((warning) => warning.startsWith("OFFICIAL_VALUE_MISSING:REGULATED:"))?.slice("OFFICIAL_VALUE_MISSING:REGULATED:".length) ?? "";
  const name = (component: string) => ({ UC3: "UC3", UC6: "UC6", ARIM: "ARIM", ASOS: "ASOS", DISPATCHING_TOTAL: "dispacciamento", NETWORK_FIXED: "trasporto quota fissa", NETWORK_POWER: "trasporto quota potenza", NETWORK_ENERGY: "trasporto quota energia", METERING_FIXED: "misura", TRANSMISSION_ENERGY: "trasmissione" } as Record<string, string>)[component] ?? component;
  const gap = code.match(/^TIMELINE_GAP_(.+?)_((?:DOMESTIC|NON_DOMESTIC)_.+)$/);
  if (gap) return `valori ARERA di ${name(gap[1])} non in archivio per tutto il periodo fatturato (${gap[2]}): va eseguito l'aggiornamento ARERA`;
  // Tony 22/12/2026 18:02Z (punto 9): the archived value is proven only up to its last recorded resolution.
  const unverified = code.match(/^TIMELINE_UNVERIFIED_(.+?)_((?:DOMESTIC|NON_DOMESTIC)_.+)$/);
  if (unverified) return `valori ARERA di ${name(unverified[1])} senza applicabilità verificabile per il periodo fatturato (${unverified[2]}): l'archivio li documenta fino all'ultimo trimestre confermato, serve la delibera ARERA del periodo`;
  const overlap = code.match(/^TIMELINE_OVERLAP_(.+?)_((?:DOMESTIC|NON_DOMESTIC)_.+)$/);
  if (overlap) return `valori ARERA di ${name(overlap[1])} sovrapposti nel periodo (${overlap[2]}): l'archivio ARERA va corretto`;
  if (code.startsWith("ASOS_CLASS_UNKNOWN_")) return "classe di agevolazione ASOS non indicata in bolletta";
  if (code.startsWith("SCOPE_UNREGISTERED_")) return `tabelle ARERA non ancora caricate per questa tipologia di fornitura (${code.slice("SCOPE_UNREGISTERED_".length)})`;
  if (/^(POWER_|AVAILABLE_POWER|CONTRACTED_POWER|BTA6_)/.test(code)) return `potenza impegnata/disponibile non letta in bolletta (${code})`;
  if (/^SUPPLY_USE/.test(code)) return `uso della fornitura (domestico/altri usi) non letto in bolletta (${code})`;
  if (/^VOLTAGE_LEVEL/.test(code)) return `livello di tensione non letto in bolletta (${code})`;
  if (code.startsWith("REGULATORY_SCOPE_VOLTAGE_MV")) return "fornitura in media tensione: tabelle ARERA della media tensione non in archivio, rete e oneri sono quelli della bolletta, uguali per ogni offerta";
  if (/^(REGULATORY_SCOPE|DOMESTIC_)/.test(code)) return `tipologia cliente non determinabile dalla bolletta (${code})`;
  if (code) return `dati tecnici della bolletta incompleti (${code})`;
  return "valori ufficiali ARERA del periodo non calcolati per questa fornitura";
}

const MISSING_KEY: Readonly<Record<string, string>> = { DISPATCHING: "DISPATCHING", CAPACITY_MARKET: "CAPACITY", LOSSES: "LOSSES" };
const MISSING_REASON: Readonly<Record<string, string>> = {
  OFFICIAL_VALUE_MISSING: "valore ufficiale ARERA/Terna del periodo non in archivio",
  PEAK_HOUR_KWH_MISSING: "servono i kWh prelevati nelle ore di picco Terna",
  AVAILABLE_POWER_MISSING: "potenza disponibile non letta in bolletta",
  CTE_REFERENCE_MISSING: "la CTE in archivio non indica come si applica: va riletta la CTE",
  // Tony (3/11, Atlante delle voci): a charge the CTE does not make determinable is shown, never priced.
  CTE_NOT_DETERMINABLE: "non determinabile: la CTE non dice se è compreso nel prezzo né come si applica",
  CDISPD_MISSING: "CDISPD ARERA del mese (dispacciamento e capacità, TIV comma 48.9) non ancora in archivio: va eseguito l'aggiornamento ARERA",
};
function missingOfficial(input: QuoteReceiptInput): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  for (const warning of input.warnings ?? []) {
    const [prefix, kind, reason] = warning.split(":");
    const key = MISSING_KEY[kind ?? ""];
    if (prefix === "OFFICIAL_VALUE_MISSING" && key && !result.has(key)) result.set(key, MISSING_REASON[reason ?? ""] ?? "valore ufficiale mancante");
  }
  return result;
}
// Tony (27/11/2026, attività 06): a BTA6 power quota the bill does not document month by month is NON DETERMINABILE. The
// engine leaves it out (warning OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:<reason>); here it is named under the network row,
// with no amount on either side, so the offer total is provisional and no saving or proposal is shown (missingComponents).
const BTA6_POWER_REASON: Readonly<Record<string, string>> = {
  KW_QUANTITY_AMBIGUOUS: "quantità in kW della bolletta non interpretabili, va riletta la bolletta",
  MAXIMUM_AMBIGUOUS: "potenza massima prelevata non interpretabile, va riletta la bolletta",
  PERIOD_UNKNOWN: "periodo fatturato non determinato",
  MONTH_VALUES_DIFFER: "righe in kW con valori diversi nello stesso mese",
  MONTH_NOT_DOCUMENTED: "la bolletta non documenta la potenza di ogni mese (righe in kW datate, potenza massima di un solo mese o limitatore dichiarato)",
  BILLED_ABOVE_PRINTED_MAXIMUM: "kW fatturati superiori alla potenza massima prelevata dello stesso mese senza limitatore documentato: base tariffaria non affidabile",
};
// Tony (28/11/2026, decisione A): the informative checks of the same rule, shown under the network row; they block nothing.
const BTA6_POWER_NOTICE: Readonly<Record<string, string>> = {
  BILLED_BELOW_PRINTED_MAXIMUM: "kW fatturati inferiori alla potenza massima prelevata stampata",
  PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED: "potenza massima prelevata stampata riferita a un periodo non identificato, diversa dai kW fatturati: non attribuita a nessun mese",
  PERIOD_MAXIMUM_NOT_BILLED: "nessun mese fatturato sulla potenza massima prelevata del periodo",
  BILLED_ABOVE_AVAILABLE: "kW fatturati superiori alla potenza disponibile (prelievo non consentito, TIC art. 8.1)",
  MAXIMUM_ABOVE_AVAILABLE: "potenza massima prelevata superiore alla potenza disponibile (TIC art. 8.1)",
};
function withBta6PowerMissing(input: QuoteReceiptInput, rows: readonly QuoteReceiptRow[]): readonly QuoteReceiptRow[] {
  const warning = (input.warnings ?? []).find((item) => item.startsWith("OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:"));
  const notices = new Map<string, string[]>();
  (input.warnings ?? []).filter((item) => item.startsWith("BTA6_POWER_CHECK:")).forEach((item) => { const [, code = "", month = ""] = item.split(":"); notices.set(code, [...(notices.get(code) ?? []), month === "PERIODO" ? "" : `${month.slice(5, 7)}/${month.slice(0, 4)}`].filter(Boolean)); });
  const details: QuoteReceiptDetail[] = [...notices].map(([code, months]) => ({ key: `BTA6_POWER_CHECK_${code}`, label: "Avviso quota potenza BTA6", current: null, offer: null, difference: null, currentNote: `${BTA6_POWER_NOTICE[code] ?? code}${months.length ? ` (${months.join(", ")})` : ""}`, offerNote: "calcolo sui kW fatturati, nessun importo modificato" }));
  if (warning) details.push({ key: "BTA6_POWER_QUOTA", label: "Quota potenza BTA6 (rete, ARIM, ASOS)", current: null, offer: null, difference: null, missingReason: `NON DETERMINABILE: ${BTA6_POWER_REASON[warning.split(":")[2] ?? ""] ?? "potenza del mese non documentata in bolletta"}` });
  if (!details.length) return rows;
  return rows.map((row) => row.key === "NETWORK" ? { ...row, details: [...(row.details ?? []), ...details] } : row);
}
function undeterminedOf(input: QuoteReceiptInput): readonly string[] {
  const labels = (input.warnings ?? []).filter((warning) => warning.endsWith(":CTE_NOT_DETERMINABLE")).map((warning) => DETAIL_LABEL[MISSING_KEY[warning.split(":")[1] ?? ""] ?? ""] ?? warning.split(":")[1] ?? "");
  return [...new Set(labels.filter(Boolean))];
}
// Reactive energy is an ARERA charge tied to the customer's plant: the same on both sides (base di calcolo, 26/10). It is the
// analysis's own REACTIVE_ENERGY component (Tony 16/11/2026, "classificazione unica"), never searched again in the wording.
// Every "altre partite" line (prior periods, interest, deposits, indemnities, TV licence) stays out of the comparison.
type BillLine = NonNullable<QuoteReceiptInput["analysis"]>["components"][number];
const liveLine = (line: BillLine): boolean => !line.aggregate && line.includedInReconciliation !== false && amountOf(line.amount) !== null;
const otherItems = (input: QuoteReceiptInput): readonly BillLine[] => (input.analysis?.components ?? []).filter((line) => line.group === "OTHER_ITEMS" && liveLine(line));
const reactiveLines = (input: QuoteReceiptInput): readonly BillLine[] => (input.analysis?.components ?? []).filter((line) => isReactiveEnergy(line) && liveLine(line));
// Tony (31/10, bolletta BPower settembre 2026): "la bolletta che tu segni totale 181,62 non esiste". The social bonus is
// granted by ARERA whoever the seller is: it stays on its own line, the same on both sides, so the bill column adds up to
// the bill's own total (168,42 €) and the bonus still moves nothing in the comparison ("il bonus non va considerato").
const bonusOf = (input: QuoteReceiptInput): number => sumKnown((input.analysis?.components ?? []).filter((line) => line.classification === "BONUS" && !line.aggregate && line.includedInReconciliation !== false).map((line) => amountOf(line.amount))) ?? 0;
// Tony (1/11, "Addebito CTS-Corrispettivo Tariffario Specifico: 42,46 €" listed as excluded: "se è una voce che compare nella
// fattura deve essere inserita come costo poichè aumenta il risparmio"; then "la cte non prevede ... nelle bollette le aziende
// scrivono e raggruppano nei modi più disparati alcuni costi, ecco perchè si devono raggruppare come detta il regolamento").
// The CTS the seller bills under "altre partite" is a seller charge the new CTE does not foresee: it is regrouped in the
// spesa per la vendita, in the bill column only.
const isCts = (line: BillLine): boolean => line.classification !== "RICALCOLI" && /\bCTS\b|corrispettivo tariffario specifico/i.test(`${line.description} ${line.rawDescription ?? ""}`);
const sellerExtras = (input: QuoteReceiptInput): readonly BillLine[] => otherItems(input).filter(isCts);
/** The extraordinary items the comparison leaves out (Tony: interessi, penali, CMOR, insoluti, solleciti, RID), with the
 *  bill's other non-supply items (canone, deposito, servizi aggiuntivi, restituzioni). */
/** Audit 23/12/2026: the quadro sintetico's own quota totals («Quota fissa e Quota potenza – 1 mese») restate money already
 *  compared: they are neither excluded items nor unclassified lines. */
const SUMMARY_CLASSES: ReadonlySet<string> = new Set(["QUOTA_TOTAL", "BILL_TOTAL", "AMOUNT_DUE", "TAX_SUBTOTAL"]);
const EXCLUDED_CLASSES: ReadonlySet<string> = new Set(["INTERESSI_MORA", "CMOR", "ADMINISTRATIVE_FEES", "ALTRE_PARTITE", "SERVIZI_AGGIUNTIVI", "RESTITUZIONI", "ADDEBITI", "ACCREDITI", "CANONE_RAI", "DELIVERY_DISCOUNT", "PRIOR_BALANCE"]);

// Charges the bill and the CTE both name, so each one is compared on its own line and never hidden in an aggregate (Tony, 26/10).
const DETAIL_LABEL: Readonly<Record<string, string>> = {
  ENERGY: "Prezzo energia (indice + spread o prezzo fisso)", LOSSES: "Perdite di rete", COMMERCIALIZATION: "Commercializzazione", DISPATCHING: "Dispacciamento",
  CAPACITY: "Mercato della capacità (capacity market)", CAPACITY_CTE: "Capacity market libero (da CTE)", IMBALANCE: "Sbilanciamento", SELLER_OTHER: "Altri corrispettivi di vendita", SELLER_PRINTED: "Vendita stampata nel quadro sintetico, non dettagliata", PCV: "Quota fissa di vendita (PCV)",
  OPTIONS: "Opzioni e servizi a pagamento (es. Flex)", ONE_OFF: "Corrispettivi una tantum", REACTIVE: "Energia reattiva", NETWORK: "Tariffa per l'uso della rete (trasporto e gestione del contatore)", SYSTEM: "Oneri generali di sistema",
};
const DETAIL_ORDER = Object.keys(DETAIL_LABEL);
// The bill's own name beside the charge kind, so a seller's wording ("Quota variabile smart (CVS)") is found on the scontrino.
function billNamed(key: string, line: { readonly description: string }): string {
  const base = DETAIL_LABEL[key] ?? key;
  if (key !== "COMMERCIALIZATION" && key !== "SELLER_OTHER" && key !== "IMBALANCE") return base;
  const name = line.description.replace(/\s+/g, " ").trim();
  return name && !base.toLowerCase().includes(name.toLowerCase()) ? `${base}: ${name}` : base;
}
function billDetail(line: { readonly classification: string; readonly group?: string; readonly description: string; readonly unit?: string | null }): string {
  // Tony (29/10, fattura dettagliata BPower): "Commercializzazione 429 kWh 0,004432 €/kWh" is a per-kWh charge, never the PCV.
  if (["PCV", "COMMERCIALIZATION_FIXED_FEE", "SELLER_FIXED_FEE"].includes(line.classification) && /kwh|smc/i.test(line.unit ?? "") && /commercializzazion/i.test(line.description)) return "COMMERCIALIZATION";
  switch (line.classification) {
    case "NETWORK_LOSS_CHARGE": return "LOSSES";
    case "COMMERCIALIZATION_VARIABLE_FEE": return "COMMERCIALIZATION";
    case "DISPATCHING_SELLER_CHARGE": return /capacit/i.test(line.description) ? "CAPACITY" : "DISPATCHING";
    case "CAPACITY_MARKET_SELLER_CHARGE": return "CAPACITY";
    case "BALANCING_CHARGE": return "IMBALANCE";
    case "PCV": case "COMMERCIALIZATION_FIXED_FEE": case "SELLER_FIXED_FEE": return /flex|opzion/i.test(line.description) ? "OPTIONS" : "PCV";
    case "ARERA_NETWORK": return "NETWORK";
    case "ARERA_SYSTEM_CHARGES": return "SYSTEM";
    case "OTHER_SELLER_ENERGY_CHARGE": case "OTHER_SELLER_FIXED_CHARGE": return /capacit/i.test(line.description) ? "CAPACITY" : /dispacciament/i.test(line.description) ? "DISPATCHING" : /sbilanciament/i.test(line.description) ? "IMBALANCE" : /commercializzazion/i.test(line.description) ? "COMMERCIALIZATION" : "SELLER_OTHER";
    default: return "ENERGY";
  }
}
function offerDetail(component: QuoteReceiptOfferComponent): string {
  const text = `${component.label ?? ""} ${component.formulaInputs?.kind ?? ""} ${component.formulaInputs?.feeId ?? ""}`;
  if (component.category === "ENERGY") return "ENERGY";
  // A one-off fee ("gestione APP e servizi 1,50 €") is not a recurring option.
  if (component.category === "ONE_OFF_FEE") return "ONE_OFF";
  if (component.category === "IMBALANCE" || /sbilanciament|imbalance/i.test(text)) return "IMBALANCE";
  // The CTE's own capacity charge stays apart, so a missing official capacity value still shows its reason.
  if (component.formulaInputs?.source === "CTE_STATED_VALUE" && /capacit/i.test(text)) return "CAPACITY_CTE";
  // The household CDISPD is dispatching with capacity inside (TIV art. 48, 386/2025 art. 1.2.b), never the capacity market alone (Tony, 29/10).
  if (/CDISPD/i.test(text)) return "DISPATCHING";
  if (/capacit/i.test(text)) return "CAPACITY";
  if (/dispacciament|dispatching/i.test(text)) return "DISPATCHING";
  if (/perdit|loss/i.test(text)) return "LOSSES";
  if (/flex|opzion|servizi/i.test(text)) return "OPTIONS";
  if (component.category === "FIXED_FEE") return "PCV";
  if (/commercializzazion/i.test(text)) return "COMMERCIALIZATION";
  return "COMMERCIALIZATION";
}

function quotasOf(input: QuoteReceiptInput, currentEnergy: number | null, offerEnergy: number, network: number | null, system: number | null, currentTaxes: number | null, offerTaxes: number | null, offerNetwork: number | null = network, offerSystem: number | null = system): readonly QuoteReceiptQuota[] {
  const hasOfficial = officialOf(input, "NETWORK").length + officialOf(input, "SYSTEM").length > 0;
  // Tony (19/11/2026): with a verified fattura di dettaglio its lines give each quota's split; the per-quota anchoring to the
  // sintetica below is for details read only in part.
  const detailPrevails = summaryDetailComparison(input).status === "DETAIL_PREVAILS";
  const lines = (input.analysis?.components ?? []).filter((line) => line.includedInReconciliation !== false && !line.aggregate && SUPPLY_GROUPS.has(line.group ?? ""));
  const bill = { CONSUMPTION: { all: 0, seller: 0 }, FIXED: { all: 0, seller: 0 }, POWER: { all: 0, seller: 0 } };
  const detail = { CONSUMPTION: new Map<string, { current: number | null; offer: number | null }>(), FIXED: new Map<string, { current: number | null; offer: number | null }>(), POWER: new Map<string, { current: number | null; offer: number | null }>(), ONE_OFF: new Map<string, { current: number | null; offer: number | null }>() };
  const addDetail = (quota: keyof typeof detail, key: string, side: "current" | "offer", value: number) => { const entry = detail[quota].get(key) ?? { current: null, offer: null }; entry[side] = (entry[side] ?? 0) + value; detail[quota].set(key, entry); };
  for (const line of lines) {
    const value = amountOf(line.amount); const quota = billQuota(line);
    if (value === null || quota === null) continue;
    bill[quota].all += value;
    const key = billDetail(line);
    addDetail(quota, key, "current", value);
    // Without official values the bill's transport and system charges are carried over to the simulated column.
    if ((key === "NETWORK" || key === "SYSTEM") && !hasOfficial) addDetail(quota, key, "offer", value);
    if (SELLER_GROUPS.has(line.group ?? "")) bill[quota].seller += value;
  }
  // Tony (5/11, Plenitude 16,00 + 3,75 €/mese against BPower: "gli oneri non possono essere più alti quelli di bpower rispetto
  // alla fattura reale"): the detail read had only the oneri of the quota fissa (1,33 €) and left out the rete (2,41 €). The bill
  // column follows the quadro sintetico as printed (Tony, 1/11, "attenersi all'originale"): when a quota prints its "di cui
  // spesa per la rete e gli oneri", that amount is the bill's rete e oneri of the quota, the oneri read stay and the rest is rete.
  if (!detailPrevails) for (const quota of ["CONSUMPTION", "FIXED", "POWER"] as const) {
    const printed = (input.analysis?.components ?? []).filter((line) => line.includedInReconciliation === false && !line.aggregate && billQuota(line) === quota && /^\s*quota\b[^\n]*\bdi cui spesa per la rete\b/i.test(line.description));
    if (printed.length !== 1) continue;
    const regulatedPrinted = amountOf(printed[0].amount);
    if (regulatedPrinted === null) continue;
    const read = cents(bill[quota].all - bill[quota].seller);
    if (Math.abs(regulatedPrinted - read) <= 0.02) continue;
    const system = detail[quota].get("SYSTEM")?.current ?? 0;
    const network = cents(regulatedPrinted - Math.min(system, regulatedPrinted));
    const entry = detail[quota].get("NETWORK") ?? { current: null, offer: null };
    entry.current = network;
    if (!hasOfficial) entry.offer = network;
    detail[quota].set("NETWORK", entry);
    bill[quota].all = cents(bill[quota].seller + regulatedPrinted);
  }
  // Tony (12/11, "Fase A confronto ELIOS", quadro sintetico: quota consumi 889,98 = vendita 711,96 + rete e oneri 178,02): the
  // seller's part of a quota is the "di cui spesa per la vendita" the quadro sintetico prints, also when the detail read names
  // only part of it. The part the detail does not name stays inside its quota, as printed, and never goes to "Altre voci",
  // which keeps only what the bill does not tie to a quota. Applied only while the quotas stay within the bill's supply total.
  const sellerRest = { CONSUMPTION: 0, FIXED: 0, POWER: 0 };
  if (!detailPrevails) for (const quota of ["CONSUMPTION", "FIXED", "POWER"] as const) {
    const printed = (input.analysis?.components ?? []).filter((line) => line.includedInReconciliation === false && !line.aggregate && SELLER_GROUPS.has(line.group ?? "") && billQuota(line) === quota && /\bdi cui spesa per (?:la )?vendita\b/i.test(line.description));
    const sellerPrinted = printed.length === 1 ? amountOf(printed[0].amount) : null;
    if (sellerPrinted !== null && Math.abs(sellerPrinted - bill[quota].seller) > 0.02) sellerRest[quota] = cents(sellerPrinted - bill[quota].seller);
  }
  const supplyBefore = currentEnergy === null ? null : currentEnergy + (network ?? 0) + (system ?? 0);
  const anchored = bill.CONSUMPTION.all + bill.FIXED.all + bill.POWER.all + sellerRest.CONSUMPTION + sellerRest.FIXED + sellerRest.POWER;
  if (supplyBefore !== null && anchored - supplyBefore <= 0.02) for (const quota of ["CONSUMPTION", "FIXED", "POWER"] as const) {
    if (sellerRest[quota] === 0) continue;
    addDetail(quota, "SELLER_PRINTED", "current", sellerRest[quota]);
    bill[quota].seller = cents(bill[quota].seller + sellerRest[quota]);
    bill[quota].all = cents(bill[quota].all + sellerRest[quota]);
  }
  const offer = { CONSUMPTION: 0, FIXED: 0, POWER: 0, ONE_OFF: 0 };
  for (const component of sellerComponents(input)) {
    const value = signed(component); const quota = offerQuota(component);
    offer[quota] += value;
    addDetail(quota, offerDetail(component), "offer", value);
  }
  const official = { CONSUMPTION: 0, FIXED: 0, POWER: 0 };
  for (const side of ["NETWORK", "SYSTEM"] as const) for (const component of officialOf(input, side)) {
    const quota = regulatedQuota(component);
    official[quota] += signed(component);
    addDetail(quota, side, "offer", signed(component));
  }
  const detailsOf = (quota: keyof typeof detail, withBill: boolean): readonly QuoteReceiptDetail[] => [...detail[quota].entries()]
    .sort(([a], [b]) => DETAIL_ORDER.indexOf(a) - DETAIL_ORDER.indexOf(b))
    .map(([key, value]) => ({ key, label: DETAIL_LABEL[key] ?? key, current: !withBill || value.current === null ? null : cents(value.current), offer: value.offer === null ? null : cents(value.offer), difference: !withBill ? null : cents((value.offer ?? 0) - (value.current ?? 0)) }));
  // The simulated column's transport and system charges: the official values when computed, else the bill's.
  const regulated = (quota: Quota) => hasOfficial ? cents(official[quota]) : cents(bill[quota].all - bill[quota].seller);
  const row = (key: QuoteReceiptQuotaKey, label: string, basis: string, current: number | null, offerValue: number | null, currentSeller: number | null = null, offerSeller: number | null = null, details: readonly QuoteReceiptDetail[] = []): QuoteReceiptQuota =>
    ({ key, label, basis, current: current === null ? null : cents(current), offer: offerValue === null ? null : cents(offerValue), difference: current === null || offerValue === null ? null : cents(offerValue - current), currentSeller: currentSeller === null ? null : cents(currentSeller), offerSeller: offerSeller === null ? null : cents(offerSeller), details });
  const withBill = currentEnergy !== null;
  const consumptionUnit = input.vector === "EE" ? "kWh" : "Smc";
  const rows: QuoteReceiptQuota[] = [
    row("CONSUMPTION", "Quota per consumi", `${consumptionUnit} consumati \u00d7 prezzi unitari`, currentEnergy === null ? null : bill.CONSUMPTION.all, regulated("CONSUMPTION") + offer.CONSUMPTION, currentEnergy === null ? null : bill.CONSUMPTION.seller, offer.CONSUMPTION, detailsOf("CONSUMPTION", withBill)),
    row("FIXED", "Quota fissa", "mesi \u00d7 corrispettivi in \u20ac/mese", currentEnergy === null ? null : bill.FIXED.all, regulated("FIXED") + offer.FIXED, currentEnergy === null ? null : bill.FIXED.seller, offer.FIXED, detailsOf("FIXED", withBill)),
  ];
  if (input.vector === "EE") rows.push(row("POWER", "Quota potenza", "kW \u00d7 corrispettivi in \u20ac/kW", currentEnergy === null ? null : bill.POWER.all, regulated("POWER") + offer.POWER, currentEnergy === null ? null : bill.POWER.seller, offer.POWER, detailsOf("POWER", withBill)));
  // Tony (16/11/2026, "classificazione unica", 070789E): the energia reattiva the bill names is its own line of the scontrino,
  // the same amount on both sides (it is in the rete of both columns), never folded into "Altre voci" as a difference.
  const reactive = sumKnown(reactiveLines(input).map((line) => amountOf(line.amount)));
  if (reactive !== null && Math.abs(reactive) >= 0.005) rows.push(row("REACTIVE", "Energia reattiva", "importo stampato in bolletta (uguale nelle due colonne)", withBill ? reactive : null, reactive));
  // Tony (16/11/2026, "costi una tantum e risparmio annuo"): the CTE's one-off fee is its own line, a cost of the first bill of
  // the new supply only, never mixed with "Altre voci" nor with the recurring charges.
  const oneOff = cents(offer.ONE_OFF);
  if (Math.abs(oneOff) >= 0.005) rows.push(row("ONE_OFF", "Corrispettivo una tantum", "dovuto una sola volta, sulla prima bolletta della nuova fornitura", withBill ? 0 : null, oneOff, null, oneOff, detailsOf("ONE_OFF", false)));
  // Whatever the bill does not tie to a quota (a line without unit) and the CTE's one-off fees, so the quotas add up to the same totals.
  const supplyCurrent = currentEnergy === null ? null : currentEnergy + (network ?? 0) + (system ?? 0);
  const supplyOffer = offerEnergy + (offerNetwork ?? 0) + (offerSystem ?? 0);
  const placedCurrent = rows.reduce((total, item) => total + (item.current ?? 0), 0);
  const placedOffer = rows.reduce((total, item) => total + (item.offer ?? 0), 0);
  const otherCurrent = supplyCurrent === null ? null : cents(supplyCurrent - placedCurrent);
  const otherOffer = cents(supplyOffer - placedOffer);
  if (Math.abs(otherCurrent ?? 0) >= 0.01 || Math.abs(otherOffer) >= 0.01) rows.push(row("OTHER", "Altre voci della fornitura", "corrispettivi senza unit\u00e0 in bolletta", otherCurrent, otherOffer));
  const bonus = bonusOf(input);
  if (bonus !== 0 && currentTaxes !== null && offerTaxes !== null) rows.push(row("BONUS", "Bonus sociale", "uguale con ogni fornitore", bonus, bonus));
  if (currentTaxes !== null && offerTaxes !== null) {
    const excise = sumKnown((input.analysis?.components ?? []).filter((line) => line.classification === "ACCISE" && !line.aggregate).map((line) => amountOf(line.amount)));
    if (excise !== null) {
      rows.push(row("EXCISE", "Accise", "kWh \u00d7 aliquota di legge (uguale per ogni fornitore)", excise, excise));
      rows.push(row("VAT", "IVA", "aliquota sull'imponibile", currentTaxes - excise, offerTaxes - excise));
    } else rows.push(row("TAXES", "Imposte e IVA", "accise e IVA", currentTaxes, offerTaxes));
  }
  return rows;
}

const QUOTA_LABEL: Readonly<Record<Quota, string>> = { CONSUMPTION: "quota energia (\u20ac/kWh)", FIXED: "quota fissa (\u20ac/mese)", POWER: "quota potenza (\u20ac/kW)" };
// Scontrino order asked by Tony (26/10): the four Bolletta 2.0 sections first, aggregated, then each charge they contain on its own line.
function withDetails(input: QuoteReceiptInput, rows: readonly QuoteReceiptRow[], hasBill: boolean): readonly QuoteReceiptRow[] {
  const components = (input.analysis?.components ?? []).filter((line) => line.includedInReconciliation !== false && !line.aggregate);
  const consumptionUnit = input.vector === "EE" ? "\u20ac/kWh" : "\u20ac/Smc";
  const entries = (pairs: readonly (readonly [string, string, number | null, number | null])[]): readonly QuoteReceiptDetail[] => {
    const merged = new Map<string, { label: string; current: number | null; offer: number | null }>();
    for (const [key, label, current, offer] of pairs) {
      const entry = merged.get(key) ?? { label, current: null, offer: null };
      // Tony (20/11/2026, ELIOS): two seller charges of one kind ("Quota variabile smart (CVS)", "Quota variabile voci di
      // trasporto") are both named beside their sum.
      const name = label.includes(": ") ? label.slice(label.indexOf(": ") + 2) : "";
      if (current !== null && name && entry.label !== label && !entry.label.includes(name)) entry.label = entry.label.includes(": ") ? `${entry.label}, ${name}` : label;
      if (current !== null) entry.current = (entry.current ?? 0) + current;
      if (offer !== null) entry.offer = (entry.offer ?? 0) + offer;
      merged.set(key, entry);
    }
    return [...merged.entries()].sort(([a], [b]) => (DETAIL_ORDER.indexOf(a) + 1 || 99) - (DETAIL_ORDER.indexOf(b) + 1 || 99)).map(([key, value]) => {
      const missingReason = value.offer === null ? missing.get(key) : undefined;
      return { key, label: value.label, current: hasBill && value.current !== null ? cents(value.current) : null, offer: value.offer === null ? null : cents(value.offer), difference: hasBill && missingReason === undefined ? cents((value.offer ?? 0) - (value.current ?? 0)) : null, ...(missingReason ? { missingReason } : {}) };
    });
  };
  const missing = missingOfficial(input);
  // A household offer's spread covers commercializzazione and sbilanciamento: the bill's own lines for them are compared
  // with the offer's energy line (indice + spread), where the CTE prices them (Tony, 29/10: "lo spread 0,03 è comprensivo").
  const offerPricesApart = (key: string) => sellerComponents(input).some((component) => offerDetail(component) === key);
  const insideSpread = (key: string) => input.householdSpread === true && (key === "COMMERCIALIZATION" || key === "IMBALANCE") && !offerPricesApart(key);
  const spreadNames = [...new Set(components.filter((line) => SELLER_GROUPS.has(line.group ?? "") && insideSpread(billDetail(line)) && amountOf(line.amount) !== null).map((line) => DETAIL_LABEL[billDetail(line)].toLowerCase()))];
  // Charges the bill states only as a unit price of its price formula (Box dell'offerta) are billed inside the energy
  // line: the energy line is then compared with the CTE's energy plus those charges (Tony, 27/10, bolletta BPower).
  const bundled = new Map<string, string>();
  for (const line of input.analysis?.components ?? []) {
    if (line.includedInReconciliation !== false || line.accountingRole !== "DETAIL_INCLUDED_IN_SUBTOTAL" || !SELLER_GROUPS.has(line.group ?? "") || (line.unitPrice === null && line.amount === null)) continue;
    if (!/\//.test(line.amount ?? "") && Math.abs(amountOf(line.amount) ?? 0) >= 1) continue;
    const key = billDetail(line);
    if (key !== "ENERGY" && key !== "PCV" && !components.some((other) => SELLER_GROUPS.has(other.group ?? "") && billDetail(other) === key && amountOf(other.amount) !== null)) bundled.set(key, line.unitPrice ?? (/[.,]\d{4,}/.test(line.amount ?? "") ? String(amountOf(line.amount)) : ""));
  }
  const sellerDetails = entries([
    ...components.filter((line) => SELLER_GROUPS.has(line.group ?? "")).flatMap((line) => { const value = amountOf(line.amount); const key = billDetail(line); return value === null ? [] : [[key, billNamed(key, line), value, null] as const]; }),
    ...sellerExtras(input).flatMap((line) => { const value = amountOf(line.amount); return value === null ? [] : [["CTS", line.description, value, null] as const]; }),
    ...sellerComponents(input).map((component) => { const key = regulatedSide(component) === "DISPATCHING" ? "DISPATCHING" : offerDetail(component); return [key, DETAIL_LABEL[key] ?? key, null, signed(component)] as const; }),
    // A charge the base requires but whose official value is missing still gets its line, with the reason.
    ...[...missing.keys()].map((key) => [key, DETAIL_LABEL[key] ?? key, null, null] as const),
  ]);
  // The energy line then holds every consumption charge the bill does not print on its own (losses included).
  // Tony (28/10): "quello che segni non in bolletta, in effetti si trova dentro il prezzo energia": a seller charge the bill
  // does not print on its own line is billed inside its energy line, Box dell'offerta or not.
  const energyBilled = sellerDetails.some((item) => item.key === "ENERGY" && item.current !== null);
  // Tony (1/11, Be Smart: "ma potrebbe essere già incluso nella parte iniziale, verifica"): the bill's "Mercato della capacità"
  // line bills the regulated charge and the CTE's Capacity Market libero together (0,0032 + 0,0075 €/kWh = 41,32 €), so the
  // libero is compared there, never inside the energy price.
  const capacityBilled = sellerDetails.some((item) => item.key === "CAPACITY" && item.current !== null);
  const inCapacity = (item: QuoteReceiptDetail) => capacityBilled && item.key === "CAPACITY_CTE" && item.current === null;
  const inEnergy = (item: QuoteReceiptDetail) => (bundled.size > 0 || energyBilled) && item.current === null && !inCapacity(item) && !["ENERGY", "PCV", "ONE_OFF", "OPTIONS"].includes(item.key);
  const bundledOffer = sellerDetails.filter(inEnergy).reduce((total, item) => total + (item.offer ?? 0), 0);
  const bundledNames = sellerDetails.filter(inEnergy).map((item) => item.label.replace(/ \(.*\)$/, "").toLowerCase());
  // Tony (1/11, bolletta Elios): "Quota variabile smart (CVS) … 9,45" and "Quota variabile voci di trasporto … 3,78": "dove li
  // hai inseriti". A bill charge the CTE prices inside its spread keeps its own line with the bill's name; the energy line
  // compares the CTE's indice + spread with the bill's energy plus those charges.
  const spreadBilled = sellerDetails.filter((item) => insideSpread(item.key) && item.current !== null && item.offer === null);
  const spreadBilledTotal = spreadBilled.reduce((total, item) => total + (item.current ?? 0), 0);
  const spreadLabelled = sellerDetails.map((item) => {
    if (spreadBilled.includes(item)) return { ...item, difference: null, offerNote: "compreso nello spread della CTE (delibera 386/2025)" };
    if (item.key !== "ENERGY" || spreadNames.length === 0) return item;
    return { ...item, label: `${item.label}, nella CTE comprende anche ${spreadNames.join(" e ")}`, difference: hasBill && item.current !== null && item.offer !== null ? cents(item.offer - item.current - spreadBilledTotal) : item.difference };
  });
  const liberoOffer = sellerDetails.filter(inCapacity).reduce((total, item) => total + (item.offer ?? 0), 0);
  const capacityLabelled = !sellerDetails.some(inCapacity) ? spreadLabelled : spreadLabelled.map((item) => {
    if (inCapacity(item)) return { ...item, difference: null, currentNote: "compreso nel mercato della capacità della bolletta" };
    if (item.key !== "CAPACITY" || item.current === null) return item;
    return { ...item, label: `${item.label}, in bolletta comprende anche il capacity market libero`, difference: hasBill && item.offer !== null && !item.missingReason ? cents(item.offer + liberoOffer - item.current) : null };
  });
  // Tony (1/11, "credo che le differenze siano errate"): the energy line showed 141,34 € against 148,23 € with a difference of
  // +47,78 €, because the bill's energy price also holds commercializzazione, sbilanciamento, dispacciamento and capacity that the
  // CTE lists apart. The energy line now shows no difference of its own; a comparison line right after the CTE's parts states
  // both sides (bill energy price against CTE energy plus those charges) and their difference. The columns still add up.
  const seller: readonly QuoteReceiptDetail[] = bundled.size === 0 && !energyBilled ? capacityLabelled : capacityLabelled.flatMap((item) => {
    if (inEnergy(item)) return [{ ...item, difference: null, currentNote: `compreso nel prezzo energia della bolletta${bundled.get(item.key) ? ` (${bundled.get(item.key)} €/kWh)` : ""}` }];
    if (item.key !== "ENERGY" || item.current === null || item.missingReason || bundledNames.length === 0) return [item];
    return [{ ...item, label: `${item.label}, in bolletta comprende anche ${bundledNames.join(", ")}`, difference: null }];
  });
  const energyLine = seller.find((item) => item.key === "ENERGY");
  const comparable = energyLine !== undefined && energyLine.current !== null && energyLine.offer !== null && bundledNames.length > 0 && !energyLine.missingReason && !sellerDetails.some((other) => inEnergy(other) && other.missingReason);
  const lastBundled = comparable ? Math.max(...seller.map((item, index) => inEnergy(item) || item.key === "ENERGY" ? index : -1)) : -1;
  const compareLine: QuoteReceiptDetail | null = comparable && hasBill ? { key: "ENERGY_COMPARISON", label: `Confronto energia: prezzo energia della bolletta contro energia della CTE ${euroText(energyLine.offer ?? 0)} + ${bundledNames.join(", ")}`, current: null, offer: null, currentNote: `bolletta ${euroText(energyLine.current ?? 0)}`, offerNote: `CTE ${euroText(cents((energyLine.offer ?? 0) + bundledOffer))}`, difference: cents((energyLine.offer ?? 0) + bundledOffer - (energyLine.current ?? 0)), unitBasis: { current: energyLine.current ?? 0, offer: cents((energyLine.offer ?? 0) + bundledOffer) } } : null;
  const sellerWithComparison: readonly QuoteReceiptDetail[] = compareLine ? [...seller.slice(0, lastBundled + 1), compareLine, ...seller.slice(lastBundled + 1)] : seller;
  const label = (quota: Quota | null) => quota ? QUOTA_LABEL[quota].replace("\u20ac/kWh", consumptionUnit) : "altre voci";
  const regulated = (group: string, side: "NETWORK" | "SYSTEM") => {
    const official = officialOf(input, side);
    return entries([
      ...components.filter((line) => line.group === group).flatMap((line) => {
        const value = amountOf(line.amount); if (value === null) return [];
        const quota = billQuota(line);
        return [[quota ?? "OTHER", label(quota), value, official.length ? null : value] as const];
      }),
      ...official.map((component) => { const quota = regulatedQuota(component); return [quota, label(quota), null, signed(component)] as const; }),
      ...(side === "NETWORK" ? reactiveLines(input).map((line) => ["REACTIVE", DETAIL_LABEL.REACTIVE, amountOf(line.amount), amountOf(line.amount)] as const) : []),
    ]);
  };
  const excise = sumKnown(components.filter((line) => line.classification === "ACCISE").map((line) => amountOf(line.amount)));
  return rows.map((row) => {
    const difference = row.current === null || row.offer === null ? null : cents(row.offer - row.current);
    if (row.key === "ENERGY") return { ...row, difference, details: reconcileSellerFixed(sellerWithComparison) };
    if (row.key === "NETWORK") return { ...row, difference, details: regulated("REGULATED_NETWORK", "NETWORK") };
    if (row.key === "SYSTEM") return { ...row, difference, details: regulated("SYSTEM_CHARGES", "SYSTEM") };
    if (row.key === "BONUS") return { ...row, difference, details: [] };
    if (row.current === null || row.offer === null || excise === null) return { ...row, difference, details: [] };
    // Excise follows the kWh and is the same for every supplier; VAT follows the new taxable amount.
    return { ...row, difference, details: [
      { key: "EXCISE", label: "Accise", current: excise, offer: excise, difference: 0 },
      { key: "VAT", label: "IVA", current: cents(row.current - excise), offer: cents(row.offer - excise), difference: cents(row.offer - row.current) },
    ] };
  });
}

// Tony (31/10, MACRI) had the bill's transport set to the ARERA value and the rest moved to the vendita when only the sintetica
// was read. Tony (19/11/2026, 072248E) withdrew it: without the fattura di dettaglio nothing documents that move, so the
// derived transport is "non verificabile" and the gap is exposed per quota (see aggregateGaps); with the dettaglio, its own
// lines give the split (see summaryDetailComparison). No amount is ever moved between vendita and rete to make totals match.

// Tony (1/11, "attenersi all'originale"): the bill column follows the quadro sintetico as printed. When the lines read from
// the detail give another spesa per la vendita, rete e oneri or imposte, the printed summary wins; the transport is then the
// printed rete e oneri less the oneri read, the same split the bill uses.
// Tony (19/11/2026) integrates it: with a fattura di dettaglio of the same document whose lines add up to the same total, the
// detail prevails for the split between vendita, trasporto and oneri (keepDetailSplit); the sintetica stays the total.
function anchoredToPrintedSummary(input: QuoteReceiptInput, keepDetailSplit = false): QuoteReceiptInput {
  const analysis = input.analysis;
  const printed = analysis?.totals.printedSummary;
  if (!analysis || !printed) return input;
  const totals = analysis.totals;
  const differs = (a: number | null, b: number | null) => a !== null && (b === null || Math.abs(a - b) > 0.02);
  const seller = sumKnown([totals.sellerEnergyTotal, totals.sellerCommercializationTotal, totals.sellerOtherTotal]);
  const reactive = sumKnown(reactiveLines(input).map((line) => amountOf(line.amount)));
  const regulated = sumKnown([totals.regulatedNetworkTotal, totals.systemChargesTotal]);
  const next = { ...totals };
  if (!keepDetailSplit && differs(printed.seller, seller)) Object.assign(next, { sellerEnergyTotal: cents((printed.seller ?? 0) - (totals.sellerCommercializationTotal ?? 0) - (totals.sellerOtherTotal ?? 0)) });
  if (!keepDetailSplit && differs(printed.networkAndSystem, regulated) && differs(printed.networkAndSystem, regulated === null ? null : cents(regulated + (reactive ?? 0)))) Object.assign(next, { regulatedNetworkTotal: cents((printed.networkAndSystem ?? 0) - (totals.systemChargesTotal ?? 0)) });
  if (differs(printed.taxes, totals.taxTotal)) Object.assign(next, { taxTotal: printed.taxes, fiscalTotal: printed.taxes });
  return next === totals || JSON.stringify(next) === JSON.stringify(totals) ? input : { ...input, analysis: { ...analysis, totals: next } };
}

// Tony (1/11, "le quote fisse e le quote potenza credo che li conteggi due volte"): when the bill prints only "spesa per la rete
// e gli oneri generali di sistema" per quota and no oneri line was read, those amounts are transport AND oneri. Shown whole as
// transport they looked 46,75 EUR above ARERA while the oneri column stayed empty. The oneri are regulated and equal for
// every supplier: each quota is split into the ARERA oneri of the period and the rest, transport; the total stays as printed.
function splitPrintedNetworkAndSystem(input: QuoteReceiptInput): QuoteReceiptInput {
  const analysis = input.analysis;
  if (!analysis) return input;
  const live = (line: BillEconomicComponent) => !line.aggregate && line.includedInReconciliation !== false && amountOf(line.amount) !== null;
  const combined = analysis.components.filter((line) => live(line) && line.group === "REGULATED_NETWORK" && /rete e (?:per )?(?:gli )?oneri/i.test(`${line.description} ${line.rawDescription ?? ""}`));
  const official = officialOf(input, "SYSTEM");
  if (!combined.length || !official.length || analysis.components.some((line) => live(line) && line.group === "SYSTEM_CHARGES")) return input;
  const oneriOf = (quota: Quota) => cents(official.filter((component) => regulatedQuota(component) === quota).reduce((total, component) => total + signed(component), 0));
  const write = (value: number) => value.toFixed(2).replace(".", ",");
  const replaced = new Map<string, BillEconomicComponent>();
  const added: BillEconomicComponent[] = [];
  const done = new Set<Quota>();
  for (const line of combined) {
    const quota = billQuota(line);
    if (quota === null || done.has(quota)) continue;
    const oneri = oneriOf(quota);
    const value = amountOf(line.amount) ?? 0;
    if (oneri <= 0 || oneri > value + 0.01) continue;
    done.add(quota);
    replaced.set(line.lineId, { ...line, amount: write(value - oneri), origin: "CALCULATED", derivation: `${write(value)} € (rete e oneri stampati) − ${write(oneri)} € (oneri ARERA del periodo) = ${write(value - oneri)} €` });
    added.push({ ...line, lineId: `${line.lineId}_ONERI`, classification: "ARERA_SYSTEM_CHARGES", group: "SYSTEM_CHARGES", amount: write(oneri), description: `${line.description} - oneri generali di sistema (valori ARERA del periodo)`, origin: "ASSUMED", derivation: "oneri generali di sistema ARERA del periodo sulla stessa quota" });
  }
  if (!added.length) return input;
  const moved = cents(added.reduce((total, line) => total + (amountOf(line.amount) ?? 0), 0));
  const totals = analysis.totals;
  return { ...input, analysis: { ...analysis, components: [...analysis.components.map((line) => replaced.get(line.lineId) ?? line), ...added], totals: { ...totals, regulatedNetworkTotal: totals.regulatedNetworkTotal === null ? null : cents(totals.regulatedNetworkTotal - moved), systemChargesTotal: cents((totals.systemChargesTotal ?? 0) + moved) } } };
}

export function buildQuoteReceipt(original: QuoteReceiptInput): QuoteReceipt {
  const summaryDetail = summaryDetailComparison(original);
  const input = splitPrintedNetworkAndSystem(anchoredToPrintedSummary(original, summaryDetail.status === "DETAIL_PREVAILS"));
  const receipt = gasOfficialMissing(input, withCommercialDiscount(buildReceipt(input), original.commercialDiscount));
  return summaryDetail.status === "SUMMARY_ONLY" && summaryDetail.note === null ? receipt : { ...receipt, summaryDetail };
}

// Lines of the quadro sintetico, or obtained from it by difference: never a printed transport, vendita or oneri of their own.
const SUMMARY_DERIVED_CODES = new Set(["NETWORK_FROM_SUMMARY", "NETWORK_AND_SYSTEM_FROM_TOTAL"]);
const isSummaryLine = (line: BillLine): boolean => SUMMARY_DERIVED_CODES.has(line.normalizedCode) || /di cui spesa per la (?:vendita|rete)/i.test(`${line.description} ${line.rawDescription ?? ""}`);
const QUOTA_NAME: Readonly<Record<Quota, string>> = { CONSUMPTION: "quota per consumi", FIXED: "quota fissa", POWER: "quota potenza" };

/**
 * Tony (19/11/2026, "approvazione intervento minimo lettura fatture"): the sintetica stays authoritative for the total; the
 * dettaglio of the same document prevails for the split of the economic components. The detail prevails only when it has
 * vendita, trasporto and oneri lines of its own and they add up to the sintetica's vendita plus rete e oneri: otherwise the
 * two are not shown to be the same money and nothing is associated. Differences are exposed, never applied to the documents.
 */
export function summaryDetailComparison(input: Pick<QuoteReceiptInput, "analysis">): SummaryDetailComparison {
  const analysis = input.analysis;
  const printed = analysis?.totals.printedSummary;
  const summary = { seller: printed?.seller ?? null, networkAndSystem: printed?.networkAndSystem ?? null };
  const components = analysis?.components ?? [];
  const live = components.filter((line) => liveLine(line) && !isSummaryLine(line) && line.origin !== "ASSUMED");
  const sellerLines = live.filter((line) => SELLER_GROUPS.has(line.group ?? ""));
  const networkLines = live.filter((line) => line.group === "REGULATED_NETWORK");
  const systemLines = live.filter((line) => line.group === "SYSTEM_CHARGES");
  const total = (lines: readonly BillLine[]) => lines.length ? cents(lines.reduce((sum, line) => sum + (amountOf(line.amount) ?? 0), 0)) : null;
  const detail = { seller: total(sellerLines), network: total(networkLines), system: total(systemLines) };
  if (!sellerLines.length || !networkLines.length || !systemLines.length) return { status: "SUMMARY_ONLY", summary, detail, quotas: [], note: null };
  const detailSupply = cents((detail.seller ?? 0) + (detail.network ?? 0) + (detail.system ?? 0));
  const summarySupply = summary.seller === null || summary.networkAndSystem === null ? null : cents(summary.seller + summary.networkAndSystem);
  // A bill without quadro sintetico has nothing to differ from: its detail lines are the bill's lines. A sintetica printing only
  // one of vendita and rete e oneri cannot show the detail is the same money: its split is kept, as before.
  if (summary.seller === null && summary.networkAndSystem === null) return { status: "DETAIL_PREVAILS", summary, detail, quotas: [], note: null };
  if (summarySupply === null) return { status: "INCOHERENT", summary, detail, quotas: [], note: "la sintetica non stampa sia la vendita sia la rete e oneri: la corrispondenza con le voci di dettaglio non è dimostrata, vale la ripartizione della sintetica" };
  if (Math.abs(detailSupply - summarySupply) > 0.02) {
    return { status: "INCOHERENT", summary, detail, quotas: [], note: `le voci di dettaglio lette sommano ${euroText(detailSupply)} tra vendita, trasporto e oneri, la sintetica ${euroText(summarySupply)}: corrispondenza non dimostrata, vale la ripartizione della sintetica` };
  }
  const summaryOf = (pattern: RegExp, quota: Quota): number | null => {
    const lines = components.filter((line) => pattern.test(`${line.description} ${line.rawDescription ?? ""}`) && billQuota(line) === quota && amountOf(line.amount) !== null);
    return lines.length ? cents(amountOf(lines[0].amount) ?? 0) : null;
  };
  const quotas: SummaryDetailQuotaDifference[] = [];
  for (const quota of ["CONSUMPTION", "FIXED", "POWER"] as const) {
    const detailSeller = total(sellerLines.filter((line) => billQuota(line) === quota)) ?? 0;
    const detailRegulated = cents((total(networkLines.filter((line) => billQuota(line) === quota)) ?? 0) + (total(systemLines.filter((line) => billQuota(line) === quota)) ?? 0));
    const summarySeller = summaryOf(/di cui spesa per la vendita/i, quota);
    const summaryRegulated = summaryOf(/di cui spesa per la rete/i, quota);
    const differs = (printedValue: number | null, detailValue: number) => Math.abs((printedValue ?? 0) - detailValue) >= 0.01;
    if (differs(summarySeller, detailSeller) || differs(summaryRegulated, detailRegulated)) quotas.push({ quota, label: QUOTA_NAME[quota], summarySeller, detailSeller, summaryNetworkAndSystem: summaryRegulated, detailNetworkAndSystem: detailRegulated });
  }
  const moved = quotas.map((item) => `${euroText(Math.abs(cents(item.detailSeller - (item.summarySeller ?? 0))))} della ${item.label}`);
  const note = quotas.length ? `la sintetica ripartisce diversamente tra vendita e rete e oneri ${moved.join(", ")}; prevalgono le voci di dettaglio, il totale resta quello della sintetica` : null;
  return { status: "DETAIL_PREVAILS", summary, detail, quotas, note };
}

/** The bill's transport derived by difference from the sintetica's "rete e oneri", against the ARERA transport, per quota. */
function aggregateGaps(input: QuoteReceiptInput, derivedLines: readonly BillLine[]): readonly AggregateGap[] {
  const official = officialOf(input, "NETWORK");
  const gaps: AggregateGap[] = [];
  for (const quota of ["CONSUMPTION", "FIXED", "POWER"] as const) {
    const lines = derivedLines.filter((line) => billQuota(line) === quota);
    const components = official.filter((component) => regulatedQuota(component) === quota);
    if (!lines.length || !components.length) continue;
    const derived = cents(lines.reduce((sum, line) => sum + (amountOf(line.amount) ?? 0), 0));
    const value = cents(components.reduce((sum, component) => sum + signed(component), 0));
    gaps.push({ quota, label: QUOTA_NAME[quota], derived, official: value, gap: cents(derived - value) });
  }
  return gaps;
}

/**
 * Tony (18/12/2026, motore GAS, regole 5–6): the gas comparison is complete only when the network, the oneri and the taxes are
 * calculated from official sources. The engine prices the materia gas only (PSV + CTE); no ARERA gas tariffs (distribuzione,
 * misura, trasporto and oneri of the PdR's ambito tariffario) and no excise/regional surcharge rates are archived: those rows
 * repeat the bill's amounts, so the total is provisional and the saving «Confronto non determinabile».
 */
export const GAS_OFFICIAL_MISSING: readonly string[] = [
  "spesa per la rete e gli oneri generali di sistema del gas (tariffe ARERA di distribuzione, misura, trasporto e oneri dell'ambito tariffario del PdR non in archivio: riportati gli importi della bolletta solo come riferimento)",
  "accise e addizionale regionale sul gas (aliquote per scaglione di consumo e regione non calcolate dal motore: riportate quelle della bolletta solo come riferimento)",
];
/** Audit 23/12/2026 (Tony 18/11: «Mai 22% automatico»): when the bill prints no IVA rate and the operator chose none, the rate
 *  used for the offer is only an estimate: the offer's taxes are not determinable and the saving is not final. */
/** Collaudo economico 23/12/2026 (D8, Tony 15/11): the offer's excise could not be computed by law. */
/** Collaudo economico 23/12/2026 (D4): bill lines outside the comparison that are neither compared nor excluded. */
export const COMPARISON_BASE_INCOMPLETE = "base del confronto incompleta: voci della bolletta non classificate, fuori dal confronto";
export const OFFER_EXCISE_MISSING = "accise dell'offerta";
export const VAT_RATE_NOT_PRINTED = "IVA dell'offerta (aliquota non esposta in bolletta: va indicata dall'operatore, mai applicata in automatico)";
function gasOfficialMissing(input: QuoteReceiptInput, receipt: QuoteReceipt): QuoteReceipt {
  // Collaudo economico 23/12/2026 (D4, Axpo: «Quota per consumi – totale 198 €» not classified, saving shown as determined on
  // 118,77 of 314,08 €). Lines the analysis could not classify that stay outside the compared amounts make the comparison base
  // incomplete: the saving is not final and the lines are named. Lines already inside a total that reconciles do not block.
  const printedTotal = input.analysis?.totals?.billTotal ?? null;
  const reconciliation = receipt.status === "COMPLETE" && receipt.unclassified?.length ? invoiceReconciliation(receipt.currentTotal, receipt.excluded ?? [], printedTotal, receipt.unclassified) : null;
  // Outside the compared amounts: counting them brings the compared base closer to the printed total (Axpo 118,77 + 198 against
  // 314,08). Enel (perequativi already inside a compared total equal to the printed one, canone outside it) is not this case.
  const unclassifiedSum = (receipt.unclassified ?? []).reduce((total, item) => total + item.amount, 0);
  const outsideCompared = reconciliation !== null && Math.abs(reconciliation.gap - unclassifiedSum) < Math.abs(reconciliation.gap);
  if (reconciliation?.status === "NON_RICONCILIATA" && outsideCompared) receipt = { ...receipt, officialMissing: [...(receipt.officialMissing ?? []), `${COMPARISON_BASE_INCOMPLETE} (${receipt.unclassified!.map((item) => `${item.label} ${item.amount.toFixed(2).replace(".", ",")} €`).join("; ")})`] };
  if (receipt.vatRateEstimated) receipt = { ...receipt, officialMissing: [...(receipt.officialMissing ?? []), VAT_RATE_NOT_PRINTED] };
  if (input.vector === "EE" && input.offerExcise?.status === "NOT_DETERMINABLE" && receipt.status === "COMPLETE") receipt = { ...receipt, officialMissing: [...(receipt.officialMissing ?? []), `${OFFER_EXCISE_MISSING} (${input.offerExcise.reason}: riportate quelle della bolletta solo come riferimento)`] };
  if (input.vector === "GAS") return { ...receipt, officialMissing: [...GAS_OFFICIAL_MISSING, ...(receipt.vatRateEstimated ? [VAT_RATE_NOT_PRINTED] : [])] };
  // Tony (5/11 e 24/11/2026, decisione B; collaudo 22/12/2026): network and oneri come only from the ARERA tables of the
  // period. When the engine could not apply them, the offer column repeats the bill's amounts only as a reference: the
  // saving is provisional on the screen too, as the server already says (comparison-facts.ts, OFFICIAL_VALUE_MISSING).
  const regulated = (input.warnings ?? []).some((warning) => warning.startsWith("OFFICIAL_VALUE_MISSING:REGULATED:"));
  return regulated ? { ...receipt, officialMissing: [...(receipt.officialMissing ?? []), `spesa per la rete e gli oneri generali di sistema (${regulatedUnavailable(input)}: riportati gli importi della bolletta solo come riferimento)`] } : receipt;
}

function buildReceipt(input: QuoteReceiptInput): QuoteReceipt {
  // Regulated dispatching (domestic TIDE) belongs to the materia energia even though the engine prices it as regulated.
  const regulatedDispatching = (input.offerComponents ?? []).filter((component) => regulatedSide(component) === "DISPATCHING").reduce((total, component) => total + signed(component), 0);
  const offerEnergy = cents(input.offerSupplyCost + regulatedDispatching);
  const totals = input.analysis?.totals ?? null;
  const extras = sumKnown(sellerExtras(input).map((line) => amountOf(line.amount)));
  const currentEnergy = totals ? sumKnown([totals.sellerEnergyTotal, totals.sellerCommercializationTotal, totals.sellerOtherTotal, extras]) : null;
  const billNetwork = totals?.regulatedNetworkTotal ?? null;
  const reactive = sumKnown(reactiveLines(input).map((line) => amountOf(line.amount)));
  const network = billNetwork === null && reactive === null ? null : cents((billNetwork ?? 0) + (reactive ?? 0));
  const system = totals?.systemChargesTotal ?? null;
  // Prior-period adjustments are one item, as in the bill's own summary ("Ricalcoli").
  const recalculations = otherItems(input).filter((line) => line.classification === "RICALCOLI");
  const excluded = [
    ...(recalculations.length ? [{ label: "Ricalcoli e conguagli dei mesi precedenti", amount: cents(recalculations.reduce((total, line) => total + (amountOf(line.amount) ?? 0), 0)) }] : []),
    // Collaudo economico 23/12/2026: only the bill's extraordinary items are «partite escluse». A line the analysis cannot
    // classify, a Terna reference or a quota total is not an excluded item: it stays visible as unclassified and the
    // reconciliation says so, never presented to the customer as a legitimate exclusion.
    ...otherItems(input).filter((line) => EXCLUDED_CLASSES.has(line.classification) && !isCts(line) && Math.abs(amountOf(line.amount) ?? 0) >= 0.005).map((line) => ({ label: billComponentLabel(line), amount: amountOf(line.amount) ?? 0 })),
  ];
  const unclassified = otherItems(input).filter((line) => !EXCLUDED_CLASSES.has(line.classification) && !SUMMARY_CLASSES.has(line.classification) && line.classification !== "RICALCOLI" && line.classification !== "BONUS" && !isCts(line) && Math.abs(amountOf(line.amount) ?? 0) >= 0.005).map((line) => ({ label: billComponentLabel(line), amount: amountOf(line.amount) ?? 0 }));
  const officialNetwork = officialOf(input, "NETWORK");
  const officialSystem = officialOf(input, "SYSTEM");
  const hasOfficial = officialNetwork.length + officialSystem.length > 0;
  const rawCheck = { NETWORK: officialCheck(billNetwork, officialNetwork, hasOfficial, regulatedUnavailable(input)), SYSTEM: officialCheck(system, officialSystem, hasOfficial, regulatedUnavailable(input)) };
  // Tony (19/11/2026): a transport or oneri amount the bill does not print on its own line (derived from the sintetica's
  // "rete e oneri", or the ARERA oneri assumed to split it) is not a billed value: never a "maggiore addebito ARERA".
  const regulatedLines = (input.analysis?.components ?? []).filter((line) => liveLine(line) && (line.group === "REGULATED_NETWORK" || line.group === "SYSTEM_CHARGES"));
  const derivedNetwork = regulatedLines.filter((line) => line.group === "REGULATED_NETWORK" && (isSummaryLine(line) || line.origin === "ASSUMED"));
  const assumedSystem = regulatedLines.filter((line) => line.group === "SYSTEM_CHARGES" && line.origin === "ASSUMED");
  const notVerifiable = (current: OfficialCheck, reason: string, gaps?: readonly AggregateGap[]): OfficialCheck => current.official === null ? current : { status: "NOT_VERIFIABLE", official: current.official, difference: null, reason, ...(gaps ? { aggregateGaps: gaps } : {}) };
  const check = {
    NETWORK: derivedNetwork.length && input.printedNetwork !== null && input.printedNetwork !== undefined ? { ...officialCheck(input.printedNetwork, officialNetwork, hasOfficial, regulatedUnavailable(input)), reason: "controllo sul trasporto stampato separatamente in bolletta" }
      : derivedNetwork.length ? notVerifiable(rawCheck.NETWORK, "trasporto non stampato separatamente: ricavato per differenza dalla spesa per la rete e gli oneri della sintetica, non è un importo addebitato", aggregateGaps(input, derivedNetwork).filter((gap) => Math.abs(gap.gap) >= 0.01)) : rawCheck.NETWORK,
    SYSTEM: assumedSystem.length ? notVerifiable(rawCheck.SYSTEM, "oneri non stampati tra le voci della bolletta: assunti pari ai valori ARERA del periodo per separarli dal trasporto") : rawCheck.SYSTEM,
  };
  // Tony (27/11/2026, attività 06): without the BTA6 power quota the ARERA amounts are partial: no check against the bill.
  if ((input.warnings ?? []).some((item) => item.startsWith("OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:"))) {
    const partial = "quota potenza BTA6 non determinabile: valori ARERA parziali, confronto con la bolletta non eseguito";
    check.NETWORK = notVerifiable(check.NETWORK, partial);
    check.SYSTEM = notVerifiable(check.SYSTEM, partial);
  }
  const offerNetwork = hasOfficial ? cents((check.NETWORK.official ?? 0) + (reactive ?? 0)) : network;
  const offerSystem = hasOfficial ? check.SYSTEM.official ?? 0 : system;
  const printedRate = input.analysis ? billVatRate(input.analysis) : null;
  const vatRate = printedRate ?? (input.domestic && input.vector === "EE" ? 0.1 : 0.22);
  // Tony 18/11 (regola IVA definitiva, supera il 3/11 «busines sempre 22»): «Simulazione commerciale = inizialmente stessa
  // configurazione IVA della bolletta … Mai 22% automatico per mancanza di dichiarazione». Collaudo economico 23/12/2026: the bill's
  // printed rate, unless the operator chooses another one for the customer.
  const chosenRate = input.offerVatRate ?? null;
  const exciseLines = sumKnown((input.analysis?.components ?? []).filter((line) => line.classification === "ACCISE" && !line.aggregate).map((line) => amountOf(line.amount)));
  // Tony (29/10, fattura dettagliata BPower): the detailed bill lists the charges with their IVA rate but no IVA amount. Its
  // taxes are then the excise only, and the bill's IVA is the rate on the same taxable amount, as for the new offer.
  const vatPrinted = (input.analysis?.components ?? []).some((line) => line.classification === "IVA");
  const exciseOnly = !vatPrinted && exciseLines !== null && totals?.taxTotal !== null && totals?.taxTotal !== undefined && Math.abs(totals.taxTotal - exciseLines) < 0.01;
  // The bonus line is the same on both sides and the IVA is charged after it, as on the bill (see bonusOf).
  const bonusTotal = bonusOf(input);
  const currentTaxes = totals?.taxTotal === null || totals?.taxTotal === undefined ? null : exciseOnly && currentEnergy !== null
    ? cents(totals.taxTotal + (currentEnergy + (network ?? 0) + (system ?? 0) + bonusTotal + totals.taxTotal) * vatRate)
    : totals.taxTotal;
  const taxesIncluded = currentTaxes !== null && currentEnergy !== null;
  // Without excise lines on the bill, excise is what is left of the taxes once VAT at the bill's rate is taken out.
  const excise = !taxesIncluded ? null : exciseLines ?? Math.max(0, cents((currentTaxes - (currentEnergy + (network ?? 0) + (system ?? 0) + bonusTotal) * vatRate) / (1 + vatRate)));
  // The bill's own rate keeps the bill's VAT and moves it only with the supply cost, as before.
  const supplyDelta = taxesIncluded ? offerEnergy + (offerNetwork ?? 0) + (offerSystem ?? 0) - (currentEnergy + (network ?? 0) + (system ?? 0)) : 0;
  const lawExcise = input.vector === "EE" && input.offerExcise?.status === "DETERMINED" ? input.offerExcise.amount : null;
  const offerTaxes = !taxesIncluded ? null
    // D8: the offer's own excise by law, plus IVA on supply and excise (art. 13 DPR 633/1972 base), at the offer's rate.
    : lawExcise !== null ? cents(lawExcise + (offerEnergy + (offerNetwork ?? 0) + (offerSystem ?? 0) + bonusTotal + lawExcise) * (chosenRate ?? vatRate))
    : chosenRate === null || excise === null || Math.abs(chosenRate - vatRate) < 0.0001
      ? cents(currentTaxes + supplyDelta * vatRate)
      : cents(excise + (offerEnergy + (offerNetwork ?? 0) + (offerSystem ?? 0) + bonusTotal + excise) * chosenRate);
  const exciseCheck = lawExcise !== null && input.offerExcise?.status === "DETERMINED" ? { bill: exciseLines, computed: lawExcise, difference: exciseLines === null ? null : cents(exciseLines - lawExcise), source: input.offerExcise.source } : null;
  const rows: QuoteReceiptRow[] = [
    // Voci di spesa as the bill names them from 1/4/2026 (delibera 386/2025 art. 4.1.b, 315/2024; Tony, 29/10).
    { key: "ENERGY", label: input.vector === "EE" ? "Spesa per la vendita di energia elettrica" : "Spesa per la vendita di gas naturale", current: currentEnergy, offer: offerEnergy },
    { key: "NETWORK", label: input.vector === "EE" ? "Spesa per la tariffa per l'uso della rete elettrica" : "Spesa per la tariffa per l'uso della rete del gas naturale", current: network, offer: offerNetwork },
    { key: "SYSTEM", label: "Spesa per gli oneri generali di sistema", current: system, offer: offerSystem },
    ...(bonusTotal !== 0 && taxesIncluded ? [{ key: "BONUS" as const, label: "Bonus sociale (uguale con ogni fornitore)", current: bonusTotal, offer: bonusTotal }] : []),
    { key: "TAXES", label: "Imposte (accise e IVA)", current: taxesIncluded ? currentTaxes : null, offer: offerTaxes },
  ];
  const bonusShown = bonusTotal !== 0 && taxesIncluded ? bonusTotal : 0;
  const oneOffNet = cents((input.offerComponents ?? []).filter((component) => offerQuota(component) === "ONE_OFF").reduce((total, component) => total + signed(component), 0));
  const oneOffTaxes = taxesIncluded ? cents(oneOffNet * (chosenRate ?? vatRate)) : 0;
  const oneOff = Math.abs(oneOffNet) >= 0.005 ? { net: oneOffNet, taxes: oneOffTaxes, total: cents(oneOffNet + oneOffTaxes) } : null;
  if (currentEnergy === null) {
    return { status: "OFFER_ONLY", rows: withBta6PowerMissing(input, withDetails(input, rows, false)), currentTotal: null, offerTotal: null, savings: null, savingsPercent: null, taxesIncluded: false, vatRate: null, vatRateEstimated: false, validUntil: input.validUntil, quotas: quotasOf(input, null, offerEnergy, network, system, null, null, offerNetwork, offerSystem), officialCheck: check, excluded, ...(unclassified.length ? { unclassified } : {}), undetermined: undeterminedOf(input), oneOff: oneOff && { ...oneOff, taxes: 0, total: oneOff.net } };
  }
  const currentTotal = cents(currentEnergy + (network ?? 0) + (system ?? 0) + bonusShown + (taxesIncluded ? currentTaxes : 0));
  const offerTotal = cents(offerEnergy + (offerNetwork ?? 0) + (offerSystem ?? 0) + bonusShown + (offerTaxes ?? 0));
  const savings = cents(currentTotal - offerTotal);
  const savingsPercent = currentTotal > 0 ? Math.round((savings / currentTotal) * 1000) / 10 : null;
  return { status: "COMPLETE", rows: withBta6PowerMissing(input, withDetails(input, rows, true)), currentTotal, offerTotal, savings, savingsPercent, taxesIncluded, vatRate: taxesIncluded ? chosenRate ?? vatRate : null, vatRateEstimated: taxesIncluded && chosenRate === null && printedRate === null, billVatRate: taxesIncluded ? vatRate : null, validUntil: input.validUntil, quotas: quotasOf(input, currentEnergy, offerEnergy, network, system, taxesIncluded ? currentTaxes : null, offerTaxes, offerNetwork, offerSystem), officialCheck: check, excluded, ...(unclassified.length ? { unclassified } : {}), ...(exciseCheck ? { exciseCheck } : {}), undetermined: undeterminedOf(input), oneOff };
}

/**
 * The spread a household bill really charges on top of the index, losses included: (seller's consumption quota − index ×
 * (1 + losses) − CDISPD) ÷ kWh. From 1 April 2026 a household CTE states one spread covering every cost outside the index,
 * sbilanciamento and commercializzazione included, "al lordo delle perdite di rete" (delibera 386/2025/R/com, Codice di
 * condotta commerciale art. 5.1.a): this is the number to compare with it (Tony, 29/10, bolletta Casa Protetta: 0,02 billed
 * as (PUN + 0,02) × 1,10 against 0,03 in the CTE). Null unless the simulation priced the index and the household CDISPD.
 */
export function effectiveBillSpread(receipt: Pick<QuoteReceipt, "quotas">, components: readonly QuoteReceiptOfferComponent[]): number | null {
  const seller = receipt.quotas.find((quota) => quota.key === "CONSUMPTION")?.currentSeller ?? null;
  const index = components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD");
  const cdispd = components.filter((component) => component.formulaId === "REGULATED_DOMESTIC_CDISPD_RATE_TIMES_KWH" || /CDISPD/.test(component.label ?? ""));
  if (seller === null || !index.length || !cdispd.length) return null;
  const kwh = index.reduce((total, component) => total + Number(component.formulaInputs?.quantityKwh ?? 0), 0);
  const indexCost = index.reduce((total, component) => total + Number(component.formulaInputs?.punEurPerMwh ?? 0) / 1000 * Number(component.formulaInputs?.quantityKwh ?? 0), 0);
  const loss = Number(components.find((component) => component.formulaInputs?.kind === "LOSSES")?.formulaInputs?.lossFactor ?? 0);
  if (!(kwh > 0)) return null;
  return Math.round((seller - indexCost * (1 + loss) - cdispd.reduce((total, component) => total + signed(component), 0)) / kwh * 1e6) / 1e6;
}

/** Whether the bill's regulated charges match the official ARERA (network, system charges) and Terna (dispatching, capacity) values of the period. */
// Excise and VAT are not checked: the same excise applies to every supplier and the VAT rate is the customer's (Tony, 26/10).
export type RegulatedDomain = "NETWORK" | "SYSTEM_CHARGES" | "DISPATCHING" | "CAPACITY_MARKET";
export interface RegulatedVerification { readonly status: "VERIFIED" | "DIFFERENCE" | "NOT_VERIFIABLE" | "NOT_AVAILABLE"; readonly checked: number; readonly difference: number; readonly reason: string | null }
const VERIFIED = new Set(["MATCH", "ROUNDING_DIFFERENCE"]);
const DIFFERENT = new Set(["MISMATCH", "OVERCHARGE", "UNDERCHARGE"]);
const REASON: Readonly<Record<string, string>> = {
  REGULATORY_SOURCE_MISSING: "manca il valore ufficiale del periodo in archivio", SCOPE_UNDETERMINED: "tipologia cliente non determinata", CUSTOMER_SCOPE_UNDETERMINED: "tipologia cliente non determinata",
  QUANTITY_MISSING: "quantit\u00e0 non letta in bolletta", UNIT_PRICE_MISSING: "prezzo unitario non letto in bolletta", AGGREGATED_BILL_LINE: "voce aggregata in bolletta", UNIT_SEMANTICS_INCONSISTENT: "unit\u00e0 di misura incoerente",
  INSUFFICIENT_DOCUMENT_DATA: "dati della bolletta insufficienti", SOURCE_AUTHORITY_NOT_IMPLEMENTED: "fonte ufficiale non ancora collegata", FORMULA_MISSING: "formula non disponibile",
};
function domainOf(line: BillRegulatoryAuditDTO["lines"][number]): RegulatedDomain | null {
  const mapped = referenceDomainForComponent(line.code);
  if (mapped === "NETWORK" || mapped === "SYSTEM_CHARGES" || mapped === "DISPATCHING" || mapped === "CAPACITY_MARKET") return mapped;
  if (line.category === "DISPATCHING" || line.category === "CAPACITY_MARKET") return line.category;
  if (line.category === "REGULATED_ARERA") return /asos|arim|uc3|uc6|oneri/i.test(`${line.code} ${line.description}`) ? "SYSTEM_CHARGES" : "NETWORK";
  return null;
}
export function regulatedVerification(audit: BillRegulatoryAuditDTO | null | undefined, domain: RegulatedDomain): RegulatedVerification {
  const lines = (audit?.lines ?? []).filter((line) => domainOf(line) === domain);
  if (!lines.length) return { status: "NOT_AVAILABLE", checked: 0, difference: 0, reason: audit ? "nessuna voce confrontabile in bolletta" : "verifica non eseguita per questa bolletta" };
  const different = lines.filter((line) => DIFFERENT.has(line.auditStatus));
  const verified = lines.filter((line) => VERIFIED.has(line.auditStatus));
  if (different.length) return { status: "DIFFERENCE", checked: verified.length + different.length, difference: cents(different.reduce((total, line) => total + (line.differenceAmount ?? 0), 0)), reason: null };
  if (verified.length === lines.length) return { status: "VERIFIED", checked: verified.length, difference: 0, reason: null };
  const open = lines.find((line) => !VERIFIED.has(line.auditStatus));
  const reason = open ? REASON[open.notComparableReason] ?? REASON[open.auditStatus] ?? "non confrontabile" : null;
  return { status: "NOT_VERIFIABLE", checked: verified.length, difference: 0, reason: verified.length ? `${verified.length} di ${lines.length} voci verificate; le altre: ${reason}` : reason };
}

/** Tony (16/11/2026, "Correzione definitiva riconciliazione scontrino", bolletta 070789E): the bill prints one quota fissa di
 *  vendita (18,00 €) where the CTE lists the quota business (15,00 €) and the Opzione Flex (3,00 €). When the bill line is
 *  exactly the sum of the CTE's PCV and options, the bill amount is split as the CTE prices it, said as a split (never as a
 *  read value), and the total is shown beside it: no false gap of −3,00 on the PCV and +3,00 on the options. */
export function reconcileSellerFixed(details: readonly QuoteReceiptDetail[]): readonly QuoteReceiptDetail[] {
  const pcv = details.find((item) => item.key === "PCV");
  const options = details.find((item) => item.key === "OPTIONS");
  if (!pcv || !options || pcv.current === null || pcv.offer === null || options.current !== null || options.offer === null || options.offer <= 0 || pcv.missingReason || options.missingReason) return details;
  const offerTotal = cents(pcv.offer + options.offer);
  if (Math.abs(pcv.current - offerTotal) >= 0.005) return details;
  const printed = pcv.current;
  const note = `ripartizione dei ${euroText(printed)} di quota fissa di vendita stampati in bolletta su una sola riga`;
  const total: QuoteReceiptDetail = { key: "SELLER_FIXED_TOTAL", label: "Totale quota fissa di vendita (quota business + opzioni)", current: printed, offer: offerTotal, difference: cents(offerTotal - printed) };
  return details.flatMap((item) => {
    if (item === pcv) return [{ ...item, label: "Quota fissa di vendita: quota business (PCV)", current: item.offer, difference: 0, currentDerived: note }];
    if (item === options) return [{ ...item, current: item.offer, difference: 0, currentDerived: note }, total];
    return [item];
  });
}

/** Tony (16/11/2026): internal tolerance of a same-CTE recalculation, as a share of the bill total. */
export const SAME_CTE_TOLERANCE_PERCENT = 1;
/** Headline of a same-CTE comparison. Tony 22/12/2026 18:02Z (protocollo di affidabilità, regola 5: «Gli scostamenti devono
 *  restare visibili e quantificati, distinguendo arrotondamenti documentati, dati mancanti e contraddizioni»): the gap is named
 *  by its cause, from the line-by-line differences, never only «entro tolleranza». The 1% of 16/11 only says that a gap made
 *  of documented roundings is accepted; it never hides a missing datum or a contractual difference. Never by itself a claim
 *  that the supplier billed more than due. */
export type SameCteGapCause = "NESSUNO" | "ARROTONDAMENTI_DOCUMENTATI" | "DATI_MANCANTI" | "DIFFERENZE_DA_VERIFICARE";
export function sameCteGapCause(savingsPercent: number | null, differences?: readonly SameOfferDifference[]): SameCteGapCause {
  const gap = savingsPercent !== null && Math.abs(savingsPercent) > 0;
  // Without the line-by-line comparison nothing documents the gap: it is never called a rounding.
  if (differences === undefined) return gap ? "DIFFERENZE_DA_VERIFICARE" : "NESSUNO";
  const open = differences.filter((item) => !item.accepted && !item.consequence);
  if (open.some((item) => item.difference === null)) return "DATI_MANCANTI";
  if (open.length) return "DIFFERENZE_DA_VERIFICARE";
  if (differences.length) return "ARROTONDAMENTI_DOCUMENTATI";
  // Every line within the cent: the gap is the rounding of the lines, documented by the comparison itself.
  return gap ? (Math.abs(savingsPercent!) <= SAME_CTE_TOLERANCE_PERCENT ? "ARROTONDAMENTI_DOCUMENTATI" : "DIFFERENZE_DA_VERIFICARE") : "NESSUNO";
}
export function sameCteHeadline(savingsPercent: number | null, differences?: readonly SameOfferDifference[]): string {
  const percent = savingsPercent === null ? "" : ` (${Math.abs(savingsPercent).toFixed(2).replace(".", ",")}% del totale)`;
  const cause = sameCteGapCause(savingsPercent, differences);
  if (cause === "NESSUNO") return "Stessa CTE — nessuno scostamento tra bolletta e ricalcolo";
  if (cause === "ARROTONDAMENTI_DOCUMENTATI") return `Stessa CTE — scostamento${percent} dovuto ad arrotondamenti documentati voce per voce`;
  if (cause === "DATI_MANCANTI") return `Stessa CTE — scostamento${percent} non determinabile: mancano dati, indicati voce per voce`;
  return `Stessa CTE della bolletta — scostamento${percent} da verificare voce per voce`;
}

/** One charge that differs when the bill was issued with the very CTE being simulated. */
export interface SameOfferDifference { readonly label: string; readonly current: number | null; readonly offer: number | null; readonly difference: number | null; readonly cause: string; readonly accepted?: boolean; readonly consequence?: boolean }

/** Tony (28/10): the bill and the simulation of the same CTE must match line by line; every charge apart by more than
 *  0,01 € is listed with its likely cause, so each case becomes a correction that holds for every company. */
export function sameOfferDifferences(receipt: Pick<QuoteReceipt, "rows">): readonly SameOfferDifference[] {
  const out: SameOfferDifference[] = [];
  const check = (label: string, item: { readonly current: number | null; readonly offer: number | null; readonly difference?: number | null; readonly missingReason?: string; readonly currentNote?: string }) => {
    if (item.missingReason) { out.push({ label, current: item.current, offer: null, difference: null, cause: `Simulazione: ${item.missingReason}` }); return; }
    if (item.current === null && item.currentNote) return;
    if (item.current === null && (item.offer ?? 0) !== 0) { out.push({ label, current: null, offer: item.offer, difference: null, cause: "Bolletta: la voce non è stata letta o la bolletta non la addebita" }); return; }
    const difference = item.difference ?? (item.current !== null && item.offer !== null ? Math.round((item.offer - item.current) * 100) / 100 : null);
    // The simulation shown is the bill plus the difference, so a bill line that bundles more charges (losses, dispatching)
    // is set against the same charges of the simulation (Tony, 29/10: 120,55 against 107,87 read as +3,51).
    const offer = difference !== null && item.current !== null ? Math.round((item.current + difference) * 100) / 100 : item.offer;
    if (difference !== null && Math.abs(difference) > 0.01) out.push({ label, current: item.current, offer, difference, cause: "Importo diverso: va controllata la lettura di bolletta e CTE" });
  };
  for (const row of receipt.rows) {
    // Tony (16/11/2026): energy is compared only on homogeneous bases. When the bill's energy price bundles charges the CTE
    // lists apart, the bundled line has no gap of its own: the comparison line (bill energy price against CTE energy plus
    // those charges) carries it.
    const compared = row.details?.find((detail) => detail.key === "ENERGY_COMPARISON" && detail.unitBasis);
    if (row.details?.length) for (const detail of row.details) {
      if (compared && detail.key === "ENERGY" && detail.difference === null) continue;
      if (detail === compared) { check(`${row.label} · ${detail.label}`, { current: compared.unitBasis!.current, offer: compared.unitBasis!.offer, difference: compared.difference }); continue; }
      check(`${row.label} · ${detail.label}`, detail);
    }
    else check(row.label, row);
  }
  // Tony (28/10): "questa maggiorazione che deriva da un arrotondamento di decimali sulla cte ... la consideriamo corretta".
  // The CTE prints its prices with fewer decimals than the supplier bills (BPower: commercialisation and imbalance, 5,38 € on
  // 978,56 €): a gap on the energy price that bundles those charges, within 1% of it, is accepted; so is the IVA on it.
  const accepted = out.map((item) => item.difference !== null && item.current !== null && /comprende anche|Confronto energia/.test(item.label) && Math.abs(item.difference) <= Math.abs(item.current) * 0.01
    ? { ...item, accepted: true, cause: "Scostamento di ricalcolo entro l'1% del prezzo energia della bolletta (arrotondamenti della bolletta, es. kWh di perdita interi e decimali dei prezzi): considerato corretto" } : item);
  const acceptedTotal = accepted.filter((item) => item.accepted).reduce((total, item) => total + (item.difference ?? 0), 0);
  const others = accepted.filter((item) => !item.accepted && !/(?:^|· )IVA$/.test(item.label));
  // An IVA gap that is just the IVA on the other gaps is their consequence, not a gap of its own (Tony, 29/10).
  const othersTotal = others.reduce((total, item) => total + (item.difference ?? 0), 0);
  const vatOnOthers = (item: SameOfferDifference) => others.length > 0 && item.difference !== null && [0.1, 0.22].some((rate) => Math.abs(item.difference! - othersTotal * rate) <= 0.02);
  return accepted.map((item) => !item.accepted && /(?:^|· )IVA$/.test(item.label) && vatOnOthers(item) ? { ...item, consequence: true, cause: "È l'IVA sulla differenza qui sopra: si sistema con quella" } : item).map((item) => !item.accepted && others.length === 0 && acceptedTotal !== 0 && /(?:^|· )IVA$/.test(item.label) && item.difference !== null && Math.abs(item.difference - acceptedTotal * 0.22) <= 0.02
    ? { ...item, accepted: true, cause: "IVA sulla differenza di arrotondamento accettata" } : item);
}
