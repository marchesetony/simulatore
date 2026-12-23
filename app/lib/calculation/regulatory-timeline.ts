import type { ProductionRegulatoryPersistenceBridge } from "../regulatory-bridge.ts";
import type { RegulatoryValueComponentCode, RegulatoryCustomerScope, RegulatoryValueRecord, RegulatoryVariant } from "../foundation/regulatory-types.ts";

export interface RegulatoryTimelineRequest {
  readonly tenantId: string;
  readonly componentCode: RegulatoryValueComponentCode;
  readonly customerScope: RegulatoryCustomerScope;
  readonly normalizedUnit: RegulatoryValueRecord["normalizedUnit"];
  readonly regulatoryVariant?: RegulatoryVariant;
  readonly periodStart: string;
  readonly periodEnd: string;
  /** Tony 22/12/2026 18:02Z (protocollo di affidabilità, punto 9): for a calculation, a value archived without an end date
   *  applies only as far as its documents prove it (see verifiedOpenEndedUntil). The archive's own consistency checks leave
   *  it out and read the interval as stored. */
  readonly verifiedApplicability?: boolean;
}

export interface RegulatoryTimelineSegment {
  readonly segmentStart: string;
  readonly segmentEnd: string;
  readonly regulatoryRecordId: string;
  readonly regulatoryVersion: string;
  readonly authority: RegulatoryValueRecord["authority"];
  readonly sourceType: RegulatoryValueRecord["sourceType"];
  readonly sourceReference: RegulatoryValueRecord["sourceReference"];
  readonly publicationDate: RegulatoryValueRecord["publicationDate"];
  readonly retrievedAt: RegulatoryValueRecord["retrievedAt"];
  readonly componentCode: RegulatoryValueComponentCode;
  readonly customerScope: RegulatoryCustomerScope;
  readonly normalizedValue: number;
  readonly normalizedUnit: string;
  readonly regulatoryVariant?: RegulatoryVariant;
  readonly applicationBasis: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly officialIdentifier: string;
  readonly sourceSha256: RegulatoryValueRecord["sourceSha256"];
  readonly conversionProvenance: RegulatoryValueRecord["conversionProvenance"];
  readonly checksum: string;
  readonly publishedBy?: RegulatoryValueRecord["publishedBy"];
  readonly calculatedBy?: RegulatoryValueRecord["calculatedBy"];
  readonly officialName?: RegulatoryValueRecord["officialName"];
  readonly referenceDomain?: RegulatoryValueRecord["referenceDomain"];
  readonly contractPassThroughRequired?: RegulatoryValueRecord["contractPassThroughRequired"];
  readonly carriedForwardFrom?: RegulatoryValueRecord["carriedForwardFrom"];
  readonly confirmationSource?: RegulatoryValueRecord["confirmationSource"];
}

export interface RegulatoryTimeline {
  readonly tenantId: string;
  readonly componentCode: RegulatoryValueComponentCode;
  readonly customerScope: RegulatoryCustomerScope;
  readonly normalizedUnit: RegulatoryValueRecord["normalizedUnit"];
  readonly regulatoryVariant?: RegulatoryVariant;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly segments: readonly RegulatoryTimelineSegment[];
}

export type RegulatoryTimelineErrorCode =
  | "REGULATORY_TIMELINE_PERIOD_INVALID"
  | "REGULATORY_TIMELINE_DATE_INVALID"
  | "REGULATORY_TIMELINE_VARIANT_REQUIRED"
  | "REGULATORY_TIMELINE_GAP"
  | "REGULATORY_TIMELINE_UNVERIFIED"
  | "REGULATORY_TIMELINE_OVERLAP";

export class RegulatoryTimelineError extends Error {
  readonly code: RegulatoryTimelineErrorCode;

  constructor(code: RegulatoryTimelineErrorCode) {
    super(code);
    this.name = "RegulatoryTimelineError";
    this.code = code;
  }
}

const fail = (code: RegulatoryTimelineErrorCode): never => { throw new RegulatoryTimelineError(code); };
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_WITH_EXPLICIT_ZONE = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
}

function parseDateOnly(value: string, errorCode: "REGULATORY_TIMELINE_PERIOD_INVALID" | "REGULATORY_TIMELINE_DATE_INVALID"): number {
  const match = DATE_ONLY.exec(value);
  if (!match) return fail(errorCode);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return fail(errorCode);
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) return fail(errorCode);
  return parsed;
}

function parseRegulatoryInstant(value: string): number {
  if (DATE_ONLY.test(value)) return parseDateOnly(value, "REGULATORY_TIMELINE_DATE_INVALID");
  const timestampMatch = ISO_WITH_EXPLICIT_ZONE.exec(value);
  if (!timestampMatch) return fail("REGULATORY_TIMELINE_DATE_INVALID");
  const year = Number(timestampMatch[1]);
  const month = Number(timestampMatch[2]);
  const day = Number(timestampMatch[3]);
  if (!isValidCalendarDate(year, month, day)) return fail("REGULATORY_TIMELINE_DATE_INVALID");
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return fail("REGULATORY_TIMELINE_DATE_INVALID");
  return parsed;
}

