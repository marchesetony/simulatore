import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import type { RegulatoryRepository } from "./regulatory-ports";
import type { RegulatoryCustomerScope, RegulatoryValueComponentCode, RegulatoryValueRecord, RegulatoryValueSourceType, RegulatoryVariant } from "./regulatory-types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { referenceDomainForComponent } from "./regulatory-domains.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { checksumFor } from "./regulatory-validation.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { pdfCompactText } from "../regulatory-refresh/pdf-text.ts";

export const ARERA_ALLOWED_HOSTS = new Set(["arera.it", "www.arera.it"]);
export const TERNA_ALLOWED_HOSTS = new Set(["terna.it", "www.terna.it", "dati.terna.it"]);
export const ARERA_575_PAGE = "https://www.arera.it/area-operatori/prezzi-e-tariffe/tariffe-trasmissione-distribuzione-e-misura-clienti-domestici";
export const ARERA_DOMESTIC_FREE_MARKET_VALUES_PAGE = "https://www.arera.it/consumatori/valori-rete-oneri-domestici-ee";
export const ARERA_DISTRIBUTION_PAGE = "https://www.arera.it/area-operatori/prezzi-e-tariffe/distr";
export const ARERA_MEASUREMENT_PAGE = "https://www.arera.it/area-operatori/prezzi-e-tariffe/tariffa-per-il-servizio-di-misura";
export const ARERA_227_PAGE = "https://www.arera.it/atti-e-provvedimenti/dettaglio/26/227-26";
export const ARERA_SYSTEM_CHARGES_PAGE = "https://www.arera.it/area-operatori/prezzi-e-tariffe/oneri-generali-di-sistema-e-ulteriori-componenti";
export const ARERA_575_IDENTIFIER = "575/2025/R/eel";
export const ARERA_575_TIT_TABLES_URL = "https://www.arera.it/fileadmin/allegati/docs/25/575-2025-R-eel-TABELLE_TIT.xlsx";
export const ARERA_575_TIME_TABLES_URL = "https://www.arera.it/fileadmin/allegati/docs/25/575-2025-R-eel-TABELLE_TIME.xlsx";
export const ARERA_TRANSMISSION_PAGE = "https://www.arera.it/area-operatori/prezzi-e-tariffe/tariffa-per-il-servizio-di-trasmissione";
export const ARERA_227_IDENTIFIER = "227/2026/R/com";
export const ARERA_588_IDENTIFIER = "588/2025/R/com";
export const ARERA_588_PDF_URL = "https://www.arera.it/fileadmin/allegati/docs/25/588-2025-R-com.pdf";
export const ARERA_588_TABLES_URL = "https://www.arera.it/fileadmin/allegati/docs/25/588-2025-R-com-TABELLE.xlsx";
export const ARERA_98_PDF_URL = "https://www.arera.it/fileadmin/allegati/docs/26/98-2026-R-com.pdf";
export const ARERA_98_TABLES_URL = "https://www.arera.it/fileadmin/allegati/docs/26/98-2026-R-com-TABELLE.xlsx";
export const ARERA_98_IDENTIFIER = "98/2026/R/com";
export const ARERA_227_PDF_URL = "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com.pdf";
export const ARERA_587_PAGE = "https://www.arera.it/atti-e-provvedimenti/dettaglio/25/587-25";
export const ARERA_587_PDF_URL = "https://www.arera.it/fileadmin/allegati/docs/25/587-2025-R-eel.pdf";
export const ARERA_587_IDENTIFIER = "587/2025/R/eel";

export interface AreraFetchResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly text: () => Promise<string>;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
}
export type AreraFetcher = (input: string, init?: RequestInit) => Promise<AreraFetchResponse>;

export interface UnitNormalization {
  readonly value: number;
  readonly unit: string;
  readonly provenance: readonly string[];
}

export const DOMESTIC_EQUAL_RATE_APPLICATION_BASIS = "DOMESTIC_ALL_FORMAL_CONSUMPTION_TIERS_EQUAL_RATE" as const;
export const DOMESTIC_FORMAL_TIER_PROVENANCE = "FORMAL_TIERS:0-1800_KWH_PER_YEAR|GT_1800_KWH_PER_YEAR" as const;
export const DOMESTIC_TIER_RATE_DIVERGENCE_ERROR = "DOMESTIC_TIER_RATE_DIVERGENCE_UNSUPPORTED" as const;

const sourceHash = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const textHash = (text: string): string => sourceHash(new TextEncoder().encode(text));
const clean = (value: string): string => value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const stripTags = (value: string): string => clean(value.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&euro;/gi, "€"));
const canonicalUnit = (value: string): string => clean(value).toUpperCase().replace(/€/g, "EUR").replace(/CENTESIMI DI EURO/g, "CENT_EUR").replace(/CENTESIMI DI EURO\//g, "CENT_EUR/").replace(/CENT\.? EUR/g, "CENT_EUR").replace(/\s+/g, "").replace(/\//g, "/").replace(/PUNTO(?:DIPRELIEVO)?/g, "POD").replace(/PUNTOPRELIEVO/g, "POD").replace(/KW\/ANNO/g, "KW/YEAR").replace(/POD\/ANNO/g, "POD/YEAR").replace(/KW\/MESE/g, "KW/MONTH").replace(/POD\/MESE/g, "POD/MONTH").replace(/KWH/g, "KWH");

export function isAllowedAreraUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ARERA_ALLOWED_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function assertAllowedAreraUrl(value: string): void {
  if (!isAllowedAreraUrl(value)) throw new Error("ARERA_DOMAIN_NOT_ALLOWED");
}

export function isAllowedOfficialRegulatoryUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (ARERA_ALLOWED_HOSTS.has(url.hostname.toLowerCase()) || TERNA_ALLOWED_HOSTS.has(url.hostname.toLowerCase()));
  } catch {
    return false;
  }
}

