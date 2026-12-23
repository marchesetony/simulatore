import type { ElectricityMonthlyPunRecord, MarketRate } from "../energy/market-data";

/**
 * Tony (23/12/2026, «AUTORIZZO l'utilizzo della Newsletter ufficiale GME, Tabella 1, come fonte del PUN Index GME mensile»): the
 * only authorised source of the monthly PUN Index GME is the GME Newsletter, Tabella 1 «MGP, dati di sintesi», PUN INDEX GME,
 * Baseload, of the newsletter that reports on the month, read and conserved by the official data service
 * (services/dati-ufficiali/src/gme/newsletter.ts, GME_NEWSLETTER_PUN_INDEX). It stays a series of its own: never the bands
 * («Prezzo medio per fasce») nor the PUNop («Prezzo medio delibera 300/05») in its place, nor they in its. Everything else
 * removed on 17/12/2026 stays removed: Grafico 1 (August 2026 included), ARERA PLACET, the MGP archive, an average of the bands,
 * a manual entry. A monthly value archived from any other source stays as history and is never used («Fonte non configurata»).
 */
export const GME_NEWSLETTER_PUN_INDEX_SOURCE_ID = "GME_NEWSLETTER_PUN_INDEX";
export const AUTHORIZED_PUN_INDEX_SOURCES: readonly string[] = [GME_NEWSLETTER_PUN_INDEX_SOURCE_ID];
export const PUN_INDEX_SOURCE_NOT_CONFIGURED = "PUN_INDEX_SOURCE_NOT_CONFIGURED";
export const PUN_INDEX_SOURCE_NOT_CONFIGURED_LABEL = "Fonte non configurata";
export const PUN_INDEX_SOURCE_NOT_CONFIGURED_MESSAGE = "Confronto non determinabile: la CTE è indicizzata al PUN Index GME mensile e il valore in archivio per il mese non proviene dalla fonte autorizzata (Newsletter GME, Tabella 1). Le fasce F1/F2/F3 e il PUNop della 300/05 non vengono usati al suo posto.";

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
