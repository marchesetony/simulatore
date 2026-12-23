import type { ElectricityMonthlyPunRecord } from "../energy/market-data.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { loadGmeMonthlyBandsRecord } from "../market/gme-monthly-bands.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { GME_PUN_BANDS_PUBLICATIONS_PAGE, fetchGmePublicationText, type GmeFetcher } from "../market/gme-pun-source.ts";

export interface PunSourceCandidate {
  readonly record: ElectricityMonthlyPunRecord;
  readonly sourceSha256?: string;
}

export interface PunSourceBundle {
  readonly gme?: PunSourceCandidate;
  readonly arera?: PunSourceCandidate;
  readonly gmeError?: string;
  readonly areraError?: string;
}

export interface PunSourceReader {
  load(input: { readonly tenantId: string; readonly referenceMonth: string; readonly retrievedAt: string }): Promise<PunSourceBundle>;
}

/**
 * Tony (6/11): the monthly datum, not the daily one, from GME's monthly "Prezzo medio per fasce" (F1/F2/F3 only). Tony (17/12/2026,
 * regola definitiva): no fallback. The yearly MGP 15-minute archive (whose "monthly" was an average of the quarter hours) is no
 * longer read: a month whose bands PDF cannot be read stays missing and is retried at the next check.
 */
export function createOfficialPunSourceReader(input: { readonly publicationFetcher?: GmeFetcher } = {}): PunSourceReader {
  let page: Promise<string> | null = null;
  return {
    async load({ tenantId, referenceMonth, retrievedAt }): Promise<PunSourceBundle> {
      let monthlyError = "";
      try {
        page ??= fetchGmePublicationText(GME_PUN_BANDS_PUBLICATIONS_PAGE, input.publicationFetcher).then((result: { readonly text: string }) => result.text);
        const record = await loadGmeMonthlyBandsRecord({ tenantId, referenceMonth, retrievedAt, fetcher: input.publicationFetcher, pageHtml: await page });
        return { gme: { record, sourceSha256: record.source.sourceSha256 } };
      } catch (error) { page = null; monthlyError = error instanceof Error ? error.message : "GME_MONTHLY_BANDS_FAILED"; }
      return { gmeError: monthlyError };
    },
  };
}