export async function fetchOfficialAreraSource(url: string, fetcher: AreraFetcher = fetch as unknown as AreraFetcher): Promise<{ readonly url: string; readonly bytes: Uint8Array; readonly contentType: string }> {
  let current = url;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assertAllowedAreraUrl(current);
    const response = await fetcher(current, { redirect: "manual", headers: { Accept: "text/html,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv", "User-Agent": "BillRegulatoryAuditEngine/1.0 (official-source-import)", Referer: ARERA_227_PAGE } });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("ARERA_REDIRECT_WITHOUT_LOCATION");
      current = new URL(location, current).toString();
      assertAllowedAreraUrl(current);
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw new Error(`ARERA_HTTP_${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { url: current, bytes, contentType: response.headers.get("content-type") ?? "" };
  }
  throw new Error("ARERA_REDIRECT_LIMIT");
}

const parseItalianNumber = (value: string): number => {
  const normalized = clean(value).replace(/[^0-9,.-]/g, "").replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) throw new Error("ARERA_NUMBER_INVALID");
  return parsed;
};

type TableRow = readonly string[];
const tableRows = (html: string): readonly TableRow[] => [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => [...match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => stripTags(cell[1]))).filter((row) => row.length > 0);

const recordId = (identityKey: string): string => `arera_${createHash("sha256").update(identityKey).digest("hex").slice(0, 24)}`;
const scopeFor = (value: string | undefined): RegulatoryCustomerScope => {
  const scope = clean(value ?? "DOMESTIC_BT").toUpperCase().replace(/\s+/g, "_") as RegulatoryCustomerScope;
  if (!["DOMESTIC_BT", "DOMESTIC_RESIDENT_BT", "DOMESTIC_NON_RESIDENT_BT", "NON_DOMESTIC_BT", "NON_DOMESTIC_BT_BTA6", "NON_DOMESTIC_BT_BTA1_5", "ALL_ELECTRICITY"].includes(scope)) throw new Error("ARERA_CUSTOMER_SCOPE_INVALID");
  return scope;
};

const componentFor = (value: string): RegulatoryValueComponentCode => {
  const code = clean(value).toUpperCase().replace(/[ -]/g, "_");
  if (["ASOS", "ARIM", "UC3", "UC6", "S1_TOTAL", "S1_MEASURE", "S2_POWER", "S3_ENERGY_TRANSMISSION", "NETWORK_FIXED", "METERING_FIXED", "NETWORK_POWER", "NETWORK_ENERGY", "TRANSMISSION_ENERGY", "DISPATCHING", "DISPATCHING_TOTAL", "DISPATCHING_UPLIFT", "DISPATCHING_UPLIFT_ATT_MSDMB", "DISPATCHING_UPLIFT_ATT_DED", "DISPATCHING_UPLIFT_RUPL", "DISPATCHING_ESSENTIAL_UNITS", "DISPATCHING_ESSENTIAL_UNITS_ORDINARY", "DISPATCHING_ESSENTIAL_UNITS_REINTEGRATION", "DISPATCHING_TERNA_OPERATION", "DISPATCHING_EXTRAORDINARY_MODULATION", "DISPATCHING_WIND_COMPENSATION", "DISPATCHING_OTHER_ITEMS", "CAPACITY_MARKET", "CAPACITY_MARKET_PEAK", "CAPACITY_MARKET_OFF_PEAK"].includes(code)) return code as RegulatoryValueComponentCode;
  throw new Error("ARERA_COMPONENT_CODE_INVALID");
};

function unitBase(value: number, originalUnit: string): { readonly value: number; readonly unit: string; readonly provenance: readonly string[] } {
  const unit = canonicalUnit(originalUnit);
  if (unit === "EUR") return { value, unit, provenance: [] };
  if (unit === "EUR/KWH") return { value, unit, provenance: [] };
  if (unit === "EUR/MWH") return { value: value / 1000, unit: "EUR/KWH", provenance: ["MWH_TO_KWH_DIVIDE_1000"] };
  if (unit === "CENT_EUR/KWH") return { value: value / 100, unit: "EUR/KWH", provenance: ["CENT_EUR_TO_EUR_DIVIDE_100"] };
  if (unit === "EUR/KW/YEAR") return { value, unit, provenance: [] };
  if (unit === "CENT_EUR/KW/YEAR") return { value: value / 100, unit: "EUR/KW/YEAR", provenance: ["CENT_EUR_TO_EUR_DIVIDE_100"] };
  if (unit === "EUR/KW/MONTH") return { value: value * 12, unit: "EUR/KW/YEAR", provenance: ["MONTH_TO_YEAR_MULTIPLY_12"] };
  if (unit === "EUR/POD/YEAR") return { value, unit, provenance: [] };
  if (unit === "CENT_EUR/POD/YEAR") return { value: value / 100, unit: "EUR/POD/YEAR", provenance: ["CENT_EUR_TO_EUR_DIVIDE_100"] };
  if (unit === "EUR/POD/MONTH") return { value: value * 12, unit: "EUR/POD/YEAR", provenance: ["MONTH_TO_YEAR_MULTIPLY_12"] };
  if (unit === "CENT_EUR/POD/MONTH") return { value: value * 12 / 100, unit: "EUR/POD/YEAR", provenance: ["CENT_EUR_TO_EUR_DIVIDE_100", "MONTH_TO_YEAR_MULTIPLY_12"] };
  throw new Error(`REGULATORY_UNIT_UNSUPPORTED:${originalUnit}`);
}

export function normalizeRegulatoryUnit(value: number, originalUnit: string, targetUnit?: string): UnitNormalization {
  const base = unitBase(value, originalUnit);
  if (!targetUnit) return { ...base, unit: base.unit };
  const target = canonicalUnit(targetUnit);
  if (target === base.unit) return { ...base, unit: target };
  if (base.unit === "EUR/KW/YEAR" && target === "EUR/KW/MONTH") return { value: base.value / 12, unit: target, provenance: [...base.provenance, "YEAR_TO_MONTH_DIVIDE_12"] };
  if (base.unit === "EUR/POD/YEAR" && target === "EUR/POD/MONTH") return { value: base.value / 12, unit: target, provenance: [...base.provenance, "YEAR_TO_MONTH_DIVIDE_12"] };
  if (base.unit === "EUR/KWH" && target === "EUR/MWH") return { value: base.value * 1000, unit: target, provenance: [...base.provenance, "KWH_TO_MWH_MULTIPLY_1000"] };
  throw new Error(`REGULATORY_UNIT_INCOMPATIBLE:${originalUnit}:${targetUnit}`);
}

export function createRegulatoryValue(input: {
  readonly tenantId: string;
  readonly sourceType: RegulatoryValueSourceType;
  readonly sourceReference: string;
  readonly officialIdentifier: string;
  readonly publicationDate: string;
  readonly retrievedAt: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly componentCode: RegulatoryValueComponentCode;
  readonly customerScope?: string;
  readonly regulatoryVariant?: RegulatoryVariant;
  readonly originalValue: number;
  readonly originalUnit: string;
  readonly applicationBasis: string;
  readonly sourceSha256: string;
  readonly conversionProvenance?: readonly string[];
  readonly carriedForwardFrom?: string | null;
  readonly confirmationSource?: string | null;
  readonly authority?: "ARERA" | "TERNA";
  readonly publishedBy?: "ARERA" | "TERNA";
  readonly calculatedBy?: "ARERA" | "TERNA";
  readonly officialName?: string;
  readonly contractPassThroughRequired?: boolean;
  readonly referenceDomain?: RegulatoryValueRecord["referenceDomain"];
}): RegulatoryValueRecord {
  if (!isAllowedOfficialRegulatoryUrl(input.sourceReference)) throw new Error("OFFICIAL_REGULATORY_DOMAIN_NOT_ALLOWED");
  assertTernaDispatchingRegime(input);
  const normalized = normalizeRegulatoryUnit(input.originalValue, input.originalUnit);
  const identityParts = [input.tenantId, input.officialIdentifier, input.componentCode, scopeFor(input.customerScope), input.effectiveFrom, normalized.unit];
  if (input.regulatoryVariant !== undefined) identityParts.push(input.regulatoryVariant);
  const identityKey = identityParts.join("|");
  const base = {
    tenantId: input.tenantId, id: recordId(identityKey), identityKey, version: "1", parentVersionId: null,
    authority: input.authority ?? "ARERA", sourceType: input.sourceType, sourceReference: input.sourceReference, officialIdentifier: input.officialIdentifier,
    publishedBy: input.publishedBy ?? input.authority ?? "ARERA", calculatedBy: input.calculatedBy ?? input.authority ?? "ARERA", officialName: input.officialName ?? input.componentCode, contractPassThroughRequired: input.contractPassThroughRequired ?? false,
    publicationDate: input.publicationDate, retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo,
    vector: "EE" as const, customerScope: scopeFor(input.customerScope), componentCode: input.componentCode, ...(input.regulatoryVariant === undefined ? {} : { regulatoryVariant: input.regulatoryVariant }), referenceDomain: input.referenceDomain ?? referenceDomainForComponent(input.componentCode) ?? undefined,
    originalValue: input.originalValue, originalUnit: canonicalUnit(input.originalUnit), normalizedValue: normalized.value, normalizedUnit: normalized.unit,
    applicationBasis: input.applicationBasis, sourceSha256: input.sourceSha256, approvalStatus: "IMPORTED" as const, reviewStatus: "NEEDS_REVIEW" as const,
    ...(input.carriedForwardFrom === undefined ? {} : { carriedForwardFrom: input.carriedForwardFrom }),
    ...(input.confirmationSource === undefined ? {} : { confirmationSource: input.confirmationSource }),
    conversionProvenance: [...normalized.provenance, ...(input.conversionProvenance ?? [])],
  };
  return { ...base, checksum: checksumFor(base) };
}

const createValue = createRegulatoryValue;

const TERNA_DISPATCHING_COMPONENTS: readonly RegulatoryValueComponentCode[] = [
  "DISPATCHING", "DISPATCHING_TOTAL", "DISPATCHING_UPLIFT", "DISPATCHING_UPLIFT_ATT_MSDMB",
  "DISPATCHING_UPLIFT_ATT_DED", "DISPATCHING_UPLIFT_RUPL", "DISPATCHING_ESSENTIAL_UNITS",
  "DISPATCHING_ESSENTIAL_UNITS_ORDINARY", "DISPATCHING_ESSENTIAL_UNITS_REINTEGRATION",
  "DISPATCHING_TERNA_OPERATION", "DISPATCHING_EXTRAORDINARY_MODULATION",
  "DISPATCHING_WIND_COMPENSATION", "DISPATCHING_OTHER_ITEMS",
];

function assertTernaDispatchingRegime(input: { readonly authority?: "ARERA" | "TERNA"; readonly componentCode: RegulatoryValueComponentCode; readonly regulatoryVariant?: RegulatoryVariant; readonly effectiveFrom: string }): void {
  if (input.authority !== "TERNA" || !TERNA_DISPATCHING_COMPONENTS.includes(input.componentCode)) return;
  const year = Number(input.effectiveFrom.slice(0, 4));
  if (!Number.isInteger(year)) throw new Error("TERNA_EFFECTIVE_DATE_INVALID");
  const expected = year >= 2025 ? "TIDE" : "LEGACY_111_06";
  if (input.regulatoryVariant !== expected) throw new Error(`TERNA_DISPATCHING_REGIME_MISMATCH:${expected}`);
}

export type AreraInfrastructureImport = {
  readonly source: { readonly sourceReference: string; readonly officialIdentifier: string; readonly publicationDate: string; readonly retrievedAt: string; readonly sourceSha256: string };
  readonly records: readonly RegulatoryValueRecord[];
};

export function parseArera575DomesticInfrastructure(input: { readonly html: string; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string }): AreraInfrastructureImport {
  const sourceReference = input.sourceReference ?? ARERA_575_PAGE;
  const publicationDate = input.publicationDate ?? "2025-12-30";
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const rows = tableRows(input.html);
  const candidateRows = rows.filter((cells) => /^20\d{2}$/.test(cells[0] ?? "") && cells.length >= 5).sort((left, right) => Number(right[0]) - Number(left[0]));
  const row = candidateRows.find((cells) => cells.slice(1, 5).every((value) => { if (!clean(value)) return false; try { parseItalianNumber(value); return true; } catch { return false; } }));
  if (!row) throw new Error("ARERA_575_EFFECTIVE_YEAR_ROW_MISSING");
  const year = Number(row[0]);
  const values = row.slice(1, 5).map(parseItalianNumber);
  const sourceSha256 = input.sourceSha256 ?? textHash(input.html);
  const base = { tenantId, sourceType: "OFFICIAL_WEB_PAGE" as const, sourceReference, officialIdentifier: ARERA_575_IDENTIFIER, publicationDate, retrievedAt: input.retrievedAt, effectiveFrom: `${year}-01-01`, effectiveTo: `${year + 1}-01-01`, customerScope: "DOMESTIC_BT", sourceSha256 };
  const records = [
    createValue({ ...base, componentCode: "S1_TOTAL", originalValue: values[0], originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: "componente s1 - totale quota fissa per punto di prelievo per anno" }),
    createValue({ ...base, componentCode: "S1_MEASURE", originalValue: values[1], originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: "componente s1 - di cui misura" }),
    createValue({ ...base, componentCode: "S2_POWER", originalValue: values[2], originalUnit: "CENT_EUR/KW/YEAR", applicationBasis: "componente s2 - quota potenza" }),
    createValue({ ...base, componentCode: "S3_ENERGY_TRANSMISSION", originalValue: values[3], originalUnit: "CENT_EUR/KWH", applicationBasis: "componente s3 - quota energia/trasmissione" }),
  ];
  return { source: { sourceReference, officialIdentifier: ARERA_575_IDENTIFIER, publicationDate, retrievedAt: input.retrievedAt, sourceSha256 }, records };
}

export type AreraBta6SourceValues = {
  readonly fixed: RegulatoryValueRecord;
  readonly power: RegulatoryValueRecord;
  readonly energy: RegulatoryValueRecord;
  /** Full BT other-uses metering (TIME Tabelle 1+2). Missing when ARERA's TIME xlsx could not be read: never replaced by the partial MIS1 page value (Tony 6/11). */
  readonly metering?: RegulatoryValueRecord;
  readonly meteringError?: string;
  readonly transmission: RegulatoryValueRecord;
};

/** Error code shown to the platform owner as "Azione richiesta": the TIME tables must be downloaded from ARERA and uploaded by hand. */
export const ARERA_TIME_TABLES_REQUIRED = "ARERA_TIME_TABLES_REQUIRED";

/** TIME xlsx (metering tariffs MIS1 INS-RAV + RES): discovered among the measurement page attachments, else the 575/2025 file. */
async function fetchOfficialBtaMetering(input: { readonly retrievedAt: string; readonly fetcher: AreraFetcher; readonly tenantId?: string; readonly requiredYear: number }): Promise<{ readonly metering?: RegulatoryValueRecord; readonly meteringError?: string }> {
  const candidates: string[] = [];
  try {
    const page = await fetchOfficialAreraSource(ARERA_MEASUREMENT_PAGE, input.fetcher);
    discoverAreraAttachments(new TextDecoder().decode(page.bytes), page.url).filter((item) => item.extension === "XLSX" && /TIME/i.test(item.url + " " + item.anchorText)).forEach((item) => candidates.push(item.url));
  } catch { /* page unreachable: try the known file */ }
  if (!candidates.includes(ARERA_575_TIME_TABLES_URL)) candidates.push(ARERA_575_TIME_TABLES_URL);
  let lastError = "ARERA_TIME_UNREADABLE";
  for (const url of candidates) {
    try {
      const file = await fetchOfficialAreraSource(url, input.fetcher);
      return { metering: parseArera575Bta6MeasurementXlsx({ body: file.bytes, sourceReference: file.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(file.bytes), tenantId: input.tenantId, requiredYear: input.requiredYear }) };
    } catch (error) { lastError = error instanceof Error ? error.message : lastError; }
  }
  return { meteringError: `${ARERA_TIME_TABLES_REQUIRED}:${input.requiredYear}:${lastError}` };
}

function rowsFromCells(cells: readonly XlsxCell[]): readonly number[] {
  return [...new Set(cells.map((cell) => cell.row))].sort((a, b) => a - b);
}

function annualYear(cells: readonly XlsxCell[]): number {
  const years = cells.flatMap((cell) => [...cell.value.matchAll(/\b(20\d{2})\b/g)].map((match) => Number(match[1]))).filter((year) => year >= 2000 && year <= 2200);
  const year = Math.max(...years);
  if (!Number.isFinite(year)) throw new Error("ARERA_EFFECTIVE_YEAR_MISSING");
  return year;
}

function bta6DistributionValues(body: Uint8Array): { readonly fixed: number; readonly power: number; readonly energy: number; readonly year: number } {
  return btaDistributionValues(body, "BTA6");
}

// TIT Tabella 3 lists the BT tariffs for other uses class by class (BTA1 to BTA6, by available power) on the same sheet and
// columns: the sheet is the one holding BTA6 "potenza disponibile superiore a 16,5", the row the one whose code cell is the class.
function btaDistributionValues(body: Uint8Array, code: "BTA1" | "BTA2" | "BTA3" | "BTA4" | "BTA5" | "BTA6"): { readonly fixed: number; readonly power: number; readonly energy: number; readonly year: number } {
  const label = code === "BTA6" ? "BTA6" : "BTA1_5";
  const shared = xlsxSharedStrings(body);
  let cells: readonly XlsxCell[] = [];
  let sheetPath = "";
  for (let sheetNumber = 1; sheetNumber <= 12; sheetNumber += 1) {
    try {
      const candidate = xlsxSheet(body, `xl/worksheets/sheet${sheetNumber}.xml`, shared);
      if (candidate.some((cell) => cell.value.trim().toUpperCase() === "BTA6") && candidate.some((cell) => /potenza disponibile superiore a 16,5/i.test(cell.value))) { cells = candidate; sheetPath = `xl/worksheets/sheet${sheetNumber}.xml`; break; }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("ARERA_XLSX_ENTRY_MISSING")) break;
      throw error;
    }
  }
  if (!cells.length) throw new Error(`ARERA_${label}_DISTRIBUTION_SHEET_MISSING`);
  const row = rowsFromCells(cells).find((rowNumber) => {
    const values = cells.filter((cell) => cell.row === rowNumber).map((cell) => cell.value);
    return values.some((value) => value.trim().toUpperCase() === code) && (code !== "BTA6" || values.some((value) => /potenza disponibile superiore a 16,5/i.test(value)));
  });
  if (row === undefined) throw new Error(`ARERA_${label}_DISTRIBUTION_ROW_MISSING:${code}`);
  const columnNumber = (column: string): number => [...column].reduce((total, character) => total * 26 + character.charCodeAt(0) - 64, 0);
  const columnName = (value: number): string => { let result = ""; let current = value; while (current > 0) { const remainder = (current - 1) % 26; result = String.fromCharCode(65 + remainder) + result; current = Math.floor((current - 1) / 26); } return result; };
  const yearColumns = new Map<number, number>();
  for (const cell of cells) { const match = /^Anno\s+(20\d{2})$/i.exec(clean(cell.value)); if (match && !yearColumns.has(Number(match[1]))) yearColumns.set(Number(match[1]), columnNumber(cell.column)); }
  for (const [year, fixedColumn] of [...yearColumns.entries()].sort(([left], [right]) => right - left)) {
    const fixed = xlsxNumeric(cells, row, columnName(fixedColumn));
    const power = xlsxNumeric(cells, row, columnName(fixedColumn + 4));
    const energy = xlsxNumeric(cells, row, columnName(fixedColumn + 8));
    if (fixed !== null && power !== null && energy !== null) {
      if (traceActive()) {
        const header = cells.find((cell) => columnNumber(cell.column) === fixedColumn && /^Anno\s+(20\d{2})$/i.test(clean(cell.value)));
        const scope = code === "BTA6" ? "NON_DOMESTIC_BT_BTA6" as const : "NON_DOMESTIC_BT_BTA1_5" as const;
        const variant = code === "BTA6" ? {} : { regulatoryVariant: code };
        traceCells({ body, parser: "TIT_TABELLA_3", sheetPath, cells, context: [...(header ? [{ row: header.row, column: header.column }] : []), ...cells.filter((cell) => cell.row === row && !/^[-+\d.,\sEe]*$/.test(cell.value)).map((cell) => ({ row, column: cell.column }))], values: [
          { row, column: columnName(fixedColumn), componentCode: "NETWORK_FIXED", customerScope: scope, originalUnit: "CENT_EUR/POD/YEAR", ...variant },
          { row, column: columnName(fixedColumn + 4), componentCode: "NETWORK_POWER", customerScope: scope, originalUnit: "CENT_EUR/KW/YEAR", ...variant },
          { row, column: columnName(fixedColumn + 8), componentCode: "NETWORK_ENERGY", customerScope: scope, originalUnit: "CENT_EUR/KWH", ...variant },
        ] });
      }
      return { fixed, power, energy, year };
    }
  }
  throw new Error(code === "BTA6" ? "ARERA_BTA6_DISTRIBUTION_VALUE_MISSING" : `ARERA_BTA1_5_DISTRIBUTION_VALUE_MISSING:${code}`);
}

export function parseArera575Bta6DistributionXlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly officialIdentifier?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null; readonly requiredYear?: number }): readonly RegulatoryValueRecord[] {
  const sourceReference = input.sourceReference ?? ARERA_575_TIT_TABLES_URL;
  const sourceSha256 = input.sourceSha256 ?? sourceHash(input.body);
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const values = bta6DistributionValues(input.body);
  if (input.requiredYear !== undefined && values.year !== input.requiredYear) throw new Error("SOURCE_YEAR_NOT_AVAILABLE");
  const year = values.year;
  const base = { tenantId, sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference, officialIdentifier: input.officialIdentifier ?? `${ARERA_575_IDENTIFIER}:TIT:Tabella 3:BTA6`, publicationDate: input.publicationDate ?? "2025-12-30", retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom ?? `${year}-01-01`, effectiveTo: input.effectiveTo === undefined ? `${year + 1}-01-01` : input.effectiveTo, customerScope: "NON_DOMESTIC_BT_BTA6", sourceSha256 };
  return [
    createValue({ ...base, componentCode: "NETWORK_FIXED", originalValue: values.fixed, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `TIT Tabella 3, BTA6 - Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW; quota fissa tariffa ${year}` }),
    createValue({ ...base, componentCode: "NETWORK_POWER", originalValue: values.power, originalUnit: "CENT_EUR/KW/YEAR", applicationBasis: `TIT Tabella 3, BTA6 - Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW; quota potenza tariffa ${year}` }),
    createValue({ ...base, componentCode: "NETWORK_ENERGY", originalValue: values.energy, originalUnit: "CENT_EUR/KWH", applicationBasis: `TIT Tabella 3, BTA6 - Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW; quota energia tariffa ${year}` }),
  ];
}

export const BTA_UP_TO_16_5_CLASSES = ["BTA1", "BTA2", "BTA3", "BTA4", "BTA5"] as const;
export type BtaUpTo165Class = typeof BTA_UP_TO_16_5_CLASSES[number];
const BTA_CLASS_LABEL: Readonly<Record<BtaUpTo165Class, string>> = { BTA1: "fino a 1,5 kW", BTA2: "superiore a 1,5 kW e fino a 3 kW", BTA3: "superiore a 3 kW e fino a 6 kW", BTA4: "superiore a 6 kW e fino a 10 kW", BTA5: "superiore a 10 kW e fino a 16,5 kW" };

/** Tony (30/10, AZIENDA PROTETTA 3 kW): rete "non verificato su ARERA" for business BT up to 16,5 kW. TIT Tabella 3, classes BTA1-BTA5. */
export function parseArera575BtaUpTo165DistributionXlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly officialIdentifier?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly requiredYear?: number }): readonly RegulatoryValueRecord[] {
  const sourceReference = input.sourceReference ?? ARERA_575_TIT_TABLES_URL;
  const sourceSha256 = input.sourceSha256 ?? sourceHash(input.body);
  const tenantId = input.tenantId ?? "tenant_local-demo";
  return BTA_UP_TO_16_5_CLASSES.flatMap((code) => {
    const values = btaDistributionValues(input.body, code);
    if (input.requiredYear !== undefined && values.year !== input.requiredYear) throw new Error("SOURCE_YEAR_NOT_AVAILABLE");
    const year = values.year;
    const basis = `TIT Tabella 3, ${code} - Altre utenze in bassa tensione con potenza disponibile ${BTA_CLASS_LABEL[code]}`;
    const base = { tenantId, sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference, officialIdentifier: `${input.officialIdentifier ?? `${ARERA_575_IDENTIFIER}:TIT:Tabella 3`}:${code}`, publicationDate: input.publicationDate ?? "2025-12-30", retrievedAt: input.retrievedAt, effectiveFrom: `${year}-01-01`, effectiveTo: `${year + 1}-01-01`, customerScope: "NON_DOMESTIC_BT_BTA1_5", regulatoryVariant: code, sourceSha256 };
    return [
      createValue({ ...base, componentCode: "NETWORK_FIXED", originalValue: values.fixed, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `${basis}; quota fissa tariffa ${year}` }),
      createValue({ ...base, componentCode: "NETWORK_POWER", originalValue: values.power, originalUnit: "CENT_EUR/KW/YEAR", applicationBasis: `${basis}; quota potenza tariffa ${year}` }),
      createValue({ ...base, componentCode: "NETWORK_ENERGY", originalValue: values.energy, originalUnit: "CENT_EUR/KWH", applicationBasis: `${basis}; quota energia tariffa ${year}` }),
    ];
  });
}

// Tony (5-6/11, quota fissa BPower 3,56 €/mese against 3,74 billed): the misura of "Altre utenze in bassa tensione" is
// MIS1(INS-RAV) of TIME Tabella 1 plus MIS1(RES) of Tabella 2 (2026: 1.968,26 + 216,43 = 2.184,69 c€/POD/anno = 21,8469 €,
// as the distributors bill it). Tabella 1 alone was 0,18 €/mese short. Both tables sit on the same sheet, each with its own
// "Anno" header row; the MIS1 column of a year is the first one carrying that year in the header above the row.
function bta6MeteringValue(body: Uint8Array, requiredYear?: number): { readonly value: number; readonly year: number; readonly parts: readonly number[] } {
  const shared = xlsxSharedStrings(body);
  const sheet = xlsxSheetNames(body).find((item) => /tabell/i.test(item.name))?.path ?? "xl/worksheets/sheet2.xml";
  const cells = xlsxSheet(body, sheet, shared);
  const labelRows = rowsFromCells(cells).filter((rowNumber) => cells.some((cell) => cell.row === rowNumber && /^Altre utenze in bassa tensione$/i.test(clean(cell.value))));
  if (!labelRows.length) throw new Error("ARERA_BTA6_METERING_ROW_MISSING");
  if (labelRows.length < 2) throw new Error("ARERA_TIME_MIS1_RES_ROW_MISSING");
  const columnNumber = (column: string): number => [...column].reduce((total, character) => total * 26 + character.charCodeAt(0) - 64, 0);
  const columnName = (value: number): string => { let result = ""; let current = value; while (current > 0) { const remainder = (current - 1) % 26; result = String.fromCharCode(65 + remainder) + result; current = Math.floor((current - 1) / 26); } return result; };
  const yearColumnsAbove = (row: number): Map<number, number> => {
    const header = cells.filter((cell) => cell.row < row && /^Anno\s+20\d{2}$/i.test(clean(cell.value)));
    const headerRow = Math.max(...header.map((cell) => cell.row));
    const columns = new Map<number, number>();
    for (const cell of header.filter((item) => item.row === headerRow).sort((a, b) => columnNumber(a.column) - columnNumber(b.column))) {
      const year = Number(/(20\d{2})/.exec(cell.value)?.[1]);
      if (!columns.has(year)) columns.set(year, columnNumber(cell.column));
    }
    return columns;
  };
  const tables = labelRows.slice(0, 2).map((row) => ({ row, columns: yearColumnsAbove(row) }));
  const years = [...tables[0].columns.keys()].sort((a, b) => b - a).filter((year) => requiredYear === undefined || year === requiredYear);
  for (const year of years) {
    const parts = tables.map((table) => { const column = table.columns.get(year); return column === undefined ? null : xlsxNumeric(cells, table.row, columnName(column)); });
    if (parts.every((part): part is number => part !== null)) return { value: parts.reduce((total, part) => total + part, 0), year, parts };
  }
  throw new Error(requiredYear === undefined ? "ARERA_BTA6_METERING_VALUE_MISSING" : "SOURCE_YEAR_NOT_AVAILABLE");
}

export function parseArera575Bta6MeasurementXlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly officialIdentifier?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null; readonly requiredYear?: number }): RegulatoryValueRecord {
  const sourceReference = input.sourceReference ?? ARERA_575_TIME_TABLES_URL;
  const sourceSha256 = input.sourceSha256 ?? sourceHash(input.body);
  const metering = bta6MeteringValue(input.body, input.requiredYear);
  const cents = (value: number) => value.toFixed(2).replace(".", ",");
  return createValue({ tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_ATTACHMENT", sourceReference, officialIdentifier: input.officialIdentifier ?? `${ARERA_575_IDENTIFIER}:TIME:Tabelle 1-2:MIS1`, publicationDate: input.publicationDate ?? "2025-12-30", retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom ?? `${metering.year}-01-01`, effectiveTo: input.effectiveTo === undefined ? `${metering.year + 1}-01-01` : input.effectiveTo, componentCode: "METERING_FIXED", customerScope: "NON_DOMESTIC_BT_BTA6", originalValue: Math.round(metering.value * 100) / 100, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `TABELLE TIME Tabella 1 MIS1(INS-RAV) ${cents(metering.parts[0])} + Tabella 2 MIS1(RES) ${cents(metering.parts[1])} c€/POD/anno; tariffa ${metering.year} uniforme per l'intera categoria ufficiale Altre utenze in bassa tensione, sottoclasse BTA6`, sourceSha256 });
}

export function parseAreraBta6MeasurementHtml(input: { readonly html: string; readonly sourceReference?: string; readonly officialIdentifier?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly requiredYear?: number }): RegulatoryValueRecord {
  const sourceReference = input.sourceReference ?? ARERA_MEASUREMENT_PAGE;
  const rows = tableRows(input.html);
  let rowIndex = rows.findIndex((row) => /^Altre utenze in bassa tensione$/i.test(clean(row[0] ?? "")));
  let row = rowIndex < 0 ? undefined : rows[rowIndex];
  let rowHtml = "";
  if (!row) {
    const rowMatch = /<tr\b[^>]*>[\s\S]*?Altre\s+utenze\s+in\s+bassa\s+tensione[\s\S]*?<\/tr>/i.exec(input.html);
    if (rowMatch) {
      rowHtml = rowMatch[0];
      const values = [...rowMatch[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((match) => stripTags(match[1]));
      row = values;
      rowIndex = -1;
    }
  }
  if (!row) throw new Error("ARERA_BTA6_METERING_ROW_MISSING");
  const yearPositions = new Map<number, number>();
  if (rowIndex >= 0) for (const header of rows.slice(Math.max(0, rowIndex - 4), rowIndex)) for (const [index, value] of header.entries()) {
    const year = /\b(20\d{2})\b/.exec(value)?.[1];
    if (year) yearPositions.set(Number(year), index);
  }
  if (!yearPositions.size) {
    if (!rowHtml) rowHtml = /<tr\b[^>]*>[\s\S]*?Altre\s+utenze\s+in\s+bassa\s+tensione[\s\S]*?<\/tr>/i.exec(input.html)?.[0] ?? "";
    const rowStart = rowHtml ? input.html.indexOf(rowHtml) : -1;
    const before = rowStart >= 0 ? input.html.slice(Math.max(0, input.html.lastIndexOf("<table", rowStart)), rowStart) : input.html;
    const years = [...new Set([...before.matchAll(/\b(20\d{2})\b/g)].map((match) => Number(match[1])))].filter((year) => year >= 2000 && year <= 2200).slice(-4);
    years.forEach((year, index) => yearPositions.set(year, index + 1));
  }
  const orderedYears = [...yearPositions.keys()].sort((left, right) => left - right).slice(0, 4);
  const available = orderedYears.map((year, index) => [year, index + 1] as const).filter(([, index]) => index < row.length && row[index] && row[index].trim() !== "-").sort(([left], [right]) => right - left);
  if (!available.length) throw new Error("ARERA_BTA6_METERING_VALUE_MISSING");
  const [year, index] = available[0];
  if (input.requiredYear !== undefined && year !== input.requiredYear) throw new Error("SOURCE_YEAR_NOT_AVAILABLE");
  const value = parseItalianNumber(row[index]);
  if (!Number.isFinite(value)) throw new Error("ARERA_BTA6_METERING_VALUE_MISSING");
  return createValue({ tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_WEB_PAGE", sourceReference, officialIdentifier: input.officialIdentifier ?? `ARERA_MIS_PAGE:${year}:Altre utenze in bassa tensione`, publicationDate: input.publicationDate ?? `${year - 1}-11-30`, retrievedAt: input.retrievedAt, effectiveFrom: `${year}-01-01`, effectiveTo: `${year + 1}-01-01`, componentCode: "METERING_FIXED", customerScope: "NON_DOMESTIC_BT_BTA6", originalValue: value, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `Tariffa MIS ufficiale ${year} uniforme per l'intera categoria Altre utenze in bassa tensione, sottoclasse BTA6`, sourceSha256: input.sourceSha256 ?? textHash(input.html) });
}

function yearFromText(value: string): number {
  const years = [...value.matchAll(/\b(20\d{2})\b/g)].map((match) => Number(match[1])).filter((year) => year >= 2000 && year <= 2200);
  const year = Math.max(...years);
  if (!Number.isFinite(year)) throw new Error("ARERA_EFFECTIVE_YEAR_MISSING");
  return year;
}

export function parseAreraBta6TransmissionHtml(input: { readonly html: string; readonly sourceReference?: string; readonly officialIdentifier?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null; readonly requiredYear?: number }): RegulatoryValueRecord {
  const sourceReference = input.sourceReference ?? ARERA_TRANSMISSION_PAGE;
  const rows = tableRows(input.html);
  const row = rows.find((cells) => /^d\)\s*Altre utenze in bassa tensione$/i.test(cells[0] ?? ""));
  if (!row) throw new Error("ARERA_BTA6_TRANSMISSION_ROW_MISSING");
  const values = row.slice(1).filter((value) => value.trim() && value.trim() !== "-").map(parseItalianNumber);
  if (values.length < 3) throw new Error("ARERA_BTA6_TRANSMISSION_VALUE_MISSING");
  const year = input.requiredYear ?? yearFromText(input.html);
  return createValue({ tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_WEB_PAGE", sourceReference, officialIdentifier: input.officialIdentifier ?? `ARERA_TRAS_${year}:Altre utenze in bassa tensione`, publicationDate: input.publicationDate ?? "2025-12-29", retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom ?? `${year}-01-01`, effectiveTo: input.effectiveTo === undefined ? `${year + 1}-01-01` : input.effectiveTo, componentCode: "TRANSMISSION_ENERGY", customerScope: "NON_DOMESTIC_BT_BTA6", originalValue: values.at(-1) as number, originalUnit: "CENT_EUR/KWH", applicationBasis: `Tariffa ufficiale di trasmissione ${year}, TRAS_E per l'intera categoria Altre utenze in bassa tensione, sottoclasse BTA6; TRAS_P non applicabile alla bassa tensione`, sourceSha256: input.sourceSha256 ?? textHash(input.html) });
}

/** The TIT workbook of the current year: the one linked from the ARERA distribution page, else the 575/2025 tables. */
async function fetchCurrentTitTables(input: { readonly retrievedAt: string; readonly fetcher?: AreraFetcher; readonly tenantId?: string }): Promise<{ readonly url: string; readonly bytes: Uint8Array; readonly contentType: string }> {
  const fetcher = input.fetcher ?? (fetch as unknown as AreraFetcher);
  const requiredYear = new Date(input.retrievedAt).getUTCFullYear();
  const distributionPage = await fetchOfficialAreraSource(ARERA_DISTRIBUTION_PAGE, fetcher);
  const titAttachment = discoverAreraAttachments(new TextDecoder().decode(distributionPage.bytes), distributionPage.url).find((item) => item.extension === "XLSX" && (/2024\s*[-–]\s*2027/i.test(item.anchorText) || /TIT/i.test(item.url)));
  if (!titAttachment) throw new Error("ARERA_DISTRIBUTION_ATTACHMENT_NOT_FOUND");
  const tit = await fetchOfficialAreraSource(titAttachment.url, fetcher);
  try { parseArera575Bta6DistributionXlsx({ body: tit.bytes, sourceReference: tit.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(tit.bytes), tenantId: input.tenantId, requiredYear }); return tit; }
  catch (error) {
    if (!(error instanceof Error) || !(error.message.includes("DISTRIBUTION_VALUE_MISSING") || error.message === "SOURCE_YEAR_NOT_AVAILABLE")) throw error;
    return await fetchOfficialAreraSource(ARERA_575_TIT_TABLES_URL, fetcher);
  }
}

/** Distribution (TIT Tabella 3), UC3/UC6 (588/2025 Tabella 7) and ARIM (588/2025 Tabella B) of BT other uses up to 16,5 kW. */
export async function fetchOfficialBtaUpTo165Sources(input: { readonly retrievedAt: string; readonly fetcher?: AreraFetcher; readonly tenantId?: string }): Promise<{ readonly distribution: readonly RegulatoryValueRecord[]; readonly uc: readonly RegulatoryValueRecord[]; readonly arim: readonly RegulatoryValueRecord[]; readonly errors: readonly string[] }> {
  const fetcher = input.fetcher ?? (fetch as unknown as AreraFetcher);
  const errors: string[] = [];
  const read = <T>(source: string, run: () => T): T | [] => { try { return run(); } catch (error) { errors.push(`${source}:${error instanceof Error ? error.message : "ARERA_SOURCE_UNREADABLE"}`); return []; } };
  const tit = await fetchCurrentTitTables(input);
  const distribution = read("ARERA_BTA1_5_DISTRIBUTION", () => parseArera575BtaUpTo165DistributionXlsx({ body: tit.bytes, sourceReference: tit.url, officialIdentifier: `ARERA_TIT_ATTACHMENT:${new URL(tit.url).pathname.split("/").pop() ?? "current"}`, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(tit.bytes), tenantId: input.tenantId, requiredYear: new Date(input.retrievedAt).getUTCFullYear() }));
  const tables = await fetchOfficialAreraSource(ARERA_588_TABLES_URL, fetcher);
  const uc = read("ARERA_BTA1_5_UC3_UC6", () => parseArera588BtaUpTo165Uc3Uc6Xlsx({ body: tables.bytes, sourceReference: tables.url, retrievedAt: input.retrievedAt, tenantId: input.tenantId }));
  const arim = read("ARERA_BTA1_5_ARIM", () => parseArera588BtaUpTo165ArimXlsx({ body: tables.bytes, sourceReference: tables.url, retrievedAt: input.retrievedAt, tenantId: input.tenantId }));
  return { distribution, uc, arim, errors };
}

export async function fetchOfficialBta6Sources(input: { readonly retrievedAt: string; readonly fetcher?: AreraFetcher; readonly tenantId?: string }): Promise<AreraBta6SourceValues> {
  const fetcher = input.fetcher ?? (fetch as unknown as AreraFetcher);
  const requiredYear = new Date(input.retrievedAt).getUTCFullYear();
  const distributionPage = await fetchOfficialAreraSource(ARERA_DISTRIBUTION_PAGE, fetcher);
  const titAttachment = discoverAreraAttachments(new TextDecoder().decode(distributionPage.bytes), distributionPage.url).find((item) => item.extension === "XLSX" && (/2024\s*[-–]\s*2027/i.test(item.anchorText) || /TIT/i.test(item.url)));
  if (!titAttachment) throw new Error("ARERA_DISTRIBUTION_ATTACHMENT_NOT_FOUND");
  let tit: { readonly url: string; readonly bytes: Uint8Array; readonly contentType: string };
  try { tit = await fetchOfficialAreraSource(titAttachment.url, fetcher); } catch (error) { throw error; }
  try { parseArera575Bta6DistributionXlsx({ body: tit.bytes, sourceReference: tit.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(tit.bytes), tenantId: input.tenantId, requiredYear }); }
  catch (error) {
    if (!(error instanceof Error) || !(error.message.includes("DISTRIBUTION_VALUE_MISSING") || error.message === "SOURCE_YEAR_NOT_AVAILABLE")) throw error;
    tit = await fetchOfficialAreraSource(ARERA_575_TIT_TABLES_URL, fetcher);
  }
  const metering = await fetchOfficialBtaMetering({ retrievedAt: input.retrievedAt, fetcher, tenantId: input.tenantId, requiredYear });
  const transmission = await fetchOfficialAreraSource(ARERA_TRANSMISSION_PAGE, fetcher);
  const distribution = parseArera575Bta6DistributionXlsx({ body: tit.bytes, sourceReference: tit.url, officialIdentifier: `ARERA_TIT_ATTACHMENT:${new URL(tit.url).pathname.split("/").pop() ?? "current"}`, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(tit.bytes), tenantId: input.tenantId, requiredYear });
  const transmissionRecord = parseAreraBta6TransmissionHtml({ html: new TextDecoder().decode(transmission.bytes), sourceReference: transmission.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(transmission.bytes), tenantId: input.tenantId, requiredYear });
  return { fixed: distribution[0], power: distribution[1], energy: distribution[2], ...metering, transmission: transmissionRecord };
}

export type AreraAttachment = { readonly url: string; readonly extension: "XLS" | "XLSX" | "CSV" | "PDF" | "HTML"; readonly anchorText: string };
export function discoverAreraAttachments(html: string, baseUrl: string = ARERA_227_PAGE): readonly AreraAttachment[] {
  const results: AreraAttachment[] = [];
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = new URL(match[1], baseUrl).toString();
    if (!isAllowedAreraUrl(url)) continue;
    const path = new URL(url).pathname.toLowerCase();
    const extension = path.endsWith(".xlsx") ? "XLSX" : path.endsWith(".xls") ? "XLS" : path.endsWith(".csv") ? "CSV" : path.endsWith(".pdf") ? "PDF" : path.endsWith(".html") || path.endsWith(".htm") ? "HTML" : null;
    if (extension) results.push({ url, extension, anchorText: stripTags(match[2]) });
  }
  return results;
}

type XlsxCell = { readonly value: string; readonly row: number; readonly column: string };

/**
 * Tony 29/11/2026 (Soluzione 2): in test mode the service reports, for each ARERA value, the sheet and the cells the parser
 * actually read. The trace is a side channel: it is collected only inside `withAreraCellTrace`, it never changes what a parser
 * returns, and outside a traced run every trace call returns at once.
 */
export interface AreraTraceCell { readonly cell: string; readonly value: string }
export interface AreraCellTraceEntry {
  readonly parser: string;
  readonly sourceSha256: string;
  readonly sheetPath: string;
  readonly sheetName: string | null;
  readonly cell: string;
  readonly rawValue: string;
  readonly componentCode: RegulatoryValueComponentCode;
  readonly customerScope: RegulatoryCustomerScope;
  readonly originalUnit: string;
  readonly regulatoryVariant?: string;
  /** The cells that chose the row, the column and the unit (row label, year or unit header, sheet title), as read. */
  readonly context: readonly AreraTraceCell[];
}
/** A newer decision read only to check that it confirms the one whose tables are in force (343/2026 for 227/2026). */
export interface AreraConfirmationTraceEntry {
  readonly decision: string;
  readonly effectiveFrom: string | null;
  readonly confirms: string;
  readonly pdfUrl: string | null;
  readonly pdfSha256: string | null;
  readonly outcome: "CONFIRMED" | "NOT_CONFIRMED" | "PDF_NOT_FOUND" | "PDF_UNREADABLE";
  /** Whether the decision text names these decisions (read from the same text the check used, spaces removed). */
  readonly mentions: Readonly<Record<string, boolean>>;
  readonly excerpt: string;
}
interface AreraTraceStore { readonly cells: AreraCellTraceEntry[]; readonly confirmations: AreraConfirmationTraceEntry[] }
interface TraceStorage { run<R>(store: AreraTraceStore, callback: () => R): R; getStore(): AreraTraceStore | undefined }
// This module is also bundled for the browser (bill screens): the Node async context is taken at run time, never imported, and
// where it does not exist (browser) nothing is traced.
let traceStorageInstance: TraceStorage | null | undefined;
function traceStorage(): TraceStorage | null {
  if (traceStorageInstance === undefined) {
    const builtin = (globalThis as { readonly process?: { readonly getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule?.("node:async_hooks") as { readonly AsyncLocalStorage?: new () => TraceStorage } | undefined;
    traceStorageInstance = builtin?.AsyncLocalStorage ? new builtin.AsyncLocalStorage() : null;
  }
  return traceStorageInstance;
}
const traceStore = (): AreraTraceStore | undefined => traceStorage()?.getStore();

/** Runs `run` with the cell trace on; `traced` is false where the runtime has no async context (then nothing is collected). */
export async function withAreraCellTrace<T>(run: () => Promise<T>): Promise<{ readonly result: T; readonly cells: readonly AreraCellTraceEntry[]; readonly confirmations: readonly AreraConfirmationTraceEntry[]; readonly traced: boolean }> {
  const store: AreraTraceStore = { cells: [], confirmations: [] };
  const storage = traceStorage();
  const result = storage ? await storage.run(store, run) : await run();
  return { result, cells: store.cells, confirmations: store.confirmations, traced: storage !== null };
}

const traceActive = (): boolean => traceStore() !== undefined;

function traceSheetName(body: Uint8Array, sheetPath: string): string | null {
  try { return xlsxSheetNames(body).find((item) => item.path === sheetPath)?.name ?? null; } catch { return null; }
}

function traceCells(input: { readonly body: Uint8Array; readonly sourceSha256?: string; readonly parser: string; readonly sheetPath: string; readonly cells: readonly XlsxCell[]; readonly context: readonly { readonly row: number; readonly column: string }[]; readonly values: readonly { readonly row: number; readonly column: string; readonly componentCode: RegulatoryValueComponentCode; readonly customerScope: RegulatoryCustomerScope; readonly originalUnit: string; readonly regulatoryVariant?: string }[] }): void {
  const store = traceStore();
  if (!store) return;
  const sourceSha256 = input.sourceSha256 ?? sourceHash(input.body);
  const sheetName = traceSheetName(input.body, input.sheetPath);
  const context = input.context.map((ref) => ({ cell: `${ref.column}${ref.row}`, value: xlsxCell(input.cells, ref.row, ref.column) }));
  for (const value of input.values) {
    store.cells.push({ parser: input.parser, sourceSha256, sheetPath: input.sheetPath, sheetName, cell: `${value.column}${value.row}`, rawValue: xlsxCell(input.cells, value.row, value.column), componentCode: value.componentCode, customerScope: value.customerScope, originalUnit: value.originalUnit, ...(value.regulatoryVariant === undefined ? {} : { regulatoryVariant: value.regulatoryVariant }), context });
  }
}

const littleEndian16 = (bytes: Uint8Array, offset: number): number => bytes[offset] | (bytes[offset + 1] << 8);
const littleEndian32 = (bytes: Uint8Array, offset: number): number => (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;

function zipEntry(bytes: Uint8Array, wantedName: string): Uint8Array {
  const decoder = new TextDecoder();
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index -= 1) {
    if (littleEndian32(bytes, index) === 0x06054b50) { end = index; break; }
  }
  if (end < 0) throw new Error("ARERA_XLSX_ZIP_INVALID");
  const count = littleEndian16(bytes, end + 10);
  let cursor = littleEndian32(bytes, end + 16);
  for (let index = 0; index < count; index += 1) {
    if (littleEndian32(bytes, cursor) !== 0x02014b50) throw new Error("ARERA_XLSX_CENTRAL_DIRECTORY_INVALID");
    const method = littleEndian16(bytes, cursor + 10);
    const compressedSize = littleEndian32(bytes, cursor + 20);
    const nameLength = littleEndian16(bytes, cursor + 28);
    const extraLength = littleEndian16(bytes, cursor + 30);
    const commentLength = littleEndian16(bytes, cursor + 32);
    const localOffset = littleEndian32(bytes, cursor + 42);
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    if (name === wantedName) {
      if (littleEndian32(bytes, localOffset) !== 0x04034b50) throw new Error("ARERA_XLSX_LOCAL_HEADER_INVALID");
      const localNameLength = littleEndian16(bytes, localOffset + 26);
      const localExtraLength = littleEndian16(bytes, localOffset + 28);
      const payload = bytes.slice(localOffset + 30 + localNameLength + localExtraLength, localOffset + 30 + localNameLength + localExtraLength + compressedSize);
      if (method === 0) return payload;
      if (method === 8) return new Uint8Array(inflateRawSync(payload));
      throw new Error("ARERA_XLSX_COMPRESSION_UNSUPPORTED");
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`ARERA_XLSX_ENTRY_MISSING:${wantedName}`);
}

const xmlDecode = (value: string): string => value
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
  .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
  .replace(/&#([0-9]+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)));

const xmlText = (value: string): string => xmlDecode(value.replace(/<[^>]+>/g, ""));

function xlsxSharedStrings(bytes: Uint8Array): readonly string[] {
  const xml = new TextDecoder().decode(zipEntry(bytes, "xl/sharedStrings.xml"));
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)].map((match) => xmlText([...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((item) => item[1]).join("")));
}

function xlsxSheet(bytes: Uint8Array, name: string, shared: readonly string[]): readonly XlsxCell[] {
  const xml = new TextDecoder().decode(zipEntry(bytes, name));
  const cells: XlsxCell[] = [];
  for (const rowMatch of xml.matchAll(/<row[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/gi)) {
    const row = Number.parseInt(rowMatch[1], 10);
    for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi)) {
      const ref = /\br="([A-Z]+)(\d+)"/.exec(cellMatch[1]);
      if (!ref) continue;
      const type = /\bt="([^"]+)"/.exec(cellMatch[1])?.[1] ?? "";
      const body = cellMatch[2] ?? "";
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body)?.[1] ?? "";
      const inline = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((item) => item[1]).join("");
      const value = type === "s" && raw !== "" ? (shared[Number.parseInt(raw, 10)] ?? "") : type === "inlineStr" ? xmlText(inline) : xmlDecode(raw);
      cells.push({ value, row, column: ref[1] });
    }
  }
  return cells;
}

const xlsxCell = (cells: readonly XlsxCell[], row: number, column: string): string => cells.find((cell) => cell.row === row && cell.column === column)?.value ?? "";
const xlsxNumeric = (cells: readonly XlsxCell[], row: number, column: string): number | null => {
  const value = xlsxCell(cells, row, column).trim();
  if (!value) return null;
  const parsed = Number(value.replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : null;
};

export function assertDomesticFormalTierRatesEqual(componentCode: "ASOS" | "ARIM", rates: readonly number[]): number | null {
  if (rates.length === 0) return null;
  const first = rates[0];
  if (rates.some((rate) => Math.abs(rate - first) > 1e-12)) throw new Error(`${DOMESTIC_TIER_RATE_DIVERGENCE_ERROR}:${componentCode}`);
  return first;
}

function domesticResidentEnergyRow(cells: readonly XlsxCell[]): { readonly row: number; readonly value: number } | null {
  for (const row of rowsFromCells(cells)) {
    const values = cells.filter((cell) => cell.row === row).map((cell) => clean(cell.value));
    const resident = values.some((value) => /\bresidenti?\b/i.test(value)) && !values.some((value) => /\bnon\s*residenti?\b/i.test(value));
    const energy = xlsxNumeric(cells, row, "E");
    if (resident && energy !== null) return { row, value: energy };
  }
  return null;
}

function domesticFormalTierEnergyRates(cells: readonly XlsxCell[]): readonly number[] {
  return rowsFromCells(cells).flatMap((row) => {
    const labels = cells.filter((cell) => cell.row === row).map((cell) => clean(cell.value)).join(" ");
    if (!/(?:scaglion|0\s*(?:-|\u2013|\u2014)\s*1800|oltre\s*1800|1801)/i.test(labels)) return [];
    const energy = xlsxNumeric(cells, row, "E");
    return energy === null ? [] : [energy];
  });
}

const asosVariantFromTitle = (title: string): RegulatoryVariant | null => {
  const normalized = clean(title).toUpperCase();
  if (/CLASSE DI AGEVOLAZIONE:\s*0\b/.test(normalized)) return "ASOS_CLASS_0";
  if (/CLASSE DI AGEVOLAZIONE:\s*ASOS1\b/.test(normalized)) return "ASOS_CLASS_1";
  if (/CLASSE DI AGEVOLAZIONE:\s*ASOS2\b/.test(normalized)) return "ASOS_CLASS_2";
  if (/CLASSE DI AGEVOLAZIONE:\s*ASOS3\b/.test(normalized)) return "ASOS_CLASS_3";
  return null;
};

export function parseAreraAsosBta6ClassesXlsx(input: {
  readonly body: Uint8Array;
  readonly sourceReference: string;
  readonly officialIdentifier: string;
  readonly publicationDate: string;
  readonly retrievedAt: string;
  readonly sourceSha256?: string;
  readonly tenantId?: string;
  readonly effectiveFrom: string;
  readonly effectiveTo?: string | null;
}): readonly RegulatoryValueRecord[] {
  const shared = xlsxSharedStrings(input.body);
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const sourceSha256 = input.sourceSha256 ?? sourceHash(input.body);
  const records: RegulatoryValueRecord[] = [];
  for (let sheetNumber = 1; sheetNumber <= 12; sheetNumber += 1) {
    let cells: readonly XlsxCell[];
    try { cells = xlsxSheet(input.body, `xl/worksheets/sheet${sheetNumber}.xml`, shared); } catch (error) {
      if (error instanceof Error && error.message.startsWith("ARERA_XLSX_ENTRY_MISSING")) break;
      throw error;
    }
    const title = `${xlsxCell(cells, 2, "A")} ${xlsxCell(cells, 3, "A")} ${xlsxCell(cells, 6, "C")}`;
    const regulatoryVariant = asosVariantFromTitle(title);
    if (regulatoryVariant === null) continue;
    const fixed = xlsxNumeric(cells, 20, "C");
    const power = xlsxNumeric(cells, 20, "D");
    const energy = xlsxNumeric(cells, 20, "E");
    if (fixed === null || power === null || energy === null) throw new Error(`ARERA_ASOS_BTA6_CLASS_ROW_MISSING:${regulatoryVariant}`);
    traceCells({ body: input.body, sourceSha256, parser: "ASOS_BTA6_CLASSI", sheetPath: `xl/worksheets/sheet${sheetNumber}.xml`, cells, context: [{ row: 2, column: "A" }, { row: 3, column: "A" }, { row: 6, column: "C" }, ...cells.filter((cell) => cell.row === 20 && !/^[-+\d.,\sEe]*$/.test(cell.value)).map((cell) => ({ row: 20, column: cell.column }))], values: [
      { row: 20, column: "C", componentCode: "ASOS", customerScope: "NON_DOMESTIC_BT_BTA6", originalUnit: "CENT_EUR/POD/YEAR", regulatoryVariant },
      { row: 20, column: "D", componentCode: "ASOS", customerScope: "NON_DOMESTIC_BT_BTA6", originalUnit: "CENT_EUR/KW/YEAR", regulatoryVariant },
      { row: 20, column: "E", componentCode: "ASOS", customerScope: "NON_DOMESTIC_BT_BTA6", originalUnit: "CENT_EUR/KWH", regulatoryVariant },
    ] });
    const basis = `Tabella ASOS ufficiale ${sheetNumber}, ${regulatoryVariant}; riga Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW`;
    const base = { tenantId, sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference: input.sourceReference, officialIdentifier: input.officialIdentifier, publicationDate: input.publicationDate, retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo === undefined ? null : input.effectiveTo, componentCode: "ASOS" as const, customerScope: "NON_DOMESTIC_BT_BTA6" as const, regulatoryVariant, applicationBasis: basis, sourceSha256 };
    records.push(createValue({ ...base, originalValue: fixed, originalUnit: "CENT_EUR/POD/YEAR" }));
    records.push(createValue({ ...base, originalValue: power, originalUnit: "CENT_EUR/KW/YEAR" }));
    records.push(createValue({ ...base, originalValue: energy, originalUnit: "CENT_EUR/KWH" }));
  }
  if (records.length === 0) throw new Error("ARERA_ASOS_BTA6_CLASS_ROWS_MISSING");
  return records;
}

/** Labels near the BTA rows of the ASOS class sheets whose row up to 16,5 kW was not found, for the refresh errors. */
export const ASOS_BTA1_5_DIAGNOSTICS: string[] = [];

/** ASOS of the other BT uses up to 16,5 kW, one row per class sheet, found by its label (Tony 30/10, AZIENDA PROTETTA). */
export function parseAreraAsosBtaUpTo165ClassesXlsx(input: {
  readonly body: Uint8Array;
  readonly sourceReference: string;
  readonly officialIdentifier: string;
  readonly publicationDate: string;
  readonly retrievedAt: string;
  readonly sourceSha256?: string;
  readonly tenantId?: string;
  readonly effectiveFrom: string;
}): readonly RegulatoryValueRecord[] {
  const shared = xlsxSharedStrings(input.body);
  const sourceSha256 = input.sourceSha256 ?? sourceHash(input.body);
  const records: RegulatoryValueRecord[] = [];
  for (let sheetNumber = 1; sheetNumber <= 12; sheetNumber += 1) {
    let cells: readonly XlsxCell[];
    try { cells = xlsxSheet(input.body, `xl/worksheets/sheet${sheetNumber}.xml`, shared); } catch (error) {
      if (error instanceof Error && error.message.startsWith("ARERA_XLSX_ENTRY_MISSING")) break;
      throw error;
    }
    const asosClass = asosVariantFromTitle(`${xlsxCell(cells, 2, "A")} ${xlsxCell(cells, 3, "A")} ${xlsxCell(cells, 6, "C")}`);
    if (asosClass === null || !asosClass.startsWith("ASOS_CLASS_")) continue;
    const rowText = (rowNumber: number) => cells.filter((cell) => cell.row === rowNumber && !/^[-\d.,\s]*$/.test(cell.value)).map((cell) => cell.value).join(" ");
    const tableRows = rowsFromCells(cells).map((rowNumber) => ["", rowText(rowNumber), xlsxCell(cells, rowNumber, "C"), xlsxCell(cells, rowNumber, "D"), xlsxCell(cells, rowNumber, "E")]);
    let classRows: ReadonlyMap<BtaUpTo165Class, readonly string[]>;
    try { classRows = btaUpTo165ClassRows(tableRows, (row) => [row[2], row[3], row[4]].every((value) => value !== undefined && Number.isFinite(Number(clean(value).replace(",", "."))) && clean(value) !== ""), "ARERA_ASOS_BTA1_5"); }
    catch (error) { ASOS_BTA1_5_DIAGNOSTICS.push(`${asosClass}:${error instanceof Error ? error.message : "ROWS"}`.slice(0, 600)); continue; }
    for (const [tariffClass, row] of classRows) {
      const regulatoryVariant = `${asosClass as "ASOS_CLASS_0" | "ASOS_CLASS_1" | "ASOS_CLASS_2" | "ASOS_CLASS_3"}_${tariffClass}` as const;
      const base = { tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference: input.sourceReference, officialIdentifier: input.officialIdentifier, publicationDate: input.publicationDate, retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom, effectiveTo: null, componentCode: "ASOS" as const, customerScope: "NON_DOMESTIC_BT_BTA1_5" as const, regulatoryVariant, applicationBasis: `Tabella ASOS ufficiale ${sheetNumber}, ${asosClass}, ${tariffClass}; riga ${clean(row[1] ?? "")}`, sourceSha256 };
      records.push(createValue({ ...base, originalValue: Number(clean(row[2] ?? "").replace(",", ".")), originalUnit: "CENT_EUR/POD/YEAR" }));
      records.push(createValue({ ...base, originalValue: Number(clean(row[3] ?? "").replace(",", ".")), originalUnit: "CENT_EUR/KW/YEAR" }));
      records.push(createValue({ ...base, originalValue: Number(clean(row[4] ?? "").replace(",", ".")), originalUnit: "CENT_EUR/KWH" }));
    }
  }
  if (records.length === 0) throw new Error("ARERA_ASOS_BTA1_5_CLASS_ROWS_MISSING");
  return records;
}

export function parseAreraDomesticAsosArimXlsx(input: {
  readonly body: Uint8Array;
  readonly sourceReference: string;
  readonly officialIdentifier: string;
  readonly publicationDate: string;
  readonly retrievedAt: string;
  readonly sourceSha256: string;
  readonly tenantId: string;
  readonly effectiveFrom: string;
  readonly effectiveTo?: string | null;
  readonly confirmationSource?: string | null;
}): readonly RegulatoryValueRecord[] {
  const shared = xlsxSharedStrings(input.body);
  const records: RegulatoryValueRecord[] = [];
  for (let sheetNumber = 1; sheetNumber <= 12; sheetNumber += 1) {
    let cells: readonly XlsxCell[];
    try { cells = xlsxSheet(input.body, `xl/worksheets/sheet${sheetNumber}.xml`, shared); } catch (error) {
      if (error instanceof Error && error.message.startsWith("ARERA_XLSX_ENTRY_MISSING")) break;
      throw error;
    }
    const title = `${xlsxCell(cells, 2, "A")} ${xlsxCell(cells, 3, "A")} ${xlsxCell(cells, 6, "C")}`.toUpperCase();
    const componentCode = title.includes("ARIM") ? "ARIM" : title.includes("ASOS") ? "ASOS" : null;
    if (!componentCode) continue;
    const tierRates = domesticFormalTierEnergyRates(cells);
    assertDomesticFormalTierRatesEqual(componentCode, tierRates);
    const resident = domesticResidentEnergyRow(cells);
    if (!resident) continue;
    const applicationBasis = `${DOMESTIC_EQUAL_RATE_APPLICATION_BASIS}; ${DOMESTIC_FORMAL_TIER_PROVENANCE}; ${componentCode} quota energia domestica residente; Tabella ufficiale ${sheetNumber}`;
    records.push(createValue({
      tenantId: input.tenantId,
      sourceType: "OFFICIAL_ATTACHMENT",
      sourceReference: input.sourceReference,
      officialIdentifier: input.officialIdentifier,
      publicationDate: input.publicationDate,
      retrievedAt: input.retrievedAt,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo === undefined ? null : input.effectiveTo,
      componentCode,
      customerScope: "DOMESTIC_RESIDENT_BT",
      originalValue: resident.value,
      originalUnit: "CENT_EUR/KWH",
      applicationBasis,
      sourceSha256: input.sourceSha256,
      confirmationSource: input.confirmationSource,
    }));
  }
  // Table B in the official 588/2025 workbook is the ARIM table but does not
  // repeat the component name in the sheet title. Resolve its domestic row by
  // structure, while retaining the same equal-rate divergence guard.
  if (!records.some((record) => record.componentCode === "ARIM")) {
    let cells: readonly XlsxCell[];
    try { cells = xlsxSheet(input.body, "xl/worksheets/sheet6.xml", shared); } catch (error) {
      if (error instanceof Error && error.message.startsWith("ARERA_XLSX_ENTRY_MISSING")) cells = [];
      else throw error;
    }
    if (cells.length > 0) {
      assertDomesticFormalTierRatesEqual("ARIM", domesticFormalTierEnergyRates(cells));
      const resident = domesticResidentEnergyRow(cells);
      if (resident) records.push(createValue({
        tenantId: input.tenantId,
        sourceType: "OFFICIAL_ATTACHMENT",
        sourceReference: input.sourceReference,
        officialIdentifier: input.officialIdentifier,
        publicationDate: input.publicationDate,
        retrievedAt: input.retrievedAt,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo === undefined ? null : input.effectiveTo,
        componentCode: "ARIM",
        customerScope: "DOMESTIC_RESIDENT_BT",
        originalValue: resident.value,
        originalUnit: "CENT_EUR/KWH",
        applicationBasis: `${DOMESTIC_EQUAL_RATE_APPLICATION_BASIS}; ${DOMESTIC_FORMAL_TIER_PROVENANCE}; ARIM quota energia domestica residente; Tabella B ufficiale`,
        sourceSha256: input.sourceSha256,
        confirmationSource: input.confirmationSource,
      }));
    }
  }
  return records;
}

export function parseArera588DomesticAsosArimXlsx(input: {
  readonly body: Uint8Array;
  readonly sourceReference?: string;
  readonly publicationDate?: string;
  readonly retrievedAt: string;
  readonly sourceSha256?: string;
  readonly tenantId?: string;
  readonly effectiveTo?: string | null;
}): readonly RegulatoryValueRecord[] {
  return parseAreraDomesticAsosArimXlsx({
    body: input.body,
    sourceReference: input.sourceReference ?? ARERA_588_TABLES_URL,
    officialIdentifier: `${ARERA_588_IDENTIFIER}:DOMESTIC_RESIDENT_BT`,
    publicationDate: input.publicationDate ?? "2025-12-30",
    retrievedAt: input.retrievedAt,
    sourceSha256: input.sourceSha256 ?? sourceHash(input.body),
    tenantId: input.tenantId ?? "tenant_local-demo",
    effectiveFrom: "2026-01-01",
    effectiveTo: input.effectiveTo,
    confirmationSource: `${ARERA_98_PDF_URL};${ARERA_227_PDF_URL}`,
  });
}

/** Tony (30/10, refresh errors ARIM|DOMESTIC_NON_RESIDENT_BT): the decision in force confirms ARIM, so the non-resident
 *  households' ARIM (quota fissa and quota energia) is read from the 588/2025 Tabella B row "non residenti". */
export function parseArera588DomesticNonResidentArimXlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string }): readonly RegulatoryValueRecord[] {
  const cells = xlsxSheet(input.body, "xl/worksheets/sheet6.xml", xlsxSharedStrings(input.body));
  const candidates = rowsFromCells(cells).filter((rowNumber) => /non\s+resident/i.test(`${xlsxCell(cells, rowNumber, "A")} ${xlsxCell(cells, rowNumber, "B")}`) && xlsxNumeric(cells, rowNumber, "E") !== null);
  const row = candidates.find((rowNumber) => xlsxNumeric(cells, rowNumber, "C") !== null) ?? candidates[0];
  if (row === undefined) throw new Error("ARERA_588_NON_RESIDENT_ARIM_ROW_MISSING");
  // An empty quota fissa column is a quota without aliquota, archived as 0 like the BT business rows (Tony 30/10).
  const fixed = xlsxNumeric(cells, row, "C") ?? 0;
  const energy = xlsxNumeric(cells, row, "E") as number;
  const base = { tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference: input.sourceReference ?? ARERA_588_TABLES_URL, officialIdentifier: `${ARERA_588_IDENTIFIER}:Tabella B:DOMESTIC_NON_RESIDENT_BT:OPEN_UNTIL_SUPERSEDED`, publicationDate: "2025-12-30", retrievedAt: input.retrievedAt, effectiveFrom: "2026-01-01", effectiveTo: null, componentCode: "ARIM" as const, customerScope: "DOMESTIC_NON_RESIDENT_BT" as const, sourceSha256: input.sourceSha256 ?? sourceHash(input.body), confirmationSource: `${ARERA_98_PDF_URL};${ARERA_227_PDF_URL}`, applicationBasis: `Tabella B ARIM della deliberazione 588/2025/R/com; riga ${clean(`${xlsxCell(cells, row, "A")} ${xlsxCell(cells, row, "B")}`)}; valori dal 01/01/2026 confermati dalle deliberazioni 98/2026/R/com e 227/2026/R/com` };
  return [
    createValue({ ...base, originalValue: fixed, originalUnit: "CENT_EUR/POD/YEAR", ...(xlsxNumeric(cells, row, "C") === null ? { applicationBasis: `${base.applicationBasis}; colonna priva di aliquota` } : {}) }),
    createValue({ ...base, originalValue: energy, originalUnit: "CENT_EUR/KWH" }),
  ];
}

/** Whether a decision's text says the values of `previous` are confirmed ("... della deliberazione 227/2026/R/com, sono confermati"). */
// Why a newer decision was not taken as confirming the one in force, for the refresh errors (Tony 30/10, 343/2026).
let lastConfirmationCheck = "";
interface AreraConfirmation { readonly url: string; readonly sourceSha256: string; readonly adoptedOn: string | null }
export const areraDecisionAdoptionDate = (text: string): string | null => {
  // "DELIBERAZIONE 29 SETTEMBRE 2026 343/2026/R/com": the date heading the decision's PDF (read without spaces), else its page.
  const match = /deliberazione\s*(\d{1,2})\s*(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\s*(20\d{2})/i.exec(text);
  if (!match) return null;
  const date = `${match[3]}-${String(italianMonths[match[2].toLowerCase()]).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  return Number.isFinite(Date.parse(date)) ? date : null;
};
async function decisionConfirms(html: string, previous: string, fetcher: AreraFetcher, traced?: { readonly decision: string; readonly effectiveFrom: string | null }): Promise<AreraConfirmation | null> {
  const text = discoverAreraAttachments(html).find((item) => item.extension === "PDF" && /-R-com\.pdf$/i.test(item.url)) ?? discoverAreraAttachments(html).find((item) => item.extension === "PDF");
  const trace = traced ? traceStore() : undefined;
  const note = (entry: Omit<AreraConfirmationTraceEntry, "decision" | "effectiveFrom" | "confirms">) => { if (trace && traced) trace.confirmations.push({ decision: traced.decision, effectiveFrom: traced.effectiveFrom, confirms: previous, ...entry }); };
  if (!text) { lastConfirmationCheck = "PDF_NOT_FOUND"; note({ pdfUrl: null, pdfSha256: null, outcome: "PDF_NOT_FOUND", mentions: {}, excerpt: "" }); return null; }
  try {
    const pdf = await fetchOfficialAreraSource(text.url, fetcher);
    const { text: compact, status, reason } = pdfCompactText(pdf.bytes);
    // 343/2026 art. 1.1: "... di cui alla Tabella 1 allegata alla deliberazione 227/2026/R/com, sono confermati."
    const confirms = /sonoconfermat/i.test(compact) && compact.includes(previous.replace(/\s+/g, ""));
    if (!confirms) { const at = Math.max(0, compact.search(/confermat/i)); lastConfirmationCheck = `TEXT_UNREAD:len=${compact.length}:${compact ? compact.slice(at, at + 120) : `${status}:${reason ?? ""}`}`; }
    if (trace) {
      const at = Math.max(0, compact.search(/sonoconfermat/i));
      note({ pdfUrl: pdf.url, pdfSha256: sourceHash(pdf.bytes), outcome: confirms ? "CONFIRMED" : "NOT_CONFIRMED", mentions: Object.fromEntries([previous, ARERA_588_IDENTIFIER].map((identifier) => [identifier, compact.includes(identifier.replace(/\s+/g, ""))])), excerpt: compact.slice(Math.max(0, at - 160), at + 40) });
    }
    return confirms ? { url: pdf.url, sourceSha256: sourceHash(pdf.bytes), adoptedOn: areraDecisionAdoptionDate(compact) ?? areraDecisionAdoptionDate(stripTags(html)) } : null;
  } catch (error) { lastConfirmationCheck = `PDF_UNREADABLE:${error instanceof Error ? error.message : "ERROR"}`; note({ pdfUrl: text.url, pdfSha256: null, outcome: "PDF_UNREADABLE", mentions: {}, excerpt: "" }); return null; }
}

/**
 * Tony 23/12/2026 (aggiornamento automatico dei dati ufficiali, «corretta sostituzione temporale dei valori»): a decision
 * that only confirms the values in force (343/2026 from 01/10/2026) is recorded as their source from its own start. Each
 * open-ended value that began earlier gets a version dated from the confirming decision, with its document, fingerprint and
 * date, and the tables it confirms as confirmationSource; the refresh then bounds the previous version at that start. The
 * value is never changed. Without the decision's date nothing is dated (the quarter stays not determinable).
 */
export function confirmedFromDecision(record: RegulatoryValueRecord, confirmation: { readonly identifier: string; readonly effectiveFrom: string; readonly url: string; readonly sourceSha256: string; readonly adoptedOn: string }): RegulatoryValueRecord {
  if (record.effectiveTo !== null || Date.parse(record.effectiveFrom) >= Date.parse(confirmation.effectiveFrom)) return record;
  return createValue({ tenantId: record.tenantId, sourceType: "OFFICIAL_ATTACHMENT", sourceReference: confirmation.url, officialIdentifier: `${confirmation.identifier}:conferma:${record.officialIdentifier}`, publicationDate: confirmation.adoptedOn, retrievedAt: record.retrievedAt, effectiveFrom: confirmation.effectiveFrom, effectiveTo: null, componentCode: record.componentCode, customerScope: record.customerScope, regulatoryVariant: record.regulatoryVariant, originalValue: record.originalValue, originalUnit: record.originalUnit, applicationBasis: `${record.applicationBasis}; dal ${confirmation.effectiveFrom.split("-").reverse().join("/")} confermato dall'art. 1.1 della deliberazione ${confirmation.identifier} del ${confirmation.adoptedOn.split("-").reverse().join("/")} (valore e unità invariati)`, sourceSha256: confirmation.sourceSha256, conversionProvenance: record.conversionProvenance, carriedForwardFrom: record.id, confirmationSource: [record.sourceReference, record.confirmationSource].filter(Boolean).join(";"), authority: record.authority, publishedBy: record.publishedBy === undefined ? undefined : "ARERA", calculatedBy: record.calculatedBy === undefined ? undefined : "ARERA", officialName: record.officialName, contractPassThroughRequired: record.contractPassThroughRequired, referenceDomain: record.referenceDomain });
}

/** Record the Q2 and Q3 ARIM carry-forward only when the corresponding official PDF explicitly confirms table 6 of 588/2025. */
async function traceHistoricalArimConfirmations(decisions: readonly { readonly identifier: string; readonly effectiveFrom: string }[], fetcher: AreraFetcher): Promise<void> {
  const trace = traceStore();
  if (!trace) return;
  // The Q1 tariff table comes from 588/2025; keep its resolution PDF in the dry-run downloads too.
  try { await fetchOfficialAreraSource(ARERA_588_PDF_URL, fetcher); } catch { /* The workbook and the remaining quarter checks still run. */ }
  const sources = [
    { decision: ARERA_98_IDENTIFIER, effectiveFrom: "2026-04-01", pdfUrl: "https://www.arera.it/fileadmin/allegati/docs/26/98-2026-R-com_corretta.pdf" },
    { decision: ARERA_227_IDENTIFIER, effectiveFrom: "2026-07-01", pdfUrl: ARERA_227_PDF_URL },
  ] as const;
  for (const source of sources) {
    if (!decisions.some((item) => item.identifier === source.decision && item.effectiveFrom === source.effectiveFrom)) continue;
    try {
      const pdf = await fetchOfficialAreraSource(source.pdfUrl, fetcher);
      const parsed = pdfCompactText(pdf.bytes);
      const section = /1\.3IvaloridellacomponentetariffariaARIM.{0,400}?sonoconfermati/i.exec(parsed.text)?.[0] ?? "";
      const confirms = parsed.status === "AVAILABLE" && parsed.text.toLowerCase().includes(source.decision.toLowerCase()) && section.includes(ARERA_588_IDENTIFIER);
      trace.confirmations.push({ decision: source.decision, effectiveFrom: source.effectiveFrom, confirms: ARERA_588_IDENTIFIER, pdfUrl: pdf.url, pdfSha256: sourceHash(pdf.bytes), outcome: confirms ? "CONFIRMED" : "NOT_CONFIRMED", mentions: { [ARERA_588_IDENTIFIER]: section.includes(ARERA_588_IDENTIFIER) }, excerpt: section.slice(0, 400) });
    } catch {
      trace.confirmations.push({ decision: source.decision, effectiveFrom: source.effectiveFrom, confirms: ARERA_588_IDENTIFIER, pdfUrl: source.pdfUrl, pdfSha256: null, outcome: "PDF_UNREADABLE", mentions: {}, excerpt: "" });
    }
  }
}

/** The decisions an ARERA tariff page lists with their start ("dal 01.10.26: delibera 343/2026/R/com"), newest first, up to `retrievedAt`. */
export function discoverAreraSystemChargeDecisions(html: string, retrievedAt: string, baseUrl: string = ARERA_SYSTEM_CHARGES_PAGE): readonly { readonly url: string; readonly identifier: string; readonly effectiveFrom: string }[] {
  const at = Date.parse(retrievedAt);
  const found = new Map<string, { readonly url: string; readonly identifier: string; readonly effectiveFrom: string }>();
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']*\/atti-e-provvedimenti\/dettaglio\/(\d{2})\/(\d+)-\d{2}[^"']*)["']/gi)) {
    // The start date is the last "dal ..." written just before the link, in the same list item.
    const before = stripTags(html.slice(Math.max(0, (match.index ?? 0) - 400), match.index ?? 0));
    const date = [...before.matchAll(/\bdal\s+0?(\d{1,2})[./\s](0?\d{1,2}|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)[./\s](\d{2,4})/gi)].at(-1);
    if (!date) continue;
    const month = /^\d/.test(date[2]) ? Number(date[2]) : italianMonths[date[2].toLowerCase()];
    const year = Number(date[3].length === 2 ? `20${date[3]}` : date[3]);
    const effectiveFrom = `${year}-${String(month).padStart(2, "0")}-${date[1].padStart(2, "0")}`;
    if (!Number.isFinite(Date.parse(effectiveFrom)) || Date.parse(effectiveFrom) > at) continue;
    const url = new URL(match[1], baseUrl).toString();
    if (!isAllowedAreraUrl(url)) continue;
    const identifier = `${match[3]}/20${match[2]}/R/com`;
    const previous = found.get(url);
    if (!previous || previous.effectiveFrom < effectiveFrom) found.set(url, { url, identifier, effectiveFrom });
  }
  return [...found.values()].sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom));
}

export function discoverAreraCurrentEffectiveFrom(html: string, retrievedAt: string): string {
  const at = Date.parse(retrievedAt);
  if (!Number.isFinite(at)) throw new Error("ARERA_RETRIEVAL_DATE_INVALID");
  const dates = [...html.matchAll(/\bdal\s+0?(\d{1,2})[./](0?\d{1,2})[./](\d{2,4})/gi)].map((match) => {
    const year = Number(match[3].length === 2 ? `20${match[3]}` : match[3]);
    const month = Number(match[2]);
    const day = Number(match[1]);
    const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return { iso, time: Date.parse(`${iso}T00:00:00.000Z`) };
  }).filter((item) => Number.isFinite(item.time) && item.time <= at).sort((left, right) => right.time - left.time);
  if (dates.length === 0) throw new Error("ARERA_EFFECTIVE_FROM_NOT_DISCOVERED");
  return dates[0].iso;
}

function parseArera227Xlsx(input: { readonly body: Uint8Array; readonly sourceReference: string; readonly publicationDate: string; readonly retrievedAt: string; readonly sourceSha256: string; readonly tenantId: string; readonly effectiveFrom: string; readonly officialIdentifier?: string }): readonly RegulatoryValueRecord[] {
  const shared = xlsxSharedStrings(input.body);
  const officialIdentifier = input.officialIdentifier ?? ARERA_227_IDENTIFIER;
  // Not every attachment of a decision carries the ASOS tables of the BTA6 classes: one without them still gives its
  // domestic ASOS and ARIM rows (Tony, 28/10: the whole ARERA refresh stopped on ARERA_ASOS_BTA6_CLASS_ROWS_MISSING).
  const bta6Classes = (() => {
    try { return parseAreraAsosBta6ClassesXlsx({ ...input, officialIdentifier, effectiveFrom: input.effectiveFrom, effectiveTo: null }); } catch (error) {
      if (error instanceof Error && error.message === "ARERA_ASOS_BTA6_CLASS_ROWS_MISSING") return [];
      throw error;
    }
  })();
  const upTo165Classes = (() => {
    // The rows up to 16,5 kW never stop the domestic and BTA6 rows: a layout not read leaves their domains failing in the refresh.
    try { return parseAreraAsosBtaUpTo165ClassesXlsx({ ...input, officialIdentifier, effectiveFrom: input.effectiveFrom }); } catch { return []; }
  })();
  const records: RegulatoryValueRecord[] = [...bta6Classes, ...upTo165Classes];
  for (let sheetNumber = 1; sheetNumber <= 12; sheetNumber += 1) {
    const sheetName = `xl/worksheets/sheet${sheetNumber}.xml`;
    let cells: readonly XlsxCell[];
    try { cells = xlsxSheet(input.body, sheetName, shared); } catch (error) {
      if (error instanceof Error && error.message.startsWith("ARERA_XLSX_ENTRY_MISSING")) break;
      throw error;
    }
    const title = `${xlsxCell(cells, 2, "A")} ${xlsxCell(cells, 6, "C")}`;
    const componentCode = title.includes("ARIM") ? "ARIM" : title.includes("ASOS") ? "ASOS" : null;
    if (!componentCode) continue;
    assertDomesticFormalTierRatesEqual(componentCode, domesticFormalTierEnergyRates(cells));
    for (const [row, scope, fixedColumn] of [[10, "DOMESTIC_RESIDENT_BT", "C"], [11, "DOMESTIC_NON_RESIDENT_BT", "C"]] as const) {
      const energy = xlsxNumeric(cells, row, "E");
      const fixed = xlsxNumeric(cells, row, fixedColumn);
      const applicationBasis = scope === "DOMESTIC_RESIDENT_BT"
        ? `${DOMESTIC_EQUAL_RATE_APPLICATION_BASIS}; ${DOMESTIC_FORMAL_TIER_PROVENANCE}; Tabella ufficiale ${componentCode}; riga ${scope}`
        : componentCode === "ARIM"
          ? `Tabella B ufficiale ${componentCode}; valori confermati dal 01/07/2026, precedentemente in vigore secondo la fonte richiamata ${officialIdentifier}`
          : `Tabella A ufficiale ${componentCode}; classe di agevolazione 0; riga ${scope}`;
      if (fixed !== null) records.push(createValue({ tenantId: input.tenantId, sourceType: "OFFICIAL_ATTACHMENT", sourceReference: input.sourceReference, officialIdentifier, publicationDate: input.publicationDate, retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom, effectiveTo: null, componentCode, customerScope: scope, originalValue: fixed, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis, sourceSha256: input.sourceSha256 }));
      if (energy !== null) records.push(createValue({ tenantId: input.tenantId, sourceType: "OFFICIAL_ATTACHMENT", sourceReference: input.sourceReference, officialIdentifier, publicationDate: input.publicationDate, retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom, effectiveTo: null, componentCode, customerScope: scope, originalValue: energy, originalUnit: "CENT_EUR/KWH", applicationBasis, sourceSha256: input.sourceSha256 }));
    }
  }
  if (records.length === 0) throw new Error("ARERA_227_XLSX_STRUCTURED_ROWS_MISSING");
  return records;
}

export function inspectAreraDomestic2026Xlsx(body: Uint8Array): { readonly sheetNames: readonly string[]; readonly periods: readonly string[]; readonly components: readonly string[]; readonly units: readonly string[] } {
  const shared = xlsxSharedStrings(body);
  const sheetNames: string[] = [];
  const periods: string[] = [];
  const components = new Set<string>();
  const units = new Set<string>();
  for (let sheetNumber = 1; sheetNumber <= 12; sheetNumber += 1) {
    let cells: readonly XlsxCell[];
    try { cells = xlsxSheet(body, `xl/worksheets/sheet${sheetNumber}.xml`, shared); } catch (error) {
      if (error instanceof Error && error.message.startsWith("ARERA_XLSX_ENTRY_MISSING")) break;
      throw error;
    }
    const period = xlsxCell(cells, 2, "B") || xlsxCell(cells, 2, "A");
    if (period) { sheetNames.push(period); periods.push(period); }
    /*
    for (const row of [11, 12]) for (const column of ["B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"]) {
      const value = xlsxCell(cells, row, column).trim();
      if (value && /(?:dispacciamento|σ[123]|UC3|UC6|ASOS|ARIM|quota|euro|€/i/.test(value)) components.add(value);
    }
    */
    for (const row of [11, 12]) for (const column of ["B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"]) {
      const value = xlsxCell(cells, row, column).trim();
      if (value) components.add(value);
    }
    for (const row of [14, 15, 16]) {
      const value = xlsxCell(cells, row, "B").trim();
      if (value) units.add(value);
    }
  }
  return { sheetNames, periods, components: [...components], units: [...units] };
}

export interface AreraDomesticJulyComponent {
  readonly rowIndex: number;
  readonly column: string;
  readonly officialLabel: string;
  readonly valuePresent: boolean;
  readonly originalValue: number | null;
  readonly originalUnit: string | null;
  readonly normalizedValue: number | null;
  readonly normalizedUnit: string | null;
  readonly section: string;
  readonly componentCode: RegulatoryValueComponentCode | null;
}

export interface AreraDomesticJulyDiagnostic {
  readonly sheetName: string;
  readonly rowCount: number;
  readonly componentCount: number;
  readonly unmappedCount: number;
  readonly rows: readonly AreraDomesticJulyComponent[];
}

const julyUnitForColumn = (column: string, row: number): string | null => {
  if ([14, 24].includes(row) && ["C", "F", "G", "H", "I", "J", "K", "L"].includes(column)) return "EUR/KWH";
  if ([15, 25].includes(row) && ["D", "I", "J", "K", "L"].includes(column)) return "EUR/POD/YEAR";
  if ([16, 26].includes(row) && ["E", "H", "I", "L"].includes(column)) return "EUR/KW/YEAR";
  return null;
};

const julyCodeForColumn = (column: string, row: number): RegulatoryValueComponentCode | null => {
  if (column === "C" && row === 14) return "DISPATCHING_TOTAL";
  if (column === "D" && row === 15) return "NETWORK_FIXED";
  if (column === "E" && row === 16) return "NETWORK_POWER";
  if (column === "F" && row === 14) return "TRANSMISSION_ENERGY";
  if (column === "G" && row === 14) return "UC3";
  if (column === "H" && row === 14) return "UC6";
  if (column === "H" && row === 16) return "UC6";
  if (column === "J" && row === 14) return "ASOS";
  if (column === "K" && row === 14) return "ARIM";
  return null;
};

const julyLabelForColumn = (column: string, row: number): string => {
  const labels: Record<string, string> = {
    C: row === 14 ? "Corrispettivo di dispacciamento" : "Quota energia — dispacciamento",
    D: "Tariffa uso rete elettrica — σ1 / quota fissa",
    E: "Tariffa uso rete elettrica — σ2 / quota potenza",
    F: "Tariffa uso rete elettrica — σ3 / quota energia trasmissione",
    G: "Oneri generali di sistema — UC3",
    H: row === 16 ? "Oneri generali di sistema — UC6 / quota potenza" : "Oneri generali di sistema — UC6 / quota energia",
    I: row === 15 ? "Totale tariffa uso rete — quota fissa" : row === 16 ? "Totale tariffa uso rete — quota potenza" : "Totale tariffa uso rete — quota energia",
    J: "Oneri generali di sistema — ASOS",
    K: "Oneri generali di sistema — ARIM",
    L: row === 15 ? "Totale oneri generali di sistema — quota fissa" : row === 16 ? "Totale oneri generali di sistema — quota potenza" : "Totale oneri generali di sistema — quota energia",
  };
  return labels[column] ?? `Voce ufficiale colonna ${column}`;
};

function xlsxSheetNames(body: Uint8Array): readonly { readonly name: string; readonly path: string }[] {
  const workbook = new TextDecoder().decode(zipEntry(body, "xl/workbook.xml"));
  // Each sheet's file is named by the workbook relationships, not by its position: a month ARERA inserts at the front of
  // the workbook gets the next file number (sheet9.xml) while it is the first tab.
  let targets = new Map<string, string>();
  try {
    const rels = new TextDecoder().decode(zipEntry(body, "xl/_rels/workbook.xml.rels"));
    targets = new Map([...rels.matchAll(/<Relationship\b[^>]*>/gi)].map((match) => [/\bId="([^"]+)"/.exec(match[0])?.[1] ?? "", /\bTarget="([^"]+)"/.exec(match[0])?.[1] ?? ""]));
  } catch { /* no relationships part: sheets follow their position */ }
  return [...workbook.matchAll(/<sheet\b[^>]*>/gi)].flatMap((match, index) => {
    const name = /\bname="([^"]+)"/.exec(match[0])?.[1];
    if (name === undefined) return [];
    const target = targets.get(/\br:id="([^"]+)"/.exec(match[0])?.[1] ?? "");
    const path = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : `xl/worksheets/sheet${index + 1}.xml`;
    return [{ name: xmlDecode(name), path }];
  });
}

