import type { CteExtractionField, CteExtractionFieldStatus, CteIngestionRecord } from "./ingestion";
import type { CteCapacityMarketScheduleEntry, CteContract, CteDispatchingReference, CteEconomicDuration, CteExitFee, CteLossReference, CteLossSemantics, CtePassThroughComponent, CtePunResolutionRule, CteLossTreatment } from "./types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { validateCteContract } from "./validation.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { statedPerYear } from "./gas-repair.ts";
import type { CteRegulatoryCheckResult, CteRegulatoryFinding } from "./regulatory-check";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cteFindingBlockerLabel, cteRegulatoryCheck } from "./regulatory-check.ts";

export type CteReviewValue = string | number | readonly string[] | readonly CtePassThroughComponent[] | CteEconomicDuration | CteLossSemantics | CteExitFee | null;

export interface CteReviewField {
  readonly fieldKey: string;
  readonly label: string;
  readonly normalizedValue: CteReviewValue;
  readonly required: boolean;
  readonly unit?: string;
  readonly periodicity?: string;
  readonly description?: string;
  readonly status: CteExtractionFieldStatus;
  readonly confidence: number;
  readonly sourcePage: number | null;
  readonly sourceText: string | null;
  readonly sourceTextComplete: string | null;
  readonly sourceRef?: number;
  readonly conditions?: readonly string[];
  readonly notes?: readonly string[];
}

export interface CteReviewSource {
  readonly sourceRef: number;
  readonly sourcePage: number | null;
  readonly sourceText: string;
  readonly sourceTextComplete: string;
}

export interface CteApprovalBlocker {
  readonly code: "REQUIRED_FIELD_MISSING" | "REQUIRED_FIELD_UNCERTAIN" | "CLASSIFICATION_UNCONFIRMED" | "AUTHORITATIVE_CONTRACT_MISSING" | "AUTHORITATIVE_CONTRACT_INVALID" | "CTE_EXPIRED" | "CLARIFICATION_REQUIRED";
  readonly fieldKey?: string;
  readonly label: string;
  readonly required: true;
  /** Tony 22/12/2026: a «Da chiarire» finding of the regulatory check, with clause, rule and question. */
  readonly finding?: CteRegulatoryFinding;
}

export interface CteApprovalGate {
  readonly approvalReady: boolean;
  readonly blockers: readonly CteApprovalBlocker[];
  readonly optionalNotFound: readonly string[];
  /** Tony 22/12/2026: the regulatory and economic check of the CTE (applicable rules, findings, documents). */
  readonly regulatoryCheck?: CteRegulatoryCheckResult;
}

export interface CteReviewModel {
  readonly currency: string | null;
  readonly commercialFields: readonly CteReviewField[];
  readonly notFoundFields: readonly CteReviewField[];
  readonly sources: readonly CteReviewSource[];
  readonly approvalGate: CteApprovalGate;
}

export interface CteAuthoritativeBuildResult {
  readonly contract: CteContract | null;
  readonly errorCode: string | null;
  readonly validationPaths: readonly string[];
}

const labels: Record<string, string> = {
  "supplier.name": "Fornitore",
  "supplier.supplierId": "Partita IVA fornitore",
  "offer.name": "Offerta",
  "offer.code": "Codice offerta",
  "validity.period": "Validit\u00E0",
  "expiry.date": "Scadenza dichiarata",
  "eligibility.customerTypes": "Tipo cliente",
  "eligibility.consumptionRange": "Fascia consumo",
  "eligibility.exclusions": "Esclusioni",
  "pricing.mode": "Modalit\u00E0 prezzo",
  "pricing.reference": "Indice",
  "pricing.spread.amount": "Spread",
  "pricing.fixedPrice.amount": "Prezzo fisso",
  "commercialTerms.fixedFees": "Quote fisse",
  "commercialTerms.variableFees": "Quote variabili",
  "commercialTerms.imbalance": "Sbilanciamento",
  "commercialTerms.oneOffFees": "Una tantum",
  "commercialTerms.commercialDiscounts": "Sconti commerciali",
  "commercialTerms.additionalServices": "Opzioni e servizi aggiuntivi",
  "commercialTerms.passThroughComponents": "Componenti contrattuali pass-through",
  "commercialTerms.economicDuration": "Durata condizioni economiche",
  "commercialTerms.lossSemantics": "Semantica perdite di rete",
  "commercialTerms.exitFee": "Oneri di recesso anticipato",
  "eligibility.voltageLevels": "Livelli tensione",
  taxTreatment: "Trattamento fiscale",
};

function text(field: CteExtractionField | undefined): string {
  const value = field && typeof field.value === "string" ? field.value : field?.sourceText;
  return value ? value.replace(/\s+/g, " ").trim() : "";
}
function evidence(field: CteExtractionField | undefined): string | null {
  const value = field?.sourceText ?? (typeof field?.value === "string" ? field.value : null);
  return value ? value.replace(/\s+/g, " ").trim().slice(0, 240) : null;
}
function completeEvidence(field: CteExtractionField | undefined): string | null {
  const value = field?.sourceText ?? (typeof field?.value === "string" ? field.value : null);
  return value ? value.replace(/\s+/g, " ").trim() : null;
}
function date(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b|\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/);
  if (!match) return null;
  const day = Number(match[4] ?? match[3]);
  const month = Number(match[5] ?? match[2]);
  const year = Number(match[6] ?? match[1]);
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
}
function dates(value: unknown): readonly string[] {
  if (typeof value !== "string") return [];
  return [...value.matchAll(/\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[/.]\d{1,2}[/.]\d{4})\b/g)].map((match) => date(match[0])).filter((item): item is string => item !== null);
}
function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/[-+]?\d[\d.\s]*(?:,\d+)?/);
  if (!match) return null;
  const candidate = match[0].replace(/\s/g, "");
  const normalized = candidate.includes(",") ? candidate.replace(/\./g, "").replace(",", ".") : candidate;
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}
// Spreads are often stated with 4-6 decimals (e.g. 0,01045 €/kWh): never round them away.
function italianNumber(value: number): string { return new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(value); }
function statusOf(fields: readonly (CteExtractionField | undefined)[]): CteExtractionFieldStatus {
  if (fields.some((field) => field?.status === "CORRECTED")) return "CORRECTED";
  if (fields.some((field) => field?.status === "UNCERTAIN")) return "UNCERTAIN";
  if (fields.every((field) => !field || field.status === "NOT_FOUND" || field.value === null)) return "NOT_FOUND";
  return "CONFIRMED";
}
function base(fieldKey: string, normalizedValue: CteReviewValue, field: CteExtractionField | undefined, extra: Partial<CteReviewField> = {}): CteReviewField {
  return { fieldKey, label: labels[fieldKey] ?? fieldKey, normalizedValue, required: false, status: field?.status ?? "NOT_FOUND", confidence: field?.confidence ?? 0, sourcePage: field?.sourcePage ?? null, sourceText: evidence(field), sourceTextComplete: completeEvidence(field), ...extra };
}
function fieldsByPath(fields: readonly CteExtractionField[]): Map<string, CteExtractionField> { return new Map(fields.map((field) => [field.path, field])); }
function concise(value: string): string | null {
  const result = value.replace(/^(?:fornitore|ragione sociale|offerta(?:\s+commerciale)?|nome offerta)\s*[:\-]?\s*/i, "").replace(/\s*(?:partita\s+iva|p\.?\s*iva|p\s+iva|vat)\s*[:#-]?\s*(?:IT\s*)?(?:\d[\s.-]*){8,20}\s*$/i, "").split(/[;\n]/, 1)[0].trim().replace(/\bS\.p\.A\.?/gi, "S.p.A.");
  return result || null;
}
function code(value: string): string | null {
  const labelled = value.match(/(?:codice|code)(?:\s+offerta)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9._/-]*)/i);
  if (labelled) return labelled[1];
  const result = value.trim();
  return /^[A-Z0-9][A-Z0-9._/-]*$/i.test(result) ? result : null;
}
function currency(value: string): string | null {
  if (/\b(?:EUR|EURO)\b|\u20AC/i.test(value)) return "EUR";
  return concise(value);
}
function expectedIndex(vector: CteIngestionRecord["vector"]): "PUN" | "PSV" | null { return vector === "EE" ? "PUN" : vector === "GAS" ? "PSV" : null; }