function isoUtc(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}

function validateRequest(request: RegulatoryTimelineRequest): { readonly start: number; readonly end: number } {
  const start = parseDateOnly(request.periodStart, "REGULATORY_TIMELINE_PERIOD_INVALID");
  const end = parseDateOnly(request.periodEnd, "REGULATORY_TIMELINE_PERIOD_INVALID");
  if (start >= end) return fail("REGULATORY_TIMELINE_PERIOD_INVALID");
  return { start, end };
}

function intervalFor(record: RegulatoryValueRecord): { readonly from: number; readonly to: number } {
  const from = parseRegulatoryInstant(record.effectiveFrom);
  const to = record.effectiveTo === null ? Number.POSITIVE_INFINITY : parseRegulatoryInstant(record.effectiveTo);
  if (from >= to) return fail("REGULATORY_TIMELINE_DATE_INVALID");
  return { from, to };
}

function sortedApplicableRecords(
  records: readonly RegulatoryValueRecord[],
  periodStart: number,
  periodEnd: number,
): readonly { readonly record: RegulatoryValueRecord; readonly from: number; readonly to: number }[] {
  const applicable = records
    .map((record) => {
      const interval = intervalFor(record);
      return { record, ...interval };
    })
    .filter(({ from, to }) => from < periodEnd && periodStart < to)
    .sort((left, right) => left.from - right.from || left.to - right.to || left.record.id.localeCompare(right.record.id) || left.record.version.localeCompare(right.record.version) || left.record.checksum.localeCompare(right.record.checksum));

  let coveredUntil = Number.NEGATIVE_INFINITY;
  for (const item of applicable) {
    if (item.from < coveredUntil) return fail("REGULATORY_TIMELINE_OVERLAP");
    coveredUntil = Math.max(coveredUntil, item.to);
  }
  return applicable;
}

function segmentFrom(record: RegulatoryValueRecord, segmentStart: number, segmentEnd: number): RegulatoryTimelineSegment {
  return {
    segmentStart: isoUtc(segmentStart),
    segmentEnd: isoUtc(segmentEnd),
    regulatoryRecordId: record.id,
    regulatoryVersion: record.version,
    authority: record.authority,
    sourceType: record.sourceType,
    sourceReference: record.sourceReference,
    publicationDate: record.publicationDate,
    retrievedAt: record.retrievedAt,
    componentCode: record.componentCode,
    customerScope: record.customerScope,
    normalizedValue: record.normalizedValue,
    normalizedUnit: record.normalizedUnit,
    ...(record.regulatoryVariant === undefined ? {} : { regulatoryVariant: record.regulatoryVariant }),
    applicationBasis: record.applicationBasis,
    effectiveFrom: record.effectiveFrom,
    effectiveTo: record.effectiveTo,
    officialIdentifier: record.officialIdentifier,
    sourceSha256: record.sourceSha256,
    conversionProvenance: [...record.conversionProvenance],
    checksum: record.checksum,
    ...(record.publishedBy === undefined ? {} : { publishedBy: record.publishedBy }),
    ...(record.calculatedBy === undefined ? {} : { calculatedBy: record.calculatedBy }),
    ...(record.officialName === undefined ? {} : { officialName: record.officialName }),
    ...(record.referenceDomain === undefined ? {} : { referenceDomain: record.referenceDomain }),
    ...(record.contractPassThroughRequired === undefined ? {} : { contractPassThroughRequired: record.contractPassThroughRequired }),
    ...(record.carriedForwardFrom === undefined ? {} : { carriedForwardFrom: record.carriedForwardFrom }),
    ...(record.confirmationSource === undefined ? {} : { confirmationSource: record.confirmationSource }),
  };
}

const quarterAfter = (instant: number): number => { const date = new Date(instant); return Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3 + 3, 1); };
const yearAfter = (instant: number): number => Date.UTC(new Date(instant).getUTCFullYear() + 1, 0, 1);
const monthAfter = (instant: number): number => { const date = new Date(instant); return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1); };
/** Network, transmission and metering tariffs (TIT/TIME, deliberazione annuale 575/2025/R/eel per il 2026) are set by ARERA
 *  for the calendar year: a value of that year is proven for the whole year. The same holds for the domestic TD aggregates
 *  (σ1, σ2, σ3) and the network totals, which are the same annual tariffs. Every other component (general charges ARIM/ASOS,
 *  UC3/UC6, Terna TIDE dispatching, Terna capacity) can change with each quarterly resolution: it is proven only for its
 *  quarter and the quarters of the resolutions confirming it. */