export function parseAreraDomesticJuly2026Xlsx(body: Uint8Array): AreraDomesticJulyDiagnostic {
  const shared = xlsxSharedStrings(body);
  const sheet = xlsxSheetNames(body).find((item) => clean(item.name).toLowerCase() === "luglio 2026");
  if (!sheet) throw new Error("ARERA_JULY_2026_SHEET_MISSING");
  const cells = xlsxSheet(body, sheet.path, shared);
  const rows: AreraDomesticJulyComponent[] = [];
  for (const row of [14, 15, 16, 24, 25, 26]) {
    const section = row < 20 ? "DOMESTIC_RESIDENT_BT" : "DOMESTIC_NON_RESIDENT_BT";
    for (const column of ["C", "D", "E", "F", "G", "H", "I", "J", "K", "L"]) {
      const raw = xlsxCell(cells, row, column).trim();
      if (!raw || raw === "-") continue;
      const value = xlsxNumeric(cells, row, column);
      if (value === null) continue;
      const unit = julyUnitForColumn(column, row);
      const code = section === "DOMESTIC_RESIDENT_BT" ? julyCodeForColumn(column, row) : null;
      const normalized = unit ? normalizeRegulatoryUnit(value, unit) : null;
      rows.push({ rowIndex: row, column, officialLabel: julyLabelForColumn(column, row), valuePresent: true, originalValue: value, originalUnit: unit, normalizedValue: normalized?.value ?? null, normalizedUnit: normalized?.unit ?? null, section, componentCode: code });
    }
  }
  return { sheetName: sheet.name, rowCount: rows.length, componentCount: rows.length, unmappedCount: rows.filter((row) => row.componentCode === null).length, rows };
}

