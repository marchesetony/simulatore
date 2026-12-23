"use client";

import { SPECIAL_CONDITIONS_TITLE, specialConditionsSentence } from "../lib/eligibility/special-conditions";
import { isValidElement, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ProposalPresentation } from "../lib/proposal/presentation";
import { appliedIndexLines } from "../lib/export/comparison-facts";
import { billDocumentNumber, excludedItemReason, invoiceReconciliation } from "../lib/quote/bill-reconciliation";
import { offerExcise } from "../lib/quote/offer-excise";
import { areraNote, billedMonths, offerScontrino, pairScontrini, type ScontrinoLine, type ScontrinoPairRow } from "../lib/quote/offer-scontrino";
import { technicalScontrino, type TechnicalComponent, type TechnicalScontrinoInput } from "../lib/quote/technical-scontrino";
import { EmptyState, ErrorState } from "./UiStates";
import { BillReadDetails, type CalculatedFact } from "./BillReadDetails";
import { BillCustomerBox } from "./CustomerBillLink";
import { formatKwh } from "../lib/ui/format";
import { billComponentLabel } from "../lib/foundation/bill-economic-analysis";
import { billForReading, billReadSections, printedContractValues } from "../lib/ui/bill-read-details";
import { withoutPrintedTotals } from "../lib/reading/bill-reader-checks";
import { BillArchivePicker } from "./BillArchivePicker";
import { BillAnalysisControl, type AnalysisSummary } from "./BillAnalysisControl";
import { ActivityIndicator, OperationSteps } from "./OperationSteps";
import { BillFieldIssues, definitiveProposalBlock, partialProspectBlock, uncertainDataNote } from "./BillFieldTrace";
import { CTE_SEARCH_STEPS, cteCountText, endStep, failRunning, finished, newSteps, startStep, totalMs, type OperationStep } from "../lib/ui/operation-steps";
import { durationText } from "../lib/ui/bill-analysis-steps";
import { requestBillDelete, approvedBillEntry, archiveLoadError, canDeleteBills, deleteConfirmText, deleteReportText, deleteSelectedBills, deleteSummaryText, pendingBillEntry, type ArchiveList, type BillArchiveEntry, type BillDeleteReport } from "../lib/ui/bill-archive";
import { downloadExport, requestJson, toUiError, UiApiError } from "../lib/ui/client";
import { buildQuoteReceipt, comparisonAnalysis, effectiveBillSpread, isSameOffer, regulatedVerification, sameCteHeadline, sameOfferDifferences, type QuoteReceipt, type RegulatedDomain } from "../lib/quote/receipt";
import { annualSaving, annualSavingUnderDiscount, quoteCostSummary, type AnnualProjection, type QuoteCostSummary } from "../lib/quote/annual-saving";
import { customerTypeOf } from "../lib/ingestion/customer-type";
import { exclusionRank } from "../lib/quote/exclusion-order";
import { economicOutcome, OUTCOME_LABEL, outcomeTitle, quoteCostTable, type EconomicOutcome } from "../lib/quote/economic-outcome";
import { ANNUAL_ESTIMATE_LABEL, resolveAnnualConsumption, type AnnualConsumption } from "../lib/calculation/annual-consumption";
import { annualConsumptionLine, annualEstimateOrigin, billAnnualConsumption, quantityText } from "../lib/ui/annual-consumption";
import { reviewSubmission } from "../lib/ui/bill-review-submission";
import type { ApprovedBillSummaryModel, BillDocumentModel, CalculationModel, ComparisonModel, ProposalModel } from "../lib/ui/models";

type Step = "bill" | "review" | "offers";
type Pending = "upload" | "open" | "confirm" | "offers" | "proposal" | "reread" | "technical" | "detail";
type Context = {
  readonly billId: string; readonly billVersionId: string; readonly vector: "EE" | "GAS"; readonly customerType: "RESIDENTIAL" | "NON_RESIDENTIAL";
  readonly supply: { readonly pod: string | null; readonly pdr: string | null; readonly voltageLevel: "LV" | "MV" | "HV" | "EHV" | null; readonly contractedPowerKw?: number | null; readonly availablePowerKw?: number | null; readonly maximumDrawnPowerKw?: number | null; readonly powerQuotaKw?: number | null };
  readonly consumption?: { readonly annual: number | null; readonly period: { readonly f1: number | null; readonly f2: number | null; readonly f3: number | null; readonly smc: number | null }; readonly monthlyProfile?: readonly { readonly month?: string; readonly f1: number; readonly f2: number; readonly f3: number }[] | null; readonly history?: readonly { readonly month: string; readonly quantity: number }[] };
  readonly currentOffer?: { readonly name: string | null; readonly code: string | null };
  readonly billingPeriod: { readonly periodStart: string; readonly periodEnd: string };
  readonly currentSupplier: string;
  readonly classification: { readonly domestic: boolean; readonly resident?: boolean | null };
  readonly missingRequiredData: readonly string[];
  readonly economicReconciled?: boolean;
};
type Unlisted = { readonly archiveId: string; readonly supplier: string; readonly offer: { readonly name: string; readonly code: string }; readonly reason: string };
type Candidate = { readonly archiveId: string; readonly cteVersionId: string | null; readonly supplier: string; readonly offer: { readonly name: string; readonly code: string }; readonly validity: { readonly periodStart: string; readonly periodEnd: string }; readonly finalStatus?: string; readonly calculationReadiness: string; readonly compatibilityReason?: string; readonly reasonCodes?: readonly string[]; readonly overrideRequestable?: boolean; readonly eligibilityOverrideId?: string; readonly scope?: { readonly customer: string; readonly voltage: readonly string[]; readonly consumption: string | null; readonly uses: readonly string[] }; readonly pricingType?: "INDEXED" | "FIXED" | null; readonly pricingReference?: string | null; readonly terms?: Terms };
type Terms = { readonly fixedPrice: number | null; readonly spread: number | null; readonly priceUnit: "EUR_PER_KWH" | "EUR_PER_SMC"; readonly monthlyFixedFee: number | null };
type Offer = { readonly rank: number; readonly calculation: CalculationModel; readonly supplier: string; readonly offerName: string; readonly receipt: QuoteReceipt; readonly candidate: Candidate; readonly discount?: CommercialDiscount | null };
// Tony (1/11): the company's commercial discount, applied to every quote that costs slightly more than the bill.
type CommercialDiscount = { readonly enabled: boolean; readonly maxGapPercent: number; readonly targetSavingPercent: number };
type Quote = { readonly bill: BillDocumentModel; readonly context: Context; readonly comparison: ComparisonModel; readonly offers: readonly Offer[]; readonly candidates?: readonly Candidate[]; readonly unlisted?: readonly Unlisted[]; readonly canAuthorizeCte?: boolean; readonly canRunTechnicalDerogation?: boolean; readonly failure?: string };
// Tony (14/11/2026): the Direttore's technical simulation in derogation of the annual consumption threshold, never a proposal.
type TechnicalResult = { readonly banner: string; readonly cte: { readonly supplier: string; readonly offerName: string; readonly offerCode: string; readonly consumptionRequirement: string | null }; readonly annualConsumption: { readonly value: number | null; readonly status: string }; readonly components: readonly TechnicalComponent[]; readonly totalCommercialCost: number; readonly totalCommercialPlusRegulatedSubsetCost: number | null; readonly costScope: string; readonly warnings: readonly string[] } & Pick<TechnicalScontrinoInput["result"], "regulatedCompleteness" | "taxes" | "totals">;
// Excluded only by the annual consumption threshold: the one requirement the Direttore may set aside, for a technical simulation.
const technicalDerogable = (candidate: Candidate) => candidate.finalStatus === "NOT_ELIGIBLE" && candidate.calculationReadiness === "READY" && Boolean(candidate.cteVersionId) && candidate.reasonCodes?.length === 1 && candidate.reasonCodes[0] === "CONSUMPTION_THRESHOLD_MISMATCH";

// The seven fields the server needs confirmed before a bill can be used.
const FIELDS: readonly { readonly name: string; readonly label: string }[] = [
  { name: "customerName", label: "Intestatario" }, { name: "supplier", label: "Fornitore attuale" }, { name: "pod", label: "POD / PDR" }, { name: "billingPeriod", label: "Periodo fatturato" },
  { name: "billedConsumption", label: "Consumo fatturato" }, { name: "annualConsumption", label: "Consumo annuo" }, { name: "totalAmount", label: "Totale bolletta" },
];
const NUMERIC_FIELDS = new Set(["billedConsumption", "annualConsumption", "totalAmount"]);
const ISO_DATE = /(\d{4})-(\d{2})-(\d{2})/g;
const IT_DATE = /(\d{1,2})\/(\d{1,2})\/(\d{4})/g;
// Read values are machine-formatted (1658.683, 2026-09-01); the agent reads and types them the Italian way.
function toDisplay(name: string, raw: string | null | undefined): string {
  const value = raw ?? "";
  // A consumption read as 17.520 is seventeen thousand kWh, as the server parses it, not 17,52.
  if (name !== "totalAmount" && /^\d{1,3}(\.\d{3})+$/.test(value.trim())) return value.trim();
  if (NUMERIC_FIELDS.has(name) && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const decimals = value.split(".")[1]?.length ?? 0;
    // Thousands always get a dot, also on four-digit numbers (1.658,683).
    const fixed = Number(value).toFixed(name === "totalAmount" ? Math.max(2, decimals) : decimals);
    const [whole, fraction] = fixed.split(".");
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${fraction ? `,${fraction}` : ""}`;
  }
  if (name === "billingPeriod") return value.replace(ISO_DATE, (_, y, m, d) => `${d}/${m}/${y}`);
  return value;
}
function toMachine(name: string, display: string, raw: string | null | undefined): string {
  const value = display.trim();
  if (value === toDisplay(name, raw).trim()) return raw ?? "";
  if (NUMERIC_FIELDS.has(name)) {
    const plain = value.replace(/[€\s]/g, "");
    const normalized = plain.includes(",") ? plain.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(plain) ? plain.replace(/\./g, "") : plain;
    return normalized;
  }
  if (name === "billingPeriod") return value.replace(IT_DATE, (_, d, m, y) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`);
  return value;
}
// Consumption is in kWh for electricity and Smc for gas; amounts are in euro.
function unitOf(name: string, vector: string): string {
  if (name === "billedConsumption" || name === "annualConsumption") return vector === "GAS" ? " (Smc)" : " (kWh)";
  return name === "totalAmount" ? " (€)" : "";
}
function readValues(document: BillDocumentModel): Record<string, string> {
  // Tony (12/11/2026, "CONSUMO ANNUO STIMATO"): only what the bill says; an estimate is never put in the declared field.
  return Object.fromEntries(FIELDS.map((field) => [field.name, toDisplay(field.name, document.fields[field.name]?.value)]));
}
const DATE = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const EURO = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });
const PERCENT = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });

function euro(value: number | null): string { return value === null ? "—" : EURO.format(value); }
function date(value: string | null): string { return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? DATE.format(new Date(`${value}T00:00:00Z`)) : "Non indicata"; }
function daysUntil(value: string | null, today: string): number | null { return value ? Math.round((Date.parse(`${value}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null; }
// Household offers from 1/4/2026 have one spread covering commercializzazione and sbilanciamento (delibera 386/2025).
// Tony 15/11/2026 («Accise calcolate autonomamente, mai dalla fattura»), collaudo economico 23/12/2026 (D8): the offer's excise by
// law on the simulated supply, never the bill's.
function offerExciseOf(context: Context, calculation: CalculationModel) {
  return offerExcise({ vector: calculation.vector, domestic: context.classification.domestic, resident: context.classification.resident, committedPowerKw: context.supply.contractedPowerKw, supplyPeriod: calculation.supplyPeriod, bands: calculation.normalizedInput.consumption as { readonly f1?: number | null; readonly f2?: number | null; readonly f3?: number | null } | undefined, monthlyProfile: context.consumption?.monthlyProfile?.map((month) => ({ month: month.month, f1: month.f1, f2: month.f2, f3: month.f3 })) ?? null });
}
function householdSpreadOf(context: Context, calculation: CalculationModel): boolean { return context.classification.domestic && calculation.vector === "EE" && (calculation.supplyPeriod?.periodStart ?? "").slice(0, 10) >= "2026-04-01"; }
function message(cause: unknown): string { return toUiError(cause).message; }
// The server's error code, when it sends one, goes with the message so the user can report it.
function withDetail(cause: unknown): string { const error = toUiError(cause); return error.detail ? `${error.message} (codice ${error.detail})` : error.message; }
const NUMBER = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0, useGrouping: "always" });
function amount(value: number | null | undefined, unit: string): string { return value === null || value === undefined ? "—" : `${NUMBER.format(value)} ${unit}`; }
const VOLTAGE: Record<string, string> = { LV: "Bassa tensione (BT)", MV: "Media tensione (MT)", HV: "Alta tensione (AT)", EHV: "Altissima tensione (AAT)" };
const MISSING: Record<string, string> = { customerType: "tipo cliente", billingPeriod: "periodo fatturato", POD: "POD", PDR: "PDR", voltageLevel: "livello di tensione", F1: "consumo F1", F2: "consumo F2", F3: "consumo F3", SMC: "consumo in Smc", technicalClassification: "uso della fornitura" };
// Tony (29/10): "proviamo ad usare 5 decimali e vedere meglio lo spread".
const RATE = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 5, maximumFractionDigits: 6 });
const PUN = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 5, maximumFractionDigits: 5 });
// Price lines the agent quotes from the CTE: fixed price or spread on the index, and the monthly PCV.
function termLines(candidate: Candidate): readonly string[] {
  const terms = candidate.terms;
  if (!terms) return [];
  const unit = terms.priceUnit === "EUR_PER_SMC" ? "€/Smc" : "€/kWh";
  const index = candidate.pricingReference === "PSV" ? "PSV" : "PUN";
  return [
    terms.fixedPrice !== null ? `Prezzo fisso ${RATE.format(terms.fixedPrice)} ${unit}` : null,
    terms.spread !== null ? `${terms.fixedPrice !== null ? "Spread" : `${index} + spread`} ${RATE.format(terms.spread)} ${unit}` : terms.fixedPrice === null ? "Spread non indicato nella CTE" : null,
    `PCV mensile ${terms.monthlyFixedFee === null ? "non indicata nella CTE" : `${EURO.format(terms.monthlyFixedFee)} al mese`}`,
  ].filter((line): line is string => line !== null);
}

function italianDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : value;
}
// Tony (31/10, "solitamente la fornitura finisce l'ultimo del mese, come mai metti sempre giorno 1"): the simulation period
// ends the day after the last supplied day; screen and proposal show the last supplied day (30/09, not 01/10).
// Tony (1/11, "la potenza si calcola come da norma sulla potenza impegnata sino a 16,5 oltre 16,5 sul massimo picco del
// mese"): the kW of the quota potenza line: committed power up to 16,5 kW, the month's maximum drawn power above it.
function powerQuotaKw(context: Context): number | null {
  // Tony (27/11/2026, attività 06): a BTA6 bill shows the kW the calculation priced every month on, or none when months differ.
  if (context.supply.powerQuotaKw !== undefined) return context.supply.powerQuotaKw;
  const { contractedPowerKw, availablePowerKw, maximumDrawnPowerKw } = context.supply;
  const above = !context.classification.domestic && (availablePowerKw ?? contractedPowerKw ?? 0) > 16.5;
  return above && maximumDrawnPowerKw ? maximumDrawnPowerKw : contractedPowerKw ?? null;
}
// Tony (2/11, J Fuel "01/09/2026 - 30/09/2026" shown as 0,97 mesi and 109,00 €/mese against the printed "1 mese" and 105,73
// €/mese): a period read from printed dates ends on its last supplied day, one read from month names on the next month's first
// day. The screen counts on the second form, as the calculation does (simulationPeriodOf): a last day is moved to the day after.
function exclusiveEnd(periodEnd: string): string { const time = Date.parse(`${periodEnd.slice(0, 10)}T00:00:00Z`); return Number.isFinite(time) && new Date(time).getUTCDate() !== 1 ? new Date(time + 86_400_000).toISOString().slice(0, 10) : periodEnd; }
function withExclusiveEnd<T extends { readonly billingPeriod: { readonly periodStart: string; readonly periodEnd: string } }>(context: T): T { return { ...context, billingPeriod: { ...context.billingPeriod, periodEnd: exclusiveEnd(context.billingPeriod.periodEnd) } }; }
function lastSuppliedDay(periodEnd: string): string { const time = Date.parse(`${periodEnd.slice(0, 10)}T00:00:00Z`); return Number.isFinite(time) ? new Date(time - 86_400_000).toISOString().slice(0, 10) : periodEnd; }
function monthsIn(period: { readonly periodStart: string | null; readonly periodEnd: string | null } | undefined): number | null {
  if (!period?.periodStart || !period.periodEnd) return null;
  const days = (Date.parse(`${period.periodEnd}T00:00:00Z`) - Date.parse(`${period.periodStart}T00:00:00Z`)) / 86_400_000 + 1;
  return days > 0 ? Math.max(1, Math.round(days / 30.4)) : null;
}
function decimal(value: string | null | undefined): number | null {
  if (!value) return null;
  const plain = value.replace(/[^\d,.-]/g, "");
  const parsed = Number(plain.includes(",") ? plain.replace(/\./g, "").replace(",", ".") : plain);
  return Number.isFinite(parsed) ? parsed : null;
}
const SELLER_FIXED_CODES = new Set(["PCV", "COMMERCIALIZATION_FIXED_FEE", "SELLER_FIXED_FEE", "SELLER_FIXED", "COMMERCIALIZATION", "OTHER_SELLER_FIXED_CHARGE"]);
const PER_MONTH = /mese|month|€\/m\b|eur\/m\b/i;
function factValue(bill: BillDocumentModel, ...codes: readonly string[]): string | null {
  for (const code of codes) {
    const found = bill.structuredBill?.extendedFacts.find((fact) => fact.code === code && fact.status === "FOUND" && fact.value.trim() && !/^NOT_FOUND$/i.test(fact.value.trim()));
    if (found) return found.value.trim();
  }
  return null;
}
// Monthly PCV: the seller's fixed fee (PCV, quota fissa di vendita, commercializzazione) per month, never network or power charges.
// Over 12 months the energy part scales with the annual consumption, while fixed fees (PCV, annual options such as Flex) count once per month.
/**
 * Tony (24/11/2026, "correzione confronto economico"): "se il risparmio non è determinabile in modo completo, non presentarlo
 * come risultato certo". An offer is declared cheaper only when both totals are complete: the bill's vendita was read and the
 * CTE makes every charge determinable (Atlante 3/11: dispacciamento and capacity "non determinabili" are left out of the offer
 * while the bill still pays them). Otherwise no saving, no monthly or annual projection, no proposal (decision 6/11).
 */
export function savingDetermined(receipt: Pick<QuoteReceipt, "status" | "savings" | "undetermined" | "rows" | "officialMissing">): boolean {
  return receipt.status === "COMPLETE" && receipt.savings !== null && missingComponents(receipt).length === 0;
}
/**
 * Tony (24/11/2026, decisione B): the mandatory charges the offer total leaves out, each with its reason: the ones the CTE
 * leaves undetermined and the ones whose official value is missing (e.g. the month's CDISPD not yet in the archive).
 */
export function missingComponents(receipt: Pick<QuoteReceipt, "undetermined" | "rows" | "officialMissing">): readonly string[] {
  const details = receipt.rows.flatMap((row) => row.details ?? []).filter((item) => item.offer === null && item.missingReason);
  const labels = details.map((item) => `${item.label.toLowerCase()} (${item.missingReason})`);
  for (const label of receipt.undetermined ?? []) if (!labels.some((text) => text.startsWith(label.toLowerCase()))) labels.push(`${label.toLowerCase()} (non determinabile dalla CTE)`);
  // Tony (18/12/2026, motore GAS): charges no official source makes determinable (gas network, oneri and taxes).
  labels.push(...(receipt.officialMissing ?? []));
  return labels;
}
/** What the bill pays for the charges missing from the offer: they are in the bill total, not in the offer's. */
export function billUndeterminedAmount(receipt: QuoteReceipt): number | null {
  const items = receipt.rows.flatMap((row) => row.details ?? []).filter((item) => item.offer === null && item.current !== null && item.missingReason);
  return items.length ? Math.round(items.reduce((sum, item) => sum + (item.current ?? 0), 0) * 100) / 100 : null;
}
/**
 * Tony (24/11/2026): the base of the comparison is the bill total less what does not depend on the supply (altre partite such
 * as "spese per insoluto SDD"), said with each excluded amount so the gap with the printed total is traceable.
 */
export function comparisonBase(receipt: QuoteReceipt, bill: Pick<BillDocumentModel, "analystReview">): string | null {
  if (receipt.status !== "COMPLETE" || receipt.currentTotal === null) return null;
  const analysis = comparisonAnalysis(bill.analystReview.economics);
  const total = analysis?.totals.billTotal ?? null;
  if (total === null || Math.abs(total - receipt.currentTotal) < 0.005) return null;
  const items = billOutsideComparison(analysis, receipt.currentTotal);
  const outside = items.length ? items.map((item) => `${item.label} ${euro(item.amount)}`).join(", ") : `altre partite non legate alla fornitura ${euro(Math.round((total - receipt.currentTotal) * 100) / 100)}`;
  return `Base del confronto ${euro(receipt.currentTotal)}: totale bolletta ${euro(total)} meno ${outside}, che non dipendono dal fornitore e restano nella bolletta originale.`;
}
/** Months of the billed period (inclusive end), at least one. */
export function billedMonthsOf(context: Context): number {
  const days = (Date.parse(`${context.billingPeriod.periodEnd}T00:00:00Z`) - Date.parse(`${context.billingPeriod.periodStart}T00:00:00Z`)) / 86_400_000 + 1;
  return Math.max(1, Math.round(days / 30.4375));
}
// Tony (16/11/2026, "costi una tantum e risparmio annuo", 070789E with Be Smile 11.25): the charges billed per month are the
// quota fissa and the quota potenza of each side as the receipt splits them (PCV, rete and oneri), taken from the same bill
// analysis for every user. They were the bill's PCV read from the technical reading, missing for users without "Dettaglio
// tecnico": the bill's 18 €/mese then counted as consumption (× 29,6) against 15 €/mese × 12 of the offer, and the annual
// saving read 499,09 € instead of 113,08 €. Without the monthly quotas the annual saving is not determinable, never guessed.
export function annualProjection(offer: Offer, context: Context): AnnualProjection | null {
  const basis = annualBasis(context);
  const receipt = offer.receipt;
  if (!basis || !savingDetermined(receipt) || receipt.savings === null) return null;
  const months = billedMonthsOf(context);
  const monthly = (side: "current" | "offer") => {
    const values = receipt.quotas.filter((quota) => quota.key === "FIXED" || quota.key === "POWER").map((quota) => quota[side]);
    return values.length && values.every((value) => value !== null) ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
  };
  const billFixed = monthly("current"); const offerFixed = monthly("offer");
  if (billFixed === null || offerFixed === null) return null;
  const projected = annualSaving({ savings: receipt.savings, currentTotal: receipt.currentTotal, billFixed, offerFixed, oneOff: receipt.oneOff?.net ?? 0, vat: receipt.taxesIncluded ? 1 + (receipt.vatRate ?? 0) : 1, months, factor: basis.annual / basis.billed });
  // Tony (1/11, "come scrivi risparmio e sotto costo in più sulla be smile flex"): a quote brought under the bill by the company
  // discount keeps that saving on every bill of the year, so its annual saving is the same percentage of the annual cost.
  return annualSavingUnderDiscount(projected, discountOf(offer) !== null, offer.discount?.targetSavingPercent ?? null);
}
/**
 * Tony (1/11, "il risparmio sulla bolletta risulta maggiore di quello annuo cosi come la percentuale"): the annual saving
 * is not the bill's saving times 12. The consumption part follows the annual kWh (here 2.642 kWh of 6.034: the bill is 44% of
 * the year), the quota fissa is paid every month. When the annual saving is lower, the card says why in one sentence.
 */
function annualGapNote(offer: Offer, context: Context, saving: number, annual: number, basis: { readonly annual: number; readonly billed: number }): string {
  if (annual >= saving - 0.005) return "";
  // Tony (3/12/2026, intervento 2): the sentence names what is lower or higher; a maggior costo is never called a risparmio.
  const billOutcome = economicOutcome(saving); const annualOutcome = economicOutcome(annual);
  const months = billedMonthsOf(context);
  const share = Math.round(basis.billed / basis.annual * 100);
  const fixedQuota = offer.receipt.quotas.find((quota) => quota.key === "FIXED");
  const billPcv = fixedQuota?.currentSeller == null ? null : fixedQuota.currentSeller / months;
  const offerPcv = (fixedQuota?.offerSeller ?? 0) / months;
  const unit = context.vector === "EE" ? "kWh" : "Smc";
  const consumption = `il consumo di questa bolletta (${amount(basis.billed, unit)}) è il ${share}% di quello annuo`;
  const fixed = billPcv !== null && offerPcv > billPcv + 0.005 ? `, mentre la quota fissa di vendita dell'offerta (${euro(offerPcv)} al mese contro ${euro(billPcv)} della bolletta) si paga per 12 mesi` : "";
  if (billOutcome === "SAVING" && annualOutcome === "SAVING") return `Il risparmio annuo è più basso di quello sulla bolletta perché ${consumption}${fixed}`;
  if (billOutcome === "SAVING") return `Su base annua l'offerta non costa meno, anche se costa meno su questa bolletta, perché ${consumption}${fixed}`;
  return `Il maggior costo annuo è più alto di quello sulla bolletta perché ${consumption}${fixed}`;
}
/** The company discount applied to this quote (net of VAT, positive), or null. */
function discountOf(offer: Offer): number | null {
  const line = offer.receipt.rows.find((row) => row.key === "ENERGY")?.details?.find((item) => item.key === "COMPANY_DISCOUNT");
  return line && line.offer !== null && line.offer < 0 ? -line.offer : null;
}
function monthlyPcv(bill: BillDocumentModel): number | null {
  const lines = (bill.structuredBill?.economicChargeLines ?? []).filter((line) => {
    const text = `${line.description} ${line.rawDescription ?? ""}`;
    const unit = `${line.unit} ${line.rawUnit ?? ""}`;
    if (/kw\b|kw\/|potenza|rete|oneri|trasporto|distribuzione/i.test(`${text} ${unit}`) && !/pcv|vendita/i.test(text)) return false;
    return SELLER_FIXED_CODES.has(line.code) || /\bpcv\b|commercializzazione|quota fissa.*vendita|vendita.*quota fissa/i.test(text) || (/vendita/i.test(text) && PER_MONTH.test(unit));
  });
  const perMonth = lines.find((line) => PER_MONTH.test(`${line.unit} ${line.rawUnit ?? ""}`) && decimal(line.unitPrice) !== null);
  if (perMonth) return decimal(perMonth.unitPrice);
  const fact = decimal(factValue(bill, "PCV", "COMMERCIALIZATION_FIXED_FEE", "SELLER_FIXED_FEE"));
  if (fact !== null) return fact;
  if (!lines.length) return null;
  const total = lines.reduce((sum, line) => sum + (decimal(line.amount) ?? 0), 0);
  const read = bill.structuredBill?.billingPeriod;
  const months = monthsIn(bill.normalized?.billingPeriod ?? (read?.status === "FOUND" && read.value ? { periodStart: read.value.from, periodEnd: read.value.to } : undefined));
  return months ? total / months : null;
}
// A fact the reading found, even if marked to review: enough to say the bill shows it, never to price with it.
function factSeen(bill: BillDocumentModel, ...codes: readonly string[]): string | null {
  for (const code of codes) {
    const seen = bill.structuredBill?.extendedFacts.find((fact) => fact.code === code && (fact.status === "FOUND" || fact.status === "NEEDS_REVIEW") && fact.value.trim() && !/^NOT_FOUND$/i.test(fact.value.trim()));
    if (seen) return seen.value.trim();
  }
  return null;
}
// Tony (31/10, bolletta sintetica BPower "ma che cazzo dici, guarda la bolletta"): a box dell'offerta with an index
// (PUN) and a spread is an indexed offer, whatever words the seller uses for the offer type.
function indexedFromBox(bill: BillDocumentModel): boolean {
  const formula = factSeen(bill, "PRICE_FORMULA_RAW") ?? "";
  return (factSeen(bill, "INDEX_NAME") !== null && factSeen(bill, "SPREAD") !== null) || (/\bspread\b/i.test(formula) && factSeen(bill, "INDEX_NAME") !== null)
    || (bill.currentSpread?.status === "CALCULATED" && bill.currentSpread.source === "BILL" && factSeen(bill, "INDEX_NAME") !== null);
}
// Tony (31/10, fattura di dettaglio BPower "cazzo ancora errori"): a bill whose energy lines are each the official PUN of
// their band plus the same amount (0,226350 / 0,247576 / 0,217024 €/kWh = PUN F1/F2/F3 + 0,02) is indexed, even when no box
// dell'offerta says so.
function indexedFromPrices(bill: BillDocumentModel): boolean {
  const spread = bill.currentSpread;
  if (spread?.status !== "CALCULATED" || spread.source !== "CALCULATED" || !spread.lines.length) return false;
  const values = spread.lines.filter((line) => line.officialPun !== null).map((line) => line.spread);
  return values.length > 0 && values.length === spread.lines.length && Math.max(...values) - Math.min(...values) <= 0.0005 && values.every((value) => value > -0.01 && value < 0.1);
}
// The detailed invoice (fattura di dettaglio) lists only the charges: no offer name, dates or price formula.
function withoutOfferBox(bill: BillDocumentModel): boolean {
  const receipt = bill.analystReview.receipt;
  // A failed second reading is not a detailed invoice: the box may be there and simply not read.
  if (bill.structuredBill?.analystExtractionStatus === "FAILED") return false;
  return !receipt.offerName.value?.trim() && !bill.structuredBill?.documentOfferName?.trim() && !receipt.offerCode.value?.trim()
    && !receipt.contractStartDate.value && !receipt.economicConditionsStartDate.value && !billExpiry(bill)
    && factSeen(bill, "PRICE_MECHANISM_RAW", "PRICE_FORMULA_RAW", "PRICE_TIME_STRUCTURE_RAW", "CONTRACT_START_DATE", "ECONOMIC_CONDITIONS_START_DATE", "INDEX_NAME", "SPREAD", "ECONOMIC_EXPIRY", "CONTRACT_EXPIRY") === null;
}
const NOT_IN_DETAIL = "Non riportata: la fattura di dettaglio non ha il box dell'offerta";

function priceType(bill: BillDocumentModel): string {
  const receipt = bill.analystReview.receipt;
  const text = [factValue(bill, "PRICE_MECHANISM_RAW"), factValue(bill, "PRICE_FORMULA_RAW"), factValue(bill, "INDEX_NAME")].filter(Boolean).join(" ");
  const index = /psv/i.test(text) || bill.resolvedVector === "GAS" ? "PSV" : "PUN";
  const fixed = factValue(bill, "FIXED_PRICE", "ENERGY_FIXED_PRICE", "MONORARIO_PRICE");
  const indexed = /variabil|indicizz|pun|psv|index/i.test(text) || receipt.priceMechanism === "INDEXED_PUN_PLUS_SPREAD" || indexedFromBox(bill);
  if (indexed) return `Indicizzato ${index}`;
  if (/fiss/i.test(text) || receipt.priceMechanism === "FIXED") return `Prezzo fisso${fixed ? ` ${fixed}` : ""}`;
  if (receipt.priceMechanism === "HYBRID") return "Misto (fisso e indicizzato)";
  return indexedFromPrices(bill) ? `Indicizzato ${index} (ricavato dai prezzi in bolletta)` : "Non indicato";
}

function indexedBill(bill: BillDocumentModel): boolean {
  const text = [factValue(bill, "PRICE_MECHANISM_RAW"), factValue(bill, "PRICE_FORMULA_RAW"), factValue(bill, "INDEX_NAME")].filter(Boolean).join(" ");
  return /variabil|indicizz|pun|psv|index/i.test(text) || bill.analystReview.receipt.priceMechanism === "INDEXED_PUN_PLUS_SPREAD" || indexedFromBox(bill) || indexedFromPrices(bill);
}
// The spread is never printed on the bill: the server derives it as applied energy price minus the official GME PUN of the same months.
function billSpread(bill: BillDocumentModel): ReactNode {
  const spread = bill.currentSpread;
  if (!spread) return "Non calcolabile per questa bolletta";
  if (spread.status === "PUN_NOT_PUBLISHED") return `Non ancora calcolabile: il GME pubblica il PUN ufficiale del mese entro il ${date(spread.publishedBy ?? null)}`;
  if (spread.status === "PUN_EXPIRED") return "Non calcolabile: il PUN di quel mese non è più in archivio (lo conserviamo circa 5 mesi)";
  // Tony 17/12, 23/12/2026: a single-rate or hourly bill needs the monthly PUN Index (Newsletter GME, Tabella 1), never the bands.
  if (spread.status === "PUN_MISSING" && (spread.structure === "MONO" || spread.structure === "HOURLY")) return "Non calcolabile: PUN Index GME mensile (Newsletter GME, Tabella 1) non ancora in archivio per quel mese (le fasce F1/F2/F3 non vengono usate al suo posto)";
  if (spread.status === "PUN_MISSING") return "Non calcolabile: il PUN GME del mese non è ancora in archivio, verrà acquisito al prossimo aggiornamento (ogni 15 giorni)";
  if (spread.status === "PRICE_MISSING" || spread.spread === null) return "Non calcolabile: la bolletta non mostra il prezzo dell'energia";
  // Tony (28/10): only the value; the "prezzo energia in bolletta meno PUN" working was confusing in the column.
  return `${RATE.format(spread.spread)} €/kWh`;
}
const MONTH_NAME = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });
// The official PUN the spread is measured against, shown even when the bill's energy price cannot be read.
function referencePun(bill: BillDocumentModel): ReactNode {
  const spread = bill.currentSpread;
  if (!spread || !spread.months.length) return "Periodo della bolletta non letto";
  const months = spread.months.map((month) => MONTH_NAME.format(new Date(`${month}-01T00:00:00Z`))).join(", ");
  if (spread.referencePun === undefined || spread.referencePun === null) return `${months}: ${spread.status === "PUN_NOT_PUBLISHED" ? `pubblicato dal GME entro il ${date(spread.publishedBy ?? null)}` : spread.status === "PUN_EXPIRED" ? "non più in archivio" : "non ancora in archivio"}`;
  // Monorario: the monthly PUN only; bands (and hourly offers, whose consumption is read in bands): the band values only.
  if (spread.structure === "MONO" || !spread.referenceBands?.length) return <>{PUN.format(spread.referencePun)} €/kWh <small className="quote-spread-detail">{months} (PUN mensile)</small></>;
  return <>{spread.referenceBands.map((item) => `${item.band} ${PUN.format(item.pun)}`).join(" · ")} €/kWh <small className="quote-spread-detail">{months}</small></>;
}
// Tony (20/11/2026, "PUN esclusivamente da archivio ufficiale GME"): the official monthly PUN and the F1/F2/F3 values are shown
// apart, each with source, period and state of the archive record; the PUN the seller prints is shown as read, on its own row
// (bill-read-details.ts), for comparison only. A missing GME month is said as missing: the bill's PUN never takes its place.
function officialPunFacts(bill: BillDocumentModel): readonly CalculatedFact[] {
  const spread = bill.currentSpread;
  const missing = { section: "CONTRACT" as const, secondary: true, label: "PUN GME del mese di riferimento", value: referencePun(bill), note: "Dall'archivio GME, non dalla fattura" };
  if (!spread || !spread.months.length || !spread.referenceSources?.length) return [missing];
  const months = spread.months.map((month) => MONTH_NAME.format(new Date(`${month}-01T00:00:00Z`))).join(", ");
  const bands = spread.referenceBands?.length ? spread.referenceBands.map((item) => `${item.band} ${PUN.format(item.pun)}`).join(" · ") : null;
  // Tony (3/12/2026, "DICITURE PUN GME"): under the two official rows only «Dati da fonti ufficiali GME», and only when the row
  // shows a value of the verified official archive (referenceSources is set only when every month of the bill has an official
  // record, bill-spread.ts). A value not in the archive keeps saying so. Sources, versions and the comparison with the seller's
  // PUN stay in the bill's data (currentSpread.referenceSources, declaredPun); the seller's PUN keeps its own row.
  const OFFICIAL = "Dati da fonti ufficiali GME";
  const NOT_IN_ARCHIVE = "Non presente nell'archivio ufficiale GME";
  return [
    { section: "CONTRACT" as const, secondary: true, label: "PUN GME mensile (monorario)", value: spread.referenceMonthly == null ? `${months}: non presente in archivio` : <>{PUN.format(spread.referenceMonthly)} €/kWh <small className="quote-spread-detail">{months}</small></>, note: spread.referenceMonthly == null ? NOT_IN_ARCHIVE : OFFICIAL },
    { section: "CONTRACT" as const, secondary: true, label: "PUN GME per fasce", value: bands === null ? `${months}: non presente in archivio` : <>{bands} €/kWh <small className="quote-spread-detail">{months}</small></>, note: bands === null ? NOT_IN_ARCHIVE : OFFICIAL },
  ];
}
const STRUCTURE_LABEL: Record<string, string> = { MONO: "Monorario", F1_F2_F3: "A fasce (F1, F2, F3)", F1_F23: "Biorario (F1 e F23)", HOURLY: "PUN orario (consumi letti in F1, F2, F3)" };
// How the index is applied over time: one price, three bands, F1/F23, peak and off-peak, or hourly.
function punStructure(bill: BillDocumentModel): string {
  if (bill.currentSpread?.status === "CALCULATED") return STRUCTURE_LABEL[bill.currentSpread.structure];
  const found = (code: string) => factValue(bill, code) !== null;
  const lines = bill.structuredBill?.economicChargeLines ?? [];
  const text = [factSeen(bill, "PRICE_TIME_STRUCTURE_RAW"), factValue(bill, "PRICE_MECHANISM_RAW"), factValue(bill, "PRICE_FORMULA_RAW"), factValue(bill, "INDEX_NAME"), ...lines.map((line) => `${line.description} ${line.rawDescription ?? ""}`)].filter(Boolean).join(" ");
  if (/off[\s-]?peak|fuori picco|\bpeak\b|\bpicco\b/i.test(text)) return "Peak / off-peak";
  if (/pun orario|orari[oa] gme|prezzo orario|su base oraria|(tipologia di prezzo|aggiornamento( dell')? indice|indice)\s*:?\s*orari/i.test(text) || /^\s*orari[oa]\s*$/i.test(factValue(bill, "PRICE_TIME_STRUCTURE_RAW") ?? "")) return STRUCTURE_LABEL.HOURLY;
  // Consumption read in three separate bands rules out a biorario reading unless the bill names F23 itself.
  const threeBands = ["f1Consumption", "f2Consumption", "f3Consumption"].every((key) => { const field = bill.structuredBill?.[key as "f1Consumption"]; return field?.status === "FOUND" && typeof field.value === "number" && field.value > 0; });
  if (/\bF23\b|F2\s*[-+/]\s*F3|biorari/i.test(text) || (found("PRICE_F23") && !threeBands)) return "Biorario (F1 e F23)";
  if (/fasc|multiorari|triorari|\bF1\b.*\bF2\b.*\bF3\b/i.test(text) || ["PUN_F1", "PUN_F2", "PUN_F3", "PRICE_F1", "PRICE_F2"].some(found) || lines.some((line) => /^PUN_F[123]$/.test(line.code))) return "A fasce (F1, F2, F3)";
  if (/monorari|orario unico|prezzo unico|fascia unica/i.test(text) || found("PUN_SINGLE") || found("MONORARIO_PRICE") || lines.some((line) => line.code === "PUN_SINGLE")) return "Monorario";
  return "Non indicata in bolletta";
}

// The expiry printed on the bill: the economic conditions' end, else the contract's (Tony, 28/10 and 31/10).
function billExpiry(bill: BillDocumentModel): string | null {
  const receipt = bill.analystReview.receipt;
  const shown = (value: string | null | undefined) => value && value.trim() && !/^NOT_FOUND$/i.test(value.trim()) ? value : null;
  return italianDate(shown(receipt.economicConditionsExpiryDate.value) ?? factValue(bill, "ECONOMIC_EXPIRY")) ?? italianDate(shown(receipt.contractExpiryDate.value) ?? factValue(bill, "CONTRACT_EXPIRY"));
}

function billLabel(bill: ApprovedBillSummaryModel): string {
  return `${bill.title}${bill.supplier ? ` · ${bill.supplier}` : ""}${bill.period.periodStart ? ` · ${date(bill.period.periodStart)}` : ""}`;
}
// Already uploaded bills, A to Z, narrowed by the words typed in the search field.
function billChoices(archive: readonly ApprovedBillSummaryModel[], query: string): readonly ApprovedBillSummaryModel[] {
  const words = query.toLocaleLowerCase("it").split(/\s+/).filter(Boolean);
  return archive.filter((bill) => { const text = billLabel(bill).toLocaleLowerCase("it"); return words.every((word) => text.includes(word)); })
    .slice().sort((a, b) => a.title.localeCompare(b.title, "it", { sensitivity: "base" }) || billLabel(a).localeCompare(billLabel(b), "it"));
}

// Tony (10/11/2026): "Dati letti" shows what the bill prints (BillReadDetails); what the simulator derives or calculates
// from it (segment, price classification, GME PUN, spread from the PUN, PCV used in the comparison) is listed apart, so a
// calculated value is never presented as read.
// Tony (10/11/2026, "semplificazione"): a simulator value already printed on the bill is not repeated; it is listed only where
// the bill does not print it, or prints something else (the PCV used in the comparison), always labelled as calculated.
function calculatedFacts(bill: BillDocumentModel): readonly CalculatedFact[] {
  // Same reading as the search for CTEs, so "Domestico non residente" shows Consumer here too (Tony, 28/10).
  const type = bill.structuredBill ? customerTypeOf(bill.structuredBill) : null;
  const pcv = monthlyPcv(bill);
  const printed = printedContractValues(bill);
  const gas = bill.resolvedVector === "GAS";
  const index = gas ? "PSV" : "PUN";
  const pcvShown = pcv === null ? printed.monthlyPcv === null : printed.monthlyPcv === null || Math.abs(printed.monthlyPcv - pcv) >= 0.005;
  return [
    // Tony (13/11/2026, "mercato e segmento sempre visibili"): always in view after use and market, never under "Altri
    // dettagli", with the asterisk and its provenance written out (it is the simulator's classification, not a printed value).
    { section: "SUPPLY", noteShown: true, label: "Segmento cliente", value: type === "RESIDENTIAL" ? <span className="cte-segment-consumer">Consumer</span> : type === "NON_RESIDENTIAL" ? <span className="cte-segment-business">Business</span> : "Non determinato", note: "Classificazione del simulatore" },
    ...(withoutOfferBox(bill) ? [{ section: "CONTRACT" as const, label: "Box dell'offerta", value: NOT_IN_DETAIL, note: "Fattura di dettaglio" }] : []),
    ...(printed.priceType ? [] : [{ section: "CONTRACT" as const, label: "Tipo di prezzo", value: priceType(bill), note: "Classificazione del simulatore: tipologia non stampata" }]),
    ...(indexedBill(bill) && !gas ? officialPunFacts(bill) : []),
    ...(indexedBill(bill) ? [
      // The printed spread comes first (contract section); the one calculated from the PUN only when the bill does not print it.
      ...(printed.spread ? [] : [{ section: "CONTRACT" as const, label: `Spread sul ${index}`, value: gas ? "Non calcolato per il gas" : billSpread(bill), note: "Prezzo dell'energia letto meno il PUN GME: lo spread contrattuale non è stampato" }]),
      ...(printed.priceStructure ? [] : [{ section: "CONTRACT" as const, label: `Struttura del ${index}`, value: gas ? "Mensile" : punStructure(bill), note: "Classificazione del simulatore: struttura non stampata" }]),
    ] : []),
    ...(pcvShown ? [{ section: "CONTRACT" as const, label: "PCV mensile usata nel confronto", value: pcv === null ? "Non determinata" : `${EURO.format(pcv)} al mese`, note: printed.monthlyPcv === null ? "Calcolata dalle righe lette" : `Calcolata dalle righe lette: diversa dalla PCV stampata (${EURO.format(printed.monthlyPcv)} al mese)` }] : []),
  ];
}

// The year the savings are projected on: the annual consumption printed on the bill, or the billed period averaged over 365 days.
type AnnualBasis = { readonly billed: number; readonly annual: number; readonly estimated: boolean; readonly detail: AnnualConsumption };
// Tony (12/11/2026, "CONSUMO ANNUO STIMATO", opzione B): declared, else the valid history, else the billed period; never invented.
function contextAnnual(context: Context): AnnualConsumption {
  const period = context.consumption?.period;
  const billed = context.vector === "EE" ? (period?.f1 ?? 0) + (period?.f2 ?? 0) + (period?.f3 ?? 0) : period?.smc ?? 0;
  const billedMonthTotals = context.vector === "EE" ? context.consumption?.monthlyProfile?.map((month, index) => ({ month: month.month ?? String(index), quantity: month.f1 + month.f2 + month.f3 })) ?? null : null;
  return resolveAnnualConsumption({ declared: context.consumption?.annual ?? null, billed, periodStart: context.billingPeriod.periodStart, periodEnd: context.billingPeriod.periodEnd, history: context.consumption?.history ?? null, billedMonthTotals });
}
function annualBasis(context: Context): AnnualBasis | null {
  const period = context.consumption?.period;
  const billed = context.vector === "EE" ? (period?.f1 ?? 0) + (period?.f2 ?? 0) + (period?.f3 ?? 0) : period?.smc ?? 0;
  if (billed <= 0) return null;
  const detail = contextAnnual(context);
  return detail.value === null ? null : { billed, annual: detail.value, estimated: detail.status === "ESTIMATED", detail };
}
function estimatedFromPeriod(context: Context, ee: boolean): string {
  return annualConsumptionLine(contextAnnual(context), ee ? "kWh" : "Smc");
}

// How far the read lines are from the bill total, so a wrong reading is visible at once.
function readGap(bill: BillDocumentModel): string {
  const totals = bill.analystReview?.economics?.economicAnalysis?.totals;
  if (!totals || totals.billTotal === null || totals.reconstructedCurrentSupplyTotal === null) return "";
  // Tony (1/11, "lette 8.290.000.923.000.068,00 €": "incomprensibile"): an impossible sum is never printed as if it were real.
  if (Math.abs(totals.reconstructedCurrentSupplyTotal - totals.billTotal) > Math.max(1000, Math.abs(totals.billTotal) * 5)) return " (una voce della bolletta è stata letta male: ricaricala per una nuova lettura)";
  return ` (lette ${euro(totals.reconstructedCurrentSupplyTotal)} su ${euro(totals.billTotal)}, differenza ${euro(totals.reconstructedCurrentSupplyTotal - totals.billTotal)})`;
}

function BillSummary({ context, bill }: { readonly context: Context; readonly bill: BillDocumentModel }): ReactNode {
  const ee = context.vector === "EE";
  const period = context.consumption?.period;
  const rows: readonly (readonly [string, string])[] = [
    // Tony (29/10): "non si vede il nome dell'intestatario della bolletta, deve esserci".
    ["Intestatario", bill.fields.customerName?.value?.trim() || "Non letto in bolletta"],
    ["Tipo fornitura", ee ? "Energia elettrica" : "Gas"],
    ["Cliente", context.customerType === "RESIDENTIAL" ? "Consumer" : "Business"],
    [ee ? "POD" : "PDR", (ee ? context.supply.pod : context.supply.pdr) ?? "—"],
    ...(ee ? [["Tensione", context.supply.voltageLevel ? VOLTAGE[context.supply.voltageLevel] : "—"] as const, ["Potenza impegnata", amount(context.supply.contractedPowerKw, "kW")] as const] : []),
    ["Fornitore attuale", context.currentSupplier || "—"], ["Offerta attuale", billOfferName(bill, context) ?? "Non indicata in bolletta"],
    // Tony (31/10): "devo vedere anche la data in cui scade il contratto che è scritto in fattura".
    ["Scadenza contratto", billExpiry(bill) ?? "Non indicata in bolletta"],
    ["Periodo fatturato", `${date(context.billingPeriod.periodStart)} – ${date(lastSuppliedDay(context.billingPeriod.periodEnd))}`],
    ["Consumo del periodo", ee ? `F1 ${amount(period?.f1, "kWh")} · F2 ${amount(period?.f2, "kWh")} · F3 ${amount(period?.f3, "kWh")}` : amount(period?.smc, "Smc")],
    ["Consumo annuo", estimatedFromPeriod(context, ee)],
  ];
  return <section className="ui-card quote-bill-summary"><h3>Dati della bolletta usati per la scelta</h3>
    <dl className="quote-bill-grid">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {context.economicReconciled === false ? <p className="quote-warning">Le voci di costo lette non sommano esattamente al totale della bolletta{readGap(bill)}: il risparmio mostrato è indicativo.</p> : null}
    {context.missingRequiredData.length ? <p className="quote-missing" role="alert">Mancano: {context.missingRequiredData.map((code) => MISSING[code] ?? code).join(", ")}. Ricarica una bolletta più completa.</p> : null}
  </section>;
}

function offersFrom(bill: BillDocumentModel, context: Context, candidates: readonly Candidate[], comparison: ComparisonModel, discount: CommercialDiscount | null = null): readonly Offer[] {
  // The server ranks the offers; the list keeps its order.
  return comparison.ranking.flatMap((entry) => {
    const calculation = comparison.results.find((item) => item.calculationId === entry.calculationId);
    if (!calculation) return [];
    // Only the CTEs the eligibility check allows for this bill are offered.
    const candidate = candidates.find((item) => item.archiveId === calculation.sourceCte.archiveId && (item.finalStatus === "ELIGIBLE" || item.finalStatus === "ELIGIBLE_BY_OVERRIDE"));
    if (!candidate) return [];
    const receipt = buildQuoteReceipt({ vector: calculation.vector, offerSupplyCost: calculation.totalCommercialCost.amount, analysis: comparisonAnalysis(bill.analystReview.economics), printedNetwork: printedTransport(bill), domestic: context.classification.domestic, validUntil: candidate.validity.periodEnd, offerComponents: calculation.components, warnings: calculation.warnings, householdSpread: householdSpreadOf(context, calculation), offerExcise: offerExciseOf(context, calculation), commercialDiscount: discount });
    return [{ rank: entry.rank, calculation, supplier: entry.supplier, offerName: candidate.offer.name || entry.offerCode, receipt, candidate, discount }];
  });
}

const REASON_LABEL: Readonly<Record<string, string>> = { MARKET_MONTHLY_PUN_MISSING: "Confronto non determinabile: manca nell'archivio il PUN Index GME mensile del periodo (Newsletter GME, Tabella 1); le fasce F1/F2/F3 e il PUNop non vengono usati al suo posto", PUN_INDEX_SOURCE_NOT_CONFIGURED: "Confronto non determinabile: la CTE è indicizzata al PUN Index GME mensile e il valore del mese non proviene dalla Newsletter GME, Tabella 1 (le fasce F1/F2/F3 e il PUNop non vengono usati al suo posto)", PRICE_INDEX_UNSUPPORTED: "Confronto non determinabile: la CTE è indicizzata al parametro PUNop della delibera ARERA 300/05, indice non ancora supportato dal motore (il PUN Index non viene usato al suo posto)", MONTHLY_PROFILE_REQUIRED: "offerta indicizzata e bolletta di più mesi: servono i consumi mese per mese", CUSTOMER_LEGAL_TYPE_MISMATCH: "tipo di cliente non ammesso (Consumer/Business)", SUPPLY_USE_MISMATCH: "uso della fornitura non ammesso", IDENTIFIER_TYPE_MISMATCH: "tipo di identificativo non ammesso", VOLTAGE_MISMATCH: "tensione non ammessa (BT/MT)", CONSUMPTION_THRESHOLD_MISMATCH: "consumo annuo fuori dalle soglie della CTE", POWER_THRESHOLD_MISMATCH: "potenza fuori dalle soglie della CTE", VALIDITY_MISMATCH: "CTE non valida per il periodo della bolletta", CALCULATION_NOT_READY: "calcolo non pronto", REVIEW_REQUIRED: "CTE da revisionare", EXPIRED_CTE: "CTE scaduta", MISSING_REGULATORY_DATA: "mancano dati regolatori (PUN o oneri ARERA)", INVALID_CTE: "CTE non valida", MISSING_SOURCE_DOCUMENT: "documento CTE mancante", MARKET_DATA_MISSING: "manca il PUN/PSV del periodo", NOT_READY: "CTE non pronta al calcolo", CONSUMPTION_NOT_ELIGIBLE: "consumo annuo fuori dalle soglie della CTE", CUSTOMER_NOT_ELIGIBLE: "tipo di cliente non ammesso (Consumer/Business)", CONDOMINIUM_ONLY: "riservata ai condomini", CTE_NOT_ACTIVE: "CTE bloccata o non attiva", CTE_VALIDATION_REQUIRED: "CTE non ancora validata sul piano normativo: va validata prima di usarla", TAX_TREATMENT_INCOMPATIBLE: "prezzi CTE con imposte incluse, non confrontabili", BILL_DATA_INSUFFICIENT: "mancano dati della bolletta", CALCULATION_READY_INVALID: "la CTE non è completa per il calcolo", CTE_VALIDITY_MISMATCH: "CTE non ancora valida", CTE_EXPIRED: "CTE scaduta", VOLTAGE_NOT_ELIGIBLE: "tensione non ammessa (BT/MT)" };
const EXCLUSION_LABEL: Readonly<Record<string, string>> = { MARKET_MONTHLY_PUN_MISSING: "Confronto non determinabile: manca nell'archivio il PUN Index GME mensile del periodo (Newsletter GME, Tabella 1); le fasce F1/F2/F3 e il PUNop non vengono usati al suo posto", PUN_INDEX_SOURCE_NOT_CONFIGURED: "Confronto non determinabile: la CTE è indicizzata al PUN Index GME mensile e il valore del mese non proviene dalla Newsletter GME, Tabella 1 (le fasce F1/F2/F3 e il PUNop non vengono usati al suo posto)", PRICE_INDEX_UNSUPPORTED: "Confronto non determinabile: la CTE è indicizzata al parametro PUNop della delibera ARERA 300/05, indice non ancora supportato dal motore (il PUN Index non viene usato al suo posto)", CALCULATION_READY_INVALID: "la CTE non è completa per il calcolo", MARKET_DATA_MISSING: "manca il PUN/PSV del periodo", MARKET_DATA_INVALID: "PUN/PSV del periodo non valido", COMPARISON_INCOMPATIBLE: "non confrontabile con le altre offerte", MONTHLY_PROFILE_REQUIRED: "servono i consumi mese per mese", CALCULATION_INPUT_INVALID: "dati della bolletta non validi per questa CTE", FEE_UNIT_MISMATCH: "unità di un costo della CTE non compatibile", IMBALANCE_UNAVAILABLE: "sbilanciamento non dichiarato nella CTE", CTE_VALIDITY_MISMATCH: "CTE non valida per il periodo della bolletta", CTE_EXPIRED: "CTE scaduta", CUSTOMER_NOT_ELIGIBLE: "tipo di cliente non ammesso", VOLTAGE_NOT_ELIGIBLE: "tensione non ammessa" };
// Tony (29/10): a CTE in the archive that is not offered says why, so the operator knows what to fix.
// Tony 23/12/2026, punto 7: why the system could not calculate a CTE (validation, official data, calculation errors) is an
// internal anomaly; other users see only that the CTE is not usable. Commercial requirements (consumption, customer) stay.
const INTERNAL_REASON_HIDDEN = "non utilizzabile per una verifica tecnica riservata all'amministratore aziendale";
/** Tony 23/12/2026, punti 6–7: the anomalies of the competitor's bill, summarised for every role that may simulate. They are
 *  reported only: the bill's amounts and the saving are not changed here. */
function CompetitorAnomalies({ bill }: { readonly bill: BillDocumentModel }): ReactNode {
  const summary = bill.verificationSummary;
  if (!summary || summary.status !== "REVIEW_REQUIRED") return null;
  const items = summary.details.filter((item) => item.state === "NON_COMPARABLE");
  return <div className="quote-check open" role="status" data-testid="competitor-anomalies"><strong>Anomalie della bolletta del fornitore attuale</strong> <span>{summary.message}. Gli importi della bolletta restano quelli originali.</span>{items.length ? <ul>{items.map((item, index) => <li key={index}>{item.label}{item.reason ? `: ${item.reason}` : ""}</li>)}</ul> : null}</div>;
}
const UNLISTED_LABEL: Readonly<Record<string, string>> = { NOT_APPROVED: "CTE non ancora approvata in archivio", ASSIGNMENT_EXPIRED: "assegnazione della CTE scaduta", ASSIGNMENT_NOT_YET_VALID: "assegnazione della CTE non ancora valida", EXCLUDED_BY_LIMITS: "esclusa dai limiti impostati per il tuo profilo" };
// With no offer to show, each assigned CTE says why it was left out: the agent knows what to fix or ask for.
// Tony (29/10, "la cte di questa è la BE SMILE ma non la vedo"): the CTEs left out are listed with their reason also when
// other offers are shown.
// Tony (29/10): whoever holds the permission authorizes, for this bill, a CTE the rules leave out, giving a reason.
/** Same limit as the server (OVERRIDE_REASON_MAX_LENGTH): the reason goes whole into the mandatory audit. */
const OVERRIDE_REASON_LIMIT = 256;

function AuthorizeCte({ onAuthorize }: { readonly onAuthorize: (reason: string) => Promise<void> }): ReactNode {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [failure, setFailure] = useState<string>();
  if (!open) return <button className="button secondary compact" type="button" onClick={() => setOpen(true)}>Autorizza per questa bolletta</button>;
  return <span className="quote-authorize"><textarea rows={2} aria-label="Motivo dell'autorizzazione" placeholder="Motivo (es. contratto già firmato con questa offerta)" value={reason} onChange={(event) => setReason(event.target.value)} disabled={busy} /><button className="button primary compact" type="button" disabled={busy || !reason.trim() || reason.trim().length > OVERRIDE_REASON_LIMIT} onClick={() => { setBusy(true); setFailure(undefined); void onAuthorize(reason.trim()).catch((cause) => { setFailure(message(cause)); setBusy(false); }); }}>{busy ? "Autorizzazione" : "Conferma"}</button><button className="button secondary compact" type="button" disabled={busy} onClick={() => setOpen(false)}>Annulla</button>{/* Tony (20/11/2026): never cut a reason; say it is too long and how much. */}<small className={reason.trim().length > OVERRIDE_REASON_LIMIT ? "negative" : "muted"}>{reason.trim().length > OVERRIDE_REASON_LIMIT ? `Motivo troppo lungo: ${reason.trim().length} caratteri su ${OVERRIDE_REASON_LIMIT}. Accorcialo per confermare.` : `${reason.trim().length}/${OVERRIDE_REASON_LIMIT}`}</small>{failure ? <small className="negative">{failure}</small> : null}</span>;
}

/** The CTEs the agent can calculate with when the automatic choice failed, one button each (Tony, 31/10). */
function CtePicker({ quote, onPick, disabled }: { readonly quote: Quote; readonly onPick: (archiveId: string) => void; readonly disabled: boolean }): ReactNode {
  const usable = (quote.candidates ?? []).filter((item) => (item.finalStatus === "ELIGIBLE" || item.finalStatus === "ELIGIBLE_BY_OVERRIDE") && item.calculationReadiness === "READY" && Boolean(item.cteVersionId));
  return <div className="quote-cte-picker" role="alert">
    <p className="negative">{quote.failure}</p>
    {usable.length ? <><p className="muted">Scegli quale CTE usare per questa bolletta:</p><div className="button-row">{usable.map((item) => <button key={item.archiveId} className="button secondary" type="button" disabled={disabled} onClick={() => onPick(item.archiveId)}>{item.supplier} · {item.offer.name || item.offer.code}</button>)}</div></> : <p className="muted">Nessuna CTE assegnata è utilizzabile per questa bolletta: chiedi all'amministratore di assegnartene una o di autorizzarla qui sotto.</p>}
    <NoOfferReasons quote={quote} onAuthorize={undefined} />
  </div>;
}

// Tony (1/11, "azienda protetta deve costare più di bsmart, ha uno spread più alto ... un'altro la analizza simulando e
// correggendo eventuali orrori di lettura"): the simulated offers are checked against each other. Transport, oneri and the
// other regulated items are the same whatever the CTE, so the offer with the higher seller spend (spread, commercializzazione,
// sbilanciamento, capacity libero, PCV...) must cost more. The spread alone is not enough: Be Smile 11.25 has a lower spread
// than Azienda Protetta but adds commercializzazione 0,003, sbilanciamento 0,005 and capacity libero 0,0075 €/kWh (Tony,
// 1/11: "non è possibile devi verificare"). Offers moved by the commercial discount are left out.
function incoherentOffers(offers: readonly Offer[]): readonly string[] {
  const total = (offer: Offer) => offer.receipt.offerTotal ?? offer.receipt.rows[0]?.offer ?? null;
  const seller = (offer: Offer) => offer.receipt.quotas?.reduce((sum, quota) => sum + (quota.offerSeller ?? 0), 0) ?? null;
  const discounted = (offer: Offer) => offer.receipt.rows.some((row) => (row.details ?? []).some((item) => item.key === "COMPANY_DISCOUNT"));
  const issues: string[] = [];
  for (const dear of offers) for (const cheap of offers) {
    const ta = total(dear); const tb = total(cheap); const sa = seller(dear); const sb = seller(cheap);
    if (dear === cheap || ta === null || tb === null || sa === null || sb === null || discounted(dear) || discounted(cheap)) continue;
    if (sa > sb + 0.5 && ta < tb - 0.5) issues.push(`${dear.offerName} ha costi di vendita più alti di ${cheap.offerName} (${euro(sa)} contro ${euro(sb)}) ma un totale più basso: controllare il calcolo delle due offerte`);
  }
  return issues;
}

/** An offer that costs more than the bill: hidden unless chosen with a reason (Tony, 1/11). The bill's own CTE (billing check)
 *  and a CTE authorized for this bill with a reason stay visible. */
function costlierThanBill(offer: Offer, context: Context, bill: BillDocumentModel): boolean {
  if (offer.receipt.savingsPercent === null || offer.receipt.savingsPercent >= 0) return false;
  if (offer.candidate.finalStatus === "ELIGIBLE_BY_OVERRIDE") return false;
  return !isSameOffer({ billSupplier: context.currentSupplier, billOffer: billOfferName(bill, context), offerSupplier: offer.supplier, offerCode: offer.calculation.sourceCte.offerCode, offerName: offer.offerName });
}

// Tony (3/12/2026, intervento 1): the reason is a two-line field that wraps, so the typed text is always readable in full.
function ChooseWithReason({ onChoose }: { readonly onChoose: (reason: string) => void }): ReactNode {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState("");
  if (!open) return <button className="button secondary compact" type="button" onClick={() => setOpen(true)}>Mostra con motivazione</button>;
  return <span className="quote-authorize"><textarea rows={2} aria-label="Motivo della scelta" placeholder="Motivo (es. il cliente vuole questa offerta)" value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} /><button className="button primary compact" type="button" disabled={!reason.trim()} onClick={() => onChoose(reason.trim())}>Mostra</button><button className="button secondary compact" type="button" onClick={() => setOpen(false)}>Annulla</button></span>;
}

function NoOfferReasons({ quote, shown = [], onAuthorize, onTechnical, internal = false }: { readonly internal?: boolean; readonly quote: Quote; readonly shown?: readonly string[]; readonly onAuthorize?: (archiveId: string, reason: string) => Promise<void>; readonly onTechnical?: (archiveId: string) => void }): ReactNode {
  // Only CTEs of the bill's commodity are worth explaining; a CTE of the other commodity never applies to this bill.
  const candidates = (quote.candidates ?? []).filter((candidate) => !shown.includes(candidate.archiveId) && ![...(candidate.reasonCodes ?? []), candidate.compatibilityReason ?? ""].some((code) => /VECTOR_MISMATCH/.test(code)));
  const unlisted = (quote.unlisted ?? []).map((item) => ({ key: item.archiveId, name: `${item.supplier} · ${item.offer.name || item.offer.code}`, reasons: [UNLISTED_LABEL[item.reason] ?? item.reason], authorizable: false, technical: false }));
  if (!candidates.length && !unlisted.length) return null;
  const evaluated = candidates.map((candidate) => {
    const excluded = quote.comparison.excludedOffers.find((item) => item.archiveId === candidate.archiveId);
    const eligible = candidate.finalStatus === "ELIGIBLE" || candidate.finalStatus === "ELIGIBLE_BY_OVERRIDE";
    // Tony (12/11/2026, regola 9): the CTE threshold is checked on the estimate too, and says so.
    const annual = contextAnnual(quote.context);
    const threshold = (candidate.reasonCodes ?? []).includes("CONSUMPTION_THRESHOLD_MISMATCH") || candidate.compatibilityReason === "CONSUMPTION_NOT_ELIGIBLE"
      ? ` (consumo annuo della bolletta ${annualConsumptionLine(annual, quote.context.vector === "EE" ? "kWh" : "Smc")}${candidate.scope?.consumption ? `, la CTE richiede ${candidate.scope.consumption}` : ""})` : "";
    const reasons = eligible
      ? !internal ? [INTERNAL_REASON_HIDDEN] : excluded ? [`calcolo non riuscito: ${EXCLUSION_LABEL[excluded.code] ?? excluded.code}${/\(([^)]+)\)$/.exec(excluded.message)?.[1] ? ` (${/\(([^)]+)\)$/.exec(excluded.message)?.[1]})` : ""}`] : candidate.calculationReadiness !== "READY" ? [REASON_LABEL[candidate.calculationReadiness] ?? candidate.calculationReadiness] : ["calcolo non eseguito"]
      : [...new Set([...(candidate.reasonCodes ?? []), candidate.compatibilityReason].filter((code): code is string => Boolean(code)).map((code) => REASON_LABEL[code] ?? code))].map((label) => label === REASON_LABEL.CONSUMPTION_NOT_ELIGIBLE ? `${label}${threshold}` : label);
    const authorizable = Boolean(quote.canAuthorizeCte && onAuthorize && candidate.finalStatus === "NOT_ELIGIBLE" && candidate.overrideRequestable);
    const technical = Boolean(quote.canRunTechnicalDerogation && onTechnical && technicalDerogable(candidate));
    return { key: candidate.archiveId, name: `${candidate.supplier} · ${candidate.offer.name || candidate.offer.code}`, reasons, authorizable, technical, rank: exclusionRank({ reasonCodes: [...(candidate.reasonCodes ?? []), candidate.compatibilityReason ?? ""], customer: candidate.scope?.customer ?? null, consumption: candidate.scope?.consumption ?? null }, quote.context.customerType === "NON_RESIDENTIAL", annual.value) };
  });
  // Tony (1/11): "devono essere ordinate per tipologia se la bolletta è business prima le business ordinate da quella adeguata
  // per vincoli sui consumi e a seguire le meno convenienti". CTEs of the bill's customer type first; among them the ones whose
  // consumption limits fit the bill, then those whose threshold is nearest to the bill's annual consumption.
  const rows = [...[...evaluated].sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.name.localeCompare(b.name, "it")), ...unlisted];
  return <details className="quote-cost-detail"><summary>{shown.length ? `CTE non utilizzabili per questa bolletta (${rows.length})` : `Perché nessuna CTE è utilizzabile (${rows.length})`}</summary><ul>{rows.map((row) => <li key={row.key}><strong>{row.name}</strong>: {row.reasons.join("; ")}{row.authorizable && onAuthorize ? <> <AuthorizeCte onAuthorize={(reason) => onAuthorize(row.key, reason)} /></> : null}{row.technical && onTechnical ? <> <button className="button secondary compact" type="button" onClick={() => onTechnical(row.key)}>Simulazione tecnica in deroga</button></> : null}</li>)}</ul></details>;
}

/** Shown apart from the offers, with no proposal button: it is outside the CTE requirements. */
// Tony (15/11/2026, "Intervento risolutivo scontrino ARERA"): the original bill and the simulation side by side as the ARERA
// Scontrino dell'energia; the engine's own lines move into the "Dettaglio analitico dei corrispettivi" panel.
export function TechnicalSimulation({ result, context, bill, internal = false }: { readonly result: TechnicalResult; readonly context: Context; readonly bill: BillDocumentModel; readonly internal?: boolean }): ReactNode {
  const period = context.consumption?.period;
  const quantity = !period ? null : context.vector === "GAS" ? period.smc : [period.f1, period.f2, period.f3].every((value) => value === null) ? null : (period.f1 ?? 0) + (period.f2 ?? 0) + (period.f3 ?? 0);
  const months = billedMonths(context.billingPeriod.periodStart, context.billingPeriod.periodEnd);
  const analysis = comparisonAnalysis(bill.analystReview.economics);
  const offerName = result.cte.offerName || result.cte.offerCode;
  const scontrino = technicalScontrino({ vector: context.vector, result, analysis, domestic: context.classification.domestic, quantity, months, powerKw: powerQuotaKw(context), billExcluded: (compared) => billOutsideComparison(analysis, compared) });
  const calculation = { components: result.components.map((component) => ({ ...component, formulaId: component.formulaId ?? "", amount: { amount: component.amount, minorUnits: Math.round(component.amount * 100), currency: "EUR" as const } })) };
  const billTitle = `Fattura originale · ${context.currentSupplier}`;
  const offerTitle = `Simulazione ${offerName}`;
  return <section className="ui-card technical-simulation" role="status" aria-label="Scontrino dell'energia comparativo">
    <p className="technical-simulation-banner"><strong>{result.banner}</strong></p>
    <p className="eyebrow">SCONTRINO DELL&apos;ENERGIA · CONFRONTO TECNICO</p>
    <h3>{result.cte.supplier} · {offerName}</h3>
    <p className="muted">Requisito non rispettato: consumo annuo{result.cte.consumptionRequirement ? ` (la CTE richiede ${result.cte.consumptionRequirement})` : ""}. Consumo annuo della bolletta {result.annualConsumption.value === null ? "non determinabile" : `${Math.round(result.annualConsumption.value)} ${result.annualConsumption.status === "ESTIMATED" ? "(stimato)" : ""}`.trim()}.</p>
    {scontrino.complete && scontrino.difference !== null
      ? <div className={scontrino.difference <= 0 ? "quote-saving" : "quote-saving negative"} data-testid="technical-difference">
        <span>Differenza tra simulazione e fattura originale (imposte comprese)</span>
        <strong>{scontrino.difference > 0 ? "+" : scontrino.difference < 0 ? "−" : ""}{euro(Math.abs(scontrino.difference))}{scontrino.differencePercent !== null ? ` (${scontrino.differencePercent > 0 ? "+" : scontrino.differencePercent < 0 ? "−" : ""}${PERCENT.format(Math.abs(scontrino.differencePercent))}%)` : ""}</strong>
      </div>
      : <p className="inline-warning" data-testid="technical-difference-missing">Differenza non calcolata: i due totali non sono entrambi completi. Mancano: {scontrino.missing.join("; ")}.</p>}
    {scontrino.rows.length
      ? <ScontrinoPairTable billTitle={billTitle} offerTitle={offerTitle} rows={scontrino.rows} />
      : <ScontrinoTable title={offerTitle} lines={scontrino.offerLines} />}
    <p className="muted quote-note" data-testid="technical-sources">{technicalSourcesText(result, offerName)}</p>
    {scontrino.assumptions.length ? <p className="muted" data-testid="technical-assumptions">Ipotesi esplicite: {scontrino.assumptions.join("; ")}.</p> : null}
    <CostDetail calculation={calculation} offerName={offerName} open={false} title="Dettaglio analitico dei corrispettivi" />
    <details className="quote-detail" data-testid="technical-provenance"><summary>Provenienza dei corrispettivi</summary>
      <table><thead><tr><th scope="col">Voce</th><th scope="col">Fonte</th><th scope="col">Riferimento</th></tr></thead>
        <tbody>{result.components.map((component, index) => <tr key={index}><th scope="row">{component.label}</th><td>{component.provenance?.kinds.join(" + ") ?? "—"}</td><td>{component.provenance?.detail ?? ""}</td></tr>)}
          {result.taxes.excise ? <tr><th scope="row">Accise</th><td>NORMA FISCALE</td><td>{result.taxes.excise.source}</td></tr> : null}
          {result.taxes.vat ? <tr><th scope="row">IVA</th><td>NORMA FISCALE</td><td>{result.taxes.vat.source}</td></tr> : null}</tbody></table>
    </details>
    {internal && result.warnings.length ? <p className="muted">Avvisi del calcolo: {result.warnings.join(" · ")}</p> : null}
  </section>;
}

const TAX_RATE = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
// Tony (15/11/2026, quadratura autonoma): where each part of the simulation comes from, the fiscal rules applied and what is
// missing, in words. No bill amount is used: excise and VAT are the law's on the simulated consumption and amounts.
function technicalSourcesText(result: TechnicalResult, offerName: string): string {
  const regulated = result.regulatedCompleteness;
  const network = regulated.status === "COMPLETE"
    ? `rete e oneri dai valori ARERA del periodo${regulated.tariffClass ? ` (${regulated.tariffClass})` : ""}, ${regulated.basis === "BTA1_5_COMPONENTS" ? `${regulated.checked.length} componenti obbligatorie calcolate su tutto il periodo` : "completi"}`
    : `rete e oneri ARERA incompleti (${regulated.missing.join("; ")})`;
  const taxes = result.taxes;
  const fiscal = taxes.status === "DETERMINED" && taxes.excise && taxes.vat
    ? `Accise calcolate: ${taxes.excise.lines.map((line) => line.kwh !== null && line.rate !== null ? `${formatKwh(line.kwh)} × ${TAX_RATE.format(line.rate)} €/kWh (${line.label})` : `${line.label} ${euro(line.amount)}`).join(" + ")} = ${euro(taxes.excise.amount)}, ${taxes.excise.source}. IVA ${PERCENT.format(taxes.vat.rate * 100)}% su ${euro(taxes.vat.base)} (fornitura + accise) = ${euro(taxes.vat.amount)}, ${taxes.vat.source}.`
    : `Accise e IVA della simulazione non determinabili: ${taxes.reasons.join("; ")}.`;
  return `Vendita della simulazione dai prezzi della CTE ${offerName}, con PUN GME, Terna e ARERA dove la CTE li richiama; ${network}; sugli stessi consumi e sullo stesso periodo della fattura. ${fiscal} Nessun importo della fattura entra nella simulazione.`;
}

/** The four things an agent checks first on a bill, exactly as read (or "non letto"). */
function ReadSummary({ values, vector }: { readonly values: Readonly<Record<string, string>>; readonly vector: string }): ReactNode {
  const unit = vector === "GAS" ? "Smc" : "kWh";
  const shown = (value: string | undefined, suffix = "") => value?.trim() ? `${value.trim()}${suffix}` : null;
  const items: readonly (readonly [string, string | null, string | null])[] = [
    ["Intestatario", shown(values.customerName), shown(values.pod)],
    ["Fornitore attuale", shown(values.supplier), null],
    ["Periodo fatturato", shown(values.billingPeriod), null],
    ["Consumo del periodo", shown(values.billedConsumption, ` ${unit}`), null],
    ["Totale bolletta", shown(values.totalAmount, " €"), null],
  ];
  return <dl className="quote-read-summary">{items.map(([label, value, sub]) => <div key={label} className={label === "Totale bolletta" ? "accent" : undefined}><dt>{label}</dt><dd>{value ?? <span className="muted">Non letto</span>}{sub ? <small>{sub}</small> : null}</dd></div>)}</dl>;
}

function Steps({ step }: { readonly step: Step }): ReactNode {
  const items: readonly { readonly id: Step; readonly label: string }[] = [{ id: "bill", label: "Carica la bolletta" }, { id: "review", label: "Dati letti" }, { id: "offers", label: "Scegli l'offerta" }];
  const current = items.findIndex((item) => item.id === step);
  return <ol className="quote-steps">{items.map((item, index) => <li key={item.id} className={index === current ? "active" : index < current ? "done" : ""}><span>{index + 1}</span>{item.label}</li>)}</ol>;
}

type CostLine = { readonly key: string; readonly label: string; readonly quantity: string; readonly rate: string; readonly amount: number };
const MONTH = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });
const CENTS = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const QUANTITY = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2, useGrouping: "always" });
const FEE_UNIT: Record<string, string> = { EUR_PER_KWH: "€/kWh", EUR_PER_SMC: "€/Smc", EUR_PER_POD: "€/POD al mese", EUR_PER_MONTH: "€/mese", EUR_PER_YEAR: "€/anno", EUR_PER_CONTRACT: "€ una tantum" };
const BASIS_UNIT: Record<string, string> = { EUR_PER_KWH: "kWh", EUR_PER_SMC: "Smc", EUR_PER_POD: "mesi", EUR_PER_MONTH: "mesi", EUR_PER_YEAR: "anni" };
function num(value: unknown): number | null { const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN; return Number.isFinite(parsed) ? parsed : null; }
function monthLabel(value: unknown): string { return typeof value === "string" && /^\d{4}-\d{2}$/.test(value) ? MONTH.format(new Date(`${value}-01T00:00:00Z`)) : String(value ?? ""); }
// Each cost of the new offer as quantity x unit price, the way a business customer checks it against the CTE.
type CostSource = { readonly components: CalculationModel["components"]; readonly unitCost?: CalculationModel["unitCost"] };
function costLines(calculation: CostSource): readonly CostLine[] {
  return calculation.components.map((component, index) => {
    const inputs = component.formulaInputs ?? {};
    const sign = component.sign === "DISCOUNT" ? -1 : 1;
    const base = { key: `${index}:${component.label}`, amount: sign * component.amount.amount };
    const kwh = (value: unknown) => { const n = num(value); return n === null ? "—" : formatKwh(n); };
    switch (component.formulaId) {
      case "EE_PUN_MWH_TO_KWH_PLUS_SPREAD": {
        const pun = num(inputs.punEurPerMwh); const spread = num(inputs.spreadPerKwh);
        return { ...base, label: `Energia ${inputs.band} · ${monthLabel(inputs.month)}`, quantity: kwh(inputs.quantityKwh), rate: pun === null || spread === null ? "—" : `PUN ${RATE.format(pun / 1000)} + spread ${RATE.format(spread)} = ${RATE.format(pun / 1000 + spread)} €/kWh` };
      }
      case "EE_FIXED_PRICE_TIMES_KWH": {
        const total = [inputs.f1Kwh, inputs.f2Kwh, inputs.f3Kwh].map(num).reduce<number>((sum, value) => sum + (value ?? 0), 0);
        return { ...base, label: "Energia a prezzo fisso (F1+F2+F3)", quantity: kwh(total), rate: `${RATE.format(num(inputs.pricePerKwh) ?? 0)} €/kWh` };
      }
      case "EE_SPREAD_TIMES_KWH": return { ...base, label: "Spread", quantity: kwh(inputs.totalKwh), rate: `${RATE.format(num(inputs.spreadPerKwh) ?? 0)} €/kWh` };
      case "GAS_PSV_PLUS_SPREAD_TIMES_SMC": {
        const psv = num(inputs.psvEurPerSmc); const spread = num(inputs.spreadPerSmc);
        return { ...base, label: `Gas · ${monthLabel(inputs.month)}`, quantity: `${QUANTITY.format(num(inputs.effectiveSmc) ?? 0)} Smc`, rate: psv === null || spread === null ? "—" : `PSV ${RATE.format(psv)} + spread ${RATE.format(spread)} = ${RATE.format(psv + spread)} €/Smc` };
      }
      case "GAS_FIXED_PRICE_TIMES_SMC": return { ...base, label: "Gas a prezzo fisso", quantity: `${QUANTITY.format(num(inputs.effectiveSmc) ?? 0)} Smc`, rate: `${RATE.format(num(inputs.pricePerSmc) ?? 0)} €/Smc` };
      case "GAS_SPREAD_TIMES_SMC": return { ...base, label: "Spread", quantity: `${QUANTITY.format(num(inputs.effectiveSmc) ?? 0)} Smc`, rate: `${RATE.format(num(inputs.spreadPerSmc) ?? 0)} €/Smc` };
      case "ONE_OFF_CONTRACT_FEE": return { ...base, label: component.label, quantity: "1", rate: `${EURO.format(num(inputs.feeRate) ?? 0)} una tantum` };
      // Tony (15/11/2026, "Correzione definitiva perdite sull'energia"): the losses of each band apart from its energy, as the
      // coefficient on the band's kWh at the band's price (kWh shown without decimals, Tony 11/11).
      case "CTE_PASS_THROUGH_LOSSES_ON_ENERGY": {
        const pun = num(inputs.punEurPerMwh); const spread = num(inputs.spreadPerKwh); const unit = num(inputs.unitPricePerKwh);
        const price = pun !== null && inputs.indexIncluded ? `${spread !== null && inputs.spreadIncluded ? `(PUN ${RATE.format(pun / 1000)} + spread ${RATE.format(spread)})` : `PUN ${RATE.format(pun / 1000)}`} = ${RATE.format(unit ?? 0)} €/kWh` : `${RATE.format(unit ?? 0)} €/kWh`;
        return { ...base, label: inputs.month ? `Perdite di rete ${inputs.band} · ${monthLabel(inputs.month)}` : component.label, quantity: `${PERCENT.format(num(inputs.lossPercent) ?? 0)}% di ${kwh(inputs.quantityKwh)}`, rate: price };
      }
      default: {
        // Tony (30/10, "credo ci siano errori di calcolo, con altro simulatore risulta diversa"): every ARERA line shows its
        // official rate, the kW or kWh it applies to and the table class, so it can be checked against the bill.
        if (component.formulaId.startsWith("REGULATED_")) {
          const variant = typeof inputs.regulatoryVariant === "string" ? ` · ${String(inputs.regulatoryVariant).replace(/^ASOS_CLASS_(\d)_/, "ASOS classe $1 · ")}` : "";
          const months = num(inputs.monthsApplied);
          const kw = num(inputs.powerBasisKw) ?? num(inputs.contractedPowerKw);
          if (num(inputs.rateEurPerKwh) !== null) return { ...base, label: `${component.label}${variant}`, quantity: kwh(inputs.quantityKwh), rate: `${RATE.format(num(inputs.rateEurPerKwh) ?? 0)} €/kWh` };
          if (num(inputs.rateEurPerKwYear) !== null) return { ...base, label: `${component.label}${variant}`, quantity: `${kw === null ? "—" : `${QUANTITY.format(kw)} kW`} × ${months === null ? "—" : `${QUANTITY.format(months)} mesi`}`, rate: `${CENTS.format(num(inputs.rateEurPerKwYear) ?? 0)} €/kW all'anno` };
          if (num(inputs.rateEurPerPodYear) !== null) return { ...base, label: `${component.label}${variant}`, quantity: months === null ? "—" : `${QUANTITY.format(months)} mesi`, rate: `${CENTS.format(num(inputs.rateEurPerPodYear) ?? 0)} €/POD all'anno` };
        }
        const unit = String(inputs.feeUnit ?? "");
        const quantity = num(inputs.basisQuantity) ?? num(inputs.basisMonths);
        const rate = num(inputs.feeRate);
        // Tony (31/10): "Quote fisse 0,08 mesi · 156,00 €/POD al mese" read as nonsense. A yearly fee per POD is shown as the
        // months it covers and its monthly amount (156 €/POD/anno = 13,00 €/mese).
        if (unit === "EUR_PER_POD" && inputs.feePeriod === "YEAR" && quantity !== null && rate !== null) return { ...base, label: component.label, quantity: `${QUANTITY.format(Math.round(quantity * 12 * 100) / 100)} mesi`, rate: `${CENTS.format(rate / 12)} €/mese (${CENTS.format(rate)} €/POD all'anno)` };
        const label = component.formulaId.startsWith("CONTRACTUAL_PASS_THROUGH") ? `${inputs.kind === "DISPATCHING" ? "Dispacciamento" : inputs.kind === "CAPACITY_MARKET" ? "Mercato della capacità" : "Altri corrispettivi"} (da CTE)` : component.formulaId.startsWith("IMBALANCE") ? `Sbilanciamento · ${component.label}` : component.label;
        return { ...base, label, quantity: quantity === null ? "—" : unit === "EUR_PER_KWH" ? formatKwh(quantity) : `${QUANTITY.format(quantity)} ${BASIS_UNIT[unit] ?? (component.formulaId.endsWith("MONTHS") ? "mesi" : "")}`.trim(), rate: rate === null ? "—" : `${unit === "EUR_PER_KWH" || unit === "EUR_PER_SMC" ? RATE.format(rate) : CENTS.format(rate)} ${FEE_UNIT[unit] ?? "€"}` };
      }
    }
  });
}