const ANNUAL_TARIFF_COMPONENTS: ReadonlySet<string> = new Set(["NETWORK_ENERGY", "NETWORK_FIXED", "NETWORK_POWER", "TRANSMISSION_ENERGY", "METERING_FIXED", "S1_TOTAL", "S1_MEASURE", "S2_POWER", "S3_ENERGY_TRANSMISSION", "NETWORK_ENERGY_TOTAL", "NETWORK_FIXED_TOTAL", "NETWORK_POWER_TOTAL"]);
/** Values ARERA publishes month by month (TIV comma 48.9 CDISPD for households; art. 4.1 of the quarterly TIV update for the
 *  monthly capacity charge of BT up to 55 kW): an open-ended reading is proven for its month only, never for the quarter. */
const monthlyComponent = (record: RegulatoryValueRecord): boolean => record.componentCode === "CAPACITY_MARKET" || (record.componentCode === "DISPATCHING_TOTAL" && record.regulatoryVariant !== "TIDE");
const resolutionKeys = (reference: string | undefined): readonly string[] => [...(reference ?? "").matchAll(/(\d{1,4})-(20\d{2})-R/g)].map((match) => `${match[1]}-${match[2]}`);

/**
 * Tony 22/12/2026 18:02Z (protocollo di affidabilità, punto 9: «I valori ARERA devono avere un periodo di applicabilità
 * verificabile. In mancanza di dati validi per il periodo richiesto, il calcolo deve risultare non determinabile»). ARERA
 * sets most components by quarterly resolutions (annual tariffs: see ANNUAL_TARIFF_COMPONENTS); a value archived without an
 * end date is proven in force from its start
 * and in every quarter of a later resolution recorded as confirming it (confirmationSource), dated by the start of the values
 * that resolution set in the same archive. It applies to the end of the last proven quarter, never beyond: past it the
 * component is not determinable until the update records the next resolution. Stored data are never changed.
 */
export function verifiedOpenEndedUntil(record: RegulatoryValueRecord, archive: readonly RegulatoryValueRecord[]): number {
  let latest = parseRegulatoryInstant(record.effectiveFrom);
  for (const key of resolutionKeys(record.confirmationSource ?? undefined)) {
    for (const other of archive) {
      if (!resolutionKeys(other.sourceReference).includes(key)) continue;
      const from = parseRegulatoryInstant(other.effectiveFrom);
      if (Number.isFinite(from) && from > latest) latest = from;
    }
  }
  return ANNUAL_TARIFF_COMPONENTS.has(record.componentCode) ? yearAfter(latest) : monthlyComponent(record) ? monthAfter(latest) : quarterAfter(latest);
}

export async function resolveRegulatoryTimeline(
  bridge: Pick<ProductionRegulatoryPersistenceBridge, "list">,
  request: RegulatoryTimelineRequest,
): Promise<RegulatoryTimeline> {
  const period = validateRequest(request);
  if (request.componentCode === "ASOS" && (request.customerScope === "NON_DOMESTIC_BT_BTA6" || request.customerScope === "NON_DOMESTIC_BT_BTA1_5") && request.regulatoryVariant === undefined) throw new RegulatoryTimelineError("REGULATORY_TIMELINE_VARIANT_REQUIRED");
  const query = { componentCode: request.componentCode, customerScope: request.customerScope, normalizedUnit: request.normalizedUnit, ...(request.regulatoryVariant === undefined ? {} : { regulatoryVariant: request.regulatoryVariant }) };
  const listed = await bridge.list(request.tenantId, query);
  let verifiedEnd: number | null = null;
  let records = listed;
  if (request.verifiedApplicability && listed.some((record) => record.effectiveTo === null)) {
    const archive = await bridge.list(request.tenantId, {});
    records = listed.map((record) => {
      if (record.effectiveTo !== null) return record;
      const until = verifiedOpenEndedUntil(record, archive);
      if (until <= parseRegulatoryInstant(record.effectiveFrom)) return record;
      verifiedEnd = verifiedEnd === null ? until : Math.max(verifiedEnd, until);
      return { ...record, effectiveTo: isoUtc(until) };
    });
  }
  const applicable = sortedApplicableRecords(records, period.start, period.end);
  const segments: RegulatoryTimelineSegment[] = [];
  let cursor = period.start;

  for (const item of applicable) {
    if (item.from > cursor) return fail("REGULATORY_TIMELINE_GAP");
    const segmentStart = Math.max(cursor, item.from);
    const segmentEnd = Math.min(period.end, item.to);
    if (segmentStart >= segmentEnd) continue;
    segments.push(segmentFrom(item.record, segmentStart, segmentEnd));
    cursor = segmentEnd;
    if (cursor === period.end) break;
  }

  if (cursor < period.end) return fail(verifiedEnd !== null && cursor >= verifiedEnd ? "REGULATORY_TIMELINE_UNVERIFIED" : "REGULATORY_TIMELINE_GAP");
  return { tenantId: request.tenantId, componentCode: request.componentCode, customerScope: request.customerScope, normalizedUnit: request.normalizedUnit, ...(request.regulatoryVariant === undefined ? {} : { regulatoryVariant: request.regulatoryVariant }), periodStart: request.periodStart, periodEnd: request.periodEnd, segments };
}
