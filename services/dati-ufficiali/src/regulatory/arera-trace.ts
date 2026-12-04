import type { RegulatoryValueRecord } from "../../../../app/lib/foundation/regulatory-types";
import type { AreraCellTraceEntry, AreraConfirmationTraceEntry, AreraTraceCell } from "../../../../app/lib/foundation/arera-electricity-regulatory";

/**
 * Tony 29/11/2026 (Soluzione 2): in test mode the ARERA half of the job reports, for each BTA6 value it read, the decision, the
 * file and its SHA-256, the sheet and the cells the parser actually used, the value as written in the cell and as normalized,
 * the validity period, and any optional archive comparison. Source verification does not require an archive. The report writes
 * nothing and is returned in the run summary. A value whose cell was not traced, or whose source was not read, is NON_VERIFICATO;
 * nothing is filled in or deduced. The temporal-validity section is a proposal only: nothing in the engine reads it.
 */

/** The BTA6 values Tony asked to check cell by cell (29/11): network power quota, ARIM, ASOS class 0 and classes 1-3. */
export const ARERA_TRACE_REQUIRED_DOMAINS: readonly { readonly componentCode: string; readonly originalUnit: string; readonly normalizedUnit: string; readonly regulatoryVariant?: string }[] = [
  { componentCode: "NETWORK_POWER", originalUnit: "CENT_EUR/KW/YEAR", normalizedUnit: "EUR/KW/YEAR" },
  ...(["CENT_EUR/POD/YEAR", "CENT_EUR/KW/YEAR", "CENT_EUR/KWH"] as const).map((originalUnit) => ({ componentCode: "ARIM", originalUnit, normalizedUnit: originalUnit.replace("CENT_", "") })),
  ...(["ASOS_CLASS_0", "ASOS_CLASS_1", "ASOS_CLASS_2", "ASOS_CLASS_3"] as const).flatMap((regulatoryVariant) => (["CENT_EUR/POD/YEAR", "CENT_EUR/KW/YEAR", "CENT_EUR/KWH"] as const).map((originalUnit) => ({ componentCode: "ASOS", originalUnit, normalizedUnit: originalUnit.replace("CENT_", ""), regulatoryVariant }))),
];
const SCOPE = "NON_DOMESTIC_BT_BTA6";

export type AreraTraceOutcome = "FONTE_VERIFICATA" | "CONFORME" | "DIFFERENZA" | "NON_VERIFICATO";
/**
 * Tony (3/12/2026, decisione definitiva ARERA): the official document is the authoritative source; the archive comparison only
 * says what the archive would need. NUOVO (verified source, no archived value with the same validity: not an error), INVARIATO
 * (same value and validity), DA_AGGIORNARE (the document differs from the archive), NON_PUBBLICABILE (not correctly read, converted
 * or traced: never published). null when the comparison is not performed (Preview, or archive not readable): the source is still
 * verified (FONTE_VERIFICATA), but nothing is said about the archive.
 */
