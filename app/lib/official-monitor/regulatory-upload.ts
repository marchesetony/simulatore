import { createHash } from "node:crypto";
import { createRegulatoryValue, isAllowedOfficialRegulatoryUrl, parseArera227StructuredAttachment } from "../foundation/arera-electricity-regulatory";
import { extractTernaCapacityValues, extractTernaTideTotal, readPdf, ternaTitleMatchesQuarter, TERNA_CAPACITY_SCOPES } from "../foundation/terna-electricity-regulatory";
import type { RegulatoryValueRecord } from "../foundation/regulatory-types";

export type RegulatoryUploadCode = "ARERA_QUARTERLY_TABLES" | "TERNA_CAPACITY_PDF" | "TERNA_TIDE_PDF";
export const REGULATORY_UPLOAD_CODES: readonly RegulatoryUploadCode[] = ["ARERA_QUARTERLY_TABLES", "TERNA_CAPACITY_PDF", "TERNA_TIDE_PDF"];
export interface RegulatoryUploadValue { readonly componentCode: string; readonly customerScope: string; readonly regulatoryVariant: string | null; readonly value: number; readonly unit: string }
export interface RegulatoryUploadReading { readonly values: readonly RegulatoryUploadValue[]; readonly sourceUrl: string; readonly period: string; readonly publicationDate: string; readonly sha256: string }
export type RegulatoryUploadInput = { readonly code: RegulatoryUploadCode; readonly bytes: Uint8Array; readonly period: string; readonly sourceUrl: string; readonly publicationDate: string; readonly now: string };

function areraRecords(input: RegulatoryUploadInput, sha256: string, tenantId: string): readonly RegulatoryValueRecord[] {
  const [yearText, quarterText] = input.period.split("-Q");
  const named = /(?:^|\/)(\d{1,4})-(20\d{2})-R-com/i.exec(new URL(input.sourceUrl).pathname);
  if (!named) throw new Error("REGULATORY_UPLOAD_ARERA_DECISION_UNKNOWN");
  const effectiveFrom = `${yearText}-${String((Number(quarterText) - 1) * 3 + 1).padStart(2, "0")}-01`;
  return parseArera227StructuredAttachment({ body: input.bytes, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sourceReference: input.sourceUrl, publicationDate: input.publicationDate, retrievedAt: input.now, sourceSha256: sha256, tenantId, effectiveFrom, officialIdentifier: `${named[1]}/${named[2]}/R/com` });
}

export function readRegulatoryUpload(input: RegulatoryUploadInput): RegulatoryUploadReading {
  if (!/^20\d{2}-Q[1-4]$/.test(input.period)) throw new Error("REGULATORY_UPLOAD_PERIOD_INVALID");
  const [yearText, quarterText] = input.period.split("-Q");
  const year = Number(yearText); const quarter = Number(quarterText) as 1 | 2 | 3 | 4;
  if (year > new Date(input.now).getUTCFullYear() + 1) throw new Error("REGULATORY_UPLOAD_FUTURE_PERIOD");
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(input.publicationDate) || !Number.isFinite(Date.parse(input.publicationDate)) || input.publicationDate > input.now.slice(0, 10)) throw new Error("REGULATORY_UPLOAD_PUBLICATION_DATE_INVALID");
  if (!isAllowedOfficialRegulatoryUrl(input.sourceUrl)) throw new Error("REGULATORY_UPLOAD_SOURCE_NOT_OFFICIAL");
  const host = new URL(input.sourceUrl).hostname.toLowerCase();
  if (input.code === "ARERA_QUARTERLY_TABLES" ? !["arera.it", "www.arera.it"].includes(host) : !host.endsWith(".terna.it") && host !== "terna.it") throw new Error("REGULATORY_UPLOAD_SOURCE_NOT_OFFICIAL");
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > 2 * 1024 * 1024) throw new Error("REGULATORY_UPLOAD_SIZE_INVALID");
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  let values: RegulatoryUploadValue[];
  if (input.code === "ARERA_QUARTERLY_TABLES") {
    if (!/\.xlsx(?:\?|$)/i.test(input.sourceUrl)) throw new Error("REGULATORY_UPLOAD_XLSX_URL_REQUIRED");
    const records = areraRecords(input, sha256, "tenant_piattaforma");
    values = records.map((record) => ({ componentCode: record.componentCode, customerScope: record.customerScope, regulatoryVariant: record.regulatoryVariant ?? null, value: record.originalValue, unit: record.originalUnit }));
  } else {
    if (!/\.pdf(?:\?|$)/i.test(input.sourceUrl) || new TextDecoder().decode(input.bytes.subarray(0, 5)) !== "%PDF-") throw new Error("REGULATORY_UPLOAD_PDF_REQUIRED");
    const read = <T>(extract: (text: string) => T) => readPdf(input.bytes, (text) => {
      if (!ternaTitleMatchesQuarter(text, { year, quarter })) throw new Error("REGULATORY_UPLOAD_QUARTER_MISMATCH");
      return extract(text);
    });
    if (input.code === "TERNA_CAPACITY_PDF") {
      const amounts = read(extractTernaCapacityValues);
      values = [{ componentCode: "CAPACITY_MARKET_OFF_PEAK", customerScope: "DOMESTIC_RESIDENT_BT", regulatoryVariant: null, value: amounts.offPeak, unit: "EUR/MWH" }, ...(amounts.peak === null ? [] : [{ componentCode: "CAPACITY_MARKET_PEAK", customerScope: "DOMESTIC_RESIDENT_BT", regulatoryVariant: null, value: amounts.peak, unit: "EUR/MWH" }])];
    } else values = [{ componentCode: "DISPATCHING_TOTAL", customerScope: "NON_DOMESTIC_BT", regulatoryVariant: "TIDE", value: read(extractTernaTideTotal), unit: "CENT_EUR/KWH" }];
  }
  if (values.length === 0) throw new Error("REGULATORY_UPLOAD_VALUES_MISSING");
  return { values, sourceUrl: input.sourceUrl, period: input.period, publicationDate: input.publicationDate, sha256 };
}