type CostGroup = { readonly title: string; readonly lines: readonly CostLine[]; readonly detail: readonly CostLine[] };
// Tony (31/10, "avevo detto di accorpare non di espandere"; 26/10: "materia energia, trasporto e gestione, oneri di
// sistema, imposte e accise, anche separate ma prima accorpate"). The ARERA lines are added up as on the bill: trasporto e
// gestione del contatore (distribuzione, misura, trasmissione, UC3, UC6) and oneri generali di sistema (ARIM, ASOS), each as
// quota fissa, quota potenza and quota energia. The single ARERA lines open only on request.
const TRANSPORT = ["NETWORK", "METERING", "TRANSMISSION", "UC3", "UC6", "DISTRIBUTION"] as const;
function costGroups(calculation: CostSource, lines: readonly CostLine[]): readonly CostGroup[] {
  const seller: CostLine[] = [];
  const buckets = new Map<string, { group: "TRANSPORT" | "SYSTEM"; quota: "FIXED" | "POWER" | "ENERGY"; amount: number; rate: number; quantity: string; lines: CostLine[] }>();
  calculation.components.forEach((component, index) => {
    const line = lines[index];
    const code = String(component.formulaInputs?.componentCode ?? "");
    if (!component.category.startsWith("REGULATED_") || code === "DISPATCHING_TOTAL") { seller.push(line); return; }
    const inputs = component.formulaInputs ?? {};
    const group = TRANSPORT.some((prefix) => code.startsWith(prefix)) ? "TRANSPORT" : "SYSTEM";
    const quota = num(inputs.rateEurPerKwh) !== null || component.category === "REGULATED_ENERGY" ? "ENERGY" : num(inputs.rateEurPerKwYear) !== null ? "POWER" : "FIXED";
    const rate = num(inputs.rateEurPerKwh) ?? num(inputs.rateEurPerKwYear) ?? num(inputs.rateEurPerPodYear) ?? 0;
    const key = `${group}:${quota}`;
    const bucket = buckets.get(key) ?? { group, quota, amount: 0, rate: 0, quantity: line.quantity, lines: [] };
    bucket.amount += line.amount; bucket.rate += rate; bucket.lines.push(line);
    buckets.set(key, bucket);
  });
  const QUOTA_LABEL = { FIXED: "Quota fissa", POWER: "Quota potenza", ENERGY: "Quota energia" } as const;
  const RATE_UNIT = { FIXED: "€/POD all'anno", POWER: "€/kW all'anno", ENERGY: "€/kWh" } as const;
  const regulated = (group: "TRANSPORT" | "SYSTEM", title: string): CostGroup => {
    const items = (["FIXED", "POWER", "ENERGY"] as const).flatMap((quota) => { const bucket = buckets.get(`${group}:${quota}`); return bucket ? [bucket] : []; });
    return { title, lines: items.map((bucket) => ({ key: `${group}:${bucket.quota}`, label: QUOTA_LABEL[bucket.quota], quantity: bucket.quantity, rate: `${bucket.quota === "ENERGY" ? RATE.format(bucket.rate) : CENTS.format(bucket.rate)} ${RATE_UNIT[bucket.quota]}`, amount: bucket.amount })), detail: items.flatMap((bucket) => bucket.lines) };
  };
  return [
    { title: "Spesa per la vendita (CTE)", lines: seller, detail: [] },
    regulated("TRANSPORT", "Spesa per il trasporto e la gestione del contatore (ARERA)"),
    regulated("SYSTEM", "Oneri generali di sistema (ARERA)"),
  ].filter((group) => group.lines.length > 0);
}