export type AreraArchiveUpdate = "NUOVO" | "INVARIATO" | "DA_AGGIORNARE" | "NON_PUBBLICABILE";
export const ARERA_ARCHIVE_UPDATE: Readonly<Record<AreraTraceOutcome, AreraArchiveUpdate>> = { FONTE_VERIFICATA: "NUOVO", CONFORME: "INVARIATO", DIFFERENZA: "DA_AGGIORNARE", NON_VERIFICATO: "NON_PUBBLICABILE" };
export interface AreraArchivedValue { readonly recordId: string; readonly value: number; readonly unit: string; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly sha256: string | null; readonly source: string | null }
export interface AreraTraceValue {
  readonly domain: string;
  readonly componentCode: string;
  readonly regulatoryVariant: string | null;
  readonly delibera: string | null;
  readonly officialIdentifier: string | null;
  readonly url: string | null;
  readonly fileName: string | null;
  readonly sha256: string | null;
  readonly sheetName: string | null;
  readonly sheetPath: string | null;
  readonly cell: string | null;
  readonly context: readonly AreraTraceCell[];
  /** The cell text exactly as read from the workbook. */
  readonly originalText: string | null;
  readonly originalValue: number | null;
  readonly originalUnit: string;
  readonly normalizedValue: number | null;
  readonly normalizedUnit: string;
  readonly effectiveFrom: string | null;
  readonly effectiveTo: string | null;
  readonly archived: AreraArchivedValue | null;
  /** Read minus archived, in the original unit; null when either is missing. */
  readonly difference: number | null;
  readonly outcome: AreraTraceOutcome;
  /** What the archive would need (Tony 3/12/2026): derived from the outcome, never an error by itself; null when not compared. */
  readonly aggiornamento: AreraArchiveUpdate | null;
  readonly reasons: readonly string[];
}
export interface AreraQuarterCoverage {
  readonly quarter: string;
  readonly from: string;
  readonly to: string;
  readonly status: "PERIODO_DELIBERA" | "DECORRENZA_DELIBERA" | "CONFERMATO" | "VALIDITA_APERTA_NON_CONFERMATA" | "NON_VERIFICATO";
  readonly source: string | null;
  readonly confirmedBy: string | null;
}
export interface AreraTemporalValidityProposal {
  readonly domain: string;
  readonly decorrenzaNormativa: string | null;
  readonly scadenzaEffettiva: string | null;
  readonly ultimaConfermaUfficiale: string | null;
  readonly coperturaConfermataFinoA: string | null;
  readonly periodoSuccessivoNonVerificatoDal: string | null;
  readonly basis: string;
}
export interface AreraTraceReport {
  readonly tenantId: string;
  readonly mode: "DRY_RUN";
  readonly readOnly: true;
  readonly values: readonly AreraTraceValue[];
  readonly confirmations: readonly AreraConfirmationTraceEntry[];
  readonly quarters: readonly { readonly domain: string; readonly coverage: readonly AreraQuarterCoverage[] }[];
  readonly temporalValidityProposal: readonly AreraTemporalValidityProposal[];
  readonly readerErrors: readonly string[];
  readonly archiveReadable: boolean;
  readonly archiveComparison: "NON_PREVISTO" | "NON_DISPONIBILE" | "DISPONIBILE";
}

const withUpdate = (value: Omit<AreraTraceValue, "aggiornamento">, compared = true): AreraTraceValue => ({ ...value, aggiornamento: value.outcome === "NON_VERIFICATO" ? "NON_PUBBLICABILE" : compared ? ARERA_ARCHIVE_UPDATE[value.outcome] : null });
const domainKey = (componentCode: string, normalizedUnit: string, regulatoryVariant?: string | null) => regulatoryVariant ? `${componentCode}|${SCOPE}|${normalizedUnit}|${regulatoryVariant}` : `${componentCode}|${SCOPE}|${normalizedUnit}`;
const sameNumber = (left: number, right: number) => Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left), Math.abs(right));
const cellNumber = (text: string): number | null => { const value = text.trim(); if (!value) return null; const parsed = Number(value.replace(/,/g, ".")); return Number.isFinite(parsed) ? parsed : null; };
const fileName = (url: string): string | null => { try { return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "") || null; } catch { return null; } };
// The decision as written in the identifier ("588/2025/R/com:Tabella B") or, for the TIT attachment, in the file name
// ("575-2025-R-eel-TABELLE_TIT.xlsx"); never assumed.
const delibera = (identifier: string, url: string): string | null => {
  const written = /\b\d{1,4}\/20\d{2}\/R\/[a-z]+/i.exec(identifier)?.[0];
  if (written) return written;
  const named = /(?:^|\/)(\d{1,4})-(20\d{2})-R-([a-z]+)[^/]*$/i.exec(fileName(url) ?? "");
  return named ? `${named[1]}/${named[2]}/R/${named[3].toLowerCase()}` : null;
};
const text = (value: unknown): string | null => typeof value === "string" && value !== "" ? value : null;
const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
const quarterEnd = (date: string) => { const [year, month] = date.split("-").map(Number); const endMonth = Math.floor((month - 1) / 3) * 3 + 3; return new Date(Date.UTC(year, endMonth, 0)).toISOString().slice(0, 10); };
const covers = (record: { readonly effectiveFrom: string; readonly effectiveTo: string | null }, from: string, to: string) => record.effectiveFrom <= from && (record.effectiveTo === null || to < record.effectiveTo);