function isoDate(value: string): string | null {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function reviewFieldMap(review: CteReviewModel): Map<string, CteReviewField> {
  return new Map([...review.commercialFields, ...review.notFoundFields].map((field) => [field.fieldKey, field]));
}

function feeUnit(value: string | undefined, vector: CteIngestionRecord["vector"], fallback: "EUR_PER_CONTRACT" | "EUR_PER_KWH" | "EUR_PER_SMC"): "EUR_PER_KWH" | "EUR_PER_SMC" | "EUR_PER_POD" | "EUR_PER_MONTH" | "EUR_PER_YEAR" | "EUR_PER_CONTRACT" | null {
  if (value && /\/\s*pod/i.test(value)) return "EUR_PER_POD";
  if (value === "€/kWh") return "EUR_PER_KWH";
  if (value === "€/Smc") return "EUR_PER_SMC";
  if (value === "€/mese") return "EUR_PER_MONTH";
  if (value === "€/anno") return "EUR_PER_YEAR";
  if (value === "€") return "EUR_PER_CONTRACT";
  if (value === undefined) return fallback;
  if (vector === "EE" && value === "€/kWh") return "EUR_PER_KWH";
  if (vector === "GAS" && value === "€/Smc") return "EUR_PER_SMC";
  return null;
}

// Values read from the CTE are taken as correct (product decision): an uncertain reading still builds the contract.
function asString(field: CteReviewField | undefined): string | null {
  return typeof field?.normalizedValue === "string" && field.normalizedValue.trim() ? field.normalizedValue.trim() : null;
}

function asNumber(field: CteReviewField | undefined): number | null {
  return typeof field?.normalizedValue === "number" && Number.isFinite(field.normalizedValue) && field.normalizedValue >= 0 ? field.normalizedValue : null;
}

function asSemantic<T extends object>(field: CteReviewField | undefined): T | null {
  return field !== undefined && field.normalizedValue !== null && typeof field.normalizedValue === "object" && !Array.isArray(field.normalizedValue) ? field.normalizedValue as T : null;
}

function customerTypes(field: CteReviewField | undefined): readonly ("RESIDENTIAL" | "NON_RESIDENTIAL")[] | null {
  if (!field || field.normalizedValue === null) return null;
  const values = Array.isArray(field.normalizedValue) ? field.normalizedValue : [field.normalizedValue];
  const result = values.flatMap((value) => {
    if (typeof value !== "string") return [];
    // "Clienti domestici e non domestici" admits both: each kind is read on its own (Tony, 28/10, Casa Protetta).
    const types: ("RESIDENTIAL" | "NON_RESIDENTIAL")[] = [];
    if (/(?<!non[\s-]{1,3})domestic|residenzial|\bconsumer\b|\bfamigli|\bprivat[io]\b/i.test(value)) types.push("RESIDENTIAL");
    if (/non[\s-]+domestic|domestic\w*\s+e\s+non\b|altri\s+usi|\bbusiness\b|impres[ae]\b|aziend[ae]\b|\bPMI\b/i.test(value)) types.push("NON_RESIDENTIAL");
    return types;
  });
  return result.length ? [...new Set(result)] : null;
}

function voltageLevels(field: CteReviewField | undefined): readonly ("LV" | "MV" | "HV" | "EHV")[] | null {
  const value = asString(field);
  if (!value) return null;
  const levels: ("LV" | "MV" | "HV" | "EHV")[] = [];
  if (/\bBT\b|bassa\s+tensione/i.test(value)) levels.push("LV");
  if (/\bMT\b|media\s+tensione/i.test(value)) levels.push("MV");
  if (/\bHV\b|alta\s+tensione/i.test(value)) levels.push("HV");
  if (/\bEHV\b|altissima\s+tensione/i.test(value)) levels.push("EHV");
  return levels.length ? [...new Set(levels)] : null;
}

// Tony (31/10, "ancora gli stessi errori, cazzo non si può avere sempre lo stesso errore"): BPower CTEs write
// "Escluse imposte e tasse" and "al netto di IVA e/o imposte"; both mean prices without taxes.
const TAX_EXCLUDED = /iva\s+e\s+imposte\s+escluse|iva[^.;]*(?:esclus|non\s+inclus)|imposte[^.;]*(?:esclus|non\s+inclus)|esclus[aeio]\s+(?:l'\s*)?(?:iva|imposte|tasse)|al\s+netto\s+(?:di|dell[a']?|delle)?\s*(?:iva|imposte)|exclud\w*_?tax|tax\w*_?exclud/i;
function taxTreatment(field: CteReviewField | undefined): "INCLUDED" | "EXCLUDED" | "NOT_APPLICABLE" | null {
  const value = asString(field);
  if (!value) return null;
  if (TAX_EXCLUDED.test(value)) return "EXCLUDED";
  if (/iva\s+inclusa|iva[^.;]*(?:inclus|compres)/i.test(value)) return "INCLUDED";
  if (/non\s+applicabile|fuori\s+campo/i.test(value)) return "NOT_APPLICABLE";
  return null;
}

function fixedMonthlyEquivalent(field: CteReviewField | undefined): number | null {
  const raw = field?.sourceTextComplete ?? field?.sourceText ?? "";
  const match = raw.match(/([-+]?\d[\d.\s]*(?:,\d+)?)\s*(?:€|EUR|euro)\s*\/\s*(?:mese|month|mensil)/i);
  return match ? numeric(match[1]) : null;
}

function canonicalEligibilityScope(field: CteReviewField | undefined): {
  readonly allowedCustomerTypes?: readonly ("CONSUMER" | "BUSINESS" | "BOTH")[];
  readonly allowedSupplyUses?: readonly ("DOMESTIC" | "OTHER_USE" | "PUBLIC_LIGHTING" | "EV_CHARGING" | "OTHER")[];
  readonly allowedLegalForms?: readonly ("NATURAL_PERSON" | "LEGAL_PERSON" | "PROFESSIONAL" | "ENTERPRISE" | "PUBLIC_BODY" | "OTHER")[];
  readonly allowedIdentifierTypes?: readonly ("TAX_CODE" | "VAT" | "OTHER")[];
} {
  const evidence = `${sourceComplete(field)} ${asString(field) ?? ""}`.normalize("NFKC").toLocaleLowerCase("it-IT");
  if (!evidence.trim()) return {};
  const consumer = /persona\s+fisica|codice\s+fiscale|consumer|cliente\s+non\s+business|altri\s+usi\s+con\s+(?:cf|codice\s+fiscale)|persone\s+fisiche/.test(evidence);
  const business = /business|partita\s+iva|p\.?\s*iva|impresa|azienda|professionista|persona\s+giuridica/.test(evidence);
  const allowedCustomerTypes = consumer && business ? ["BOTH" as const] : consumer ? ["CONSUMER" as const] : business ? ["BUSINESS" as const] : undefined;
  const allowedSupplyUses = /altri\s+usi|altro\s+uso/.test(evidence) ? ["OTHER_USE" as const] : /domestic/.test(evidence) ? ["DOMESTIC" as const] : undefined;
  const allowedLegalForms = [
    ...(consumer && /persona\s+fisica/.test(evidence) ? ["NATURAL_PERSON" as const] : []),
    ...(business && /persona\s+giuridica|societ[aà]/.test(evidence) ? ["LEGAL_PERSON" as const] : []),
    ...(business && /professionista/.test(evidence) ? ["PROFESSIONAL" as const] : []),
    ...(business && /impresa|azienda/.test(evidence) ? ["ENTERPRISE" as const] : []),
  ];
  const allowedIdentifierTypes = [
    ...(consumer && /codice\s+fiscale|\bcf\b/.test(evidence) ? ["TAX_CODE" as const] : []),
    ...(business && /partita\s+iva|p\.?\s*iva/.test(evidence) ? ["VAT" as const] : []),
  ];
  return {
    ...(allowedCustomerTypes ? { allowedCustomerTypes } : {}),
    ...(allowedSupplyUses ? { allowedSupplyUses } : {}),
    ...(allowedLegalForms.length ? { allowedLegalForms } : {}),
    ...(allowedIdentifierTypes.length ? { allowedIdentifierTypes } : {}),
  };
}

function feeComponent(field: CteReviewField | undefined, feeId: string, vector: CteIngestionRecord["vector"], tax: "INCLUDED" | "EXCLUDED" | "NOT_APPLICABLE", fallback: "EUR_PER_CONTRACT" | "EUR_PER_KWH" | "EUR_PER_SMC", label?: string, lossTreatment?: CteLossTreatment): CteContract["commercialTerms"]["fixedFees"][number] | null {
  const amount = asNumber(field);
  if (amount === null) return null;
  const unit = feeUnit(field?.unit, vector, fallback);
  if (!unit) return null;
  if (unit === "EUR_PER_POD") {
    const raw = field?.sourceTextComplete ?? field?.sourceText ?? "";
    if (field?.periodicity !== "anno" || !/\/\s*pod\s*\/??\s*(?:anno|year|annual)/i.test(raw) || /\/\s*pod\s*\/??\s*(?:mese|month|mensil)/i.test(raw)) return null;
    const monthlyEquivalent = fixedMonthlyEquivalent(field);
    if (monthlyEquivalent !== null && Math.abs(monthlyEquivalent - amount / 12) > 0.000001) return null;
    return { feeId, label: label ?? field?.label ?? feeId, amount, currency: "EUR", unit, period: "YEAR", monthlyEquivalent: amount / 12, taxTreatment: tax, ...(lossTreatment === undefined ? {} : { lossTreatment }) };
  }
  // Tony (18/12/2026, GAS FAMILY 26 «168 €/PdR/anno, fatturato in quote mensili pari a 14 €/mese»): a gas fee read per year
  // with its monthly twelfth is a yearly fee, never 168 €/month. Gas only.
  const yearly = vector === "GAS" && unit === "EUR_PER_MONTH" && field?.periodicity === "anno" && statedPerYear(amount, { approvedSnapshot: { reviewFields: [field] } });
  return { feeId, label: label ?? field?.label ?? feeId, amount, currency: "EUR", unit: yearly ? "EUR_PER_YEAR" : unit, taxTreatment: tax, ...(lossTreatment === undefined ? {} : { lossTreatment }) };
}