function CostDetail({ calculation, offerName, open, title = "Dettaglio dei costi della nuova offerta" }: { readonly calculation: CostSource; readonly offerName: string; readonly open: boolean; readonly title?: string }): ReactNode {
  const [expanded, setExpanded] = useState<Readonly<Record<string, boolean>>>({});
  const lines = costLines(calculation);
  if (!lines.length) return null;
  const groups = costGroups(calculation, lines);
  return <details className="quote-detail" open={open}>
    <summary>{title}</summary>
    <p className="muted">Ogni voce è calcolata sugli stessi consumi e sullo stesso periodo della bolletta, con i prezzi della CTE {offerName}.</p>
    <div className="responsive-table"><table>
      <thead><tr><th scope="col">Voce</th><th scope="col">Quantità</th><th scope="col">Prezzo unitario</th><th scope="col">Importo</th></tr></thead>
      {groups.map((group) => <tbody key={group.title}>
        <tr className="quote-cost-group"><th scope="rowgroup" colSpan={3}>{group.title}{group.detail.length ? <> <button className="button compact secondary" type="button" aria-expanded={expanded[group.title] === true} onClick={() => setExpanded((current) => ({ ...current, [group.title]: !current[group.title] }))}>{expanded[group.title] ? "Nascondi le voci ARERA" : "Mostra le voci ARERA"}</button></> : null}</th><td>{euro(group.lines.reduce((total, line) => total + line.amount, 0))}</td></tr>
        {group.lines.map((line) => <tr key={line.key}><th scope="row">{line.label}</th><td>{line.quantity}</td><td>{line.rate}</td><td>{euro(line.amount)}</td></tr>)}
        {expanded[group.title] ? group.detail.map((line) => <tr key={`detail:${line.key}`} className="quote-cost-subline"><th scope="row">· {line.label}</th><td>{line.quantity}</td><td>{line.rate}</td><td>{euro(line.amount)}</td></tr>) : null}
      </tbody>)}
      {/* Tony (31/10): the footer said 113,77 € under groups worth 152,11 €; it is the sum of every line above. */}
      {/* Tony (16/11/2026): this subtotal is vendita + rete e oneri only; the complete total is in the Scontrino comparativo. */}
      <tfoot><tr><th scope="row" colSpan={3}>Subtotale nuova offerta: vendita, rete e oneri (esclusi energia reattiva e imposte)</th><td>{euro(groups.reduce((total, group) => total + group.lines.reduce((sum, line) => sum + line.amount, 0), 0))}</td></tr></tfoot>
    </table></div>
    {calculation.unitCost ? <p className="muted quote-note">Costo medio della materia energia: {RATE.format(calculation.unitCost.amount)} {calculation.unitCost.unit === "EUR_PER_SMC" ? "€/Smc" : "€/kWh"}. Imposte escluse.</p> : <p className="muted quote-note">Imposte escluse.</p>}
    <p className="muted quote-note">Il totale completo, con energia reattiva e altre partite della bolletta, accise e IVA, è nello scontrino comparativo.</p>
  </details>;
}