export function parseArera227StructuredAttachment(input: { readonly body: string | Uint8Array; readonly contentType?: string; readonly sourceReference: string; readonly publicationDate: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly officialIdentifier?: string }): readonly RegulatoryValueRecord[] {
  const type = (input.contentType ?? "").toLowerCase();
  const isSpreadsheet = type.includes("spreadsheet") || /\.(?:xls|xlsx)(?:$|\?)/i.test(input.sourceReference);
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const sourceSha256 = input.sourceSha256 ?? textHash(typeof input.body === "string" ? input.body : new TextDecoder().decode(input.body));
  if (isSpreadsheet) {
    if (!(input.body instanceof Uint8Array) || !/\.xlsx(?:$|\?)/i.test(input.sourceReference)) throw new Error("ARERA_227_STRUCTURED_PARSE_BLOCKED");
    if (!input.effectiveFrom) throw new Error("ARERA_EFFECTIVE_FROM_REQUIRED");
    return parseArera227Xlsx({ body: input.body, sourceReference: input.sourceReference, publicationDate: input.publicationDate, retrievedAt: input.retrievedAt, sourceSha256, tenantId, effectiveFrom: input.effectiveFrom, ...(input.officialIdentifier ? { officialIdentifier: input.officialIdentifier } : {}) });
  }
  if (type.includes("pdf") || /\.pdf(?:$|\?)/i.test(input.sourceReference)) throw new Error("ARERA_227_STRUCTURED_PARSE_BLOCKED");
  if (typeof input.body !== "string") throw new Error("ARERA_227_STRUCTURED_PARSE_BLOCKED");
  const rows = type.includes("html") || /\.html?(?:$|\?)/i.test(input.sourceReference) ? tableRows(input.body) : input.body.split(/\r?\n/).map((line) => line.split(/[;,]/).map(clean)).filter((row) => row.length > 1);
  if (rows.length < 2) throw new Error("ARERA_227_STRUCTURED_PARSE_BLOCKED");
  const header = rows[0].map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const indexOf = (names: readonly string[], fallback: number): number => names.map((name) => header.indexOf(name)).find((index) => index >= 0) ?? fallback;
  const codeIndex = indexOf(["componentcode", "component", "codice"], 0);
  const valueIndex = indexOf(["originalvalue", "value", "valore"], 1);
  const unitIndex = indexOf(["originalunit", "unit", "unita"], 2);
  const scopeIndex = indexOf(["customerscope", "scope", "ambito"], 3);
  const fromIndex = indexOf(["effectivefrom", "decorrenza"], 4);
  const toIndex = indexOf(["effectiveto", "fine"], 5);
  const basisIndex = indexOf(["applicationbasis", "basis", "applicazione"], 6);
  return rows.slice(1).filter((row) => row[codeIndex]).map((row) => {
    const code = componentFor(row[codeIndex]);
    const effectiveFrom = clean(row[fromIndex] ?? "") || input.effectiveFrom || "";
    if (!effectiveFrom) throw new Error("ARERA_EFFECTIVE_FROM_REQUIRED");
    return createValue({ tenantId, sourceType: "OFFICIAL_ATTACHMENT", sourceReference: input.sourceReference, officialIdentifier: ARERA_227_IDENTIFIER, publicationDate: input.publicationDate, retrievedAt: input.retrievedAt, effectiveFrom, effectiveTo: clean(row[toIndex] ?? "") || null, componentCode: code, customerScope: row[scopeIndex], originalValue: parseItalianNumber(row[valueIndex]), originalUnit: row[unitIndex], applicationBasis: clean(row[basisIndex] ?? "") || (code === "ARIM" ? "ARIM confermata dalla precedente decorrenza ufficiale" : `componente ${code} dal ${effectiveFrom}`), sourceSha256 });
  });
}