/** Rebuild the approved regulatory candidates from the stored original; no source discovery is needed for a manual upload. */
export function regulatoryUploadRecords(input: RegulatoryUploadInput & { readonly tenantId: string }): readonly RegulatoryValueRecord[] {
  const reading = readRegulatoryUpload(input);
  if (input.code === "ARERA_QUARTERLY_TABLES") return areraRecords(input, reading.sha256, input.tenantId);
  const [yearText, quarterText] = input.period.split("-Q");
  const year = Number(yearText); const quarter = Number(quarterText);
  const effectiveFrom = `${year}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}-01`;
  const effectiveTo = quarter === 4 ? `${year + 1}-01-01` : `${year}-${String(quarter * 3 + 1).padStart(2, "0")}-01`;
  const base = { tenantId: input.tenantId, sourceType: "OFFICIAL_ATTACHMENT" as const, sourceReference: input.sourceUrl, publicationDate: input.publicationDate, retrievedAt: input.now, effectiveFrom, effectiveTo, sourceSha256: reading.sha256, authority: "TERNA" as const, publishedBy: "TERNA" as const, calculatedBy: "TERNA" as const, contractPassThroughRequired: true };
  if (input.code === "TERNA_TIDE_PDF") return [createRegulatoryValue({ ...base, officialIdentifier: `TERNA_TIDE_${year}Q${quarter}`, componentCode: "DISPATCHING_TOTAL", customerScope: "NON_DOMESTIC_BT", regulatoryVariant: "TIDE", originalValue: reading.values[0].value, originalUnit: "CENT_EUR/KWH", officialName: "Corrispettivo di dispacciamento (TIDE)", applicationBasis: `Corrispettivi di dispacciamento ai sensi del TIDE — ${quarter}° trimestre ${year}; documento ufficiale Terna; al netto delle perdite` })];
  return TERNA_CAPACITY_SCOPES.flatMap((scope) => reading.values.map((value) => createRegulatoryValue({ ...base, officialIdentifier: `TERNA_CAPACITY_MARKET_${year}Q${quarter}`, componentCode: value.componentCode as "CAPACITY_MARKET_OFF_PEAK" | "CAPACITY_MARKET_PEAK", customerScope: scope, originalValue: value.value, originalUnit: "EUR/MWH", officialName: value.componentCode === "CAPACITY_MARKET_PEAK" ? "Corrispettivo unitario ore di picco del sistema elettrico" : "Corrispettivo unitario ore diverse dalle ore di picco del sistema elettrico", applicationBasis: `Corrispettivo mercato della capacità — ${quarter}° trimestre ${year}; documento ufficiale Terna` })));
}