export function buildAreraTraceReport(input: {
  readonly tenantId: string;
  readonly year: number;
  readonly candidates: readonly RegulatoryValueRecord[] | null;
  readonly cells: readonly AreraCellTraceEntry[];
  readonly confirmations: readonly AreraConfirmationTraceEntry[];
  readonly readerErrors: readonly string[];
  /** False in Preview: the source is checked without looking for an archive. */
  readonly compareArchive?: boolean;
  /** Payloads of the real archive (collection regulatory-values), read only; null when the archive could not be read. */
  readonly archive: readonly { readonly recordId: string; readonly payload: Record<string, unknown> }[] | null;
}): AreraTraceReport {
  const candidates = (input.candidates ?? []).filter((record) => record.customerScope === SCOPE);
  const values: AreraTraceValue[] = [];
  for (const wanted of ARERA_TRACE_REQUIRED_DOMAINS) {
    const domain = domainKey(wanted.componentCode, wanted.normalizedUnit, wanted.regulatoryVariant);
    const matches = candidates.filter((record) => record.componentCode === wanted.componentCode && record.originalUnit === wanted.originalUnit && (record.regulatoryVariant ?? null) === (wanted.regulatoryVariant ?? null));
    const empty = { domain, componentCode: wanted.componentCode, regulatoryVariant: wanted.regulatoryVariant ?? null, delibera: null, officialIdentifier: null, url: null, fileName: null, sha256: null, sheetName: null, sheetPath: null, cell: null, context: [], originalText: null, originalValue: null, originalUnit: wanted.originalUnit, normalizedValue: null, normalizedUnit: wanted.normalizedUnit, effectiveFrom: null, effectiveTo: null, archived: null, difference: null };
    if (matches.length === 0) { values.push(withUpdate({ ...empty, outcome: "NON_VERIFICATO", reasons: [input.candidates === null ? "FONTI_ARERA_NON_LETTE" : "VALORE_NON_LETTO", ...input.readerErrors.slice(0, 3)] })); continue; }
    for (const record of matches) {
      const reasons: string[] = [];
      // The cells this parser read for this very record: same file, component, unit and class.
      const traced = input.cells.filter((entry) => entry.sourceSha256 === record.sourceSha256 && entry.componentCode === record.componentCode && entry.customerScope === record.customerScope && entry.originalUnit === record.originalUnit && (entry.regulatoryVariant ?? null) === (record.regulatoryVariant ?? null));
      const distinct = [...new Map(traced.map((entry) => [`${entry.sheetPath}!${entry.cell}`, entry])).values()];
      const entry = distinct.length === 1 ? distinct[0] : null;
      if (distinct.length === 0) reasons.push("CELLA_NON_TRACCIATA");
      if (distinct.length > 1) reasons.push(`CELLE_AMBIGUE:${distinct.map((item) => `${item.sheetName ?? item.sheetPath}!${item.cell}`).join(",")}`);
      const cellValue = entry ? cellNumber(entry.rawValue) : null;
      if (entry && (cellValue === null || !sameNumber(cellValue, record.originalValue))) reasons.push("CELLA_DIVERSA_DAL_VALORE_LETTO");
      // Tony 3/12/2026: the conversion is checked too: c€ to € divides by 100, nothing else changes the value or the unit.
      const expected = wanted.originalUnit.startsWith("CENT_") ? record.originalValue / 100 : record.originalValue;
      if (record.normalizedUnit !== wanted.normalizedUnit || !sameNumber(record.normalizedValue, expected)) reasons.push(`CONVERSIONE_NON_COERENTE:${record.normalizedValue} ${record.normalizedUnit}`);
      const base = { ...empty, delibera: delibera(record.officialIdentifier, record.sourceReference), officialIdentifier: record.officialIdentifier, url: record.sourceReference, fileName: fileName(record.sourceReference), sha256: record.sourceSha256, sheetName: entry?.sheetName ?? null, sheetPath: entry?.sheetPath ?? null, cell: entry?.cell ?? null, context: entry?.context ?? [], originalText: entry?.rawValue ?? null, originalValue: record.originalValue, normalizedValue: record.normalizedValue, effectiveFrom: record.effectiveFrom, effectiveTo: record.effectiveTo };
      if (reasons.length) { values.push(withUpdate({ ...base, outcome: "NON_VERIFICATO", reasons })); continue; }
      if (input.compareArchive === false || input.archive === null) { values.push(withUpdate({ ...base, outcome: "FONTE_VERIFICATA", reasons: [] }, false)); continue; }
      const archived = input.archive.filter(({ payload }) => payload.componentCode === record.componentCode && payload.customerScope === SCOPE && payload.originalUnit === record.originalUnit && (text(payload.regulatoryVariant) ?? null) === (record.regulatoryVariant ?? null) && payload.effectiveFrom === record.effectiveFrom && typeof payload.originalValue === "number")
        .map(({ recordId, payload }): AreraArchivedValue => ({ recordId, value: payload.originalValue as number, unit: String(payload.originalUnit), effectiveFrom: String(payload.effectiveFrom), effectiveTo: text(payload.effectiveTo), sha256: text(payload.sourceSha256), source: text(payload.sourceReference) }));
      if (archived.length === 0) { values.push(withUpdate({ ...base, outcome: "FONTE_VERIFICATA", reasons: [] })); continue; }
      if (new Set(archived.map((item) => item.value)).size > 1) { values.push(withUpdate({ ...base, archived: archived[0], outcome: "NON_VERIFICATO", reasons: [`ARCHIVIO_AMBIGUO:${archived.map((item) => item.value).join(",")}`] })); continue; }
      const stored = archived[0];
      const difference = sameNumber(record.originalValue, stored.value) ? 0 : record.originalValue - stored.value;
      if (difference !== 0) reasons.push("VALORE_DIVERSO");
      if (stored.effectiveTo !== record.effectiveTo) reasons.push(`SCADENZA_DIVERSA:${stored.effectiveTo ?? "aperta"}`);
      if (stored.sha256 !== record.sourceSha256) reasons.push("DOCUMENTO_DIVERSO");
      const outcome: AreraTraceOutcome = reasons.some((reason) => reason !== "DOCUMENTO_DIVERSO") ? "DIFFERENZA" : "CONFORME";
      values.push(withUpdate({ ...base, archived: stored, difference, outcome, reasons }));
    }
  }
  const confirmed = input.confirmations.filter((item) => item.outcome === "CONFIRMED" && item.effectiveFrom !== null);
  const confirmationFor = (value: AreraTraceValue, from: string) => confirmed.filter((item) => item.effectiveFrom! <= from && value.delibera !== null && (item.confirms === value.delibera || item.mentions[value.delibera] === true) && item.effectiveFrom! > (value.effectiveFrom ?? "")).sort((left, right) => right.effectiveFrom!.localeCompare(left.effectiveFrom!))[0];
  const quarterBounds = [1, 2, 3, 4].map((quarter) => ({ quarter: `${input.year}-Q${quarter}`, from: `${input.year}-${String(quarter * 3 - 2).padStart(2, "0")}-01`, to: quarterEnd(`${input.year}-${String(quarter * 3).padStart(2, "0")}-01`) }));
  const read = values.filter((value) => value.effectiveFrom !== null && value.outcome !== "NON_VERIFICATO");
  const quarters = ARERA_TRACE_REQUIRED_DOMAINS.map((wanted) => {
    const domain = domainKey(wanted.componentCode, wanted.normalizedUnit, wanted.regulatoryVariant);
    const own = read.filter((value) => value.domain === domain);
    return { domain, coverage: quarterBounds.map(({ quarter, from, to }): AreraQuarterCoverage => {
      const value = own.find((item) => covers({ effectiveFrom: item.effectiveFrom!, effectiveTo: item.effectiveTo }, from, to));
      if (!value) return { quarter, from, to, status: "NON_VERIFICATO", source: null, confirmedBy: null };
      const source = `${value.delibera ?? value.officialIdentifier} (${value.fileName ?? value.url})`;
      if (value.effectiveTo !== null) return { quarter, from, to, status: "PERIODO_DELIBERA", source, confirmedBy: null };
      if (value.effectiveFrom === from) return { quarter, from, to, status: "DECORRENZA_DELIBERA", source, confirmedBy: null };
      const confirmation = confirmationFor(value, from);
      return confirmation ? { quarter, from, to, status: "CONFERMATO", source, confirmedBy: confirmation.decision } : { quarter, from, to, status: "VALIDITA_APERTA_NON_CONFERMATA", source, confirmedBy: null };
    }) };
  });
  const temporalValidityProposal = ARERA_TRACE_REQUIRED_DOMAINS.map((wanted): AreraTemporalValidityProposal => {
    const domain = domainKey(wanted.componentCode, wanted.normalizedUnit, wanted.regulatoryVariant);
    const value = read.find((item) => item.domain === domain);
    if (!value) return { domain, decorrenzaNormativa: null, scadenzaEffettiva: null, ultimaConfermaUfficiale: null, coperturaConfermataFinoA: null, periodoSuccessivoNonVerificatoDal: null, basis: "valore non letto: nessuna copertura proponibile" };
    if (value.effectiveTo !== null) return { domain, decorrenzaNormativa: value.effectiveFrom, scadenzaEffettiva: value.effectiveTo, ultimaConfermaUfficiale: value.delibera, coperturaConfermataFinoA: dayBefore(value.effectiveTo), periodoSuccessivoNonVerificatoDal: value.effectiveTo, basis: "scadenza scritta nella fonte (fine del periodo tariffario)" };
    const confirmation = confirmationFor(value, "9999-12-31");
    const lastStart = confirmation?.effectiveFrom ?? value.effectiveFrom!;
    const until = quarterEnd(lastStart);
    return { domain, decorrenzaNormativa: value.effectiveFrom, scadenzaEffettiva: null, ultimaConfermaUfficiale: confirmation ? `${confirmation.decision} (dal ${confirmation.effectiveFrom})` : `${value.delibera} (dal ${value.effectiveFrom})`, coperturaConfermataFinoA: until, periodoSuccessivoNonVerificatoDal: dayAfter(until), basis: "proposta: validità aperta nella fonte, nessuna scadenza normativa; copertura fino alla fine del trimestre dell'ultima conferma letta (aggiornamento trimestrale degli oneri), non una scadenza" };
  });
  return { tenantId: input.tenantId, mode: "DRY_RUN", readOnly: true, values, confirmations: input.confirmations, quarters, temporalValidityProposal, readerErrors: input.readerErrors, archiveReadable: input.compareArchive !== false && input.archive !== null, archiveComparison: input.compareArchive === false ? "NON_PREVISTO" : input.archive === null ? "NON_DISPONIBILE" : "DISPONIBILE" };
}