export function parseArera588Uc3Uc6TableRows(input: { readonly rows: readonly (readonly string[])[]; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256: string; readonly tenantId?: string; readonly effectiveFrom?: string }): readonly RegulatoryValueRecord[] {
  const sourceReference = input.sourceReference ?? ARERA_588_TABLES_URL;
  const publicationDate = input.publicationDate ?? "2025-12-30";
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const effectiveFrom = input.effectiveFrom ?? "2026-07-01";
  const sourceSha256 = input.sourceSha256;
  const domesticRow = input.rows.find((row) => (row[1] ?? "").toLowerCase().includes("utenza domestica in bassa tensione"));
  if (!domesticRow) throw new Error("ARERA_588_UC3_UC6_DOMESTIC_ROW_MISSING");
  const uc3 = Number((domesticRow[2] ?? "").replace(/,/g, "."));
  const uc6Power = Number((domesticRow[4] ?? "").replace(/,/g, "."));
  const uc6Energy = Number((domesticRow[5] ?? "").replace(/,/g, "."));
  if (![uc3, uc6Power, uc6Energy].every(Number.isFinite)) throw new Error("ARERA_588_UC3_UC6_VALUE_MISSING");
  const base = {
    tenantId, sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference, officialIdentifier: ARERA_588_IDENTIFIER,
    publicationDate, retrievedAt: input.retrievedAt, effectiveFrom, effectiveTo: null, customerScope: "DOMESTIC_BT",
    sourceSha256, carriedForwardFrom: "2026-01-01", confirmationSource: ARERA_227_PDF_URL,
    applicationBasis: "Tabella 7 della deliberazione 588/2025/R/com; valori originariamente vigenti dal 01/01/2026 e confermati dall'art. 1.4 della deliberazione 227/2026/R/com dal 01/07/2026",
  };
  return [
    createValue({ ...base, componentCode: "UC3", originalValue: uc3, originalUnit: "CENT_EUR/KWH" }),
    createValue({ ...base, componentCode: "UC6", originalValue: uc6Power, originalUnit: "CENT_EUR/KW/YEAR", applicationBasis: `${base.applicationBasis}; quota potenza` }),
    createValue({ ...base, componentCode: "UC6", originalValue: uc6Energy, originalUnit: "CENT_EUR/KWH", applicationBasis: `${base.applicationBasis}; quota energia` }),
  ];
}