// The current offer's name as read on the uploaded bill, without the long offer code (Tony, 26/10: "rendilo leggibile").
function billOfferName(bill: BillDocumentModel | null, context: Context): string | null {
  const receipt = bill?.analystReview.receipt ?? null;
  const name = context.currentOffer?.name?.trim() || receipt?.offerName.value?.trim() || bill?.structuredBill?.documentOfferName?.trim() || null;
  return name ? name.replace(/\s*\((?=[A-Z0-9]*\d)[A-Z0-9]{10,}\)\s*$/, "").replace(/\s+/g, " ").trim() || null : null;
}
// The transport the bill prints apart (its printed components), if any: the ARERA check is made on it (Tony 19/11/2026).
function printedTransport(bill: BillDocumentModel): number | null {
  const items = withoutPrintedTotals((bill.structuredBill?.printedComponents ?? []).filter((item) => item.category === "NETWORK"), (item) => ({ amount: item.amount, label: item.label, section: item.section, page: item.page }));
  return items.length ? Math.round(items.reduce((total, item) => total + item.amount, 0) * 100) / 100 : null;
}
// Official check of the regulated charges, shown under each section and charge it covers.
const SOURCE_OF: Readonly<Record<RegulatedDomain, string>> = { NETWORK: "ARERA", SYSTEM_CHARGES: "ARERA", DISPATCHING: "Terna/ARERA", CAPACITY_MARKET: "Terna" };
const DOMAIN_OF_ROW: Readonly<Record<string, RegulatedDomain>> = { NETWORK: "NETWORK", SYSTEM: "SYSTEM_CHARGES", DISPATCHING: "DISPATCHING", CAPACITY: "CAPACITY_MARKET" };
function VerificationNote({ bill, rowKey, receipt }: { readonly bill: BillDocumentModel; readonly rowKey: string; readonly receipt?: QuoteReceipt }): ReactNode {
  const domain = DOMAIN_OF_ROW[rowKey];
  if (!domain) return null;
  // Transport and system charges: the bill's aggregates against the official ARERA amounts on the same consumption.
  const official = rowKey === "NETWORK" || rowKey === "SYSTEM" ? receipt?.officialCheck?.[rowKey] : undefined;
  // Tony (19/11/2026): a transport derived by difference from the sintetica is not billed on its own line, so it is never
  // shown as a "maggiore addebito ARERA"; the gap of the sintetica's aggregate is shown per quota, to check on the dettaglio.
  if (official?.status === "NOT_VERIFIABLE") {
    const gaps = official.aggregateGaps ?? [];
    return <small className="quote-check open">Non verificabile su ARERA: {official.reason}{gaps.length ? `. Scostamento dell'aggregato sintetico rispetto al trasporto ARERA: ${gaps.map((gap) => `${gap.label} ${gap.gap > 0 ? "+" : "−"}${EURO.format(Math.abs(gap.gap))}`).join(", ")}, da verificare sulla fattura di dettaglio` : ""}. La simulazione applica i valori ARERA ({EURO.format(official.official ?? 0)}).</small>;
  }
  if (official?.status === "VERIFIED") return <small className="quote-check ok">✓ Verificato sui valori ARERA del periodo ({EURO.format(official.official ?? 0)})</small>;
  // Tony (31/10): the note says how the bill and the simulation each stand against ARERA, not the gap between the two columns.
  if (official?.status === "DIFFERENCE" && official.difference !== null) {
    const arera = official.official ?? 0;
    // The reactive energy the bill names (its own component), never the row's arithmetic remainder (Tony 16/11/2026).
    const apart = rowKey === "NETWORK" ? receipt?.quotas.find((item) => item.key === "REACTIVE")?.current ?? 0 : 0;
    return <small className="quote-check bad">⚠ Valori ARERA del periodo {EURO.format(arera)}: la bolletta addebita {EURO.format(arera + official.difference)}, cioè {EURO.format(Math.abs(official.difference))} {official.difference > 0 ? "in più" : "in meno"} di ARERA; la simulazione applica i valori ARERA ({EURO.format(arera)}){Math.abs(apart) >= 0.01 ? `. Energia reattiva ${EURO.format(apart)} a parte, uguale nelle due colonne` : ""}.</small>;
  }
  const check = regulatedVerification(bill.regulatoryAudit, domain);
  const source = SOURCE_OF[domain];
  if (check.status === "VERIFIED") return <small className="quote-check ok">✓ Verificato sui valori {source} del periodo ({check.checked} {check.checked === 1 ? "voce" : "voci"})</small>;
  if (check.status === "DIFFERENCE") return <small className="quote-check bad">⚠ La bolletta non corrisponde ai valori {source}: {EURO.format(Math.abs(check.difference))} addebitati {check.difference > 0 ? "in più" : "in meno"}</small>;
  return <small className="quote-check open">Non verificato su {source}: {official?.reason ?? check.reason}</small>;
}
// A lower cost is green, a higher one red: the difference reads CTE minus bill.
function difference(value: number | null): string | undefined { return value === null || Math.abs(value) < 0.01 ? undefined : value < 0 ? "positive" : "negative"; }
function signedEuro(value: number | null): string { return value === null ? "—" : Math.abs(value) < 0.01 ? "=" : `${value > 0 ? "+" : "−"}${EURO.format(Math.abs(value))}`; }
// Tony (28/10): when the bill was issued with the simulated CTE the two columns must match; every difference is listed with
// its likely cause, and each case is a correction to make in the shared calculation, valid for every company.
function SameOfferCheck({ offer, bill, context }: { readonly offer: Offer; readonly bill: BillDocumentModel; readonly context: Context }): ReactNode {
  if (!isSameOffer({ billSupplier: context.currentSupplier, billOffer: billOfferName(bill, context), offerSupplier: offer.supplier, offerCode: offer.calculation.sourceCte.offerCode, offerName: offer.offerName })) return null;
  const all = sameOfferDifferences(offer.receipt);
  const differences = all.filter((item) => !item.accepted);
  const accepted = all.filter((item) => item.accepted);
  const real = differences.filter((item) => !item.consequence).length;
  // Household bills (Tony, 29/10): when the gap is the spread, say which spread the bill really applies and why it can
  // differ from the CTE (contracts in force adapt by 1/1/2027, delibera 386/2025 art. 6.3).
  const effective = context.vector === "EE" ? effectiveBillSpread(offer.receipt, offer.calculation.components) : null;
  const cteSpread = offer.candidate.terms?.spread ?? null;
  const spreadGap = effective !== null && cteSpread !== null && Math.abs(cteSpread - effective) >= 0.0005 ? cteSpread - effective : null;
  const kwh = annualBasis(context)?.billed ?? null;
  const line = (item: (typeof all)[number]) => <li key={item.label}><strong>{item.label}</strong>: bolletta {euro(item.current)}, simulazione {euro(item.offer)}{item.difference === null ? "" : ` (${item.difference > 0 ? "+" : ""}${EURO.format(item.difference)})`}. {item.cause}.</li>;
  return <div className={differences.length ? "same-offer-check differs" : "same-offer-check"} role="status">
    <p className="eyebrow">VERIFICA STESSA CTE</p>
    {differences.length === 0 ? <p>La bolletta è emessa con questa CTE e la simulazione coincide voce per voce{accepted.length ? ", salvo gli arrotondamenti accettati qui sotto" : ""}.</p> : <>
      <p>La bolletta è emessa con questa CTE: le due colonne devono coincidere. {real === 1 ? "Una voce è diversa" : `${real} voci sono diverse`}:</p>
      <ul>{differences.map(line)}</ul>
      {spreadGap !== null ? <p>La bolletta applica sull&apos;indice uno spread effettivo di {RATE.format(effective!)} €/kWh (perdite comprese), la CTE {RATE.format(cteSpread!)} €/kWh{kwh ? `: ${RATE.format(spreadGap)} €/kWh per ${amount(kwh, "kWh")} fanno circa ${euro(spreadGap * kwh)}` : ""}. Il fornitore ha fatturato con uno spread diverso da questa CTE: o il contratto del cliente è ancora alle condizioni precedenti (i contratti in essere si adeguano entro il 1/1/2027, delibera 386/2025 art. 6.3), o la CTE caricata non è quella del contratto.</p> : null}
      <p className="muted">Mandaci questo caso: la correzione vale per tutte le aziende e resta nei test.</p>
    </>}
    {accepted.length ? <><p className="muted">Differenze accettate:</p><ul className="muted">{accepted.map(line)}</ul></> : null}
  </div>;
}

// Box offerta of the scontrino, side by side: how the bill prices energy and how the simulated CTE would, line by line.
type OfferBoxRow = readonly [string, ReactNode, ReactNode, string | undefined];
function offerBoxRows(offer: Offer, bill: BillDocumentModel, context: Context): readonly OfferBoxRow[] {
  const ee = context.vector === "EE";
  const unit = ee ? "€/kWh" : "€/Smc";
  const basis = annualBasis(context);
  const terms = offer.candidate.terms;
  const energyRow = offer.receipt.rows.find((row) => row.key === "ENERGY");
  const fees = offer.calculation.components.filter((component) => component.category === "FIXED_FEE");
  const extras = fees.filter((component) => /flex|opzion|servizi/i.test(component.label));
  // A fixed-price bill has no spread on an index: its fixed price is shown instead (Tony, 28/10, Be FIX RELAX: -0,028542).
  const billFixed = !indexedBill(bill) && /^Prezzo fisso/.test(priceType(bill)) ? factValue(bill, "FIXED_PRICE", "ENERGY_FIXED_PRICE", "MONORARIO_PRICE") : null;
  const billSpread = !billFixed && bill.currentSpread?.status === "CALCULATED" ? bill.currentSpread.spread : null;
  // What the household bill really charges above the index, against the CTE's single spread (Tony, 29/10).
  const effective = ee && billSpread !== null ? effectiveBillSpread(offer.receipt, offer.calculation.components) : null;
  // The PCV read from the bill, else the seller's part of the quota fissa of the same analysis (users without the technical reading).
  const fixedSeller = offer.receipt.quotas.find((quota) => quota.key === "FIXED")?.currentSeller ?? null;
  const billPcv = monthlyPcv(bill) ?? (fixedSeller === null ? null : fixedSeller / billedMonthsOf(context));
  const billUnit = energyRow?.current != null && basis ? energyRow.current / basis.billed : null;
  const index = offer.candidate.pricingReference === "PSV" || !ee ? "PSV" : "PUN";
  const offerType = offer.candidate.pricingType === "FIXED" ? "Prezzo fisso" : offer.candidate.pricingType === "INDEXED" ? `Indicizzato ${index}` : "Non indicato";
  const rows: readonly OfferBoxRow[] = [
    ["Offerta", billOfferName(bill, context) ?? "non indicata in bolletta", offer.offerName, undefined],
    ["Tipo di prezzo", priceType(bill), offerType, undefined],
    // Tony (19/12/2026, correzioni 4–5): the offer column shows the index the engine applied (PUN GME or PSV, from the archive).
    ...(ee && indexedBill(bill) ? [["Indice nel periodo (GME)", referencePun(bill), appliedIndexText(offer) ?? "stesso indice e stesso periodo", undefined] as const] : []),
    ...(!ee && appliedIndexText(offer) ? [["Indice nel periodo (PSV)", "—", appliedIndexText(offer) ?? "", undefined] as const] : []),
    ["Spread sull'indice", billSpread === null ? "—" : `${RATE.format(billSpread)} ${unit}`, terms?.spread == null ? "—" : `${RATE.format(terms.spread)} ${unit}`, billSpread !== null && terms?.spread != null ? difference(terms.spread - billSpread) : undefined],
    ...(effective !== null && terms?.spread != null ? [["Spread effettivo (perdite comprese, delibera 386/2025)", `${RATE.format(effective)} ${unit}`, `${RATE.format(terms.spread)} ${unit}`, difference(terms.spread - effective)] as const] : []),
    ...(terms?.fixedPrice != null || billFixed ? [["Prezzo fisso energia", billFixed ? `${billFixed} ${unit}` : "—", terms?.fixedPrice == null ? "—" : `${RATE.format(terms.fixedPrice)} ${unit}`, undefined] as const] : []),
    ["Quota fissa di vendita", billPcv === null ? "—" : `${EURO.format(billPcv)} al mese`, terms?.monthlyFixedFee == null ? "—" : `${EURO.format(terms.monthlyFixedFee)} al mese`, billPcv !== null && terms?.monthlyFixedFee != null ? difference(terms.monthlyFixedFee - billPcv) : undefined],
    ["Opzioni e servizi a pagamento", "—", extras.length ? extras.map((component) => `${component.label} ${EURO.format(component.amount.amount)}`).join(" · ") : "nessuno", extras.length ? "negative" : undefined],
    ["Costo medio della materia", billUnit === null ? "—" : `${RATE.format(billUnit)} ${unit}`, `${RATE.format(offer.calculation.unitCost.amount)} ${unit}`, billUnit === null ? undefined : difference(offer.calculation.unitCost.amount - billUnit)],
    ["Spesa per l'offerta (vendita)", euro(energyRow?.current ?? null), euro(energyRow?.offer ?? null), energyRow?.current == null || energyRow.offer === null ? undefined : difference(energyRow.offer - energyRow.current)],
  ];
  return rows;
}
function OfferBox({ offer, bill, context }: { readonly offer: Offer; readonly bill: BillDocumentModel; readonly context: Context }): ReactNode {
  const rows = offerBoxRows(offer, bill, context);
  return <div className="quote-offer-box">
    <p className="eyebrow">BOX OFFERTA · CONFRONTO BOLLETTA / CTE</p>
    <div className="responsive-table"><table>
      <thead><tr><th scope="col">Caratteristica</th><th scope="col">Bolletta: {[context.currentSupplier, billOfferName(bill, context)].filter(Boolean).join(" · ")}</th><th scope="col">{offer.offerName}</th></tr></thead>
      <tbody>{rows.map(([label, current, simulated, tone]) => <tr key={label} className={tone ? "changed" : undefined}><th scope="row">{label}</th><td>{current}</td><td className={tone}>{simulated}</td></tr>)}</tbody>
    </table></div>
  </div>;
}

/** The index values the engine applied for this offer, without their sources (shown in full in the PDF). */
function appliedIndexText(offer: Offer): string | null {
  const lines = appliedIndexLines({ vector: offer.calculation.vector, components: offer.calculation.components }).filter((line) => /^(PUN|PSV)/.test(line));
  return lines.length ? lines.map((line) => line.split(" · ")[0]).join("; ") : null;
}
/** An ISO day (2026-10-15) from a read date, either ISO or Italian (15/10/2026); null when it is neither. */
function isoDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value); if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const it = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim()); return it ? `${it[3]}-${it[2].padStart(2, "0")}-${it[1].padStart(2, "0")}` : null;
}
/** The plain text of a cell of the offer box, for the proposal PDF. */
function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement(node)) return nodeText((node.props as { readonly children?: ReactNode }).children);
  return "";
}

/**
 * Tony (31/10): the proposal PDF repeats what the agent sees: scontrino, savings (annual, monthly, on the bill), the CTE's
 * name and the offer box against the simulated bill.
 */
function presentationOf(offer: Offer, receipt: QuoteReceipt, bill: BillDocumentModel, context: Context, annualSaving: number | null, annualCurrent: number | null, basisLabel: string, same: boolean): ProposalPresentation {
  const period = context.consumption?.period;
  const unit = context.vector === "EE" ? "kWh" : "Smc";
  const total = context.vector === "EE" ? (period?.f1 ?? 0) + (period?.f2 ?? 0) + (period?.f3 ?? 0) : period?.smc ?? 0;
  const bands = context.vector === "EE" && period ? ` (F1 ${NUMBER.format(period.f1 ?? 0)}, F2 ${NUMBER.format(period.f2 ?? 0)}, F3 ${NUMBER.format(period.f3 ?? 0)})` : "";
  const supply = context.vector === "EE" ? [context.supply.pod ? `POD ${context.supply.pod}` : "", context.supply.voltageLevel ? VOLTAGE[context.supply.voltageLevel] : "", context.supply.contractedPowerKw ? `${QUANTITY.format(context.supply.contractedPowerKw)} kW` : ""] : [context.supply.pdr ? `PDR ${context.supply.pdr}` : ""];
  return {
    customerName: bill.fields.customerName?.value?.trim() ?? "", supplyLabel: supply.filter(Boolean).join(" · "),
    billSupplier: context.currentSupplier, billOfferName: billOfferName(bill, context) ?? "",
    offerSupplier: offer.supplier, offerName: offer.offerName, offerCode: offer.calculation.sourceCte.offerCode ?? "",
    periodLabel: `${date(context.billingPeriod.periodStart)} – ${date(lastSuppliedDay(context.billingPeriod.periodEnd))}`, consumptionLabel: total > 0 ? `${NUMBER.format(total)} ${unit}${bands}` : "",
    taxesIncluded: receipt.taxesIncluded, sameOffer: same, ...(same ? { sameOfferHeadline: sameCteHeadline(receipt.savingsPercent, sameOfferDifferences(receipt)) } : {}),
    currentTotal: receipt.currentTotal, offerTotal: receipt.offerTotal, savings: receipt.savings, savingsPercent: receipt.savingsPercent,
    annualSaving, annualCurrent, annualBasisLabel: basisLabel, validUntil: receipt.validUntil,
    rows: receipt.rows.flatMap((row) => [{ label: row.label, current: row.current, offer: row.offer, difference: row.difference ?? null, detail: false }, ...(row.details ?? []).map((item) => ({ label: item.label, current: item.current, offer: item.offer, difference: item.difference, detail: true, ...(item.offer === null && item.missingReason ? { note: `non calcolato: ${item.missingReason}` } : item.currentDerived ? { note: item.currentDerived } : {}) }))]).slice(0, 80),
    comparison: offerBoxRows(offer, bill, context).map(([label, current, simulated]) => ({ label, bill: nodeText(current), offer: nodeText(simulated) })).slice(0, 20),
    // Tony (19/12/2026) supersedes 1/11 («semplificare»): the customer tells apart the bill items excluded from the
    // comparison, each with its reason.
    excluded: (receipt.excluded ?? []).slice(0, 20).map((item) => ({ ...item, reason: excludedItemReason(item.label) })),
    // Tony (21/12/2026, "RICONCILIAZIONE BOLLETTA"): «Totale» is the invoice total the document prints (233,23 €), with the
    // compared components (211,23 €) beside it; the extraordinary items stay listed one by one in «Partite escluse».
    billNumber: billDocumentNumber(bill.analystReview?.receipt?.invoiceNumber?.value, bill.structuredBill?.readingSources ?? []), billIssueDate: isoDay(bill.analystReview?.dates?.billIssueDate?.value), ...billTotals(receipt, bill),
    calculationDate: offer.calculation.calculationDate ?? null, cteValidFrom: isoDay(offer.candidate.validity?.periodStart), cteValidTo: isoDay(offer.candidate.validity?.periodEnd),
  };
}

// Tony 22/12/2026 18:02Z (protocollo di affidabilità, regola 5): «Totale» is always the total printed on the bill. When the
// printed total was not read it stays empty; when it does not reconcile with the compared components and the excluded items,
// the gap is shown with its cause, never compensated or hidden behind the compared total.
function billTotals(receipt: QuoteReceipt, bill: BillDocumentModel): { readonly billTotal: number | null; readonly billComparableTotal?: number; readonly billUnreconciled?: { readonly gap: number; readonly cause: string } } {
  if (receipt.status !== "COMPLETE") return { billTotal: null };
  const printed = bill.analystReview?.economics?.economicAnalysis?.totals?.billTotal ?? null;
  const reconciled = invoiceReconciliation(receipt.currentTotal, receipt.excluded ?? [], printed, receipt.unclassified ?? []);
  if (!reconciled) return printed === null && receipt.currentTotal !== null ? { billTotal: null, billComparableTotal: receipt.currentTotal } : { billTotal: receipt.currentTotal };
  if (reconciled.status === "NON_RICONCILIATA") return { billTotal: reconciled.invoiceTotal, billComparableTotal: reconciled.comparable, billUnreconciled: { gap: reconciled.gap, cause: reconciled.cause ?? "differenza non attribuita" } };
  return reconciled.extraordinary.length ? { billTotal: reconciled.invoiceTotal, billComparableTotal: reconciled.comparable } : { billTotal: reconciled.invoiceTotal };
}
// VAT rates the agent can apply to the new offer when the company qualifies for a reduced rate (e.g. 10% for some business uses).
const VAT_CHOICES = [0.22, 0.1, 0.05, 0.04] as const;
const BUSINESS_VAT_CHOICES = [0.1] as const;
const UNIT_PRICE = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 6, maximumFractionDigits: 6 });
// Tony (1/11, Loomen): the bill's altre partite (interessi, deposito cauzionale, bollo…) are printed on the bill's scontrino as
// they are, outside the comparison; only when they are exactly what the comparison leaves out of the bill total.
function billOutsideComparison(analysis: BillDocumentModel["analystReview"]["economics"]["economicAnalysis"], compared: number | null): readonly { readonly label: string; readonly amount: number }[] {
  if (!analysis || compared === null) return [];
  const value = (amount: string | null) => { const parsed = Number(String(amount ?? "").replace(/[^\d,\-]/g, "").replace(",", ".")); return Number.isFinite(parsed) ? parsed : 0; };
  const items = analysis.components.filter((line) => line.group === "OTHER_ITEMS" && !line.aggregate && line.includedInReconciliation !== false && line.classification !== "BILL_TOTAL" && line.classification !== "AMOUNT_DUE")
    .map((line) => ({ label: billComponentLabel(line), amount: value(line.amount) })).filter((item) => item.amount !== 0);
  const total = analysis.totals.billTotal;
  const sum = items.reduce((acc, item) => acc + item.amount, 0);
  return total !== null && Math.abs(compared + sum - total) <= 0.02 ? items : [];
}
// Tony (1/11, "devi allineare le righe per leggere meglio il paragone"): one table, the bill's voce and the offer's on the same row.
function ScontrinoPairTable({ billTitle, offerTitle, rows }: { readonly billTitle: string; readonly offerTitle: string; readonly rows: readonly ScontrinoPairRow[] }) {
  const money = (kind: ScontrinoPairRow["kind"], amount: number | null | undefined) => amount === null || amount === undefined ? "" : kind === "total" ? `= ${euro(amount)}` : `${amount < 0 ? "−" : "+"} ${euro(Math.abs(amount))}`;
  // Tony (24/11/2026, "la tabella dello scontrino presenta sovrapposizioni"): three columns, the importo with its prezzo medio
  // under it, so the long prices (0,123456 €/kWh, 2,1167 €/kW/mese) never run into the next cell at any width.
  const cell = (kind: ScontrinoPairRow["kind"], side: ScontrinoPairRow["bill"]) => side && (side.amount !== null || side.price) ? <><span className="scontrino-amount">{money(kind, side.amount)}</span>{side.price ? <small className="scontrino-price">{side.price}</small> : null}</> : null;
  return <div className="offer-scontrino scontrino-compare"><table>
    <colgroup><col className="scontrino-col-label" /><col /><col /></colgroup>
    <thead><tr><th scope="col">Voce<small>importo e prezzo medio</small></th><th scope="col">{billTitle}</th><th scope="col" className="scontrino-offer-head">{offerTitle}</th></tr></thead>
    <tbody>{rows.map((row, index) => row.kind === "section"
      ? <tr key={index} className="scontrino-section"><th colSpan={3} scope="rowgroup">{row.label}</th></tr>
      : row.kind === "sub" && !cell(row.kind, row.bill) && !cell(row.kind, row.offer)
      // A note with no amount (fonte di rete e oneri, partite fuori confronto) reads across the whole table.
      ? <tr key={index} className="scontrino-note"><td colSpan={3}>{row.label}</td></tr>
      : <tr key={index} className={`scontrino-${row.kind}`}><th scope="row">{row.kind === "main" ? `${row.label}${row.label ? " x" : ""}` : row.label}</th>
        <td>{cell(row.kind, row.bill)}</td><td className="scontrino-offer">{cell(row.kind, row.offer)}</td></tr>)}</tbody>
  </table></div>;
}
function ScontrinoTable({ title, lines, empty }: { readonly title: string; readonly lines: readonly ScontrinoLine[]; readonly empty?: string }) {
  return <div className="offer-scontrino">
    <h4>{title}</h4>
    {lines.length ? <table>
      <thead><tr><th scope="col">Quantità</th><th scope="col">Prezzo medio</th><th scope="col">Importi</th></tr></thead>
      <tbody>{lines.map((line, index) => line.kind === "section"
        ? <tr key={index} className="scontrino-section"><th colSpan={3} scope="rowgroup">{line.label}</th></tr>
        : <tr key={index} className={`scontrino-${line.kind}`}><th scope="row">{line.kind === "main" ? <>{line.quantity ?? ""}{line.quantity ? " x" : ""}</> : line.label}</th><td>{line.price ?? ""}</td><td>{line.amount === null ? (line.kind === "sub" ? "" : "—") : line.kind === "total" ? `= ${euro(line.amount)}` : `${line.amount < 0 ? "−" : "+"} ${euro(Math.abs(line.amount))}`}</td></tr>)}</tbody>
    </table> : <p className="inline-warning">{empty}</p>}
  </div>;
}
/** Tony (16/11/2026): the one-off initial cost apart from the recurring cost, then the comparable month and the year.
 *  Tony (3/12/2026, intervento 2): the last column is named by the outcome (economic-outcome.ts), «Differenza economica» when
 *  the rows differ, each row then saying its own; amounts always positive, one euro sign. */
