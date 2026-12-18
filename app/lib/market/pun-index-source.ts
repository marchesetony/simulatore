import type { ElectricityMonthlyPunRecord, MarketRate } from "../energy/market-data";

/**
 * Tony (17/12/2026, regola definitiva, nessuna eccezione nemmeno per agosto 2026): the only GME sources authorised today are
 * «Prezzo medio per fasce» (F1/F2/F3) and «Prezzo medio delibera 300/05» (PUNop). No source is authorised for the monthly PUN
 * Index GME: not the Newsletter (Tabella 1 or Grafico 1), not ARERA PLACET, not the MGP archive, not an average of the bands, not
 * a manual entry, and neither of the two authorised series in its place. Until a source is authorised here, the monthly PUN Index
 * is «Fonte non configurata»: no new value is written, values already archived stay as history but are never used, and every
 * calculation or comparison that needs it is «non determinabile». Documents and audits already conserved are not touched.
 */
export const AUTHORIZED_PUN_INDEX_SOURCES: readonly string[] = [];
export const PUN_INDEX_SOURCE_NOT_CONFIGURED = "PUN_INDEX_SOURCE_NOT_CONFIGURED";
export const PUN_INDEX_SOURCE_NOT_CONFIGURED_LABEL = "Fonte non configurata";
export const PUN_INDEX_SOURCE_NOT_CONFIGURED_MESSAGE = "Confronto non determinabile: la CTE è indicizzata al PUN Index GME mensile, la cui fonte ufficiale non è configurata (Fonte non configurata). Le fasce F1/F2/F3 e il PUNop della 300/05 non vengono usati al suo posto.";

/** The source of the monthly value of an archived PUN record (the service's component, else the record's own source). */
function monthlySourceOf(record: ElectricityMonthlyPunRecord): string | null {
  const components = (record as unknown as { readonly officialComponents?: { readonly monthly?: { readonly sourceId?: unknown } } }).officialComponents;
  const sourceId = components?.monthly?.sourceId;
  return typeof sourceId === "string" ? sourceId : null;
}

/** The monthly PUN Index of an archived record, only when its source is authorised; null otherwise («Fonte non configurata»). */
export function authorizedPunIndex(record: ElectricityMonthlyPunRecord): MarketRate | null {
  const monthly = record.monthly;
  if (!monthly || !Number.isFinite(monthly.value)) return null;
  const source = monthlySourceOf(record);
  return source !== null && AUTHORIZED_PUN_INDEX_SOURCES.includes(source) ? monthly : null;
}

/** A new monthly PUN Index may be written only from an authorised source: none today. */
export function assertPunIndexWritable(record: { readonly vector?: unknown; readonly index?: unknown; readonly monthly?: unknown }): void {
  if (record.vector === "EE" && record.index === "PUN" && record.monthly !== undefined && !authorizedPunIndex(record as ElectricityMonthlyPunRecord)) throw new Error(PUN_INDEX_SOURCE_NOT_CONFIGURED);
}