export function parseArera588Uc3Uc6Xlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly effectiveFrom?: string }): readonly RegulatoryValueRecord[] {
  const shared = xlsxSharedStrings(input.body);
  const cells = xlsxSheet(input.body, "xl/worksheets/sheet7.xml", shared);
  const rows = [...new Set(cells.map((cell) => cell.row))].map((row) => ["", xlsxCell(cells, row, "B"), xlsxCell(cells, row, "C"), "", xlsxCell(cells, row, "E"), xlsxCell(cells, row, "F")]);
  return parseArera588Uc3Uc6TableRows({ ...input, rows, sourceSha256: input.sourceSha256 ?? sourceHash(input.body) });
}

export interface AreraDomesticCdispdImport {
  readonly source: { readonly sourceReference: string; readonly officialIdentifier: string; readonly publicationDate: string; readonly retrievedAt: string; readonly sourceSha256: string };
  readonly sheetNames: readonly string[];
  readonly records: readonly RegulatoryValueRecord[];
  /** Monthly sheets that could not be read, with the reason: the other months are still imported. */
  readonly errors: readonly string[];
}

const italianMonths: Readonly<Record<string, number>> = Object.freeze({ gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12 });

function domesticMonthInterval(sheetName: string): { readonly year: number; readonly month: number; readonly effectiveFrom: string; readonly effectiveTo: string } {
  // "settembre 2026", also abbreviated ("set 2026", "Sett. 2026") or with a note after the year.
  const match = /^(gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)[a-z]*\.?\s*(20\d{2})\b/i.exec(clean(sheetName));
  if (!match) throw new Error(`ARERA_DOMESTIC_CDISPD_SHEET_NAME_AMBIGUOUS:${sheetName}`);
  const month = Object.entries(italianMonths).find(([name]) => name.startsWith(match[1].toLowerCase()))![1];
  const year = Number(match[2]);
  const effectiveFrom = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
  const next = new Date(Date.UTC(year, month, 1));
  const effectiveTo = next.toISOString().slice(0, 10);
  return { year, month, effectiveFrom, effectiveTo };
}

function domesticCdispdSheetValue(cells: readonly XlsxCell[], sheetName: string, row: number): number {
  const title = clean(`${xlsxCell(cells, 4, "A")} ${xlsxCell(cells, 4, "B")}`).toUpperCase();
  if (!title.includes("CLIENTI DOMESTICI") || !title.includes("MERCATO LIBERO")) throw new Error(`ARERA_DOMESTIC_CDISPD_SCOPE_INVALID:${sheetName}`);
  const header = clean(`${xlsxCell(cells, 11, "C")} ${xlsxCell(cells, 12, "C")}`).toLowerCase();
  if (!header.includes("dispacciamento")) throw new Error(`ARERA_DOMESTIC_CDISPD_HEADER_MISSING:${sheetName}`);
  const value = xlsxNumeric(cells, row, "C");
  if (value === null) throw new Error(`ARERA_DOMESTIC_CDISPD_VALUE_MISSING:${sheetName}`);
  return value;
}

export function discoverAreraDomesticWorkbookUrl(html: string, baseUrl: string = ARERA_DOMESTIC_FREE_MARKET_VALUES_PAGE): string {
  const candidates = discoverAreraAttachments(html, baseUrl)
    .filter((attachment) => attachment.extension === "XLSX")
    .map((attachment) => ({ ...attachment, year: Number(/Corrispettivi_libero_elettrico_domestico_(20\d{2})\.xlsx$/i.exec(attachment.url)?.[1] ?? "0") }))
    .filter((attachment) => attachment.year > 0)
    .sort((left, right) => right.year - left.year || left.url.localeCompare(right.url));
  if (candidates.length === 0) throw new Error("ARERA_DOMESTIC_CDISPD_WORKBOOK_NOT_DISCOVERED");
  return candidates[0].url;
}

export async function fetchAreraDomesticCdispdWorkbook(fetcher?: AreraFetcher): Promise<{ readonly url: string; readonly bytes: Uint8Array; readonly contentType: string; readonly discoveryUrl: string }> {
  const page = await fetchOfficialAreraSource(ARERA_DOMESTIC_FREE_MARKET_VALUES_PAGE, fetcher);
  const workbookUrl = discoverAreraDomesticWorkbookUrl(new TextDecoder().decode(page.bytes), page.url);
  const workbook = await fetchOfficialAreraSource(workbookUrl, fetcher);
  return { ...workbook, discoveryUrl: page.url };
}

export function parseAreraDomesticCdispdXlsx(input: { readonly body: Uint8Array; readonly sourceReference: string; readonly retrievedAt: string; readonly publicationDate?: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly discoveryReference?: string }): AreraDomesticCdispdImport {
  const shared = xlsxSharedStrings(input.body);
  const sheets = xlsxSheetNames(input.body);
  const monthSheets = sheets.filter((sheet) => /\b20\d{2}\b/.test(sheet.name));
  if (monthSheets.length === 0) throw new Error("ARERA_DOMESTIC_CDISPD_MONTHLY_SHEETS_MISSING");
  const sourceSha256 = input.sourceSha256 ?? sourceHash(input.body);
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const records: RegulatoryValueRecord[] = [];
  const years = new Set<number>();
  const errors: string[] = [];
  const read: string[] = [];
  // Tony (28/10): "sono dati che si devono aggiornare in automatico". One month ARERA lays out differently is reported and
  // skipped; it never stops the other months from being imported.
  for (const sheet of monthSheets) {
    let interval: ReturnType<typeof domesticMonthInterval>;
    let resident: number;
    try {
      interval = domesticMonthInterval(sheet.name);
      const cells = xlsxSheet(input.body, sheet.path, shared);
      resident = domesticCdispdSheetValue(cells, sheet.name, 14);
      const nonResident = domesticCdispdSheetValue(cells, sheet.name, 24);
      if (Math.abs(resident - nonResident) > 1e-12) throw new Error(`ARERA_DOMESTIC_CDISPD_RESIDENCY_DIVERGENCE:${sheet.name}`);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : `ARERA_DOMESTIC_CDISPD_SHEET_UNREADABLE:${sheet.name}`);
      continue;
    }
    years.add(interval.year);
    read.push(sheet.name);
    const officialIdentifier = `ARERA_DOMESTIC_FREE_CDISPD_${interval.year}`;
    records.push(createRegulatoryValue({
      tenantId,
      sourceType: "OFFICIAL_ATTACHMENT",
      sourceReference: input.sourceReference,
      officialIdentifier,
      publicationDate: input.publicationDate ?? interval.effectiveFrom,
      retrievedAt: input.retrievedAt,
      effectiveFrom: interval.effectiveFrom,
      effectiveTo: interval.effectiveTo,
      componentCode: "DISPATCHING_TOTAL",
      customerScope: "DOMESTIC_RESIDENT_BT",
      originalValue: resident,
      originalUnit: "EUR/KWH",
      applicationBasis: `ARERA workbook retail mercato libero domestico; CDISPD aggregato dispacciamento + mercato della capacità; sheet=${sheet.name}; cell=C14; ${input.discoveryReference ? `discovery=${input.discoveryReference}; ` : ""}referenceDomain=DISPATCHING; contractPassThroughRequired=false`,
      sourceSha256,
      confirmationSource: input.discoveryReference ?? ARERA_DOMESTIC_FREE_MARKET_VALUES_PAGE,
      authority: "ARERA",
      publishedBy: "ARERA",
      calculatedBy: "ARERA",
      officialName: "CDISPD",
      contractPassThroughRequired: false,
      referenceDomain: "DISPATCHING",
    }));
  }
  if (records.length === 0) throw new Error(errors[0] ?? "ARERA_DOMESTIC_CDISPD_MONTHLY_SHEETS_MISSING");
  if (years.size !== 1) throw new Error("ARERA_DOMESTIC_CDISPD_MULTIPLE_YEARS_UNSUPPORTED");
  return { source: { sourceReference: input.sourceReference, officialIdentifier: `ARERA_DOMESTIC_FREE_CDISPD_${[...years][0]}`, publicationDate: input.publicationDate ?? records[0].publicationDate, retrievedAt: input.retrievedAt, sourceSha256 }, sheetNames: read, records, errors };
}