export function QuoteCosts({ costs, taxesIncluded }: { readonly costs: QuoteCostSummary; readonly taxesIncluded: boolean }): ReactNode {
  const taxes = taxesIncluded ? "imposte comprese" : "imposte escluse";
  const table = quoteCostTable(costs, (value) => euro(value));
  const row = (key: string) => table.rows.find((item) => item.key === key)?.difference ?? "—";
  return <div className="quote-costs" role="group" aria-label="Costi una tantum, ricorrenti e annui">
    <div className="responsive-table"><table>
      <thead><tr><th scope="col">Confronto ({taxes})</th><th scope="col">Bolletta attuale</th><th scope="col">Nuova offerta</th><th scope="col">{table.heading}</th></tr></thead>
      <tbody>
        <tr><th scope="row">Costo simulato del periodo{costs.oneOff ? " (prima bolletta)" : ""}</th><td>{euro(costs.periodCurrent)}</td><td>{euro(costs.periodOffer)}</td><td>{row("period")}</td></tr>
        {costs.oneOff ? <tr><th scope="row">di cui costo iniziale una tantum<small>{euro(costs.oneOff.net)} {taxesIncluded ? `+ IVA ${euro(costs.oneOff.taxes)}, ` : ""}dovuto una sola volta, sulla prima bolletta della nuova fornitura</small></th><td>—</td><td>{euro(costs.oneOff.total)}</td><td>—</td></tr> : null}
        {costs.oneOff ? <tr><th scope="row">Costo ricorrente del periodo</th><td>{euro(costs.periodCurrent)}</td><td>{euro(costs.periodOfferRecurring)}</td><td>{row("recurring")}</td></tr> : null}
        <tr><th scope="row">Costo mensile ricorrente confrontabile<small>{costs.monthly.basis === "ANNUAL_AVERAGE" ? "media mensile della spesa annua, senza una tantum" : "costo ricorrente del periodo per mese, senza una tantum"}</small></th><td>{euro(costs.monthly.current)}</td><td>{euro(costs.monthly.offer)}</td><td>{row("monthly")}</td></tr>
        {costs.annual ? <tr><th scope="row">Spesa annua prevista<small>{costs.annual.oneOff ? `ricorrente ${euro(costs.annual.offerRecurring)} + una tantum ${euro(costs.annual.oneOff)} una sola volta` : "nessun costo una tantum"}</small></th><td>{euro(costs.annual.current)}</td><td>{euro(costs.annual.offer)}</td><td>{row("annual")}</td></tr> : null}
      </tbody>
    </table></div>
  </div>;
}
function Receipt({ offer: quoted, today, business, context, bill, onPresentation, showExcluded = false }: { readonly showExcluded?: boolean; readonly offer: Offer; readonly today: string; readonly business: boolean; readonly context: Context; readonly bill: BillDocumentModel; readonly onPresentation?: (presentation: ProposalPresentation) => void }): ReactNode {
  const [offerVatRate, setOfferVatRate] = useState<number | null>(null);
  const receipt = offerVatRate === null ? quoted.receipt : buildQuoteReceipt({ vector: quoted.calculation.vector, offerSupplyCost: quoted.calculation.totalCommercialCost.amount, analysis: comparisonAnalysis(bill.analystReview.economics), printedNetwork: printedTransport(bill), domestic: context.classification.domestic, validUntil: quoted.candidate.validity.periodEnd, offerComponents: quoted.calculation.components, warnings: quoted.calculation.warnings, offerVatRate, householdSpread: householdSpreadOf(context, quoted.calculation), offerExcise: offerExciseOf(context, quoted.calculation), commercialDiscount: quoted.discount ?? null });
  const offer: Offer = { ...quoted, receipt };
  // Tony (1/11, "mancano i kwh sulla quale si calcola il costo, serve anche il costo per kwh"): the kWh of the period (same for
  // both columns) and, on every line priced per kWh, its cost per kWh.
  // Tony (1/11, "il consumo sullo scontrino è al netto delle perdite, ma il costo per kwh è comprensivo di perdite"): the
  // kWh are the bill's (net of losses) and every €/kWh is the amount divided by them, so it already includes the losses.
  const period = context.consumption?.period;
  const unitName = context.vector === "GAS" ? "Smc" : "kWh";
  const periodQuantity = !period ? null : context.vector === "GAS" ? period.smc : [period.f1, period.f2, period.f3].every((value) => value === null) ? null : (period.f1 ?? 0) + (period.f2 ?? 0) + (period.f3 ?? 0);
  const bands = context.vector === "EE" && period && [period.f1, period.f2, period.f3].some((value) => value !== null && value > 0) ? (["F1", "F2", "F3"] as const).map((name, index) => `${name} ${formatKwh([period.f1, period.f2, period.f3][index] ?? 0).replace(/ kWh$/, "")}`).join(", ") : "";
  const PER_UNIT_KEYS = new Set(["ENERGY", "ENERGY_ONLY", "LOSSES", "COMMERCIALIZATION", "DISPATCHING", "CAPACITY", "CAPACITY_CTE", "IMBALANCE", "CONSUMPTION"]);
  const perUnit = (key: string, amount: number): ReactNode => periodQuantity && periodQuantity > 0 && PER_UNIT_KEYS.has(key) ? <small className="muted quote-unit-price">{UNIT_PRICE.format(amount / periodQuantity)} €/{unitName}</small> : null;
  // Same saving per kWh (or Smc) as on the bill, simulated over 12 months of the annual consumption.
  const basis = annualBasis(context);
  const factor = basis ? basis.annual / basis.billed : null;
  const projection = annualProjection(offer, context);
  const annualSaving = projection?.saving ?? null;
  const annualCurrent = projection?.current ?? (receipt.currentTotal !== null && factor !== null ? receipt.currentTotal * factor : null);
  const unit = context.vector === "EE" ? "kWh" : "Smc";
  const left = daysUntil(receipt.validUntil, today);
  const saving = receipt.savings ?? 0;
  const currentOffer = billOfferName(bill, context);
  // Tony (31/10, "come fa a costare meno con la stessa cte?"): with the CTE the bill was issued on there is no saving to sell;
  // the gap is what the bill charges beyond (or below) its own CTE.
  const same = isSameOffer({ billSupplier: context.currentSupplier, billOffer: currentOffer, offerSupplier: offer.supplier, offerCode: offer.calculation.sourceCte.offerCode, offerName: offer.offerName });
  // Tony (16/11/2026): with the same CTE the gap is a recalculation gap, never by itself "the bill charges more than due".
  const billOutcome: EconomicOutcome = economicOutcome(saving);
  const headline = same ? sameCteHeadline(receipt.savingsPercent, sameOfferDifferences(receipt)) : outcomeTitle(billOutcome, "sulla bolletta caricata");
  const note = basis && annualSaving !== null && !same ? annualGapNote(offer, context, saving, annualSaving, basis) : "";
  // Tony (12/11/2026, regola 10): an annual saving on an estimated consumption says so, here and in the proposal.
  const basisText = basis ? basis.estimated ? `Confronto annuo calcolato su consumi stimati: ${quantityText(basis.annual, unit)}, ${ANNUAL_ESTIMATE_LABEL}, ${annualEstimateOrigin(basis.detail, unit)}` : `Simulato su 12 mesi con ${quantityText(basis.annual, unit)} di consumo annuo dichiarato in bolletta` : "";
  const basisLabel = basis ? `${basisText}${note ? `. ${note}` : ""}` : "";
  const scontrino = offerScontrino({ quotas: receipt.quotas, offerTotal: receipt.status === "COMPLETE" ? receipt.offerTotal : null, taxesIncluded: receipt.taxesIncluded, vector: context.vector, quantity: periodQuantity, months: billedMonths(context.billingPeriod.periodStart, context.billingPeriod.periodEnd), powerKw: powerQuotaKw(context), discount: receipt.rows.find((row) => row.key === "ENERGY")?.details?.find((item) => item.key === "COMPANY_DISCOUNT")?.offer ?? null });
  // Tony (2/11, "siamo sicuri che quelli di hera siano uguali a bpower, sono stati verificati con la delibera arera del
  // trimestre?"): the scontrino says where the offer's rete e oneri come from and how the bill stands against ARERA.
  const regulatedNote = areraNote(receipt);
  const offerLines: readonly ScontrinoLine[] = regulatedNote ? [...scontrino, { kind: "sub", label: regulatedNote, amount: null }] : scontrino;
  const billScontrino = receipt.status === "COMPLETE" ? offerScontrino({ quotas: receipt.quotas, offerTotal: receipt.currentTotal, taxesIncluded: receipt.taxesIncluded, vector: context.vector, quantity: periodQuantity, months: billedMonths(context.billingPeriod.periodStart, context.billingPeriod.periodEnd), powerKw: powerQuotaKw(context), side: "current", excluded: billOutsideComparison(comparisonAnalysis(bill.analystReview.economics), receipt.currentTotal) }) : [];
  // Tony (16/11/2026, "costi una tantum e risparmio annuo"): period, one-off, recurring monthly and annual, one source for
  // the screen and the proposal.
  const determined = savingDetermined(receipt);
  const costs = determined && !same ? quoteCostSummary(receipt, billedMonthsOf(context), projection) : null;
  const base = comparisonBase(receipt, bill);
  const billUndetermined = billUndeterminedAmount(receipt);
  // Tony (19/12/2026): without a determinable comparison the PDF is the «prospetto tecnico parziale» (no saving), with the
  // missing components and their reasons; the server checks the same rule again.
  const presentation = { ...presentationOf(offer, receipt, bill, context, same ? null : annualSaving, annualCurrent, basisLabel, same), scontrino: offerLines, billScontrino, ...(costs ? { costs } : {}), documentKind: determined ? "COMMERCIAL" as const : "TECHNICAL_PARTIAL" as const, missing: determined ? [] : missingComponents(receipt) };
  const presentationKey = JSON.stringify(presentation);
  useEffect(() => { onPresentation?.(JSON.parse(presentationKey) as ProposalPresentation); }, [presentationKey, onPresentation]);
  return <section className="ui-card quote-receipt" aria-label="Scontrino dell'energia">
    <p className="eyebrow">SCONTRINO DELL&apos;ENERGIA</p>
    <h3>{offer.supplier} · {offer.offerName}</h3>
    {receipt.status === "COMPLETE" && (determined || same) ? <div className={same ? saving >= 0 ? "quote-saving" : "quote-saving negative" : billOutcome === "SAVING" ? "quote-saving" : billOutcome === "EXTRA_COST" ? "quote-saving negative" : "quote-saving equal"}>
      <span>{headline}</span>
      {same || billOutcome !== "EQUAL" ? <strong>{euro(Math.abs(saving))}{receipt.savingsPercent !== null ? ` (${PERCENT.format(Math.abs(receipt.savingsPercent))}%)` : ""}</strong> : null}
    </div> : null}
    {receipt.status === "COMPLETE" && !determined && !same ? <div className="quote-saving undetermined" role="status" data-testid="saving-undetermined">
      <span>{OUTCOME_LABEL.UNDETERMINED}<small>Mancano: {missingComponents(receipt).join("; ")}. {receipt.officialMissing?.length ? "Queste voci non sono calcolate da fonte ufficiale: ripetono gli importi della bolletta" : <>Il totale dell&apos;offerta le esclude, la bolletta le comprende{billUndetermined !== null ? ` (${euro(billUndetermined)})` : ""}</>}: la differenza parziale di {euro(Math.abs(saving))} {saving >= 0 ? "a favore dell'offerta" : "a sfavore dell'offerta"} non è un risparmio e non va proposta al cliente.</small></span>
    </div> : null}
    {base ? <p className="muted quote-base" data-testid="comparison-base">{base}</p> : null}
    {annualSaving !== null && basis && !same ? <div className={`quote-saving annual${economicOutcome(annualSaving) === "EXTRA_COST" ? " negative" : economicOutcome(annualSaving) === "EQUAL" ? " equal" : ""}`}>
      <span>{outcomeTitle(economicOutcome(annualSaving), "annuo previsto", "annua prevista")}<small>{basisLabel}</small>
        {/* Annual saving in euro and in percent with both annual costs, as the scheda sintetica's spesa annua (Codice art. 19; Tony, 29/10). */}
        {annualCurrent ? <small>Spesa annua attuale {euro(annualCurrent)} · con la nuova offerta {euro(annualCurrent - annualSaving)}{receipt.taxesIncluded ? " (imposte comprese)" : " (imposte escluse)"}</small> : null}</span>
      {economicOutcome(annualSaving) === "EQUAL" ? null : <strong>{euro(Math.abs(annualSaving))}{annualCurrent ? ` (${PERCENT.format(Math.abs(annualSaving / annualCurrent * 100))}%)` : ""}</strong>}
    </div> : null}
    {costs ? <QuoteCosts costs={costs} taxesIncluded={receipt.taxesIncluded} /> : null}
    {receipt.status === "COMPLETE" ? null : <p className="inline-warning" role="status">La bolletta non riporta la spesa per la vendita di energia: mostriamo solo il costo della nuova offerta.</p>}
    {/* Tony (1/11): the new offer as a real bill's "Scontrino dell'energia" (ARERA facsimile), beside the uploaded bill's own
        scontrino ("dove è lo scontrino della fattura?"), then the comparison. */}
    {billScontrino.length
      ? <ScontrinoPairTable billTitle={`Bolletta attuale · ${context.currentSupplier}`} offerTitle={`Nuova offerta · ${quoted.supplier} · ${quoted.offerName}`} rows={pairScontrini(billScontrino, offerLines)} />
      : <div className="scontrino-pair">
        <ScontrinoTable title={`Scontrino della bolletta attuale · ${context.currentSupplier}`} lines={billScontrino} empty="Le voci di spesa dello scontrino di questa bolletta non sono state lette: usa «Rileggi le voci della bolletta» in cima alla pagina." />
        <ScontrinoTable title={`Scontrino della nuova offerta · ${quoted.supplier} · ${quoted.offerName}`} lines={offerLines} />
      </div>}
    <h4 className="quote-compare-title">Dettaglio e confronto con la bolletta</h4>
    {/* Scontrino (Tony, 26/10): materia energia, trasporto e gestione del contatore, oneri di sistema, imposte e accise aggregated first,
        then every charge they contain (energia, dispacciamento, capacity, sbilanciamento, PCV, Flex, accise, IVA…) on its own line. */}
    <div className="responsive-table"><table className="quote-scontrino">
      <caption>Periodo della bolletta: {date(context.billingPeriod.periodStart)} – {date(lastSuppliedDay(context.billingPeriod.periodEnd))} · {periodQuantity !== null ? `${context.vector === "GAS" ? `${QUANTITY.format(periodQuantity)} ${unitName}` : formatKwh(periodQuantity)}${bands ? ` (${bands})` : ""} per entrambe le colonne${context.vector === "EE" ? ", al netto delle perdite; i prezzi per kWh comprendono le perdite" : ""}` : "stessi consumi per entrambe le colonne"}</caption>
      <thead><tr><th scope="col">Voce</th><th scope="col">Bolletta attuale{currentOffer ? <small>{context.currentSupplier} · {currentOffer}</small> : null}</th><th scope="col">CTE simulata<small>{offer.supplier} · {offer.offerName}</small></th><th scope="col">Differenza</th></tr></thead>
      <tbody>{receipt.rows.flatMap((row) => [<tr key={row.key} className={`quote-section-row${row.difference != null && Math.abs(row.difference) >= 0.01 ? " changed" : ""}`}>
        <th scope="row">{row.label}<VerificationNote bill={bill} rowKey={row.key} receipt={receipt} /></th><td>{euro(row.current)}</td><td>{euro(row.offer)}</td><td className={difference(row.difference ?? null)}>{signedEuro(row.difference ?? null)}</td>
      </tr>, ...(row.details ?? []).map((item) => <tr key={`${row.key}-${item.key}`} className={`quote-detail-row${item.difference !== null && Math.abs(item.difference) >= 0.01 ? " changed" : ""}`}>
        <th scope="row">{item.label}{row.key === "ENERGY" && item.current !== null ? <VerificationNote bill={bill} rowKey={item.key} /> : null}</th>
        <td>{item.current === null ? (item.currentNote ? <><small className="muted">{item.currentNote}</small>{item.unitBasis ? perUnit("ENERGY", item.unitBasis.current) : null}</> : receipt.status === "COMPLETE" ? "non in bolletta" : "—") : <>{euro(item.current)}{perUnit(item.key, item.current)}{item.currentDerived ? <small className="muted">{item.currentDerived}</small> : null}</>}</td><td>{item.offer !== null ? <>{euro(item.offer)}{perUnit(item.key, item.offer)}</> : item.missingReason ? <small className="quote-check open">Non calcolato: {item.missingReason}</small> : item.offerNote ? <><small className="muted">{item.offerNote}</small>{item.unitBasis ? perUnit("ENERGY", item.unitBasis.offer) : null}</> : "non nella CTE"}</td><td className={difference(item.difference)}>{signedEuro(item.difference)}</td>
      </tr>)])}</tbody>
      {receipt.status === "COMPLETE" ? <tfoot><tr><th scope="row">{receipt.taxesIncluded ? "Totale" : "Totale imposte escluse"}{determined ? "" : " (provvisorio)"}</th><td>{euro(receipt.currentTotal)}</td><td>{euro(receipt.offerTotal)}</td><td className={difference(receipt.savings === null ? null : -receipt.savings)}>{signedEuro(receipt.savings === null ? null : -receipt.savings)}</td></tr></tfoot> : null}
    </table></div>
    {receipt.undetermined?.length ? <p className="quote-check open" role="alert"><strong>Totale dell'offerta provvisorio.</strong> La CTE non permette di determinare: {receipt.undetermined.join(", ").toLowerCase()}. Queste voci non sono state aggiunte e il totale le esclude.</p> : null}
    {/* Tony (1/11): "questi dati non facciamoli vedere a tutti se vuole solo amministratore. creano confusione": only the company administrator sees them. */}
    {showExcluded && receipt.excluded?.length ? <div className="quote-excluded"><strong>Partite escluse dal confronto</strong><ul>{receipt.excluded.map((item, index) => <li key={index}>{item.label}: {euro(item.amount)}</li>)}</ul></div> : null}
    {/* The same totals by ARERA quota (consumi, fissa, potenza), for the scontrino dell'energia of the revised Bolletta 2.0. */}
    <details className="quote-detail">
      <summary>Riepilogo per quote (quota energia, quota fissa, quota potenza)</summary>
      <div className="responsive-table"><table>
        <thead><tr><th scope="col">Quota</th><th scope="col">Bolletta attuale</th><th scope="col">CTE simulata</th><th scope="col">Differenza</th></tr></thead>
        <tbody>{receipt.quotas.map((row) => <tr key={row.key}><th scope="row">{row.label}<small>{row.basis}</small></th><td>{euro(row.current)}</td><td>{euro(row.offer)}</td><td className={difference(row.difference)}>{signedEuro(row.difference)}</td></tr>)}</tbody>
      </table></div>
    </details>
    {receipt.taxesIncluded ? <label className="quote-vat">
      <span>Aliquota IVA della nuova offerta</span>
      <select value={offerVatRate ?? ""} onChange={(event) => setOfferVatRate(event.target.value === "" ? null : Number(event.target.value))}>
        {/* Tony (3/11): business always 22%, switchable to 10% only for the categories the law allows. */}
        {context.classification.domestic
          ? <option value="">Come in bolletta ({PERCENT.format((receipt.billVatRate ?? quoted.receipt.vatRate ?? 0.22) * 100)}%)</option>
          : <option value="">22% (aliquota ordinaria per le imprese)</option>}
        {(context.classification.domestic ? VAT_CHOICES : BUSINESS_VAT_CHOICES).map((rate) => <option key={rate} value={rate}>{PERCENT.format(rate * 100)}%{rate < 0.22 ? (context.classification.domestic ? " (aliquota agevolata)" : " (solo se l'azienda rientra nelle categorie agevolate)") : ""}</option>)}
      </select>
      <small>Accise uguali alla bolletta: non dipendono dal fornitore. {context.classification.domestic ? <>Cambia l&apos;IVA solo se il cliente ha diritto a un&apos;aliquota diversa.</> : <>Per le imprese l&apos;IVA è al 22%; scegli il 10% solo se l&apos;azienda rientra nelle categorie agevolate previste dalla legge (attività e destinazione d&apos;uso, non basta la tariffa BTA6 o la forma S.r.l.).</>}</small>
    </label> : null}
    <SameOfferCheck offer={offer} bill={bill} context={context} />
    <OfferBox offer={offer} bill={bill} context={context} />
    <div className="quote-validity">
      <span>Offerta valida fino al</span><strong>{date(receipt.validUntil)}</strong>
      <small>{left === null ? "Verifica la scadenza sulla CTE prima di firmare." : left < 0 ? "Offerta scaduta: non può più essere firmata." : `Il cliente deve firmare il contratto entro questa data${left <= 7 ? ` (mancano ${left} giorni)` : ""}.`}</small>
    </div>
    <CostDetail calculation={offer.calculation} offerName={offer.offerName} open={business} />
    <p className="muted quote-note">Calcolo sugli stessi consumi e sullo stesso periodo della bolletta, con le voci di spesa della delibera ARERA 386/2025. Tariffa per l'uso della rete, oneri generali di sistema e accise non dipendono dal fornitore e restano quelli della bolletta{receipt.vatRate !== null ? `; IVA della nuova offerta al ${PERCENT.format(receipt.vatRate * 100)}%${receipt.vatRateEstimated ? " stimata" : ""}${receipt.billVatRate != null && Math.abs(receipt.vatRate - receipt.billVatRate) > 0.0001 ? ` (in bolletta ${PERCENT.format(receipt.billVatRate * 100)}%)` : ""}` : ""}.</p>
  </section>;
}

// Tony (3/12/2026, "MODULO CLIENTI"): openRequest reopens a bill chosen in «Clienti» on its read data, to go on to the
// simulation and the proposal (the same openBill as the list of loaded bills).
export default function QuickQuoteFlow({ readonly, showExcluded = false, internalAnomalies = false, openRequest = null }: { readonly readonly: boolean; readonly showExcluded?: boolean; readonly internalAnomalies?: boolean; readonly openRequest?: { readonly billId: string; readonly at: number } | null }): ReactNode {
  const [step, setStep] = useState<Step>("bill");
  const [pending, setPending] = useState<Pending>();
  const [error, setError] = useState<string>();
  const [archive, setArchive] = useState<readonly ApprovedBillSummaryModel[]>([]);
  const [billQuery, setBillQuery] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [draft, setDraft] = useState<BillDocumentModel | null>(null);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Tony (1/11): "bisogna mostrare solo le più vantaggiose non quelle più care, tranne se scelte con motivazione".
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const [proposal, setProposal] = useState<ProposalModel | null>(null);
  const [technical, setTechnical] = useState<TechnicalResult | null>(null);
  const presentationRef = useRef<ProposalPresentation | null>(null);
  const keepPresentation = useCallback((presentation: ProposalPresentation) => { presentationRef.current = presentation; }, []);
  const today = new Date().toISOString().slice(0, 10);

  // Tony (10/11/2026): bills to complete (not approved) and bills already available (approved), loaded separately from the
  // same tenant- and branch-scoped server lists; a list that cannot be loaded says so instead of disappearing.
  const [pendingBills, setPendingBills] = useState<ArchiveList>({ status: "loading" });
  const [approvedBills, setApprovedBills] = useState<ArchiveList>({ status: "loading" });
  const loadArchive = useCallback(async () => {
    const failure = (cause: unknown): ArchiveList => ({ status: "error", message: archiveLoadError(cause instanceof UiApiError ? cause.code : null) });
    setPendingBills({ status: "loading" }); setApprovedBills({ status: "loading" });
    await Promise.all([
      requestJson<{ readonly documents: readonly ApprovedBillSummaryModel[] }>("/api/bills?view=approved")
        .then((result) => { setArchive(result.documents); setApprovedBills({ status: "ready", entries: result.documents.map(approvedBillEntry) }); })
        .catch((cause: unknown) => { setArchive([]); setApprovedBills(failure(cause)); }),
      requestJson<{ readonly documents: readonly BillDocumentModel[] }>("/api/bills")
        .then((result) => setPendingBills({ status: "ready", entries: result.documents.filter((document) => document.currentApprovedVersionId === null).map(pendingBillEntry) }))
        .catch((cause: unknown) => setPendingBills(failure(cause))),
    ]);
  }, []);
  // Reloaded every time the operator is back on the first step, so a bill uploaded and left unconfirmed is listed.
  useEffect(() => { if (step === "bill") void loadArchive(); }, [step, loadArchive]);
  // Tony (10/11/2026): selective deletion from "Bollette archiviate". Nothing is deleted before the dedicated confirmation;
  // each bill goes through DELETE /api/bills/[id] and its real outcome is listed.
  // The deletion controls follow the role the server verified (same rule as DELETE /api/bills/[id]); the server still
  // decides for every document.
  const [canDelete, setCanDelete] = useState(false);
  useEffect(() => { void requestJson<{ readonly role?: string | null }>("/api/foundation/context").then((context) => setCanDelete(canDeleteBills(context.role))).catch(() => setCanDelete(false)); }, []);
  const [selectedBills, setSelectedBills] = useState<ReadonlySet<string>>(new Set());
  const [confirmSelected, setConfirmSelected] = useState(false);
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [deleteReports, setDeleteReports] = useState<readonly BillDeleteReport[]>([]);
  const archivedEntries: readonly BillArchiveEntry[] = [...(pendingBills.status === "ready" ? pendingBills.entries : []), ...(approvedBills.status === "ready" ? approvedBills.entries : [])];
  const selectedEntries = archivedEntries.filter((entry) => selectedBills.has(entry.id));
  const archivedCount = pendingBills.status === "ready" && approvedBills.status === "ready" ? archivedEntries.length : null;
  // A selection only ever holds bills of the lists just loaded.
  useEffect(() => { const ids = new Set([...(pendingBills.status === "ready" ? pendingBills.entries : []), ...(approvedBills.status === "ready" ? approvedBills.entries : [])].map((entry) => entry.id)); setSelectedBills((current) => { const next = new Set([...current].filter((id) => ids.has(id))); return next.size === current.size ? current : next; }); }, [pendingBills, approvedBills]);
  const toggleBill = (id: string) => { setConfirmSelected(false); setSelectedBills((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; }); };
  const toggleBills = (ids: readonly string[], select: boolean) => { setConfirmSelected(false); setSelectedBills((current) => { const next = new Set(current); for (const id of ids) { if (select) next.add(id); else next.delete(id); } return next; }); };
  const deleteSelected = async () => {
    if (!canDelete || readonly || deletingSelected || !confirmSelected || !selectedEntries.length) return;
    setDeletingSelected(true); setError(undefined);
    try {
      const reports = await deleteSelectedBills(selectedEntries, (id) => requestBillDelete(id));
      setDeleteReports(reports);
      setSelectedBills(new Set(reports.filter((report) => report.result !== "DELETED").map((report) => report.id)));
      await loadArchive();
    } finally { setConfirmSelected(false); setDeletingSelected(false); }
  };
  // Tony (31/10): "serve un tasto cancella le bollette". Two clicks: Cancella, then Conferma.
  const deleteBill = async (billId: string) => {
    setDeleting(true); setError(undefined);
    try { await requestJson<{ readonly deleted: boolean }>(`/api/bills/${encodeURIComponent(billId)}`, { method: "DELETE" }); setDeleteId(null); await loadArchive(); }
    catch (cause) { setError(message(cause)); }
    finally { setDeleting(false); }
  };
  // Tony (10/11/2026): the legacy "Cancella tutte" (5/11) is disabled, in the screen and on the server (DELETE /api/bills
  // answers 410 without deleting): bills are deleted only one by one, after selection and confirmation.

  type Prepared = { readonly context: Context; readonly candidates: readonly Candidate[]; readonly unlisted?: readonly Unlisted[]; readonly canAuthorizeCte?: boolean; readonly canRunTechnicalDerogation?: boolean };
  const emptyComparison = (context: Context): ComparisonModel => ({ comparisonId: "", fingerprint: "", tenantId: "", vector: context.vector, results: [], excludedOffers: [], ranking: [], warnings: [] });
  // Tony (31/10, SOURCE_BILL_VOLTAGE_MISMATCH: "deve scrivere in italiano se non ha la cte adeguata ed eventualmente chiedere
  // quale usare, aggiungi qualche tasto per selezionare"): a failed calculation keeps the bill and its CTEs on screen, says why
  // in Italian and lets the agent pick the CTE to calculate with.
  // Returns the reason the calculation failed (also shown on the offers), or null when it was calculated or not needed.
  const compareWith = async (bill: BillDocumentModel, prepared: Prepared, anchor: Candidate | null): Promise<string | null> => {
    const base = { bill, context: withExclusiveEnd(prepared.context), candidates: prepared.candidates, unlisted: prepared.unlisted ?? [], canAuthorizeCte: prepared.canAuthorizeCte === true, canRunTechnicalDerogation: prepared.canRunTechnicalDerogation === true };
    if (!anchor) { setQuote({ ...base, comparison: emptyComparison(prepared.context), offers: [] }); return null; }
    try {
      // Tony (1/11, speed): the company discount is fetched while the comparison runs, not after it.
      const discountPending = requestJson<{ readonly policy: CommercialDiscount }>("/api/company/discount").then((response) => response.policy, () => null);
      const comparison = (await requestJson<{ readonly result: ComparisonModel }>("/api/comparison", { method: "POST", body: JSON.stringify({ sourceBill: { billId: bill.id, version: prepared.context.billVersionId }, cteId: anchor.archiveId, cteVersionId: anchor.cteVersionId, ...(anchor.finalStatus === "ELIGIBLE_BY_OVERRIDE" && anchor.eligibilityOverrideId ? { eligibilityOverrideId: anchor.eligibilityOverrideId } : {}) }) })).result;
      const discount = await discountPending;
      const offers = offersFrom(bill, prepared.context, prepared.candidates, comparison, discount);
      setQuote({ ...base, comparison, offers });
      setChosen({});
      setSelectedId(offers.find((offer) => !costlierThanBill(offer, prepared.context, bill))?.calculation.calculationId ?? null);
      return null;
    } catch (cause) {
      const failure = `Il calcolo con ${anchor.supplier} · ${anchor.offer.name || anchor.offer.code} non è riuscito. ${message(cause)}`;
      setQuote({ ...base, comparison: emptyComparison(prepared.context), offers: [], failure });
      return failure;
    }
  };
  // Tony (24/11/2026, "PROGRESSIONE DELLE OPERAZIONI", B): the CTE search as the requests it really makes. The ref keeps the
  // steps in order between the awaits; the state shows them.
  const [search, setSearch] = useState<readonly OperationStep[] | null>(null);
  const searchRef = useRef<readonly OperationStep[]>([]);
  const moveSearch = (update: (steps: readonly OperationStep[]) => readonly OperationStep[]) => { searchRef.current = update(searchRef.current); setSearch(searchRef.current); };
  const pickCte = async (archiveId: string) => {
    if (!quote || pending) return;
    const anchor = (quote.candidates ?? []).find((item) => item.archiveId === archiveId) ?? null;
    setPending("offers"); setError(undefined); setProposal(null);
    moveSearch(() => startStep(newSteps([{ key: "compare", label: anchor ? `Calcolo del confronto economico con ${anchor.supplier} · ${anchor.offer.name || anchor.offer.code}` : "Calcolo del confronto economico" }]), "compare", Date.now()));
    try {
      const failure = await compareWith(quote.bill, { context: quote.context, candidates: quote.candidates ?? [], unlisted: quote.unlisted, canAuthorizeCte: quote.canAuthorizeCte, canRunTechnicalDerogation: quote.canRunTechnicalDerogation }, anchor);
      moveSearch((steps) => endStep(steps, "compare", failure ? "failed" : anchor ? "done" : "skipped", Date.now(), failure ?? (anchor ? undefined : "nessuna CTE selezionata")));
    } finally { setPending(undefined); }
  };

  // `continued`: the confirmation and the approval were just done by confirm(); otherwise the bill was already approved.
  const loadOffers = async (billId: string, continued = false) => {
    setPending("offers"); setError(undefined); setQuote(null); setProposal(null); setTechnical(null); setStep("offers");
    if (!continued) moveSearch(() => newSteps(CTE_SEARCH_STEPS).map((step) => step.key === "confirm" || step.key === "approve" ? { ...step, status: "skipped" as const, detail: "bolletta già approvata" } : step));
    moveSearch((steps) => startStep(steps, "cte", Date.now()));
    try {
      const bill = (await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(billId)}?view=approved`)).document;
      const prepared = await requestJson<Prepared>(`/api/simulation/context?billId=${encodeURIComponent(billId)}&taxTreatment=EXCLUDED`);
      moveSearch((steps) => endStep(steps, "cte", "done", Date.now(), cteCountText(prepared.candidates)));
      // A CTE authorized for this bill can anchor the comparison when no other CTE fits.
      const ready = (item: Candidate) => item.calculationReadiness === "READY" && Boolean(item.cteVersionId);
      const anchor = prepared.candidates.find((item) => item.finalStatus === "ELIGIBLE" && ready(item)) ?? prepared.candidates.find((item) => item.finalStatus === "ELIGIBLE_BY_OVERRIDE" && item.eligibilityOverrideId && ready(item));
      if (!anchor) moveSearch((steps) => endStep(steps, "compare", "skipped", Date.now(), "nessuna CTE utilizzabile: calcolo non eseguito"));
      else moveSearch((steps) => startStep(steps, "compare", Date.now()));
      const failure = await compareWith(bill, prepared, anchor ?? null);
      if (anchor) moveSearch((steps) => endStep(steps, "compare", failure ? "failed" : "done", Date.now(), failure ?? undefined));
    } catch (cause) {
      const text = cause instanceof Error && cause.message.startsWith("Dalla bolletta") ? cause.message : message(cause);
      setError(text); moveSearch((steps) => failRunning(steps, Date.now(), text));
    } finally { setPending(undefined); }
  };

  // Tony (14/11/2026): the result is shown on its own, marked, and never stored: no offer, comparison or proposal uses it.
  const runTechnical = async (archiveId: string) => {
    if (!quote || pending) return;
    const candidate = (quote.candidates ?? []).find((item) => item.archiveId === archiveId);
    if (!candidate?.cteVersionId) return;
    setPending("technical"); setError(undefined); setTechnical(null);
    try { setTechnical((await requestJson<{ readonly result: TechnicalResult }>("/api/simulation/technical", { method: "POST", body: JSON.stringify({ billId: quote.context.billId, billVersionId: quote.context.billVersionId, archiveId, cteVersionId: candidate.cteVersionId, taxTreatment: "EXCLUDED" }) })).result); }
    catch (cause) { setError(`La simulazione tecnica non è riuscita. ${message(cause)}`); } finally { setPending(undefined); }
  };

  const authorizeCte = async (archiveId: string, reason: string) => {
    if (!quote) return;
    await requestJson("/api/eligibility/override", { method: "POST", body: JSON.stringify({ action: "grant", billId: quote.context.billId, billVersionId: quote.context.billVersionId, cteId: archiveId, reason }) });
    await loadOffers(quote.context.billId);
  };

  // The editable fields start from what was read (the same bill data every role sees) and are unfolded only when one is empty.
  const startReview = (document: BillDocumentModel) => {
    const next = readValues(billForReading(document));
    setValues(next);
    setCorrectionOpen(reviewSubmission(FIELDS.map((field) => field.name), next, document.fields).missing.length > 0);
  };

  // Tony (24/11/2026, "ANALISI BOLLETTE"): the upload is an analysis with real phases and a real stop (BillAnalysisControl);
  // the bill it read opens here, and «Annulla» on the review removes only that bill while it is untouched.
  const [analysisOfDraft, setAnalysisOfDraft] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState<"confirm" | "running" | null>(null);
  const analysisBusy = useCallback((busy: boolean) => setPending((value) => busy ? "upload" : value === "upload" ? undefined : value), []);
  const [analysisSummary, setAnalysisSummary] = useState<AnalysisSummary | null>(null);
  const analysisRead = useCallback((document: BillDocumentModel, analysisId: string, summary: AnalysisSummary) => {
    // The upload is over: the reading opens ready to be confirmed (the analysis card closes with it).
    setPending((value) => value === "upload" ? undefined : value);
    setError(undefined);
    setDraft(document);
    startReview(document);
    setAnalysisOfDraft(analysisId);
    setAnalysisSummary(summary);
    setSearch(null);
    setStep("review");
  // startReview only reads the bill it is given.
  }, []);

  // Tony (1/11, "le bollette non riesci a leggerle"): when the charge lines were not read, they are read again from the
  // stored file and the bill opens on the new reading, to be confirmed as usual.
  const rereadAnalyst = async (billId: string) => {
    if (pending) return;
    setPending("reread"); setError(undefined);
    try {
      const current = (await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(billId)}`)).document;
      const document = (await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(billId)}`, { method: "PATCH", body: JSON.stringify({ operation: "reread-analyst", versionId: current.currentVersionId }) })).document;
      setQuote(null); setProposal(null);
      setDraft(document);
      startReview(document);
      setStep("review");
    } catch (cause) { setError(`La nuova lettura delle voci non è riuscita. ${message(cause)}`); } finally { setPending(undefined); }
  };
  // Also when every quote shows only the offer (no seller spend read from the bill): the scontrino of the bill was not read.
  // Tony (2/11, J Fuel "come mai ancora uguale"): a bill read with a voltage other than the printed one is read again too.
  const VOLTAGE_NAME: Record<string, string> = { LV: "bassa tensione", MV: "media tensione", HV: "alta tensione", EHV: "altissima tensione" };
  const analystRetry = (bill: BillDocumentModel, offerOnly = false) => bill.printedVoltageMismatch || bill.chargeLinesUnread || offerOnly || bill.structuredBill?.analystExtractionStatus === "FAILED" ? <div className="warning-text" role="status">
    <p>{bill.printedVoltageMismatch ? `La bolletta è stampata in ${VOLTAGE_NAME[bill.printedVoltageMismatch.printed]} ma è stata letta in ${bill.printedVoltageMismatch.read ? VOLTAGE_NAME[bill.printedVoltageMismatch.read] ?? bill.printedVoltageMismatch.read : "tensione non indicata"}: perdite di rete, rete e oneri sarebbero sbagliati. Rileggila dal PDF già caricato e conferma i dati.` : "Le voci di spesa dello scontrino di questa bolletta non sono state lette, quindi il confronto con la bolletta non si può fare. Rileggile dal PDF già caricato."}</p>
    <button className="button primary" type="button" onClick={() => void rereadAnalyst(bill.id)} disabled={readonly || Boolean(pending)}>{pending === "reread" ? "Lettura delle voci in corso…" : "Rileggi le voci della bolletta"}</button>
    {pending === "reread" ? <ActivityIndicator label="Nuova lettura delle voci dal PDF in corso" /> : null}
  </div> : null;
  // Tony (13/11/2026, "rilettura bollette approvate", soluzione A): a new reading of an approved bill is a version to verify; the
  // approved version, its history and the simulations made on it stay as they are until the new one is confirmed. Tony
  // (3/12/2026): the folded «Rileggi le voci della bolletta» is no longer shown in «Dati letti»; the warning of a new reading
  // still to verify stays, since it says which data simulations and proposals use.
  const newReadingWarning = (bill: BillDocumentModel) => bill.currentApprovedVersionId && bill.currentApprovedVersionId !== bill.currentVersionId ? <p className="warning-text" role="status">Nuova lettura da verificare: controlla tutti i dati, comprese le correzioni fatte a mano in precedenza. Finché non confermi con «Cerca le CTE utilizzabili», simulazioni e proposte usano la versione approvata precedente.</p> : null;

  // An already loaded bill opens on its read data first, like a new upload.
  const openBill = async (billId: string) => {
    if (pending) return;
    setPending("open"); setError(undefined);
    try {
      const document = (await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(billId)}`)).document;
      setDraft(document);
      startReview(document);
      setStep("review");
    } catch (cause) { setError(message(cause)); } finally { setPending(undefined); }
  };

  const openedRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!openRequest || openedRequest.current === openRequest.at) return;
    openedRequest.current = openRequest.at;
    void openBill(openRequest.billId);
    // openBill is recreated on every render; the request alone decides when to open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest]);

  // Confirms what was read, saves what the user corrected, approves the bill and moves on to the offers.
  // Tony (3/12/2026, "ACQUISIZIONE AUTOMATICA CLIENTI"): once the bill is validated the customer is found or created and linked
  // when the match is certain (server: autoAcquireBill). It never stops the simulation: its outcome is in «Clienti».
  const acquireCustomer = (billId: string) => { void requestJson("/api/customers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "AUTO_ACQUIRE", billId }) }).catch(() => undefined); };
  const confirm = async () => {
    if (!draft || readonly || pending) return;
    const submission = reviewSubmission(FIELDS.map((field) => field.name), values, draft.fields);
    const missing = FIELDS.filter((field) => submission.missing.includes(field.name));
    if (missing.length) { setCorrectionOpen(true); setError(`Completa: ${missing.map((field) => field.label).join(", ")}.`); return; }
    setPending("confirm"); setError(undefined);
    moveSearch(() => startStep(newSteps(CTE_SEARCH_STEPS), "confirm", Date.now()));
    try {
      let current = draft;
      const machineValue = (name: string) => toMachine(name, values[name] ?? "", draft.fields[name]?.value);
      // An already approved bill with nothing corrected goes straight to the CTE search.
      if (draft.currentApprovedVersionId && draft.currentApprovedVersionId === draft.currentVersionId && FIELDS.every((field) => machineValue(field.name) === (draft.fields[field.name]?.value ?? ""))) {
        moveSearch((steps) => endStep(endStep(steps, "confirm", "skipped", Date.now(), "dati già confermati"), "approve", "skipped", Date.now(), "bolletta già approvata"));
        acquireCustomer(draft.id);
        setDraft(null); setPending(undefined); await loadOffers(draft.id, true); return;
      }
      const unchanged = submission.confirm;
      if (unchanged.length) current = (await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(current.id)}`, { method: "PATCH", body: JSON.stringify({ operation: "confirm-fields", versionId: current.currentVersionId, fields: unchanged }) })).document;
      for (const { field: name } of submission.correct) {
        const field = { name };
        current = (await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(current.id)}`, { method: "PATCH", body: JSON.stringify({ operation: "correct", field: field.name, value: values[field.name].trim(), versionId: current.currentVersionId }) })).document;
      }
      const corrected = submission.correct.length;
      moveSearch((steps) => startStep(endStep(steps, "confirm", "done", Date.now(), corrected ? `${corrected === 1 ? "1 correzione salvata" : `${corrected} correzioni salvate`}` : undefined), "approve", Date.now()));
      current = (await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(current.id)}`, { method: "PATCH", body: JSON.stringify({ operation: "approve", versionId: current.currentVersionId }) })).document;
      moveSearch((steps) => endStep(steps, "approve", "done", Date.now()));
      acquireCustomer(current.id);
      setDraft(null); void loadArchive();
      setPending(undefined);
      await loadOffers(current.id, true);
    } catch (cause) { setError(message(cause)); moveSearch((steps) => failRunning(steps, Date.now(), message(cause))); setPending(undefined); }
  };

  // Tony (10/11/2026): "Dati letti" shows the bill data to every user who may open the bill; the full reading stays behind
  // "Dettaglio tecnico" (structuredBill is null without it), so the screen reads the bill view the server sends to everyone.
  const readBill = draft ? billForReading(draft) : null;
  const missingValues = draft ? reviewSubmission(FIELDS.map((field) => field.name), values, draft.fields).missing.length > 0 : false;

  const visibleOffers = quote ? quote.offers.filter((offer) => !costlierThanBill(offer, quote.context, quote.bill) || chosen[offer.calculation.calculationId] !== undefined) : [];
  const hiddenOffers = quote ? quote.offers.filter((offer) => !visibleOffers.includes(offer)) : [];
  const selected = visibleOffers.find((offer) => offer.calculation.calculationId === selectedId) ?? null;

  const saveProposal = async () => {
    if (!quote || !selected || readonly || pending) return;
    const { bill, context, comparison } = quote;
    const validUntil = selected.receipt.validUntil;
    if (!validUntil || validUntil <= today) { setError("L'offerta è scaduta: non si può preparare la proposta."); return; }
    const taxCode = bill.normalized?.customer.taxIdentifiers.find((item) => item.kind === "TAX_CODE")?.value ?? null;
    const customerId = taxCode ?? bill.fields.customerName?.value ?? bill.id;
    const supplyId = context.vector === "EE" ? context.supply.pod ?? "" : context.supply.pdr ?? "";
    const result = selected.calculation;
    const ranking = comparison.ranking.find((entry) => entry.calculationId === result.calculationId);
    setPending("proposal"); setError(undefined);
    try {
      const body = { schemaVersion: 1, tenantId: comparison.tenantId, sourceType: "COMPARISON", comparisonId: comparison.comparisonId, comparisonFingerprint: comparison.fingerprint, selectedCalculationId: result.calculationId, selectedOffer: { archiveId: result.sourceCte.archiveId, cteId: result.sourceCte.cteId, versionId: result.sourceCte.versionId, version: result.sourceCte.version, supplier: result.sourceCte.supplier, offerCode: result.sourceCte.offerCode }, customer: { customerId, category: context.customerType }, supply: { supplyId, ...(context.vector === "EE" ? { pod: supplyId, voltageLevel: result.voltageLevel } : { pdr: supplyId }) }, proposalIssueDate: today, offerValidity: { periodStart: context.billingPeriod.periodStart, periodEnd: validUntil }, requestedExportFormat: "PDF", /* Tony 19/12/2026: an undetermined comparison asks only for the partial prospect. */ ...(savingDetermined(selected.receipt) ? {} : { requestedDocument: "TECHNICAL_PARTIAL" }) };
      const created = (await requestJson<{ readonly proposal: ProposalModel }>("/api/proposal/comparison", { method: "POST", body: JSON.stringify(body) })).proposal;
      if (created.selectedResult.calculationId !== result.calculationId || created.selectedResult.rankingPosition !== (ranking?.rank ?? null)) throw new Error("PROPOSAL_RESPONSE_INVALID");
      setProposal(created);
      await downloadExport("/api/proposal/export/pdf", { proposalId: created.proposalId, ...(presentationRef.current ? { presentation: presentationRef.current } : {}) }, "PDF");
    } catch (cause) { setError(message(cause)); } finally { setPending(undefined); }
  };

  const restart = () => { setStep("bill"); setDraft(null); setQuote(null); setSelectedId(null); setProposal(null); setError(undefined); setAnalysisOfDraft(null); setAnalysisSummary(null); setSearch(null); setDiscarding(null); };
  const discardAnalysis = async () => {
    if (!analysisOfDraft || pending) return;
    setDiscarding("running"); setError(undefined);
    try { await requestJson(`/api/bills/analysis/${encodeURIComponent(analysisOfDraft)}/discard`, { method: "POST", body: "{}" }); restart(); }
    catch (cause) { setError(withDetail(cause)); setDiscarding(null); }
  };

  return <div className="content-stack quote-flow">
    <div className="section-header"><div><h2>Nuova simulazione</h2><p className="section-detail">Carica la bolletta del cliente: confrontiamo le offerte che puoi proporgli e ti mostriamo l&apos;esito economico, che può essere un risparmio o un maggior costo.</p></div>{step !== "bill" ? <div className="button-row">{step === "review" && analysisOfDraft && !readonly ? discarding === null ? <button className="button secondary" type="button" onClick={() => setDiscarding("confirm")} disabled={Boolean(pending)}>Annulla</button> : <><span className="muted">Scartare la bolletta appena letta?</span><button className="button danger" type="button" onClick={() => void discardAnalysis()} disabled={discarding === "running"}>{discarding === "running" ? "Annullamento…" : "Sì, annulla"}</button><button className="button secondary" type="button" onClick={() => setDiscarding(null)} disabled={discarding === "running"}>No</button></> : null}<button className="button secondary" type="button" onClick={restart} disabled={Boolean(pending) || discarding === "running"}>Ricomincia</button></div> : null}</div>
    <Steps step={step} />
    {step === "bill" ? <section className="ui-card quote-upload">
      <BillAnalysisControl readonly={readonly} disabled={Boolean(pending) && pending !== "upload"} onBusy={analysisBusy} onRead={analysisRead} />
      {pending === "upload" ? null : pending === "open" ? <ActivityIndicator label="Apertura della bolletta in corso" /> : <>
        {/* Tony (10/11/2026): "Bollette archiviate" is a collapsible section, closed when the page opens. */}
        <details className="form-field bill-archive-panel"><summary className="form-label">Bollette archiviate{archivedCount !== null ? ` (${archivedCount})` : ""}</summary>
          <p className="muted">Riprendi una bolletta già caricata senza ripetere il caricamento del PDF.</p>
          {/* Tony (31/10): "inserire un campo ricerca, e elencare in ordine alfabetico crescente". */}
          <input type="search" value={billQuery} onChange={(event) => setBillQuery(event.target.value)} placeholder="Cerca per intestatario, POD, periodo o fornitore" aria-label="Cerca bolletta" disabled={Boolean(pending)} />
          <BillArchivePicker pendingBills={pendingBills} approvedBills={approvedBills} query={billQuery} disabled={Boolean(pending) || deletingSelected} onOpen={(id) => void openBill(id)} onRetry={() => void loadArchive()} canDelete={canDelete && !readonly} selected={selectedBills} onToggle={toggleBill} onToggleMany={toggleBills} />
          {canDelete && !readonly && selectedEntries.length ? <div className="bill-archive-delete" role="group" aria-label="Cancellazione delle bollette selezionate">
            {confirmSelected ? <>
              <p className="warning-text"><strong>{deleteConfirmText(selectedEntries.length)}</strong></p>
              <p className="muted">Le bollette da cui è stata creata una proposta non vengono cancellate: l&apos;esito indica quante proposte eliminare prima dalla sezione «Proposte».</p>
              <ul>{selectedEntries.map((entry) => <li key={entry.id}>{entry.holder} · POD {entry.pod} · {entry.period}{entry.invoiceNumber ? ` · Fattura ${entry.invoiceNumber}` : ""} · ID {entry.shortId} · {entry.stateLabel}</li>)}</ul>
              <div className="button-row"><button className="button compact danger" type="button" onClick={() => void deleteSelected()} disabled={deletingSelected}>{deletingSelected ? "Cancellazione…" : `Conferma: cancella ${selectedEntries.length === 1 ? "1 bolletta" : `${selectedEntries.length} bollette`}`}</button><button className="button compact secondary" type="button" onClick={() => setConfirmSelected(false)} disabled={deletingSelected}>Annulla</button></div>
            </> : <div className="button-row"><button className="button compact danger" type="button" onClick={() => { setDeleteReports([]); setConfirmSelected(true); }} disabled={Boolean(pending)}>Cancella selezionate ({selectedEntries.length})</button><button className="button compact secondary" type="button" onClick={() => setSelectedBills(new Set())}>Deseleziona</button></div>}
          </div> : null}
          {deleteReports.length ? <div className="bill-archive-report" role="status"><p><strong>{deleteSummaryText(deleteReports)}</strong></p><ul>{deleteReports.map((report) => <li key={report.id} className={report.result === "DELETED" ? "inline-success" : "warning-text"}>{report.label}: {deleteReportText(report)}</li>)}</ul></div> : null}
          {canDelete && !readonly && archive.length ? <details className="quote-bill-manage"><summary>Cancella bollette caricate</summary>
            <p className="muted">Qui compaiono le bollette degli ultimi 4 mesi; le altre restano nell&apos;Archivio bollette.</p>
            <ul>{billChoices(archive, billQuery).map((bill) => <li key={bill.id}><span>{billLabel(bill)}</span>{deleteId === bill.id
              ? <span className="button-row"><button className="button compact danger" type="button" onClick={() => void deleteBill(bill.id)} disabled={readonly || deleting}>{deleting ? "Cancellazione…" : "Conferma"}</button><button className="button compact secondary" type="button" onClick={() => setDeleteId(null)} disabled={deleting}>Annulla</button></span>
              : <button className="button compact danger" type="button" onClick={() => setDeleteId(bill.id)} disabled={readonly || deleting}>Cancella</button>}</li>)}</ul>
          </details> : null}</details>
      </>}
    </section> : null}
    {step === "review" && draft ? <section className="ui-card quote-review">
      <div className="quote-review-head"><div><h3>Dati letti dalla bolletta</h3><p className="muted">Usati per trovare le CTE adatte. Controllali e prosegui.</p></div></div>
      {/* Tony (24/11/2026, "DIREZIONE GRAFICA DEFINITIVA"): the essentials at a glance, as read; the full reading stays below. */}
      {analysisOfDraft && analysisSummary ? <AnalysisDone summary={analysisSummary} openChecks={readBill?.structuredBill?.readingChecks} /> : null}
      <ReadSummary values={values} vector={draft.resolvedVector} />
      {analystRetry(draft)}
      {/* Tony (5/11/2026): what does not add up after the reading, or is not printed, is said here instead of a wrong number. */}
      {/* Tony (25/11/2026, attività 01): the checks of the reading by field, with what stops a definitive proposal; bills shown
          without the trace keep the stored list. */}
      {draft.fieldTrace ? <BillFieldIssues trace={draft.fieldTrace} /> : readBill?.structuredBill?.readingChecks?.length ? <div className="warning-text" role="status"><strong>Da controllare sulla bolletta</strong><ul>{readBill.structuredBill.readingChecks.map((check) => <li key={check}>{check}</li>)}</ul></div> : null}
      {/* Tony (3/12/2026, grafica «Dati letti»): «Provenienza e affidabilità dei dati letti» is no longer shown; the trace stays
          on the bill (sources, pages, reliability) and its blocking issues are said just above. */}
      {readBill ? <BillReadDetails sections={billReadSections(readBill)} calculated={calculatedFacts(readBill)} /> : null}
      {/* Tony (3/12/2026, "MODULO CLIENTI", passo 2): who the bill belongs to, linked only on the operator's confirmation. */}
      <BillCustomerBox billId={draft.id} readonly={readonly} />
      {/* Tony (3/12/2026, "PASSO 2 — DATI LETTI"): the screen shows the data read, without the operational sections «Correggi i dati
          letti», «Rileggi le voci della bolletta» and «Collega la fattura di dettaglio». What says how reliable the reading is stays
          in view: the warning of a new reading to verify, the linked detail invoice, and the warning with its own reread button
          above (analystRetry: scontrino not read or voltage not the printed one). The values confirmed by «Cerca le CTE
          utilizzabili» are the ones read: only when one to confirm is missing the form appears, open, as «Completa i dati
          mancanti», so the flow never stops without a way to go on. */}
      {readonly ? null : newReadingWarning(draft)}
      {draft.detailDocument ? <p className="muted" role="status">Fattura di dettaglio collegata ({draft.detailDocument.fileName}): prevale per la ripartizione delle voci, il totale resta quello della sintetica.</p> : null}
      {missingValues || correctionOpen ? <div className="quote-review-more">
        <section className="bill-read-correct" aria-label="Completa i dati mancanti">
        <h4>Completa i dati mancanti</h4>
        <p className="muted">Questi dati non sono stati letti dalla bolletta e servono per la ricerca delle CTE: inseriscili come sono stampati in fattura.</p>
        <div className="form-grid">{FIELDS.map((field) => <label className="form-field" key={field.name}><span className="form-label">{field.label}{unitOf(field.name, draft.resolvedVector)}{field.name === "annualConsumption" ? " · solo se dichiarato in bolletta" : ""}</span><input value={values[field.name] ?? ""} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} disabled={Boolean(pending)} /></label>)}</div>
        {readBill && !draft.fields.annualConsumption?.value ? <p className="muted bill-annual-estimate">{annualConsumptionLine(billAnnualConsumption(readBill), draft.resolvedVector === "GAS" ? "Smc" : "kWh")}</p> : null}
        </section>
      </div> : null}
      {/* The one action of this step stays in view at the bottom of the screen while the agent reads. */}
      {search && step === "review" && (pending === "confirm" || search.some((item) => item.status === "failed")) ? <OperationSteps title={pending === "confirm" ? "Ricerca delle CTE in corso" : "Ricerca delle CTE non completata"} steps={search} /> : null}
      <div className="quote-review-actions"><button className="button primary" type="button" onClick={() => void confirm()} disabled={readonly || Boolean(pending)}>{pending === "confirm" ? "Ricerca in corso" : "Cerca le CTE utilizzabili"}</button></div>
    </section> : null}
    {step === "offers" && search && (pending === "offers" || search.some((item) => item.status === "failed")) ? <OperationSteps title={pending === "offers" ? "Ricerca delle CTE in corso" : "Ricerca delle CTE non completata"} steps={search} /> : null}
    {step === "offers" && pending !== "offers" && search && finished(search) ? <p className="op-steps-done" role="status"><span aria-hidden="true">✓</span> Ricerca completata in {durationText(totalMs(search))}{search.find((item) => item.key === "cte")?.detail ? `: ${search.find((item) => item.key === "cte")?.detail}` : ""}.</p> : null}
    {step === "offers" ? pending === "offers" ? search ? null : <ActivityIndicator label="Calcolo del confronto economico per questa bolletta" /> : quote ? <>
      {analystRetry(quote.bill, quote.offers.length > 0 && quote.offers.every((item) => item.receipt.status !== "COMPLETE"))}
      <BillSummary context={quote.context} bill={quote.bill} />
      {uncertainDataNote(quote.bill.fieldTrace) ? <p className="warning-text" role="status">{uncertainDataNote(quote.bill.fieldTrace)}</p> : null}
      <section className="ui-card"><h3>Offerte utilizzabili per {quote.context.vector === "EE" ? "questa fornitura di luce" : "questa fornitura di gas"}</h3>
        {visibleOffers.length ? <div className="quote-offers">{visibleOffers.map((offer, index) => <button key={offer.calculation.calculationId} type="button" className={`quote-offer${offer.calculation.calculationId === selectedId ? " selected" : ""}${index === 0 && savingDetermined(offer.receipt) && economicOutcome(offer.receipt.savings) === "SAVING" ? " best" : ""}`} onClick={() => { setSelectedId(offer.calculation.calculationId); setProposal(null); }} aria-pressed={offer.calculation.calculationId === selectedId}>
          {index === 0 && savingDetermined(offer.receipt) && economicOutcome(offer.receipt.savings) === "SAVING" ? <span className="status-badge positive">La più conveniente</span> : null}
          {/* Tony (20/11/2026): a forced offer states the conditions actually applied, never who authorized it. */}
          {offer.candidate.finalStatus === "ELIGIBLE_BY_OVERRIDE" ? <><span className="status-badge">{SPECIAL_CONDITIONS_TITLE}</span><small className="quote-offer-scope">{specialConditionsSentence(offer.candidate.reasonCodes)}</small></> : null}
          {chosen[offer.calculation.calculationId] ? <small className="quote-offer-scope">Scelta con motivazione: {chosen[offer.calculation.calculationId]}</small> : null}
          <strong>{offer.supplier}</strong><span>{offer.offerName}</span>
          {termLines(offer.candidate).map((line) => <span key={line} className="quote-offer-term">{line}</span>)}
          {offer.candidate.scope ? <small className="quote-offer-scope">Per {offer.candidate.scope.customer}{offer.candidate.scope.voltage.length ? ` · ${offer.candidate.scope.voltage.map((level) => level === "LV" ? "BT" : level === "MV" ? "MT" : level === "HV" ? "AT" : level).join("/")}` : ""}{offer.candidate.scope.consumption ? ` · consumo ${offer.candidate.scope.consumption}` : ""}</small> : null}
          <span className="quote-offer-total">{euro(offer.receipt.offerTotal ?? offer.receipt.rows[0].offer)}</span>
          {/* Tony (16/11/2026): the one-off is a cost of the first bill only, said beside the total it is part of. */}
          {offer.receipt.oneOff ? <small className="quote-offer-scope">di cui {euro(offer.receipt.oneOff.total)} una tantum, solo sulla prima bolletta</small> : null}
          {/* Tony (3/11): "un totale presentato come definitivo, quando mancano componenti economiche rilevanti, sarebbe fuorviante". */}
          {offer.receipt.undetermined?.length ? <small className="quote-offer-scope negative">Totale provvisorio: non determinabili {offer.receipt.undetermined.join(", ").toLowerCase()}</small> : null}
          {/* Tony (1/11): two quotes at the same discounted price still say which one costs more before the discount. */}
          {(() => { const off = discountOf(offer); if (off === null || offer.receipt.offerTotal === null) return null; const gross = offer.receipt.offerTotal + off * (offer.receipt.taxesIncluded ? 1 + (offer.receipt.vatRate ?? 0) : 1); return <small className="quote-offer-scope">Prezzo pieno {euro(Math.round(gross * 100) / 100)}, con sconto commerciale aziendale</small>; })()}
          {offer.receipt.savingsPercent !== null && savingDetermined(offer.receipt) ? (() => { const outcome = economicOutcome(offer.receipt.savings); return <small className={outcome === "SAVING" ? "positive" : outcome === "EXTRA_COST" ? "negative" : undefined}>{OUTCOME_LABEL[outcome]}{outcome === "SAVING" || outcome === "EXTRA_COST" ? ` ${PERCENT.format(Math.abs(offer.receipt.savingsPercent))}%` : ""}</small>; })() : null}
          {offer.receipt.status === "COMPLETE" && !savingDetermined(offer.receipt) ? <small className="negative">{OUTCOME_LABEL.UNDETERMINED}</small> : null}
          {(() => { if (isSameOffer({ billSupplier: quote.context.currentSupplier, billOffer: billOfferName(quote.bill, quote.context), offerSupplier: offer.supplier, offerCode: offer.calculation.sourceCte.offerCode, offerName: offer.offerName })) return <small>Stessa CTE della bolletta: verifica di fatturazione</small>; const projection = annualProjection(offer, quote.context); if (!projection || !savingDetermined(offer.receipt)) return null; const outcome = economicOutcome(projection.saving); return <small className={outcome === "SAVING" ? "positive" : outcome === "EXTRA_COST" ? "negative" : undefined}>{outcomeTitle(outcome, "annuo previsto", "annua prevista")}{outcome === "SAVING" || outcome === "EXTRA_COST" ? ` ${euro(Math.abs(projection.saving))}` : ""}</small>; })()}
          <small>Valida fino al {date(offer.receipt.validUntil)}</small>
        </button>)}</div> : null}
        {showExcluded && incoherentOffers(quote.offers).length ? <div className="quote-check open" role="alert"><strong>Verifica di coerenza non superata</strong><ul>{incoherentOffers(quote.offers).map((issue) => <li key={issue}>{issue}</li>)}</ul></div> : null}
        {quote.offers.length && !visibleOffers.length ? <p className="muted">Nessuna CTE costa meno della bolletta attuale.</p> : null}
        {hiddenOffers.length ? <details className="quote-cost-detail"><summary>Offerte più care della bolletta ({hiddenOffers.length})</summary>
          <p className="muted">Non sono proposte al cliente. Per mostrarne una scrivi il motivo della scelta.</p>
          <ul>{hiddenOffers.map((offer) => <li key={offer.calculation.calculationId}><strong>{offer.supplier} · {offer.offerName}</strong>{offer.receipt.savingsPercent !== null ? <>: maggior costo del {PERCENT.format(Math.abs(offer.receipt.savingsPercent))}%</> : null}{readonly ? null : <> <ChooseWithReason onChoose={(reason) => { setChosen((current) => ({ ...current, [offer.calculation.calculationId]: reason })); setSelectedId(offer.calculation.calculationId); setProposal(null); }} /></>}</li>)}</ul>
        </details> : null}
        <CompetitorAnomalies bill={quote.bill} />
        {quote.offers.length ? <NoOfferReasons quote={quote} shown={quote.offers.map((offer) => offer.candidate.archiveId)} internal={internalAnomalies} onAuthorize={readonly ? undefined : authorizeCte} onTechnical={readonly ? undefined : (archiveId) => void runTechnical(archiveId)} /> : null}
        {quote.failure ? <CtePicker quote={quote} onPick={(archiveId) => void pickCte(archiveId)} disabled={readonly || Boolean(pending)} /> : null}
        {quote.offers.length || quote.failure ? null : <><EmptyState title="Nessuna offerta utilizzabile" detail="Nessuna CTE a te assegnata è adatta a questa bolletta. Chiedi all'amministratore di assegnartene una." /><NoOfferReasons quote={quote} internal={internalAnomalies} onAuthorize={readonly ? undefined : authorizeCte} onTechnical={readonly ? undefined : (archiveId) => void runTechnical(archiveId)} /></>}
      </section>
      {pending === "technical" ? <ActivityIndicator label="Simulazione tecnica in corso" /> : technical ? <TechnicalSimulation result={technical} context={quote.context} bill={quote.bill} internal={internalAnomalies} /> : null}
      {selected ? <><Receipt offer={selected} today={today} business={quote.context.customerType === "NON_RESIDENTIAL"} context={quote.context} bill={quote.bill} onPresentation={keepPresentation} showExcluded={showExcluded} /><div className="button-row"><button className="button primary" type="button" onClick={() => void saveProposal()} disabled={readonly || Boolean(pending) || (savingDetermined(selected.receipt) ? definitiveProposalBlock(quote.bill.fieldTrace) !== null : partialProspectBlock(quote.bill.fieldTrace) !== null)}>{pending === "proposal" ? "Preparazione" : savingDetermined(selected.receipt) ? "Scarica la proposta in PDF" : "Scarica il prospetto tecnico parziale"}</button>{savingDetermined(selected.receipt) && definitiveProposalBlock(quote.bill.fieldTrace) ? <span className="muted" role="status">{definitiveProposalBlock(quote.bill.fieldTrace)}</span> : null}{!savingDetermined(selected.receipt) && partialProspectBlock(quote.bill.fieldTrace) ? <span className="muted" role="status">{partialProspectBlock(quote.bill.fieldTrace)}</span> : null}{selected.receipt.status === "COMPLETE" && !savingDetermined(selected.receipt) ? <span className="muted" role="status">Proposta non disponibile: il risparmio non è determinabile (mancano: {missingComponents(selected.receipt).join("; ")}). Il prospetto tecnico parziale mostra le componenti verificate senza risparmio.</span> : null}{selected.receipt.status !== "COMPLETE" ? <span className="muted" role="status">Proposta non disponibile: senza le voci di spesa della bolletta il confronto non è determinabile. Il prospetto tecnico parziale mostra la sola offerta, senza risparmio.</span> : null}{proposal ? <span className="muted" role="status">Proposta salvata in Proposte.</span> : null}</div>{pending === "proposal" ? <ActivityIndicator label="Preparazione della proposta e del PDF in corso" /> : null}</> : null}
    </> : null : null}
    {error ? <ErrorState message={error} /> : null}
  </div>;
}

// Tony (24/11/2026, "PROGRESSIONE DELLE OPERAZIONI", opzione 1): the analysis that just ended, as far as it is known: its
// time, measured by the browser, and the reading checks still open, only when the reading returned them. Whether the reader
// read the bill a second time is not sent to the screen, so it is not said.
function AnalysisDone({ summary, openChecks }: { readonly summary: AnalysisSummary; readonly openChecks: readonly string[] | undefined }): ReactNode {
  const checks = openChecks === undefined ? "" : openChecks.length === 0 ? " Estrazione e controlli di lettura: nessun controllo aperto." : ` Estrazione e controlli di lettura: ${openChecks.length === 1 ? "1 controllo aperto" : `${openChecks.length} controlli aperti`}, elencati sotto.`;
  return <p className="op-steps-done" role="status"><span aria-hidden="true">✓</span> Analisi completata in {durationText(summary.totalMs)}.{checks}</p>;
}