// A fee field can declare several lines ("PCV 15 €/mese; spesa aggiuntiva FLEX 36 €/anno"): each line with an amount and a period is its own fee.
export function feeSegments(raw: string): readonly { readonly text: string; readonly amount: number; readonly unit: "EUR_PER_MONTH" | "EUR_PER_YEAR" | "EUR_PER_POD_YEAR" }[] {
  return raw.split(/;|\n|\u2022/).flatMap((segment) => {
    const match = segment.match(/([-+]?\d[\d.]*(?:,\d+)?)\s*(?:\u20AC|eur(?:o)?\b)|(?:\u20AC|eur(?:o)?)\s*([-+]?\d[\d.]*(?:,\d+)?)/i);
    const amount = match ? numeric(match[1] ?? match[2]) : null;
    if (amount === null || amount <= 0) return [];
    const unit = /\/\s*pod\s*\/?\s*(?:anno|year)/i.test(segment) ? "EUR_PER_POD_YEAR" as const : /\/\s*(?:mese|month)|mensil|al mese/i.test(segment) ? "EUR_PER_MONTH" as const : /\/\s*(?:anno|year)\b|\bannu[oaie]\b|all'anno|per anno/i.test(segment) ? "EUR_PER_YEAR" as const : null;
    return unit ? [{ text: segment.trim(), amount, unit }] : [];
  });
}
export function extraFixedFees(primary: CteContract["commercialTerms"]["fixedFees"][number] | null, fields: ReadonlyMap<string, CteReviewField>, offerName: string, feeIdBase: string, tax: "INCLUDED" | "EXCLUDED" | "NOT_APPLICABLE"): CteContract["commercialTerms"]["fixedFees"] {
  const fixedField = fields.get("commercialTerms.fixedFees");
  const fixedRaw = [fixedField?.description, sourceComplete(fixedField), asString(fixedField)].find((value) => typeof value === "string" && value.trim()) ?? "";
  // Paid options the offer is named after (e.g. "Flex" in "Be Relax FLEX") are part of its price, not optional extras.
  const offerWords = new Set(offerName.toLocaleLowerCase("it-IT").split(/[^a-zà-ù0-9]+/).filter((word) => word.length >= 4));
  const servicesField = fields.get("commercialTerms.additionalServices");
  const servicesRaw = [sourceComplete(servicesField), asString(servicesField)].find((value) => typeof value === "string" && value.trim()) ?? "";
  const services = feeSegments(servicesRaw).filter((segment) => segment.text.toLocaleLowerCase("it-IT").split(/[^a-zà-ù0-9]+/).some((word) => offerWords.has(word)));
  const fixedLines = feeSegments(fixedRaw);
  let primarySkipped = false;
  // Tony (31/10, Be Smile 11.25 ESVFL04 in the CCC format: "adesso sarà questo"): the scheda sintetica repeats the offer as
  // indicators ("Costo fisso anno 181,11 €/anno" = the 15 €/mese plus the one-off, "PUN*(1+λ) + 0,05612") and lists
  // charges that are not part of the supply (voltura/subentro paperwork, security deposits): none is a fee of its own.
  const notAFee = /costo\s+fisso\s+anno|costo\s+per\s+(?:consumi|potenza)|spesa\s+annua\s+stimata|deposit[oi]\s+cauzional|voltur|subentr|costo\s+pratica|interessi\s+di\s+mora|sollecit/i;
  const extra = [...fixedLines, ...services].filter((segment) => !notAFee.test(segment.text)).filter((segment) => {
    const samePrimary = primary !== null && !primarySkipped && Math.abs(segment.amount - primary.amount) < 0.000001 && (segment.unit === "EUR_PER_POD_YEAR" ? primary.unit === "EUR_PER_POD" : segment.unit === primary.unit);
    if (samePrimary) primarySkipped = true;
    return !samePrimary;
  });
  // "156 €/POD/anno; 13 €/mese" states one cost twice (yearly and its monthly instalment): the instalment is not a second fee.
  const monthlyOf = (amount: number, unit: string) => unit === "EUR_PER_MONTH" ? amount : amount / 12;
  const counted: number[] = primary && (primary.unit === "EUR_PER_MONTH" || primary.unit === "EUR_PER_YEAR" || primary.unit === "EUR_PER_POD") ? [monthlyOf(primary.amount, primary.unit)] : [];
  const distinct = extra.filter((segment) => {
    const monthly = monthlyOf(segment.amount, segment.unit);
    if (counted.some((value) => Math.abs(value - monthly) < 0.005)) return false;
    counted.push(monthly);
    return true;
  });
  const seen = new Set<string>();
  return distinct.flatMap((segment, index): CteContract["commercialTerms"]["fixedFees"][number][] => {
    const key = `${segment.unit}:${segment.amount}:${segment.text.toLocaleLowerCase("it-IT")}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const label = segment.text.replace(/\s+/g, " ").slice(0, 120);
    const feeId = `${feeIdBase}-extra-${index + 1}`;
    return segment.unit === "EUR_PER_POD_YEAR"
      ? [{ feeId, label, amount: segment.amount, currency: "EUR" as const, unit: "EUR_PER_POD" as const, period: "YEAR" as const, monthlyEquivalent: segment.amount / 12, taxTreatment: tax }]
      : [{ feeId, label, amount: segment.amount, currency: "EUR" as const, unit: segment.unit, taxTreatment: tax }];
  });
}

function passThroughComponents(field: CteExtractionField | CteReviewField | undefined): readonly CtePassThroughComponent[] | null {
  if (!field || field.status === "NOT_FOUND" || field.status === "UNCERTAIN") return null;
  const value = "normalizedValue" in field ? field.normalizedValue : field.value;
  return Array.isArray(value) ? value as readonly CtePassThroughComponent[] : null;
}

function sourceComplete(field: CteExtractionField | CteReviewField | undefined): string {
  if (!field) return "";
  if ("sourceTextComplete" in field && typeof field.sourceTextComplete === "string") return field.sourceTextComplete;
  return typeof field.sourceText === "string" ? field.sourceText : "";
}

function commercialCustomerScopes(field: CteReviewField | undefined): readonly ("DOMESTIC_BT" | "DOMESTIC_RESIDENT_BT" | "DOMESTIC_NON_RESIDENT_BT" | "NON_DOMESTIC_BT" | "NON_DOMESTIC_OTHER_USE" | "NON_DOMESTIC_BT_BTA6" | "ALL_ELECTRICITY" | "DOMESTIC_GAS" | "NON_DOMESTIC_GAS" | "ALL_GAS")[] | null {
  const value = asString(field);
  if (!value) return null;
  if (/non\s+domestic/i.test(value) && /altri\s+usi\s+business/i.test(value)) return ["NON_DOMESTIC_OTHER_USE"];
  return null;
}

function annualConsumptionRule(field: CteReviewField | undefined, vector: CteIngestionRecord["vector"]): { readonly operator: ">"; readonly value: number; readonly unit: "KWH_PER_YEAR" | "SMC_PER_YEAR"; readonly sourceEvidence: string } | null {
  const evidence = `${sourceComplete(field)} ${typeof field?.normalizedValue === "string" ? field.normalizedValue : ""}`.trim();
  const match = evidence.match(/(?:superiore|maggiore)\s+a\s+([\d.]+)|>\s*([\d.]+)/i);
  const rawValue = match?.[1] ?? match?.[2] ?? "";
  const value = rawValue && !rawValue.includes(",") && /^\d{1,3}(?:\.\d{3})+$/.test(rawValue) ? Number(rawValue.replace(/\./g, "")) : numeric(rawValue);
  if (value === null) return null;
  if (vector === "EE" && !/kwh\s*\/(?:anno|a)|kwh\s+annui/i.test(evidence)) return null;
  if (vector === "GAS" && !/smc\s*\/(?:anno|a)|smc\s+annui/i.test(evidence)) return null;
  return { operator: ">", value, unit: vector === "EE" ? "KWH_PER_YEAR" : "SMC_PER_YEAR", sourceEvidence: evidence };
}

function feeAmountFromText(value: string, expression: RegExp): number | null {
  const match = value.match(expression);
  return match?.[1] ? numeric(match[1]) : null;
}

function officialReference(authority: "ARERA" | "TERNA" | "ARERA_TERNA", document: string, sourceEvidence: string, extra: { readonly table?: string; readonly column?: string; readonly article?: string } = {}): { readonly authority: "ARERA" | "TERNA" | "ARERA_TERNA"; readonly document: string; readonly sourceEvidence: string; readonly table?: string; readonly column?: string; readonly article?: string } {
  return { authority, document, sourceEvidence, ...extra };
}

function punRule(pricingReference: CteReviewField | undefined, pricingMode: CteReviewField | undefined, validityStart: string, validityEnd: string): CtePunResolutionRule | null {
  const evidence = `${sourceComplete(pricingMode)} ${sourceComplete(pricingReference)} ${asString(pricingReference) ?? ""}`.trim();
  if (!/\bPUN\b/i.test(evidence) || !/media\s+aritmetica/i.test(evidence) || !/\bF1\b[\s\S]*\bF2\b[\s\S]*\bF3\b/i.test(evidence)) return null;
  return { index: "PUN", resolution: "MONTHLY_ARITHMETIC_MEAN", periodBasis: "CALENDAR_MONTH", timeBands: ["F1", "F2", "F3"], application: "PER_TIME_BAND", spreadApplication: "ADD_TO_INDEXED_UNIT_PRICE", effectiveFrom: validityStart, effectiveTo: validityEnd, sourceEvidence: evidence };
}

function capacitySchedule(source: string, validityStart: string, validityEnd: string): readonly CteCapacityMarketScheduleEntry[] {
  const entries: CteCapacityMarketScheduleEntry[] = [];
  const add = (value: number | null, timeClass: CteCapacityMarketScheduleEntry["timeClass"], voltageScope: CteCapacityMarketScheduleEntry["voltageScope"], lossTreatment: CteCapacityMarketScheduleEntry["lossTreatment"], evidence: string) => {
    if (value === null) return;
    entries.push({ voltageScope, timeClass, value, unit: "EUR_PER_KWH", mode: "OFFICIAL_PASS_THROUGH", effectiveFrom: validityStart, effectiveTo: validityEnd, lossTreatment, officialReference: officialReference("ARERA", "TIV", evidence, { article: "comma 34.8 bis" }), sourceEvidence: evidence });
  };
  const bt = source.match(/corrispettivo\s+mercato\s+capacit[\s\S]{0,220}?pari\s+a\s+([\d.,]+)\s+(?:Eur|EUR|€)\s*\/\s*kWh\s+in\s+bassa\s+tensione/i);
  const peak = source.match(/pari\s+a\s+([\d.,]+)\s+(?:Eur|EUR|€)\s*\/\s*kWh\s+nelle\s+ore\s+di\s+picco/i);
  const mt = source.match(/pari\s+a\s+([\d.,]+)\s+(?:Eur|EUR|€)\s*\/\s*kWh\s+per\s+i\s+clienti\s+in\s+media\s+tensione/i);
  const free = source.match(/Capacity\s+Market\s+libero\s+pari\s+a\s+([\d.,]+)\s+(?:Eur|EUR|€)\s*\/\s*kWh/i);
  add(bt?.[1] ? numeric(bt[1]) : null, "ALL", "LV", "NOT_DECLARED", bt?.[0] ?? "");
  add(peak?.[1] ? numeric(peak[1]) : null, "PEAK", undefined, "NOT_DECLARED", peak?.[0] ?? "");
  add(mt?.[1] ? numeric(mt[1]) : null, "ALL", "MV", "NOT_DECLARED", mt?.[0] ?? "");
  if (free?.[1]) {
    const value = numeric(free[1]);
    if (value !== null) entries.push({ timeClass: "CAPACITY_MARKET_LIBERO", value, unit: "EUR_PER_KWH", mode: "FIXED_VALUE", effectiveFrom: validityStart, effectiveTo: validityEnd, lossTreatment: "GROSS_OF_LOSSES", sourceEvidence: free[0] });
  }
  return entries;
}

function dispatchingReference(source: string, validityStart: string, validityEnd: string): CteDispatchingReference | null {
  // "Art. 24 del TIS", "art. 24 TIS", "articolo 24 del TIS" (BPower Be Smart writes "di cui all'Art. 24 del TIS").
  if (!/dispacciamento/i.test(source) || !/Art(?:icolo|\.)?\s*24\s+(?:del(?:l[a'’]\s*)?\s*)?TIS/i.test(source)) return null;
  const snapshotValue = feeAmountFromText(source, /dispacciamento[\s\S]{0,500}?pari\s+a\s+([\d.,]+)\s+(?:Eur|EUR|€)\s*\/\s*kWh/i);
  return { mode: "OFFICIAL_PASS_THROUGH", reference: officialReference("ARERA_TERNA", "TIS", source, { article: "Art. 24" }), formula: "Corrispettivo Art. 24 TIS risolto dal riferimento ufficiale applicabile al periodo, con fattore perdite Tabella 4 colonna A TIS", lossTreatment: "OFFICIAL_REFERENCE", ...(snapshotValue === null ? {} : { snapshotValue, snapshotUnit: "EUR_PER_KWH" as const }), effectiveFrom: validityStart, effectiveTo: validityEnd, sourceEvidence: source };
}

/** Tony (28/10, BPower BE Family Casa Protetta): "uno spread in €/kWh ... riportato in tabella al lordo delle perdite di rete".
 *  A spread stated gross of losses already contains them: the losses are applied to the index alone. */
function spreadGrossOfLosses(fields: readonly { readonly value?: unknown; readonly sourceText?: unknown }[]): boolean {
  return fields.some((field) => [field.sourceText, field.value].some((text) => typeof text === "string" && /spread[^.]{0,160}?al\s+lordo\s+delle\s+perdite/i.test(text)));
}

function lossReference(source: string): CteLossReference | null {
  // "Tabella 4 colonna A TIS" or "Tabella 4, colonna A allegata al TIS".
  if (!/Tabella\s+4\s*,?\s+colonna\s+A\b[\s\S]{0,40}?\bTIS\b/i.test(source)) return null;
  // Tony (29/10, "solo se la CTE lo dice"): imbalance or commercialization take the losses only when the CTE writes so.
  const withLosses = (name: string) => new RegExp(`${name}[^.]{0,200}?(?:perdite|maggiorat)|(?:perdite|maggiorat)[^.]{0,120}?${name}`, "i").test(source);
  const targets: ("DISPATCHING" | "IMBALANCE" | "COMMERCIALIZATION_FEE")[] = ["DISPATCHING", ...(withLosses("sbilanciament") ? ["IMBALANCE" as const] : []), ...(withLosses("commercializzazion") ? ["COMMERCIALIZATION_FEE" as const] : [])];
  return { lossMode: "OFFICIAL_REFERENCE", reference: officialReference("ARERA_TERNA", "TIS", source, { table: "Tabella 4", column: "A" }), applicationTargets: targets, sourceEvidence: source };
}

function authoritativeFailure(errorCode: string, validationPaths: readonly string[]): CteAuthoritativeBuildResult {
  return { contract: null, errorCode, validationPaths };
}

export function tryBuildAuthoritativeCteContract(record: Pick<CteIngestionRecord, "ingestionId" | "documentId" | "fields" | "vector" | "documentType"> & { readonly tenantId: string }): CteAuthoritativeBuildResult {
  if (record.documentType !== "CTE" || (record.vector !== "EE" && record.vector !== "GAS")) return authoritativeFailure("CTE_AUTHORITATIVE_CLASSIFICATION_INVALID", ["documentType", "vector"]);
  const review = normalizeCteReview(record);
  if (review.approvalGate.blockers.length) {
    const paths = review.approvalGate.blockers.map((blocker) => blocker.fieldKey).filter((path): path is string => typeof path === "string");
    const uncertain = review.approvalGate.blockers.some((blocker) => blocker.code === "REQUIRED_FIELD_UNCERTAIN");
    return authoritativeFailure(uncertain ? "CTE_AUTHORITATIVE_FIELD_UNCERTAIN" : "CTE_AUTHORITATIVE_FIELD_MISSING", paths);
  }
  const fields = reviewFieldMap(review);
  const supplierName = asString(fields.get("supplier.name"));
  // The supplier VAT number is optional: the tenant buying the app owns the offers, so the supplier name identifies them.
  const supplierId = asString(fields.get("supplier.supplierId")) ?? (supplierName ? `supplier-${supplierName.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80)}` : null);
  const offerName = asString(fields.get("offer.name"));
  const offerCode = asString(fields.get("offer.code"));
  const validity = asString(fields.get("validity.period"));
  const validityDates = validity ? dates(validity).map(isoDate).filter((value): value is string => value !== null) : [];
  // Tony (31/10): "il trattamento fiscale può variare in base al cliente e non deve essere specificato nella cte, si desume
  // dal tipo di cliente". CTE prices are taken without taxes; IVA and excise are applied by the customer's type.
  const tax = taxTreatment(fields.get("taxTreatment")) ?? "EXCLUDED";
  const customer = customerTypes(fields.get("eligibility.customerTypes"));
  const customerScopes = commercialCustomerScopes(fields.get("eligibility.customerTypes"));
  const canonicalScope = canonicalEligibilityScope(fields.get("eligibility.customerTypes"));
  const annualRule = annualConsumptionRule(fields.get("eligibility.consumptionRange") ?? fields.get("eligibility.customerTypes"), record.vector);
  const voltage = record.vector === "EE" ? voltageLevels(fields.get("eligibility.voltageLevels")) : [];
  const mode = asString(fields.get("pricing.mode"));
  const reference = asString(fields.get("pricing.reference"));
  const spread = asNumber(fields.get("pricing.spread.amount"));
  const fixedPrice = asNumber(fields.get("pricing.fixedPrice.amount"));
  const expectedUnit = record.vector === "EE" ? "EUR_PER_KWH" : "EUR_PER_SMC";
  const fixedPricing = mode === "Fissa" || mode === "FIXED";
  const passThroughField = fields.get("commercialTerms.passThroughComponents");
  const typedPassThroughComponents = passThroughComponents(passThroughField);
  const requiredPaths: string[] = [];
  if (!supplierName) requiredPaths.push("supplier.name");
  if (!offerName) requiredPaths.push("offer.name");
  if (!offerCode) requiredPaths.push("offer.code");
  if (validityDates.length < 2) requiredPaths.push("validity.periodStart", "validity.periodEnd");
  if (!customer) requiredPaths.push("eligibility.customerTypes");
  if (record.vector === "EE" && !voltage?.length) requiredPaths.push("eligibility.voltageLevels");
  if (mode !== "Indicizzata" && mode !== "INDEXED" && mode !== "Fissa" && mode !== "FIXED") requiredPaths.push("pricing.mode");
  if (fixedPricing) {
    if (fixedPrice === null) requiredPaths.push("pricing.fixedPrice.amount");
  } else {
    if (!reference || reference !== expectedIndex(record.vector)) requiredPaths.push("pricing.reference");
    if (spread === null) requiredPaths.push("pricing.spread.amount");
  }
  if (requiredPaths.length) return authoritativeFailure("CTE_AUTHORITATIVE_FIELD_MISSING", requiredPaths);
  if (!tax || !customer || !voltage || !supplierName || !supplierId || !offerName || !offerCode || validityDates.length < 2 || (!fixedPricing && spread === null) || (fixedPricing && fixedPrice === null)) return authoritativeFailure("CTE_AUTHORITATIVE_MAPPING_INVALID", ["contract"]);
  const fixed = feeComponent(fields.get("commercialTerms.fixedFees"), `${record.ingestionId}-fixed`, record.vector, tax, "EUR_PER_CONTRACT");
  const variable = feeComponent(fields.get("commercialTerms.variableFees"), `${record.ingestionId}-variable`, record.vector, tax, expectedUnit, undefined, "NET_OF_LOSSES");
  const imbalance = feeComponent(fields.get("commercialTerms.imbalance"), `${record.ingestionId}-imbalance`, record.vector, tax, expectedUnit, undefined, "NET_OF_LOSSES");
  const oneOff = feeComponent(fields.get("commercialTerms.oneOffFees"), `${record.ingestionId}-one-off`, record.vector, tax, "EUR_PER_CONTRACT", fields.get("commercialTerms.oneOffFees")?.description);
  const economicDuration = asSemantic<CteEconomicDuration>(fields.get("commercialTerms.economicDuration"));
  const lossSemantics = asSemantic<CteLossSemantics>(fields.get("commercialTerms.lossSemantics"));
  const exitFee = asSemantic<CteExitFee>(fields.get("commercialTerms.exitFee"));
  // Tony (1/11, Be Family Casa Protetta vs Fast): "perche la be family fast costa più della casa protetta, pur avendo una pcv
  // più bassa?". Both CTEs charge "una tantum gestione APP e servizi … prima bolletta di €1,50", but Casa Protetta also has a
  // 69 € early-exit penalty and the one-off was dropped with it, so only Fast paid it. The exit penalty is never priced and
  // the stored contract holds either one (CTE_EXIT_FEE_DUPLICATE), so a one-off of another amount wins: it is money the first
  // bill charges. The same amount read twice is still the exit penalty.
  const keptOneOff = oneOff && !(exitFee && Math.abs(oneOff.amount - exitFee.amount) < 0.005) ? oneOff : null;
  const discountsField = fields.get("commercialTerms.commercialDiscounts");
  // "Sconti: nessuno" means there is no discount, not an amount to map.
  const noDiscount = typeof discountsField?.normalizedValue === "string" && /^\s*(?:nessun[oa]?|assent[ei]|non\s+previst[ie]|non\s+presenti|none|n\/a|-|—)\s*\.?\s*$/i.test(discountsField.normalizedValue);
  const discounts = discountsField && !noDiscount && discountsField.status !== "NOT_FOUND" && discountsField.normalizedValue !== null
    ? feeComponent(discountsField, `${record.ingestionId}-discount`, record.vector, tax, expectedUnit)
    : null;
  // Name the exact component that cannot be mapped, so the operator knows what to fix with Modifica.
  // A component the reader did not return at all (undefined) is simply absent, not unmappable.
  const unmapped = [
    fields.get("commercialTerms.fixedFees")?.normalizedValue != null && !fixed ? "commercialTerms.fixedFees" : null,
    fields.get("commercialTerms.variableFees")?.normalizedValue != null && !variable ? "commercialTerms.variableFees" : null,
    fields.get("commercialTerms.imbalance")?.normalizedValue != null && !imbalance ? "commercialTerms.imbalance" : null,
    fields.get("commercialTerms.oneOffFees")?.normalizedValue != null && !oneOff ? "commercialTerms.oneOffFees" : null,
    // A discount described only in words (for example "Porta un amico", conditional on a referral) stays visible
    // in the review but is not applied to calculations, so it never blocks approval.
    fields.get("commercialTerms.economicDuration")?.normalizedValue != null && !economicDuration ? "commercialTerms.economicDuration" : null,
    fields.get("commercialTerms.lossSemantics")?.normalizedValue != null && !lossSemantics ? "commercialTerms.lossSemantics" : null,
    fields.get("commercialTerms.exitFee")?.normalizedValue != null && !exitFee ? "commercialTerms.exitFee" : null,
  ].filter((path): path is string => path !== null);
  if (unmapped.length) return authoritativeFailure("CTE_AUTHORITATIVE_MAPPING_INVALID", unmapped);
  const pricing = !fixedPricing
    ? { mode: "INDEXED" as const, reference: expectedIndex(record.vector) as "PUN" | "PSV", spread: { amount: spread as number, currency: "EUR" as const, unit: expectedUnit, taxTreatment: tax, ...(spreadGrossOfLosses(record.fields) ? { lossTreatment: "GROSS_OF_LOSSES" as const } : {}) } }
    : fixedPricing
      ? { mode: "FIXED" as const, reference: "NONE" as const, fixedPrice: { amount: fixedPrice as number, currency: "EUR" as const, unit: expectedUnit, taxTreatment: tax }, spread: { status: "NOT_DECLARED" as const, reason: "NOT_APPLICABLE" as const } }
      : null;
  if (!pricing) return authoritativeFailure("CTE_AUTHORITATIVE_PRICING_UNSUPPORTED", ["pricing.mode", "pricing.fixedPrice.amount"]);
  const expiryRaw = record.fields.find((field) => field.path === "expiry.date");
  const expiryDate = expiryRaw && expiryRaw.status !== "NOT_FOUND" && expiryRaw.value !== null
    ? isoDate(date(expiryRaw.value) ?? (typeof expiryRaw.sourceText === "string" ? date(expiryRaw.sourceText) : null) ?? "")
    : null;
  if (expiryRaw && expiryRaw.status !== "NOT_FOUND" && expiryRaw.value !== null && !expiryDate) return authoritativeFailure("CTE_AUTHORITATIVE_MAPPING_INVALID", ["expiry.date"]);
  // The AI may quote dispatching, capacity and losses under any field (or cut the pass-through quote short): every
  // field's evidence is read, so a monthly CTE that words or splits these paragraphs differently is still understood.
  const passThroughSource = [sourceComplete(passThroughField), ...[...fields.entries()].filter(([path]) => path !== "commercialTerms.passThroughComponents").map(([, field]) => sourceComplete(field))].filter(Boolean).join(" \n ");
  const punResolutionRule = record.vector === "EE" ? punRule(fields.get("pricing.reference"), fields.get("pricing.mode"), validityDates[0], validityDates[1]) : null;
  const capacityMarketSchedule = record.vector === "EE" ? capacitySchedule(passThroughSource, validityDates[0], validityDates[1]) : [];
  const dispatching = record.vector === "EE" ? dispatchingReference(passThroughSource, validityDates[0], validityDates[1]) : null;
  const lossEvidence = `${passThroughSource} ${lossSemantics?.rawText ?? ""} ${lossSemantics?.provenance ?? ""}`.trim();
  const losses = record.vector === "EE" ? lossReference(lossEvidence) : null;
  const structuredCustomerScope = record.vector === "EE" ? customerScopes : null;
  const structuredCapacitySchedule = capacityMarketSchedule.length ? capacityMarketSchedule : undefined;
  const contract = {
    schemaVersion: 1 as const,
    recordId: record.ingestionId,
    version: "1",
    parentVersionId: null,
    tenantId: record.tenantId,
    approval: { status: "NEEDS_REVIEW" as const, reason: "READY_FOR_APPROVAL" },
    recordType: "CTE" as const,
    cteId: record.documentId,
    vector: record.vector,
    supplier: { supplierId, name: supplierName },
    offer: { offerId: offerCode, name: offerName, code: offerCode },
    validity: { periodStart: validityDates[0], periodEnd: validityDates[1] },
    expiry: expiryDate ? { status: "EXPIRES_ON" as const, date: expiryDate } : { status: "NO_EXPIRY_DECLARED" as const, reason: "NOT_PROVIDED" as const },
    currency: "EUR" as const,
    taxTreatment: tax,
    eligibility: record.vector === "EE" ? { customerTypes: customer, ...(structuredCustomerScope ? { customerScopes: structuredCustomerScope } : {}), ...canonicalScope, ...(annualRule ? { annualConsumptionRule: annualRule } : {}), voltageLevels: voltage } : { customerTypes: customer, ...canonicalScope, ...(annualRule ? { annualConsumptionRule: annualRule } : {}) },
    pricing,
    commercialTerms: { fixedFees: [...(fixed ? [fixed] : []), ...extraFixedFees(fixed, fields, offerName, `${record.ingestionId}-fixed`, tax)], variableFees: variable ? [variable] : [], imbalance: imbalance ? { status: "DECLARED" as const, component: imbalance } : { status: "NOT_DECLARED" as const, reason: "NOT_PROVIDED" as const }, oneOffFees: keptOneOff ? [keptOneOff] : [], commercialDiscounts: discounts ? [discounts] : [], ...(typedPassThroughComponents === null ? {} : { passThroughComponents: typedPassThroughComponents }), ...(economicDuration ? { economicDuration } : {}), ...(lossSemantics ? { lossSemantics } : {}), ...(exitFee && !keptOneOff ? { exitFee } : {}), ...(punResolutionRule ? { punRule: punResolutionRule } : {}), ...(structuredCapacitySchedule ? { capacityMarketSchedule: structuredCapacitySchedule } : {}), ...(dispatching ? { dispatchingReference: dispatching } : {}), ...(losses ? { lossReference: losses } : {}) },
  } as CteContract;
  try { validateCteContract(contract); } catch (error) { const code = (error as { code?: unknown })?.code; return authoritativeFailure("CTE_AUTHORITATIVE_SCHEMA_INVALID", [typeof code === "string" ? code : "contract"]); }
  return { contract, errorCode: null, validationPaths: [] };
}

export function buildAuthoritativeCteContract(record: Pick<CteIngestionRecord, "ingestionId" | "documentId" | "fields" | "vector" | "documentType"> & { readonly tenantId: string }): CteContract {
  const result = tryBuildAuthoritativeCteContract(record);
  if (!result.contract) throw new Error(result.errorCode ?? "CTE_AUTHORITATIVE_SCHEMA_INVALID");
  return result.contract;
}
function normalizeExclusion(value: string): string {
  const clean = value.trim().replace(/[.]+$/, "").replace(/\s+/g, " ").toLowerCase();
  if (/^pubblica\s+illuminazione$/.test(clean)) return "Pubblica illuminazione";
  if (/^pubblica\s+amministrazione$/.test(clean)) return "Pubblica Amministrazione";
  if (/^enti\s+pubblici$/.test(clean)) return "Enti pubblici";
  return clean ? clean[0].toUpperCase() + clean.slice(1) : clean;
}
function money(field: CteExtractionField | undefined, vector: CteIngestionRecord["vector"], defaultUnit: string): CteReviewField {
  const whole = text(field);
  const stated = numeric(field?.value) ?? numeric(field?.sourceText);
  // Unit and period belong to the line that states the amount: in "Quota fissa 15 €/mese • Commercializzazione 0,003 €/kWh • Opzione Flex 36 €/anno"
  // the 15 is €/mese, not €/kWh and not yearly (Be Smile FLEX 25, Tony 26/10).
  const lines = String(typeof field?.value === "string" ? field.value : field?.sourceText ?? "").split(/;|\n|\u2022/).map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => /\d/.test(line));
  const head = lines.length > 1 && /\/\s*(?:mwh|kwh|smc|pod|mese|month|anno|year)|mensil|annu[oaie]|all'anno|per anno|al mese/i.test(lines[0]) ? lines[0] : whole;
  const raw = head;
  // Bring €/MWh and c€/kWh (or c€/Smc) to the €/kWh and €/Smc used everywhere else.
  const perMwh = /\/\s*mwh/i.test(raw);
  const cents = /c\s*€|cent(?:esimi)?\s+di\s+euro|\bcent\b/i.test(raw) && /kwh|smc/i.test(raw);
  const value = stated === null ? null : perMwh ? Number((stated / 1000).toPrecision(12)) : cents ? Number((stated / 100).toPrecision(12)) : stated;
  const unit = perMwh ? "\u20AC/kWh" : /\/\s*pod/i.test(raw) ? "\u20AC/POD" : /\/\s*(?:kwh|kWh)/.test(raw) ? "\u20AC/kWh" : /\/\s*(?:smc|Smc)/.test(raw) ? "\u20AC/Smc" : /\/\s*(?:mese|month|mensil)/i.test(raw) ? "\u20AC/mese" : /\/\s*(?:anno|year)\b|\bannu[oaie]\b|all'anno|per anno/i.test(raw) ? "\u20AC/anno" : defaultUnit;
  const periodicity = /annuo|anno/i.test(raw) ? "anno" : /mese|mensil/i.test(raw) ? "mese" : undefined;
  const conditions = [...whole.matchAll(/(?:al netto|incluse?|escluse?|secondo)[^.;]*/gi)].map((match) => match[0].trim()).filter(Boolean);
  return base(field?.path ?? "", value, field, { unit, periodicity, conditions: conditions.length ? conditions : undefined });
}
function customerFields(field: CteExtractionField | undefined): readonly CteReviewField[] {
  const raw = text(field);
  const result: CteReviewField[] = [];
  let customer = concise(raw);
  if (/^\s*(?:NON_?DOMESTIC|NON_?RESIDENTIAL|BUSINESS)\s*$/i.test(raw)) customer = "Non domestico";
  else if (/^\s*(?:DOMESTIC|RESIDENTIAL)\s*$/i.test(raw)) customer = "Domestico";
  else if (/non\s+domestic[oi]/i.test(raw) && /altri\s+usi/i.test(raw)) customer = /business/i.test(raw) ? "Non domestico \u2013 Altri usi Business" : "Non domestico \u2013 Altri usi";
  // Keep thousands separators: "Clienti non domestici (>50.000 kWh/anno)" must not stop at "50".
  else if (customer) customer = customer.split(/;|,(?!\d)|\.(?!\d)/, 1)[0].trim();
  result.push(base("eligibility.customerTypes", customer, field));
  const range = raw.match(/(?:oltre|tra|da)\s+([\d.,]+)\s*(?:kwh(?:\/anno)?\s*)?(?:e|-)\s*fino\s+a\s+([\d.,]+)\s*kwh(?:\/anno)?/i) ?? raw.match(/([\d.,]+)\s*kwh[^.]*?fino\s+a\s+([\d.,]+)\s*kwh/i);
  if (range) result.push(base("eligibility.consumptionRange", `Oltre ${range[1]} e fino a ${range[2]} kWh/anno`, field));
  const lowerBound = !range && (raw.match(/(?:superiore|maggiore)\s+a\s+([\d.,]+)\s*kwh(?:\/anno|\/a)?/i) ?? raw.match(/>\s*([\d.,]+)\s*kwh/i));
  if (lowerBound) result.push(base("eligibility.consumptionRange", `> ${lowerBound[1]} kWh/anno`, field));
  const excluded = raw.match(/esclus\w*\s*(?::|-)?\s*(.+)$/i);
  if (excluded) result.push(base("eligibility.exclusions", excluded[1].split(/[,;]|\s+(?:e|ed)\s+/i).map(normalizeExclusion).filter(Boolean), field));
  return result;
}
function voltageLabel(source: string): string | null {
  // Only levels the CTE states as eligible count: "esclusi i clienti in BT", "non in bassa tensione" do not.
  const raw = source.replace(/(?:\bnon\b|esclus\w*|eccezione|tranne|eccetto)\s+(?:\S+\s+){0,4}?(?:bassa\s+(?:o\s+media\s+|e\s+media\s+)?tensione|media\s+tensione|\b[BM]T\b)/gi, " ");
  // BTA/MTA are the ARERA classes for low/medium voltage "altri usi" and state the level as clearly as BT/MT.
  const low = /bassa\s+(?:(?:e|o|\/)\s*media\s+)?tensione|\bBT\b|\bBTA\d?\b/i.test(raw);
  const medium = /media\s+tensione|bassa\s+(?:e|o|\/)\s*media|\bMT\b|\bMTA\d?\b/i.test(raw);
  return low && medium ? "BT / MT" : low ? "BT" : medium ? "MT" : null;
}
/**
 * The voltage levels are stated in the CTE, often outside the eligibility section (e.g. "punti di
 * prelievo in bassa tensione"). When the dedicated field misses them, read them from the rest of the
 * document's evidence. Nothing is inferred: a level not written in the CTE is not reported.
 */
function voltage(field: CteExtractionField | undefined, fields: readonly CteExtractionField[], notes: readonly string[] = []): CteReviewField {
  // Domestic supplies are always low voltage (BT), even when the CTE does not say so.
  const customer = fields.find((candidate) => candidate.path === "eligibility.customerTypes");
  const customerText = customer ? text(customer) : "";
  if (/domestic|residential/i.test(customerText) && !/non[\s_-]*domestic|non[\s_-]*residential|business|altri\s+usi/i.test(customerText)) return base("eligibility.voltageLevels", "BT", customer, { status: "CONFIRMED" });
  const raw = text(field);
  const direct = voltageLabel(raw);
  if (direct) return base("eligibility.voltageLevels", direct, field);
  // Only eligibility-related evidence: fee or loss lines also mention BT/MT without defining who the offer is for.
  for (const candidate of fields) {
    if (!["offer.name", "eligibility.customerTypes", "documentType"].includes(candidate.path)) continue;
    const evidenceText = [typeof candidate.value === "string" ? candidate.value : "", candidate.sourceText ?? ""].join(" ");
    const found = voltageLabel(evidenceText);
    if (found) return base("eligibility.voltageLevels", found, candidate, { status: candidate.status === "UNCERTAIN" ? "UNCERTAIN" : "CONFIRMED" });
  }
  // Last resort: the rest of what was read from the CTE (other sections and reader notes). Only a level written
  // in the document is reported, and only when the whole text names a single consistent answer.
  const found = new Set<string>();
  let evidence: CteExtractionField | undefined;
  for (const candidate of [...fields, ...notes.map((note) => ({ path: "extractionNotes", value: note, confidence: 0, sourcePage: null, sourceText: note, status: "UNCERTAIN" as const }))]) {
    if (candidate.path === "eligibility.voltageLevels") continue;
    const label = voltageLabel([typeof candidate.value === "string" ? candidate.value : "", candidate.sourceText ?? ""].join(" "));
    if (label) { found.add(label); evidence ??= candidate; }
  }
  if (found.size === 1 && evidence) return base("eligibility.voltageLevels", [...found][0], evidence, { status: "UNCERTAIN" });
  if (found.has("BT / MT") || (found.has("BT") && found.has("MT"))) return base("eligibility.voltageLevels", "BT / MT", evidence, { status: "UNCERTAIN" });
  return base("eligibility.voltageLevels", raw ? concise(raw) : null, field);
}
// CTEs name the spread in many ways ("corrispettivo fisso d'acquisto", "parametro alfa", "PUN + 0,008 €/kWh"),
// and the reader sometimes files it under another component: look for it there before calling it missing.
const SPREAD_NAMES = String.raw`spread|corrispettivo\s+(?:fisso\s+)?(?:d['’]\s*|di\s+)acquisto|parametro\s*(?:α|alfa)|maggiorazione|margine`;
const SPREAD_AMOUNT = String.raw`(\d+(?:[.,]\d+)?)\s*(c\s*€|€|eur(?:o)?)\s*\/\s*(kwh|mwh|smc)`;
const SPREAD_PATTERNS = [new RegExp(String.raw`(?:${SPREAD_NAMES})[^€\d]{0,80}?${SPREAD_AMOUNT}`, "i"), new RegExp(String.raw`\b(?:PUN|PSV)\s*\+\s*${SPREAD_AMOUNT}`, "i")];
function spread(field: CteExtractionField | undefined, fields: readonly CteExtractionField[], vector: CteIngestionRecord["vector"]): CteReviewField {
  const unit = vector === "GAS" ? "€/Smc" : "€/kWh";
  const direct = money(field, vector, unit);
  if (direct.normalizedValue !== null) return direct;
  if (fields.some((candidate) => candidate.path === "pricing.mode" && /fiss[oa]|fixed/i.test(text(candidate)))) return direct;
  for (const candidate of fields) {
    if (candidate.path === "pricing.fixedPrice.amount") continue;
    const evidenceText = [typeof candidate.value === "string" ? candidate.value : "", candidate.sourceText ?? ""].join(" ").replace(/\s+/g, " ");
    for (const pattern of SPREAD_PATTERNS) {
      const match = pattern.exec(evidenceText);
      if (!match) continue;
      const found: CteExtractionField = { ...candidate, path: "pricing.spread.amount", value: `${match[1]} ${match[2]}/${match[3]}`, sourceText: match[0] };
      const derived = money(found, vector, unit);
      if (derived.normalizedValue !== null) return { ...derived, fieldKey: "pricing.spread.amount", label: direct.label, status: candidate.status === "UNCERTAIN" ? "UNCERTAIN" : "CONFIRMED" };
    }
  }
  return direct;
}
function tax(field: CteExtractionField | undefined): CteReviewField {
  const raw = text(field);
  // The reader sometimes answers with English codes (EXCLUDING_TAXES): show them in Italian too.
  const normalized = TAX_EXCLUDED.test(raw) || /\bnet\b/i.test(raw) ? "IVA e imposte escluse" : /(?:iva[^.;]*(?:inclus|compres)|includ\w*_?tax|tax\w*_?includ)/i.test(raw) ? "IVA inclusa" : concise(raw);
  return base("taxTreatment", normalized, field);
}
function supplierVat(field: CteExtractionField | undefined, fallback: CteExtractionField | undefined): { readonly value: string | null; readonly source: CteExtractionField | undefined } {
  const candidates = [field, fallback].filter((item): item is CteExtractionField => item !== undefined);
  for (const candidate of candidates) {
    const evidenceValues = [typeof candidate.value === "string" ? candidate.value : null, candidate.sourceText].filter((item): item is string => item !== null);
    for (const evidenceValue of evidenceValues) {
      const match = evidenceValue.match(/(?:partita\s+iva|p\.?\s*iva|p\s+iva|vat)\s*[:#-]?\s*(?:IT\s*)?((?:\d[\s.-]*){11})(?!\s*\d)/i);
      const digits = match?.[1]?.replace(/\D/g, "") ?? "";
      if (digits.length === 11) return { value: digits, source: candidate };
    }
  }
  return { value: null, source: field ?? fallback };
}
// A fee row shows one amount; when the CTE lists more (e.g. 15 €/mese plus an annual charge) keep every line visible.
function withAllLines(result: CteReviewField, field: CteExtractionField | undefined): CteReviewField {
  const raw = text(field);
  const amounts = raw.match(/\d+(?:[.,]\d+)?\s*(?:\u20AC|eur(?:o)?\b)|(?:\u20AC|eur(?:o)?)\s*\d+(?:[.,]\d+)?/gi) ?? [];
  return amounts.length > 1 ? { ...result, description: raw.slice(0, 600) } : result;
}
function oneOffDescription(raw: string): string | undefined {
  const description = raw
    .replace(/^\s*(?:valore\s+)?una\s+tantum\s*[:#-]?\s*/i, "")
    .replace(/^[-+]?\d[\d.\s]*(?:,\d+)?\s*(?:\u20AC|euro)?\s*(?:\u2014|\u2013|-)?\s*/i, "")
    .replace(/^[\s\u00C2\u00E2\u00C3\u00A0\u00AC\u201A\u2019\u201D\u20AC\u2013\u2014-]+/u, "")
    .replace(/\s+(?:di\s+)?(?:\u20AC|euro)\s*$/i, "")
    .trim();
  if (!description) return undefined;
  const words = description.match(/(?:^|\s)([A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF]{3,}(?:\s+[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF]+)*)$/)?.[1] ?? description;
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function reviewField(fieldKey: string, field: CteExtractionField | undefined, vector: CteIngestionRecord["vector"], evidenceField?: CteExtractionField): CteReviewField | null {
  if (fieldKey === "supplier.supplierId") { const extracted = supplierVat(field, evidenceField); return base(fieldKey, extracted.value, extracted.source, { status: extracted.value ? extracted.source?.status ?? "CONFIRMED" : "NOT_FOUND" }); }
  if (fieldKey === "supplier.name" || fieldKey === "offer.name") return base(fieldKey, concise(text(field)), field);
  if (fieldKey === "offer.code") return base(fieldKey, code(text(field)), field);
  if (fieldKey === "pricing.mode") { const raw = text(field); return base(fieldKey, /indicizz|index|variab/i.test(raw) ? "Indicizzata" : /fiss[oa]|prezzo fisso|fixed/i.test(raw) ? "Fissa" : /(?:^|[^a-z])(?:pun|psv|spread)(?:[^a-z]|$)/i.test(raw) ? "Indicizzata" : concise(raw), field); }
  if (fieldKey === "pricing.reference") { const expected = expectedIndex(vector); const raw = text(field); return base(fieldKey, expected && new RegExp("\\b" + expected + "\\b", "i").test(raw) ? expected : null, field); }
  if (fieldKey === "pricing.spread.amount") return money(field, vector, vector === "GAS" ? "\u20AC/Smc" : "\u20AC/kWh");
  if (fieldKey === "pricing.fixedPrice.amount") return money(field, vector, vector === "GAS" ? "\u20AC/Smc" : "\u20AC/kWh");
  if (fieldKey === "commercialTerms.fixedFees") return withAllLines(money(field, vector, "\u20AC"), field);
  if (fieldKey === "commercialTerms.variableFees" || fieldKey === "commercialTerms.imbalance") return withAllLines(money(field, vector, vector === "GAS" ? "\u20AC/Smc" : "\u20AC/kWh"), field);
  if (fieldKey === "commercialTerms.additionalServices") { const raw = text(field); return base(fieldKey, raw ? raw.slice(0, 600) : null, field); }
  if (fieldKey === "commercialTerms.commercialDiscounts") return base(fieldKey, concise(text(field)), field);
  if (fieldKey === "commercialTerms.oneOffFees") { const result = money(field, vector, "\u20AC"); const description = oneOffDescription(text(field)); return description ? { ...result, description } : result; }
  if (fieldKey === "commercialTerms.passThroughComponents") return base(fieldKey, Array.isArray(field?.value) ? field.value as readonly CtePassThroughComponent[] : null, field);
  if (fieldKey === "commercialTerms.economicDuration" || fieldKey === "commercialTerms.lossSemantics" || fieldKey === "commercialTerms.exitFee") return base(fieldKey, field?.value && typeof field.value === "object" && !Array.isArray(field.value) ? field.value as CteEconomicDuration | CteLossSemantics | CteExitFee : null, field);
  return null;
}

function attachSources(fields: readonly CteReviewField[]): { readonly fields: readonly CteReviewField[]; readonly sources: readonly CteReviewSource[] } {
  const sourceRefs = new Map<string, number>();
  const sources: CteReviewSource[] = [];
  const sourcedFields = fields.map((field) => {
    const sourceTextComplete = field.sourceTextComplete ?? field.sourceText;
    if (!sourceTextComplete) return field;
    const key = sourceTextComplete.trim();
    if (!key) return field;
    let sourceRef = sourceRefs.get(key);
    if (!sourceRef) {
      sourceRef = sources.length + 1;
      sourceRefs.set(key, sourceRef);
      sources.push({ sourceRef, sourcePage: field.sourcePage, sourceText: field.sourceText ?? key.slice(0, 240), sourceTextComplete: key });
    }
    return { ...field, sourceRef };
  });
  return { fields: sourcedFields, sources };
}

/**
 * Tony (31/10): "aggiungi un direttore generale, che orchestra e corregge. ancora gli stessi errori, cazzo non si può avere
 * sempre lo stesso errore". After the reader and the verifier, the director checks each required value against everything
 * read from the document and fills what the CTE states but the reading left empty or wrong: prices without taxes
 * ("al netto di IVA", "Escluse imposte e tasse"), an indexed price (PUN plus a spread), the commercializzazione per kWh.
 */
export function directorCorrections(review: readonly CteReviewField[], record: Pick<CteIngestionRecord, "fields"> & { readonly extractionNotes?: readonly string[] }): CteReviewField[] {
  const evidence = record.fields.map((field) => ({ field, text: [typeof field.value === "string" ? field.value : "", field.sourceText ?? ""].join(" ").replace(/\s+/g, " ") }));
  const notes = (record.extractionNotes ?? []).join(" ");
  const find = (pattern: RegExp) => evidence.find((item) => pattern.test(item.text)) ?? (pattern.test(notes) ? { field: undefined, text: notes } : undefined);
  const byKey = new Map(review.map((field) => [field.fieldKey, field]));
  const missing = (key: string) => { const field = byKey.get(key); return !field || field.normalizedValue === null || field.status === "NOT_FOUND"; };
  const corrected = new Map<string, CteReviewField>();
  const taxField = byKey.get("taxTreatment");
  if (missing("taxTreatment") || taxField?.normalizedValue !== "IVA e imposte escluse" && taxField?.normalizedValue !== "IVA inclusa") {
    const hit = find(TAX_EXCLUDED);
    if (hit) corrected.set("taxTreatment", base("taxTreatment", "IVA e imposte escluse", hit.field, { status: "CONFIRMED", confidence: Math.max(hit.field?.confidence ?? 0, 0.8), sourceText: hit.text.slice(0, 240) }));
  }
  const mode = byKey.get("pricing.mode")?.normalizedValue;
  if (mode !== "Indicizzata" && mode !== "Fissa") {
    const spread = byKey.get("pricing.spread.amount");
    const indexed = byKey.get("pricing.reference")?.normalizedValue && spread && typeof spread.normalizedValue === "number";
    const hit = indexed ? undefined : find(/prezzo\s+variabile|offerta\s+a\s+prezzo\s+variabile|indicizzat|indice\s+pun|pun\s+index/i);
    if (indexed || hit) corrected.set("pricing.mode", base("pricing.mode", "Indicizzata", hit?.field, { status: "CONFIRMED", confidence: 0.8, ...(hit ? { sourceText: hit.text.slice(0, 240) } : {}) }));
  }
  const variable = byKey.get("commercialTerms.variableFees");
  if (!variable || variable.normalizedValue === null || variable.normalizedValue === 0) {
    const pattern = /commercializzazione[^0-9€]{0,40}(\d+,\d+)\s*(?:€|eur(?:o)?)\s*\/\s*kwh/i;
    const hit = find(pattern);
    const amount = hit ? Number(pattern.exec(hit.text)![1].replace(",", ".")) : 0;
    if (hit && amount > 0) corrected.set("commercialTerms.variableFees", { ...base("commercialTerms.variableFees", amount, hit.field, { status: "CONFIRMED", confidence: 0.8, sourceText: hit.text.slice(0, 240) }), unit: "\u20AC/kWh", ...(variable?.description ? { description: variable.description } : {}) } as CteReviewField);
  }
  if (!corrected.size) return [...review];
  const out = review.map((field) => corrected.get(field.fieldKey) ?? field);
  for (const [key, field] of corrected) if (!byKey.has(key)) out.push(field);
  return out;
}

export function normalizeCteReview(record: Pick<CteIngestionRecord, "fields" | "vector"> & { readonly extractionNotes?: readonly string[] }): CteReviewModel {
  const byPath = fieldsByPath(record.fields);
  const validityStart = byPath.get("validity.periodStart");
  const validityEnd = byPath.get("validity.periodEnd");
  const validityDates = [...dates(validityStart?.value), ...dates(validityEnd?.value)];
    const validity = base("validity.period", validityDates.length >= 2 ? `${validityDates[0]} \u2013 ${validityDates[1]}` : null, validityStart ?? validityEnd, { required: true, status: statusOf([validityStart, validityEnd]), sourcePage: validityStart?.sourcePage ?? validityEnd?.sourcePage ?? null, sourceText: evidence(validityStart) ?? evidence(validityEnd), sourceTextComplete: completeEvidence(validityStart) ?? completeEvidence(validityEnd) });
  const review: CteReviewField[] = [
    reviewField("supplier.name", byPath.get("supplier.name"), record.vector),
    reviewField("supplier.supplierId", byPath.get("supplier.supplierId"), record.vector, byPath.get("supplier.name")),
    reviewField("offer.name", byPath.get("offer.name"), record.vector),
    reviewField("offer.code", byPath.get("offer.code"), record.vector),
    validity,
    ...customerFields(byPath.get("eligibility.customerTypes")),
    reviewField("pricing.mode", byPath.get("pricing.mode"), record.vector),
    reviewField("pricing.reference", byPath.get("pricing.reference"), record.vector),
    spread(byPath.get("pricing.spread.amount"), [...record.fields, ...(record.extractionNotes ?? []).map((note) => ({ path: "extractionNotes", value: note, status: "UNCERTAIN" as const, confidence: 0, sourcePage: null, sourceText: note }) as unknown as CteExtractionField)], record.vector),
    reviewField("pricing.fixedPrice.amount", byPath.get("pricing.fixedPrice.amount"), record.vector),
    reviewField("commercialTerms.fixedFees", byPath.get("commercialTerms.fixedFees"), record.vector),
    reviewField("commercialTerms.variableFees", byPath.get("commercialTerms.variableFees"), record.vector),
    reviewField("commercialTerms.imbalance", byPath.get("commercialTerms.imbalance"), record.vector),
    reviewField("commercialTerms.oneOffFees", byPath.get("commercialTerms.oneOffFees"), record.vector),
    reviewField("commercialTerms.commercialDiscounts", byPath.get("commercialTerms.commercialDiscounts"), record.vector),
    reviewField("commercialTerms.additionalServices", byPath.get("commercialTerms.additionalServices"), record.vector),
    reviewField("commercialTerms.passThroughComponents", byPath.get("commercialTerms.passThroughComponents"), record.vector),
    reviewField("commercialTerms.economicDuration", byPath.get("commercialTerms.economicDuration"), record.vector),
    reviewField("commercialTerms.lossSemantics", byPath.get("commercialTerms.lossSemantics"), record.vector),
    reviewField("commercialTerms.exitFee", byPath.get("commercialTerms.exitFee"), record.vector),
    voltage(byPath.get("eligibility.voltageLevels"), record.fields, record.extractionNotes ?? []),
    tax(byPath.get("taxTreatment")),
  ].filter((field): field is CteReviewField => field !== null);
  const expiry = byPath.get("expiry.date");
  const expiryDate = date(expiry?.value);
  if (expiryDate && expiryDate !== dates(validityEnd?.value)[0]) review.push(base("expiry.date", expiryDate, expiry));
  const sourced = attachSources(directorCorrections(review, record));
  const reviewFields = sourced.fields;
  const currencyField = byPath.get("currency");
  const pricingMode = reviewFields.find((field) => field.fieldKey === "pricing.mode")?.normalizedValue;
  const fixedPricing = pricingMode === "Fissa" || (record.vector === "EE" && pricingMode === "FIXED");
  const indexedPricing = pricingMode === "Indicizzata" || pricingMode === "INDEXED";
  const requiredPricingPaths = fixedPricing ? ["pricing.fixedPrice.amount"] : indexedPricing ? ["pricing.reference", "pricing.spread.amount"] : [];
  const requiredPaths = new Set(["supplier.name", "offer.name", "offer.code", "validity.periodStart", "validity.periodEnd", "eligibility.customerTypes", "pricing.mode", ...requiredPricingPaths, ...(record.vector === "EE" ? ["eligibility.voltageLevels"] : [])]);
  const requiredLabels: Record<string, string> = { "supplier.name": "Fornitore", "supplier.supplierId": "Partita IVA fornitore", "offer.name": "Offerta", "offer.code": "Codice offerta", "validity.periodStart": "Validit\u00E0 iniziale", "validity.periodEnd": "Validit\u00E0 finale", "eligibility.customerTypes": "Tipo cliente", "eligibility.voltageLevels": "Livelli tensione", "pricing.mode": "Modalit\u00E0 prezzo", "pricing.reference": "Indice", "pricing.spread.amount": "Spread", "pricing.fixedPrice.amount": "Prezzo fisso", taxTreatment: "Trattamento fiscale" };
  const reviewByKey = new Map(reviewFields.map((field) => [field.fieldKey, field]));
  const sourceByKey = byPath;
  const blockers: CteApprovalBlocker[] = [];
  if (record.vector !== "EE" && record.vector !== "GAS") blockers.push({ code: "CLASSIFICATION_UNCONFIRMED", label: "Classificazione del vettore non confermata", required: true });
  for (const path of requiredPaths) {
    const rawField = sourceByKey.get(path);
    const reviewField = reviewByKey.get(path);
    const hasReviewValue = reviewField?.normalizedValue !== null && reviewField?.normalizedValue !== undefined;
    const value = hasReviewValue ? reviewField?.normalizedValue : rawField?.value ?? null;
    const status = hasReviewValue ? reviewField?.status : rawField?.status ?? reviewField?.status;
    // Only missing data blocks approval: a value read from the document is taken as correct and fixed with Modifica if needed.
    if (!rawField && !reviewField || value === null || status === "NOT_FOUND") blockers.push({ code: "REQUIRED_FIELD_MISSING", fieldKey: path, label: `Campo obbligatorio non rilevato: ${requiredLabels[path] ?? path}`, required: true });
  }
  const optionalNotFound = reviewFields.filter((field) => !requiredPaths.has(field.fieldKey) && (field.status === "NOT_FOUND" || field.normalizedValue === null)).map((field) => field.label);
  const commercialFields = reviewFields.filter((field) => field.status !== "NOT_FOUND" && field.normalizedValue !== null).map((field) => requiredPaths.has(field.fieldKey) ? { ...field, required: true } : field);
  const notFoundFields = reviewFields.filter((field) => field.status === "NOT_FOUND" || field.normalizedValue === null).map((field) => requiredPaths.has(field.fieldKey) ? { ...field, required: true } : field);
  const approvalGate: CteApprovalGate = { approvalReady: blockers.length === 0, blockers, optionalNotFound };
  return { currency: currency(text(currencyField)), commercialFields, notFoundFields, sources: sourced.sources, approvalGate };
}

export function cteApprovalGate(record: Pick<CteIngestionRecord, "fields" | "vector" | "documentType" | "candidate"> & Partial<Pick<CteIngestionRecord, "reviewedCandidate" | "ingestionId" | "documentId" | "status" | "extractionNotes" | "sourceDocuments" | "clarifications" | "regulatoryFindings">> & { readonly tenantId?: string }, now?: string): CteApprovalGate {
  const review = normalizeCteReview(record);
  const blockers = [...review.approvalGate.blockers];
  if (record.documentType !== "CTE" || (record.vector !== "EE" && record.vector !== "GAS")) blockers.push({ code: "CLASSIFICATION_UNCONFIRMED", label: "Classificazione del documento non confermata", required: true });
  const persistedCandidate = record.reviewedCandidate ?? record.candidate;
  let contract: CteContract | null = null;
  if (persistedCandidate) {
    try { validateCteContract(persistedCandidate); contract = persistedCandidate as CteContract; } catch { blockers.push({ code: "AUTHORITATIVE_CONTRACT_INVALID", label: "Contratto autorevole non valido: schema da verificare", required: true }); }
  } else if (record.ingestionId && record.documentId && record.tenantId && blockers.length === 0) {
    const built = tryBuildAuthoritativeCteContract(record as Pick<CteIngestionRecord, "ingestionId" | "documentId" | "fields" | "vector" | "documentType"> & { readonly tenantId: string });
    contract = built.contract ?? null;
    if (!built.contract) blockers.push({ code: "AUTHORITATIVE_CONTRACT_MISSING", label: built.errorCode === "CTE_AUTHORITATIVE_FIELD_UNCERTAIN" ? "Contratto autorevole: confermare i campi obbligatori incerti" : built.errorCode === "CTE_AUTHORITATIVE_FIELD_MISSING" ? `Dati obbligatori mancanti: ${[...new Set(built.validationPaths.map((path) => labels[path] ?? path))].join(", ")}` : built.errorCode === "CTE_AUTHORITATIVE_MAPPING_INVALID" ? `Dati da correggere con Modifica: ${[...new Set(built.validationPaths.map((path) => labels[path] ?? path))].join(", ")}` : `Verifica del contratto non riuscita (${built.errorCode ?? "errore"}${built.validationPaths.length ? ": " + built.validationPaths.join(", ") : ""})`, required: true });
  } else if (!persistedCandidate) {
    blockers.push({ code: "AUTHORITATIVE_CONTRACT_MISSING", label: "Contratto autorevole non ancora disponibile", required: true });
  }
  // Tony (27/10): "non posso permettere di avere letture errate". A CTE whose text names a charge the reading did not
  // turn into the contract cannot be approved until the reading is corrected.
  if (contract && record.vector === "EE" && record.status !== "APPROVED") {
    const gaps = passThroughReadingGaps(record.fields, contract);
    if (gaps.length) blockers.push({ code: "AUTHORITATIVE_CONTRACT_MISSING", label: `La CTE cita ${gaps.join(", ")} ma la lettura non li ha riconosciuti: rileggi la CTE o correggi con Modifica`, required: true });
  }
  // Tony (22/12/2026, «VALIDAZIONE NORMATIVA ED ECONOMICA»): every open «Da chiarire» finding blocks approval with the
  // clause, the rule and the question; the contract is never changed to make it pass.
  const regulatoryCheck = contract ? cteRegulatoryCheck({ vector: record.vector, fields: record.fields, extractionNotes: record.extractionNotes, contract, documents: record.sourceDocuments, clarifications: record.clarifications, recordedFindings: record.regulatoryFindings }) : undefined;
  if (regulatoryCheck && record.status !== "APPROVED") for (const finding of regulatoryCheck.openFindings) blockers.push({ code: "CLARIFICATION_REQUIRED", label: cteFindingBlockerLabel(finding), required: true, finding });
  // An expired CTE cannot be archived, so say it here instead of failing when Approva is pressed.
  const until = contract ? (contract.expiry.status === "EXPIRES_ON" ? contract.expiry.date : contract.validity.periodEnd) : null;
  const today = (now ?? new Date().toISOString()).slice(0, 10);
  if (contract && until && today > until) blockers.push({ code: "CTE_EXPIRED", label: `CTE scaduta il ${until.split("-").reverse().join("/")}: se la data letta è sbagliata correggi validità o scadenza con Modifica`, required: true });
  return { approvalReady: record.status === "APPROVED" ? false : blockers.length === 0, blockers, optionalNotFound: review.approvalGate.optionalNotFound, ...(regulatoryCheck ? { regulatoryCheck } : {}) };
}

/** Charges the CTE text names (in any field's evidence) that the built contract does not carry. */
export function passThroughReadingGaps(fields: readonly { readonly sourceText?: unknown; readonly sourceTextComplete?: unknown }[], contract: CteContract): readonly string[] {
  const text = fields.map((field) => typeof field.sourceTextComplete === "string" ? field.sourceTextComplete : typeof field.sourceText === "string" ? field.sourceText : "").join(" \n ");
  const terms = contract.commercialTerms;
  const gaps: string[] = [];
  const included = (word: string) => new RegExp(`${word}[^.;]{0,120}?(?:inclus|compres|comprensiv)|(?:inclus|compres|comprensiv)[^.;]{0,120}?${word}`, "i").test(text);
  // Tony (31/10, CTE BE Family CASA PROTETTA: "continua a non leggere bene e a restituire errori"): "Il fornitore fatturerà
  // un ulteriore corrispettivo CDISPD a copertura dei costi del servizio di dispacciamento e del mercato della capacità ...
  // art. 48 del TIV". The CDISPD is the ARERA value the engine applies to households, and it covers both charges (TIV comma
  // 48.9): naming it is the reading of dispatching and capacity.
  const cdispd = /\bCDISPD\b|art(?:icolo|\.)?\s*48\s+(?:del\s+)?TIV/i.test(text);
  if (cdispd) return /sbilanciament/i.test(text) && !included("sbilanciament") && terms.imbalance.status !== "DECLARED" ? ["lo sbilanciamento"] : [];
  if (/dispacciament/i.test(text) && !included("dispacciament") && !terms.dispatchingReference && !(terms.passThroughComponents ?? []).some((item) => item.kind === "DISPATCHING")) gaps.push("il dispacciamento");
  if (/mercato\s+(?:della\s+)?capacit|capacity\s+market/i.test(text) && !included("capacit") && !(terms.capacityMarketSchedule ?? []).length && !(terms.passThroughComponents ?? []).some((item) => item.kind === "CAPACITY_MARKET")) gaps.push("il mercato della capacità");
  if (/sbilanciament/i.test(text) && !included("sbilanciament") && terms.imbalance.status !== "DECLARED") gaps.push("lo sbilanciamento");
  return gaps;
}

export function formatCteReviewValue(field: CteReviewField): string {
  if (Array.isArray(field.normalizedValue)) return field.normalizedValue.map((value) => typeof value === "string" ? value : `${value.kind}:${value.declarationState}`).join(", ");
  if (typeof field.normalizedValue === "number") return `${italianNumber(field.normalizedValue)}${field.unit ? ` ${field.unit}` : ""}`;
  return typeof field.normalizedValue === "string" ? field.normalizedValue : "Non rilevato";
}