export function parseArera588Bta6Uc3Uc6TableRows(input: { readonly rows: readonly (readonly string[])[]; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null }): readonly RegulatoryValueRecord[] {
  const sourceReference = input.sourceReference ?? ARERA_588_TABLES_URL;
  const publicationDate = input.publicationDate ?? "2025-12-30";
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const effectiveFrom = input.effectiveFrom ?? "2026-01-01";
  const effectiveTo = input.effectiveTo === undefined ? null : input.effectiveTo;
  const row = input.rows.find((candidate) => /altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kw/i.test(clean(candidate[1] ?? "")));
  if (!row) throw new Error("ARERA_588_BTA6_UC3_UC6_ROW_MISSING");
  const parseTableNumber = (value: string): number => {
    const parsed = Number(clean(value).replace(/,/g, "."));
    if (!Number.isFinite(parsed)) throw new Error("ARERA_NUMBER_INVALID");
    return parsed;
  };
  const uc3 = parseTableNumber(row[2] ?? "");
  const uc6Fixed = parseTableNumber(row[3] ?? "");
  const uc6Power = clean(row[4] ?? "");
  const uc6Energy = parseTableNumber(row[5] ?? "");
  if (uc6Power) throw new Error("ARERA_588_BTA6_UC6_POWER_UNEXPECTED");
  const base = {
    tenantId, sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference, officialIdentifier: `${ARERA_588_IDENTIFIER}:Tabella 7:BTA6:OPEN_UNTIL_SUPERSEDED`,
    publicationDate, retrievedAt: input.retrievedAt, effectiveFrom, effectiveTo, customerScope: "NON_DOMESTIC_BT_BTA6" as const,
    sourceSha256: input.sourceSha256,
    confirmationSource: ARERA_227_PDF_URL,
    applicationBasis: "Tabella 7 della deliberazione 588/2025/R/com, riga \"Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW\"; valori UC3/UC6 vigenti dal 01/01/2026 e confermati dalla deliberazione 227/2026/R/com dal 01/07/2026",
  };
  return [
    createValue({ ...base, componentCode: "UC3", originalValue: uc3, originalUnit: "CENT_EUR/KWH", applicationBasis: `${base.applicationBasis}; UC3 quota energia` }),
    createValue({ ...base, componentCode: "UC6", originalValue: uc6Energy, originalUnit: "CENT_EUR/KWH", applicationBasis: `${base.applicationBasis}; UC6 quota energia` }),
    createValue({ ...base, componentCode: "UC6", originalValue: uc6Fixed, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `${base.applicationBasis}; UC6 quota fissa per punto di prelievo/anno; la colonna quota potenza BTA6 è priva di aliquota` }),
  ];
}

export function parseArera588Bta6Uc3Uc6Xlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null }): readonly RegulatoryValueRecord[] {
  const shared = xlsxSharedStrings(input.body);
  const cells = xlsxSheet(input.body, "xl/worksheets/sheet7.xml", shared);
  const rowNumbers = rowsFromCells(cells);
  const candidateRows = rowNumbers.map((row) => ["", xlsxCell(cells, row, "B"), xlsxCell(cells, row, "C"), xlsxCell(cells, row, "D"), xlsxCell(cells, row, "E"), xlsxCell(cells, row, "F")]);
  const headerEnergy = clean(xlsxCell(cells, 7, "C")).toLowerCase();
  const headerFixed = clean(xlsxCell(cells, 7, "D")).toLowerCase();
  const headerPower = clean(xlsxCell(cells, 7, "E")).toLowerCase();
  const headerEnergyUc6 = clean(xlsxCell(cells, 7, "F")).toLowerCase();
  if (!headerEnergy.includes("centesimi di euro/kwh") || !headerFixed.includes("punto di prelievo/anno") || !headerPower.includes("kw per anno") || !headerEnergyUc6.includes("centesimi di euro/kwh")) throw new Error("ARERA_588_BTA6_UC3_UC6_UNIT_HEADERS_INVALID");
  return parseArera588Bta6Uc3Uc6TableRows({ ...input, rows: candidateRows, sourceSha256: input.sourceSha256 ?? sourceHash(input.body) });
}

const isArim588Bta6Row = (candidate: readonly string[]): boolean => /altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kw/i.test(clean(candidate[1] ?? ""));

export function parseArera588Bta6ArimTableRows(input: { readonly rows: readonly (readonly string[])[]; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null }): readonly RegulatoryValueRecord[] {
  const sourceReference = input.sourceReference ?? ARERA_588_TABLES_URL;
  const publicationDate = input.publicationDate ?? "2025-12-30";
  const tenantId = input.tenantId ?? "tenant_local-demo";
  const effectiveFrom = input.effectiveFrom ?? "2026-01-01";
  const effectiveTo = input.effectiveTo === undefined ? null : input.effectiveTo;
  const row = input.rows.find(isArim588Bta6Row);
  if (!row) throw new Error("ARERA_588_BTA6_ARIM_ROW_MISSING");
  const parseTableNumber = (value: string): number => {
    const parsed = Number(clean(value).replace(/,/g, "."));
    if (!Number.isFinite(parsed)) throw new Error("ARERA_NUMBER_INVALID");
    return parsed;
  };
  const fixed = parseTableNumber(row[2] ?? "");
  const power = parseTableNumber(row[3] ?? "");
  const energy = parseTableNumber(row[4] ?? "");
  const confirmationSource = `${ARERA_98_PDF_URL};${ARERA_227_PDF_URL}`;
  const base = {
    tenantId, sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference, officialIdentifier: `${ARERA_588_IDENTIFIER}:Tabella B:BTA6:OPEN_UNTIL_SUPERSEDED`,
    publicationDate, retrievedAt: input.retrievedAt, effectiveFrom, effectiveTo, customerScope: "NON_DOMESTIC_BT_BTA6" as const,
    sourceSha256: input.sourceSha256, confirmationSource,
    applicationBasis: "Tabella B ARIM della deliberazione 588/2025/R/com; riga \"Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW\"; ARIM indifferenziata rispetto alle classi di agevolazione; valori dal 01/01/2026 confermati dalle deliberazioni 98/2026/R/com e 227/2026/R/com",
  };
  return [
    createValue({ ...base, componentCode: "ARIM", originalValue: fixed, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `${base.applicationBasis}; quota fissa` }),
    createValue({ ...base, componentCode: "ARIM", originalValue: power, originalUnit: "CENT_EUR/KW/YEAR", applicationBasis: `${base.applicationBasis}; quota potenza` }),
    createValue({ ...base, componentCode: "ARIM", originalValue: energy, originalUnit: "CENT_EUR/KWH", applicationBasis: `${base.applicationBasis}; quota energia` }),
  ];
}

export function parseArera588Bta6ArimXlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null }): readonly RegulatoryValueRecord[] {
  const shared = xlsxSharedStrings(input.body);
  const cells = xlsxSheet(input.body, "xl/worksheets/sheet6.xml", shared);
  const rowNumbers = rowsFromCells(cells);
  const candidateRows = rowNumbers.map((row) => ["", xlsxCell(cells, row, "B"), xlsxCell(cells, row, "C"), xlsxCell(cells, row, "D"), xlsxCell(cells, row, "E")]);
  const headerFixed = clean(xlsxCell(cells, 7, "C")).toLowerCase();
  const headerPower = clean(xlsxCell(cells, 7, "D")).toLowerCase();
  const headerEnergy = clean(xlsxCell(cells, 7, "E")).toLowerCase();
  if (!headerFixed.includes("centesimi di euro/punto di prelievo/anno") || !headerPower.includes("centesimi di euro/kw per anno") || !headerEnergy.includes("centesimi di euro/kwh")) throw new Error("ARERA_588_BTA6_ARIM_UNIT_HEADERS_INVALID");
  const records = parseArera588Bta6ArimTableRows({ ...input, rows: candidateRows, sourceSha256: input.sourceSha256 ?? sourceHash(input.body) });
  const row = rowNumbers[candidateRows.findIndex(isArim588Bta6Row)];
  traceCells({ body: input.body, sourceSha256: input.sourceSha256, parser: "ARIM_588_TABELLA_B_BTA6", sheetPath: "xl/worksheets/sheet6.xml", cells, context: [{ row, column: "B" }, { row: 7, column: "C" }, { row: 7, column: "D" }, { row: 7, column: "E" }], values: [
    { row, column: "C", componentCode: "ARIM", customerScope: "NON_DOMESTIC_BT_BTA6", originalUnit: "CENT_EUR/POD/YEAR" },
    { row, column: "D", componentCode: "ARIM", customerScope: "NON_DOMESTIC_BT_BTA6", originalUnit: "CENT_EUR/KW/YEAR" },
    { row, column: "E", componentCode: "ARIM", customerScope: "NON_DOMESTIC_BT_BTA6", originalUnit: "CENT_EUR/KWH" },
  ] });
  return records;
}

// Tony (30/10, AZIENDA PROTETTA 3 kW): oneri "non verificato su ARERA". The 588/2025 tables carry, beside the BTA6 row, the row
// of the other BT uses up to 16,5 kW, the same for classes BTA1-BTA5.
// Tony (30/10, refresh errors ARERA_588_BTA1_5_*_VALUE_MISSING): the label may read "non superiore a 16,5 kW", and a table
// title or note may name the same users: the row is the one that carries the values.
// Tony (6/11, refresh errors in Dati di mercato): the ASOS sheets write "1.5 kW" and "16.5 kW" with a dot.
const isBtaUpTo165Row = (label: string): boolean => { const text = clean(label); return /altre utenze in bassa tensione/i.test(text) && /16[,.]5/.test(text) && !/(?<!non )superiore a 16[,.]5/i.test(text); };
// Tony (30/10, refresh errors): the ARERA tables split "lettera d) Altre utenze in bassa tensione con potenza disponibile fino
// a 16,5 kW" into five rows "- per potenze impegnate inferiori o uguali a 1,5 kW", "... superiori a 1,5 kW e inferiori o
// uguali a 3 kW", "... 3-6 kW", "... 6-10 kW", "... superiori a 10 kW": BTA1 to BTA5, in this order. A heading row that
// carries the values itself holds for all five classes.
const btaUpTo165ClassRows = (rows: readonly (readonly string[])[], hasValues: (row: readonly string[]) => boolean, code: string): ReadonlyMap<BtaUpTo165Class, readonly string[]> => {
  const dump = (from: number) => rows.slice(from, from + 7).map((candidate) => candidate.map(clean).filter(Boolean).join(" / ")).join(" | ").slice(0, 500);
  const headings = rows.flatMap((candidate, index) => isBtaUpTo165Row(candidate[1] ?? "") ? [index] : []);
  if (!headings.length) throw new Error(`${code}_ROW_MISSING`);
  for (const heading of headings) {
    if (hasValues(rows[heading])) return new Map(BTA_UP_TO_16_5_CLASSES.map((tariffClass) => [tariffClass, rows[heading]]));
    const classRows: (readonly string[])[] = [];
    for (let index = heading + 1; index < rows.length && index <= heading + 8; index += 1) {
      const label = clean(rows[index][1] ?? "");
      if (/superiore a 16[,.]5|lettera|illuminazione|media tensione|alta tensione/i.test(label) && !/impegnat/i.test(label)) break;
      if (hasValues(rows[index])) classRows.push(rows[index]);
    }
    if (classRows.length === BTA_UP_TO_16_5_CLASSES.length) return new Map(BTA_UP_TO_16_5_CLASSES.map((tariffClass, index) => [tariffClass, classRows[index]]));
  }
  throw new Error(`${code}_CLASS_ROWS_MISSING:${dump(headings[0])}`);
};
const optionalTableNumber = (value: string): number | null => {
  const text = clean(value);
  if (!text || text === "-") return null;
  const parsed = Number(text.replace(/,/g, "."));
  if (!Number.isFinite(parsed)) throw new Error("ARERA_NUMBER_INVALID");
  return parsed;
};

export function parseArera588BtaUpTo165Uc3Uc6TableRows(input: { readonly rows: readonly (readonly string[])[]; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null }): readonly RegulatoryValueRecord[] {
  const numeric = (value: string | undefined) => { try { return optionalTableNumber(value ?? ""); } catch { return null; } };
  const classRows = btaUpTo165ClassRows(input.rows, (candidate) => numeric(candidate[2]) !== null && numeric(candidate[5]) !== null, "ARERA_588_BTA1_5_UC3_UC6");
  return [...classRows].flatMap(([regulatoryVariant, row]) => {
    const uc3 = optionalTableNumber(row[2] ?? "") as number;
    const uc6Energy = optionalTableNumber(row[5] ?? "") as number;
    // An empty column is a quota without aliquota for these users: it is archived as 0.
    const uc6Fixed = optionalTableNumber(row[3] ?? "") ?? 0;
    const uc6Power = optionalTableNumber(row[4] ?? "") ?? 0;
    const base = {
      tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference: input.sourceReference ?? ARERA_588_TABLES_URL, officialIdentifier: `${ARERA_588_IDENTIFIER}:Tabella 7:${regulatoryVariant}:OPEN_UNTIL_SUPERSEDED`,
      publicationDate: input.publicationDate ?? "2025-12-30", retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom ?? "2026-01-01", effectiveTo: input.effectiveTo === undefined ? null : input.effectiveTo, customerScope: "NON_DOMESTIC_BT_BTA1_5" as const, regulatoryVariant,
      sourceSha256: input.sourceSha256, confirmationSource: ARERA_227_PDF_URL,
      applicationBasis: `Tabella 7 della deliberazione 588/2025/R/com, ${regulatoryVariant}, riga "${clean(row[1] ?? "")}"; valori UC3/UC6 vigenti dal 01/01/2026 e confermati dalle deliberazioni 227/2026/R/com e 343/2026/R/com`,
    };
    return [
      createValue({ ...base, componentCode: "UC3", originalValue: uc3, originalUnit: "CENT_EUR/KWH", applicationBasis: `${base.applicationBasis}; UC3 quota energia` }),
      createValue({ ...base, componentCode: "UC6", originalValue: uc6Energy, originalUnit: "CENT_EUR/KWH", applicationBasis: `${base.applicationBasis}; UC6 quota energia` }),
      createValue({ ...base, componentCode: "UC6", originalValue: uc6Fixed, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `${base.applicationBasis}; UC6 quota fissa per punto di prelievo/anno${clean(row[3] ?? "") ? "" : "; colonna priva di aliquota"}` }),
      createValue({ ...base, componentCode: "UC6", originalValue: uc6Power, originalUnit: "CENT_EUR/KW/YEAR", applicationBasis: `${base.applicationBasis}; UC6 quota potenza per kW/anno${clean(row[4] ?? "") ? "" : "; colonna priva di aliquota"}` }),
    ];
  });
}

export function parseArera588BtaUpTo165Uc3Uc6Xlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string }): readonly RegulatoryValueRecord[] {
  const cells = xlsxSheet(input.body, "xl/worksheets/sheet7.xml", xlsxSharedStrings(input.body));
  const rows = rowsFromCells(cells).map((row) => ["", xlsxCell(cells, row, "B"), xlsxCell(cells, row, "C"), xlsxCell(cells, row, "D"), xlsxCell(cells, row, "E"), xlsxCell(cells, row, "F")]);
  return parseArera588BtaUpTo165Uc3Uc6TableRows({ ...input, rows, sourceSha256: input.sourceSha256 ?? sourceHash(input.body) });
}

export function parseArera588BtaUpTo165ArimTableRows(input: { readonly rows: readonly (readonly string[])[]; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256: string; readonly tenantId?: string; readonly effectiveFrom?: string; readonly effectiveTo?: string | null }): readonly RegulatoryValueRecord[] {
  const numeric = (value: string | undefined) => { try { return optionalTableNumber(value ?? ""); } catch { return null; } };
  const classRows = btaUpTo165ClassRows(input.rows, (candidate) => numeric(candidate[4]) !== null, "ARERA_588_BTA1_5_ARIM");
  return [...classRows].flatMap(([regulatoryVariant, row]) => {
    const energy = optionalTableNumber(row[4] ?? "") as number;
    // An empty column is a quota without aliquota for these users: it is archived as 0.
    const fixed = optionalTableNumber(row[2] ?? "") ?? 0;
    const power = optionalTableNumber(row[3] ?? "") ?? 0;
    const base = {
      tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference: input.sourceReference ?? ARERA_588_TABLES_URL, officialIdentifier: `${ARERA_588_IDENTIFIER}:Tabella B:${regulatoryVariant}:OPEN_UNTIL_SUPERSEDED`,
      publicationDate: input.publicationDate ?? "2025-12-30", retrievedAt: input.retrievedAt, effectiveFrom: input.effectiveFrom ?? "2026-01-01", effectiveTo: input.effectiveTo === undefined ? null : input.effectiveTo, customerScope: "NON_DOMESTIC_BT_BTA1_5" as const, regulatoryVariant,
      sourceSha256: input.sourceSha256, confirmationSource: `${ARERA_98_PDF_URL};${ARERA_227_PDF_URL}`,
      applicationBasis: `Tabella B ARIM della deliberazione 588/2025/R/com, ${regulatoryVariant}, riga "${clean(row[1] ?? "")}"; ARIM indifferenziata rispetto alle classi di agevolazione; valori dal 01/01/2026 confermati dalle deliberazioni 98/2026/R/com, 227/2026/R/com e 343/2026/R/com`,
    };
    return [
      createValue({ ...base, componentCode: "ARIM", originalValue: fixed, originalUnit: "CENT_EUR/POD/YEAR", applicationBasis: `${base.applicationBasis}; quota fissa` }),
      createValue({ ...base, componentCode: "ARIM", originalValue: power, originalUnit: "CENT_EUR/KW/YEAR", applicationBasis: `${base.applicationBasis}; quota potenza` }),
      createValue({ ...base, componentCode: "ARIM", originalValue: energy, originalUnit: "CENT_EUR/KWH", applicationBasis: `${base.applicationBasis}; quota energia` }),
    ];
  });
}

export function parseArera588BtaUpTo165ArimXlsx(input: { readonly body: Uint8Array; readonly sourceReference?: string; readonly publicationDate?: string; readonly retrievedAt: string; readonly sourceSha256?: string; readonly tenantId?: string }): readonly RegulatoryValueRecord[] {
  const cells = xlsxSheet(input.body, "xl/worksheets/sheet6.xml", xlsxSharedStrings(input.body));
  const rows = rowsFromCells(cells).map((row) => ["", xlsxCell(cells, row, "B"), xlsxCell(cells, row, "C"), xlsxCell(cells, row, "D"), xlsxCell(cells, row, "E")]);
  return parseArera588BtaUpTo165ArimTableRows({ ...input, rows, sourceSha256: input.sourceSha256 ?? sourceHash(input.body) });
}

export function parseArera587Annual2026Values(input: { readonly retrievedAt: string; readonly sourceSha256: string; readonly tenantId?: string; readonly publicationDate?: string }): readonly RegulatoryValueRecord[] {
  const base = { tenantId: input.tenantId ?? "tenant_local-demo", sourceType: "OFFICIAL_PROVVEDIMENTO" as const, sourceReference: ARERA_587_PDF_URL, officialIdentifier: ARERA_587_IDENTIFIER, publicationDate: input.publicationDate ?? "2025-12-23", retrievedAt: input.retrievedAt, effectiveFrom: "2026-01-01", effectiveTo: "2027-01-01", customerScope: "ALL_ELECTRICITY", originalUnit: "CENT_EUR/KWH", sourceSha256: input.sourceSha256, authority: "ARERA" as const, publishedBy: "ARERA" as const, calculatedBy: "ARERA" as const, contractPassThroughRequired: true };
  return [
    createRegulatoryValue({ ...base, componentCode: "DISPATCHING_TERNA_OPERATION", originalValue: 0.0652, officialName: "Corrispettivo a copertura dei costi riconosciuti per il funzionamento di Terna", applicationBasis: "Deliberazione 587/2025/R/eel, art. 2 e tabella: p_y^fte per l'anno 2026" }),
    createRegulatoryValue({ ...base, componentCode: "DISPATCHING_ESSENTIAL_UNITS_REINTEGRATION", originalValue: 0.3041, officialName: "Corrispettivo a copertura dei costi delle unità essenziali in regime di reintegrazione", applicationBasis: "Deliberazione 587/2025/R/eel, art. 2 e tabella: p_y^urc per l'anno 2026" }),
  ];
}

export async function backupRegulatoryArchive(root: string): Promise<{ readonly path: string; readonly readable: boolean; readonly restoreCheck: boolean }> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const source = path.join(root, "records.json");
  const backupDir = path.join(root, "..", "foundation-regulatory-backups", timestamp);
  const backupPath = path.join(backupDir, "records.json");
  await fs.mkdir(backupDir, { recursive: true });
  let content = "{\"revision\":0,\"sources\":[],\"documents\":[],\"rules\":[],\"series\":[],\"points\":[],\"evidence\":[],\"reviews\":[],\"versionStates\":[],\"regulatoryValues\":[]}";
  try { content = await fs.readFile(source, "utf8"); } catch (error) { if (!(error instanceof Error && "code" in error && (error as { readonly code?: unknown }).code === "ENOENT")) throw error; }
  await fs.writeFile(backupPath, content, "utf8");
  const readable = Boolean(JSON.parse(await fs.readFile(backupPath, "utf8")));
  const restoreCheck = (await fs.readFile(backupPath, "utf8")) === content;
  return { path: backupPath, readable, restoreCheck };
}

// Tony (30/10, upload "Caricamento bolletta non disponibile. (codice ARERA_EFFECTIVE_VALUE_CONFLICT)"): with the tables per
// BTA class and ASOS class several values share code, scope and unit. The supply's own scope wins over the generic BT and
// all-electricity records, a value without variant over the per-class ones, and equal values are not a conflict.
export function resolveAreraEffectiveValue(records: readonly RegulatoryValueRecord[], instant: string, componentCode: RegulatoryValueComponentCode, scope: RegulatoryCustomerScope, normalizedUnit?: string, regulatoryVariant?: string): RegulatoryValueRecord | null {
  const at = Date.parse(instant);
  const matches = records.filter((record) => record.componentCode === componentCode && (record.customerScope === scope || record.customerScope === "DOMESTIC_BT" || record.customerScope === "ALL_ELECTRICITY") && (!normalizedUnit || record.normalizedUnit === normalizedUnit) && Date.parse(record.effectiveFrom) <= at && (record.effectiveTo === null || at < Date.parse(record.effectiveTo)));
  const tier = [scope, "DOMESTIC_BT", "ALL_ELECTRICITY"].map((candidate) => matches.filter((record) => record.customerScope === candidate)).find((group) => group.length > 0) ?? [];
  const byVariant = regulatoryVariant !== undefined ? tier.filter((record) => record.regulatoryVariant === regulatoryVariant) : tier.some((record) => record.regulatoryVariant === undefined) ? tier.filter((record) => record.regulatoryVariant === undefined) : tier;
  if (byVariant.length > 1 && !byVariant.every((record) => record.normalizedValue === byVariant[0].normalizedValue && record.normalizedUnit === byVariant[0].normalizedUnit)) throw new Error("ARERA_EFFECTIVE_VALUE_CONFLICT");
  return byVariant[0] ?? null;
}

export class AreraElectricityRegulatorySourceAdapter {
  private readonly repository: RegulatoryRepository;
  private readonly options: { readonly fetcher?: AreraFetcher; readonly regulatoryRoot?: string; readonly tenantId?: string; readonly systemChargesPage?: string; readonly includeBta6Uc?: boolean; readonly includeBta6Arim?: boolean };

  constructor(repository: RegulatoryRepository, options: { readonly fetcher?: AreraFetcher; readonly regulatoryRoot?: string; readonly tenantId?: string; readonly systemChargesPage?: string; readonly includeBta6Uc?: boolean; readonly includeBta6Arim?: boolean } = {}) {
    this.repository = repository;
    this.options = options;
  }

  async importOfficial(input: { readonly retrievedAt: string }): Promise<{ readonly skippedDecisions: readonly string[]; readonly confirmingDecisions: readonly string[]; readonly infrastructure: AreraInfrastructureImport; readonly systemChargeRecords: readonly RegulatoryValueRecord[]; readonly attachment: AreraAttachment | null; readonly attachments: readonly AreraAttachment[]; readonly missingComponentCodes: readonly ("UC3" | "UC6")[]; readonly structuredParse: "PARSED" | "BLOCKED" | "MISSING"; readonly actions: readonly string[]; readonly backup: Awaited<ReturnType<typeof backupRegulatoryArchive>> | null; readonly documentCount: number; readonly documentsInspected: readonly string[]; readonly uc3SourceStrategy: "DIRECT_227" | "OFFICIAL_CARRY_FORWARD" | "UNRESOLVED"; readonly uc6SourceStrategy: "DIRECT_227" | "OFFICIAL_CARRY_FORWARD" | "UNRESOLVED"; readonly uc3PriorSourceIdentifier: string | null; readonly uc6PriorSourceIdentifier: string | null }> {
    const fetcher = this.options.fetcher ?? (fetch as unknown as AreraFetcher);
    const tenantId = this.options.tenantId ?? "tenant_local-demo";
    const infrastructurePayload = await fetchOfficialAreraSource(ARERA_575_PAGE, fetcher);
    const infrastructure = parseArera575DomesticInfrastructure({ html: new TextDecoder().decode(infrastructurePayload.bytes), sourceReference: infrastructurePayload.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(infrastructurePayload.bytes), tenantId });
    // The ARERA page of the oneri lists, quarter by quarter, the decision in force ("dal 01.10.26: delibera 343/2026/R/com"):
    // its tables are the source. The page's own attachments are the archive of past years (Tony, 28/10: the refresh read a
    // 2025 table and stopped).
    const indexPayload = await fetchOfficialAreraSource(this.options.systemChargesPage ?? ARERA_227_PAGE, fetcher);
    const indexHtml = new TextDecoder().decode(indexPayload.bytes);
    const decisions = discoverAreraSystemChargeDecisions(indexHtml, input.retrievedAt, indexPayload.url);
    await traceHistoricalArimConfirmations(decisions, fetcher);
    const readDecision = async (html: string, effectiveFrom: string | undefined, officialIdentifier: string | undefined) => {
      const attachments = discoverAreraAttachments(html);
      const structured = attachments.filter((item) => ["XLSX", "CSV", "HTML"].includes(item.extension));
      // On a decision page the tables of the decision ("…-TABELLE.xlsx", "…-tab1.xlsx"), not those of its technical report.
      const decisionTables = structured.filter((item) => /(?:tabelle|[-_]tab\d*)\.xlsx$/i.test(item.url) && !/relazione/i.test(item.url));
      const structuredAttachments = officialIdentifier && decisionTables.length ? decisionTables : structured;
      const attachment = structuredAttachments[0] ?? attachments.find((item) => ["XLSX", "XLS", "CSV", "HTML", "PDF"].includes(item.extension)) ?? null;
      const currentEffectiveFrom = effectiveFrom;
      let systemChargeRecords: RegulatoryValueRecord[] = [];
      let structuredParse: "PARSED" | "BLOCKED" | "MISSING" = "MISSING";
      for (const currentAttachment of structuredAttachments) {
        try {
          if (currentAttachment.extension === "XLSX") {
            const attachmentPayload = await fetchOfficialAreraSource(currentAttachment.url, fetcher);
            systemChargeRecords = [...systemChargeRecords, ...parseArera227StructuredAttachment({ body: attachmentPayload.bytes, contentType: attachmentPayload.contentType, sourceReference: attachmentPayload.url, publicationDate: "2026-06-25", retrievedAt: input.retrievedAt, sourceSha256: sourceHash(attachmentPayload.bytes), tenantId, effectiveFrom: currentEffectiveFrom, ...(officialIdentifier ? { officialIdentifier } : {}) })];
          } else {
            const attachmentPayload = await fetchOfficialAreraSource(currentAttachment.url, fetcher);
            systemChargeRecords = [...systemChargeRecords, ...parseArera227StructuredAttachment({ body: new TextDecoder().decode(attachmentPayload.bytes), contentType: currentAttachment.extension === "HTML" ? "text/html" : "text/csv", sourceReference: attachmentPayload.url, publicationDate: "2026-06-25", retrievedAt: input.retrievedAt, sourceSha256: sourceHash(attachmentPayload.bytes), tenantId, effectiveFrom: currentEffectiveFrom, ...(officialIdentifier ? { officialIdentifier } : {}) })];
          }
          structuredParse = "PARSED";
        } catch (error) {
          if (error instanceof Error && error.message.includes("BLOCKED")) structuredParse = systemChargeRecords.length ? "PARSED" : "BLOCKED";
          else if (error instanceof Error && error.message === "ARERA_227_XLSX_STRUCTURED_ROWS_MISSING") continue;
          else throw error;
        }
      }
      if (!structuredAttachments.length && attachment?.extension === "PDF") structuredParse = "BLOCKED";
      return { attachments, structuredAttachments, attachment, systemChargeRecords, structuredParse };
    };
    const skippedDecisions: string[] = [];
    const confirmingDecisions: string[] = [];
    const unread: { readonly identifier: string; readonly effectiveFrom: string | null; readonly html: string | null; readonly error: string }[] = [];
    const confirmations: { readonly identifier: string; readonly effectiveFrom: string; readonly url: string; readonly sourceSha256: string; readonly adoptedOn: string }[] = [];
    let decision: Awaited<ReturnType<typeof readDecision>> | null = null;
    // The newest decision first; one whose tables cannot be read is reported and the previous one, still official, is used.
    for (const candidate of decisions) {
      let html: string | null = null;
      try {
        const page = await fetchOfficialAreraSource(candidate.url, fetcher);
        html = new TextDecoder().decode(page.bytes);
        const read = await readDecision(html, candidate.effectiveFrom, candidate.identifier);
        if (read.systemChargeRecords.length === 0) throw new Error("ARERA_DECISION_TABLES_UNREADABLE");
        decision = read;
        // A newer decision that only confirms this one's values is not an error: 343/2026 (dal 1° ottobre 2026) states that
        // the values of 227/2026 and 588/2025 "sono confermati" and has no electricity tables of its own (Tony, 28/10).
        for (const newer of unread) {
          const confirms = newer.html === null ? null : await decisionConfirms(newer.html, candidate.identifier, fetcher, { decision: newer.identifier, effectiveFrom: newer.effectiveFrom });
          if (confirms) {
            confirmingDecisions.push(newer.identifier);
            if (confirms.adoptedOn && newer.effectiveFrom) confirmations.push({ identifier: newer.identifier, effectiveFrom: newer.effectiveFrom, url: confirms.url, sourceSha256: confirms.sourceSha256, adoptedOn: confirms.adoptedOn });
            else skippedDecisions.push(`${newer.identifier}:ARERA_CONFIRMATION_DATE_NOT_FOUND`);
          } else skippedDecisions.push(`${newer.identifier}:${newer.error}${newer.html === null ? "" : `:${lastConfirmationCheck}`}`);
        }
        break;
      } catch (error) {
        unread.push({ identifier: candidate.identifier, effectiveFrom: candidate.effectiveFrom, html, error: error instanceof Error ? error.message : "ARERA_DECISION_UNREADABLE" });
      }
    }
    if (decision === null) unread.forEach((item) => skippedDecisions.push(`${item.identifier}:${item.error}`));
    if (decision === null) {
      if (decisions.length > 0) throw new Error(skippedDecisions[0]);
      let currentEffectiveFrom: string | undefined;
      try { currentEffectiveFrom = discoverAreraCurrentEffectiveFrom(indexHtml, input.retrievedAt); } catch (error) {
        if (!(error instanceof Error) || error.message !== "ARERA_EFFECTIVE_FROM_NOT_DISCOVERED") throw error;
      }
      decision = await readDecision(indexHtml, currentEffectiveFrom, undefined);
    }
    const { attachments, structuredAttachments, attachment, structuredParse } = decision;
    let systemChargeRecords = decision.systemChargeRecords;
    const uniqueRecords = new Map<string, RegulatoryValueRecord>();
    for (const record of systemChargeRecords) {
      const existing = uniqueRecords.get(record.identityKey);
      if (existing && (existing.originalValue !== record.originalValue || existing.originalUnit !== record.originalUnit || existing.normalizedValue !== record.normalizedValue || existing.normalizedUnit !== record.normalizedUnit)) throw new Error("ARERA_SOURCE_CONFLICT");
      if (!existing) uniqueRecords.set(record.identityKey, record);
    }
    systemChargeRecords = [...uniqueRecords.values()];
    const initialKnownCodes = new Set(systemChargeRecords.map((record) => record.componentCode));
    const documentsInspected: string[] = [];
    for (const currentAttachment of attachments) {
      if (structuredAttachments.some((item) => item.url === currentAttachment.url)) continue;
      const payload = await fetchOfficialAreraSource(currentAttachment.url, fetcher);
      documentsInspected.push(payload.url);
    }
    let uc3SourceStrategy: "DIRECT_227" | "OFFICIAL_CARRY_FORWARD" | "UNRESOLVED" = initialKnownCodes.has("UC3") ? "DIRECT_227" : "UNRESOLVED";
    let uc6SourceStrategy: "DIRECT_227" | "OFFICIAL_CARRY_FORWARD" | "UNRESOLVED" = initialKnownCodes.has("UC6") ? "DIRECT_227" : "UNRESOLVED";
    if (this.options.includeBta6Uc || this.options.includeBta6Arim || !initialKnownCodes.has("UC3") || !initialKnownCodes.has("UC6")) {
      const priorPayload = await fetchOfficialAreraSource(ARERA_588_TABLES_URL, fetcher);
      const priorRecords = [
        ...parseArera588Uc3Uc6Xlsx({ body: priorPayload.bytes, sourceReference: priorPayload.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(priorPayload.bytes), tenantId }),
        ...parseArera588DomesticAsosArimXlsx({ body: priorPayload.bytes, sourceReference: priorPayload.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(priorPayload.bytes), tenantId }),
        ...(this.options.includeBta6Uc ? parseArera588Bta6Uc3Uc6Xlsx({ body: priorPayload.bytes, sourceReference: priorPayload.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(priorPayload.bytes), tenantId }) : []),
        ...(this.options.includeBta6Arim ? parseArera588Bta6ArimXlsx({ body: priorPayload.bytes, sourceReference: priorPayload.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(priorPayload.bytes), tenantId }) : []),
        // Only the units the decision in force has no non-resident ARIM value for; a 588 layout not read never stops the rest.
        // Tony (30/10, "ancora errori" ARIM|DOMESTIC_NON_RESIDENT_BT|EUR/POD/YEAR): the decision carried the quota energia
        // only, and the whole 588 row was skipped, so the quota fissa never reached the archive.
        ...(() => { try { return parseArera588DomesticNonResidentArimXlsx({ body: priorPayload.bytes, sourceReference: priorPayload.url, retrievedAt: input.retrievedAt, sourceSha256: sourceHash(priorPayload.bytes), tenantId }).filter((prior) => !systemChargeRecords.some((record) => record.componentCode === "ARIM" && record.customerScope === "DOMESTIC_NON_RESIDENT_BT" && record.normalizedUnit === prior.normalizedUnit)); } catch { return []; } })(),
      ];
      systemChargeRecords = [...systemChargeRecords, ...priorRecords];
      if (!initialKnownCodes.has("UC3")) uc3SourceStrategy = "OFFICIAL_CARRY_FORWARD";
      if (!initialKnownCodes.has("UC6")) uc6SourceStrategy = "OFFICIAL_CARRY_FORWARD";
    }
    // The newest confirming decision dates the values it confirms (unread is newest first).
    const confirmation = confirmations[0];
    if (confirmation) systemChargeRecords = systemChargeRecords.map((record) => confirmedFromDecision(record, confirmation));
    const knownCodes = new Set(systemChargeRecords.map((record) => record.componentCode));
    const missingComponentCodes = (["UC3", "UC6"] as const).filter((code) => !knownCodes.has(code));
    const allRecords = [...infrastructure.records, ...systemChargeRecords];
    const backup = allRecords.length && this.options.regulatoryRoot ? await backupRegulatoryArchive(this.options.regulatoryRoot) : null;
    const actions: string[] = [];
    for (const record of allRecords) actions.push(await this.repository.saveRegulatoryValue(record));
    return { skippedDecisions, confirmingDecisions, infrastructure, systemChargeRecords, attachment, attachments, missingComponentCodes, structuredParse, actions, backup, documentCount: attachments.length, documentsInspected: [...new Set([...attachments.map((item) => item.url), ...documentsInspected])], uc3SourceStrategy, uc6SourceStrategy, uc3PriorSourceIdentifier: uc3SourceStrategy === "OFFICIAL_CARRY_FORWARD" ? ARERA_588_IDENTIFIER : null, uc6PriorSourceIdentifier: uc6SourceStrategy === "OFFICIAL_CARRY_FORWARD" ? ARERA_588_IDENTIFIER : null };
  }
}
