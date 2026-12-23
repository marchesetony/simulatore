// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { discoverTernaCorrispettiviEndpoints, importTernaCapacityQuarter, ternaQuarterFor, type TernaFetcher } from "../foundation/terna-electricity-regulatory.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { ARERA_CMEM_PAGE, fetchAreraCmem, type AreraCmemFetcher } from "../market/arera-cmem-source.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { fetchAreraDomesticCdispdWorkbook, parseAreraDomesticCdispdXlsx, type AreraFetcher } from "../foundation/arera-electricity-regulatory.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { createAreraRegulatorySourceReader } from "./arera.ts";

const message = (error: unknown): string => error instanceof Error ? error.message : "CHECK_FAILED";

/**
 * Tony (13/12/2026, «Controlla fonti ufficiali»): the check must answer in a reasonable time. Until 181ae0c the four reads ran
 * one after the other with no time limit on any download, so the request could stay open for minutes and the browser dropped
 * it (UI_REQUEST_FAILED). Now: at most two reads at once, a time limit on every download, and one deadline for the whole check.
 * What does not finish in time is reported as TIMEOUT; what finished is kept. The sources, URLs and parsing are unchanged.
 */
export const OFFICIAL_SOURCES_CHECK_LIMITS = { overallMs: 75_000, perRequestMs: 25_000, concurrency: 2 } as const;
export type OfficialSourcesCheckLimits = { readonly overallMs: number; readonly perRequestMs: number; readonly concurrency: number };

export type SectionStatus = "OK" | "ERROR" | "TIMEOUT";
export type SectionName = "terna" | "psv" | "cdispd" | "tariffs";
/** COMPLETE only when every read finished and none reported unreadable sources; otherwise PARTIAL (some read) or FAILED. */
export type CheckOutcome = "COMPLETE" | "PARTIAL" | "FAILED";

/** A single download took longer than perRequestMs. */
export const SOURCE_REQUEST_TIMEOUT = "SOURCE_REQUEST_TIMEOUT";
/** The whole check reached overallMs before this read finished. */
export const SOURCE_CHECK_TIMEOUT = "SOURCE_CHECK_TIMEOUT";

export interface TernaSection { readonly status: SectionStatus; readonly quarter: string; readonly title?: string; readonly url?: string; readonly publicationDate?: string; readonly offPeakEurPerMwh?: number | null; readonly peakEurPerMwh?: number | null; readonly error?: string }
export interface PsvSection { readonly status: SectionStatus; readonly url: string; readonly months?: readonly { readonly month: string; readonly eurPerSmc: number; readonly eurPerMwh: number }[]; readonly error?: string }
export interface CdispdSection { readonly status: SectionStatus; readonly url?: string; readonly months?: readonly { readonly month: string; readonly eurPerKwh: number }[]; readonly errors?: readonly string[]; readonly error?: string }
export interface TariffsSection { readonly status: SectionStatus; readonly values?: number; readonly byScope?: Readonly<Record<string, number>>; readonly errors?: readonly string[]; readonly error?: string }

class CheckTimeout extends Error { constructor(code: string) { super(code); this.name = "CheckTimeout"; } }

type AnyResponse = { readonly status: number; readonly text?: () => Promise<string>; readonly arrayBuffer?: () => Promise<ArrayBuffer>; readonly headers?: { get(name: string): string | null } };
type AnyFetcher = (input: string, init?: RequestInit) => Promise<AnyResponse>;

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const fail = () => reject(new CheckTimeout(String(signal.reason instanceof Error ? signal.reason.message : signal.reason ?? SOURCE_CHECK_TIMEOUT)));
    if (signal.aborted) fail(); else signal.addEventListener("abort", fail, { once: true });
  });
}

/** Same request the readers already send, plus a time limit covering the download and the body, and the section deadline. */
function limitedFetcher(base: AnyFetcher, perRequestMs: number, section: AbortSignal): AnyFetcher {
  return async (input, init = {}) => {
    if (section.aborted) throw new CheckTimeout(SOURCE_CHECK_TIMEOUT);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(SOURCE_REQUEST_TIMEOUT)), perRequestMs);
    const onSection = () => controller.abort(new Error(SOURCE_CHECK_TIMEOUT));
    section.addEventListener("abort", onSection, { once: true });
    const done = () => { clearTimeout(timer); section.removeEventListener("abort", onSection); };
    const guard = rejectOnAbort(controller.signal); guard.catch(() => undefined);
    try {
      const response = await Promise.race([base(input, { ...init, signal: controller.signal }), guard]);
      const body = <T>(read: (() => Promise<T>) | undefined) => read ? async () => { try { return await Promise.race([read.call(response), guard]); } finally { done(); } } : undefined;
      // Redirects and HTTP errors are handled by the readers without reading the body: release the timer now (the section deadline still applies).
      if (response.status < 200 || response.status >= 300) done();
      return { status: response.status, headers: response.headers, text: body(response.text), arrayBuffer: body(response.arrayBuffer) };
    } catch (error) { done(); throw error; }
  };
}

const defaultFetch = (input: string, init?: RequestInit) => fetch(input, init) as unknown as Promise<AnyResponse>;

/** Reads the official sources the nightly refresh depends on and reports what it finds, without saving anything. */
export async function checkOfficialSources(input: { readonly now?: string; readonly ternaFetcher?: TernaFetcher; readonly areraFetcher?: AreraCmemFetcher; readonly cdispdFetcher?: AreraFetcher; readonly limits?: Partial<OfficialSourcesCheckLimits> } = {}) {
  const now = input.now ?? new Date().toISOString();
  const limits: OfficialSourcesCheckLimits = { ...OFFICIAL_SOURCES_CHECK_LIMITS, ...input.limits };
  const started = Date.now();
  const deadline = started + limits.overallMs;
  const quarter = ternaQuarterFor(now);
  const quarterLabel = `${quarter.quarter}° trimestre ${quarter.year}`;

  /** Runs one read with its own abort signal; at the deadline the read is stopped and reported as TIMEOUT. */
  async function section<T extends { readonly status: SectionStatus }>(read: (signal: AbortSignal) => Promise<T>, onTimeout: (code: string) => T): Promise<T> {
    const controller = new AbortController();
    const remaining = deadline - Date.now();
    if (remaining <= 0) return onTimeout(SOURCE_CHECK_TIMEOUT);
    const timer = setTimeout(() => controller.abort(new Error(SOURCE_CHECK_TIMEOUT)), remaining);
    const guard = rejectOnAbort(controller.signal); guard.catch(() => undefined);
    try { return await Promise.race([read(controller.signal), guard]); }
    catch (error) { if (error instanceof CheckTimeout) return onTimeout(error.message); throw error; }
    finally { clearTimeout(timer); }
  }
  // A read that failed because one of its downloads hit the time limit (also when a reader prefixes the code with its source,
  // e.g. ARERA_BTA6:SOURCE_REQUEST_TIMEOUT) is a TIMEOUT, not a source error.
  const failure = (error: unknown) => {
    const code = message(error);
    return { status: (error instanceof CheckTimeout || /SOURCE_(?:REQUEST|CHECK)_TIMEOUT/.test(code) ? "TIMEOUT" : "ERROR") as "TIMEOUT" | "ERROR", error: code };
  };

  const ternaRead = () => section<TernaSection>(async (signal) => {
    const fetcher = limitedFetcher((input.ternaFetcher ?? defaultFetch) as AnyFetcher, limits.perRequestMs, signal) as unknown as TernaFetcher;
    try {
      const discovery = await discoverTernaCorrispettiviEndpoints(fetcher);
      const imported = await importTernaCapacityQuarter({ tenantId: "tenant_official-sources-check", retrievedAt: now, quarter, fetcher, discovery });
      const value = (code: string) => imported.records.find((record) => record.componentCode === code)?.originalValue ?? null;
      return { status: "OK", quarter: quarterLabel, title: imported.document.title, url: imported.document.url, publicationDate: imported.document.publicationDate, offPeakEurPerMwh: value("CAPACITY_MARKET_OFF_PEAK"), peakEurPerMwh: value("CAPACITY_MARKET_PEAK") };
    } catch (error) { return { quarter: quarterLabel, ...failure(error) }; }
  }, (code) => ({ status: "TIMEOUT", quarter: quarterLabel, error: code }));

  const psvRead = () => section<PsvSection>(async (signal) => {
    const fetcher = limitedFetcher((input.areraFetcher ?? defaultFetch) as AnyFetcher, limits.perRequestMs, signal) as unknown as AreraCmemFetcher;
    try {
      const { rows } = await fetchAreraCmem(fetcher);
      return { status: "OK", url: ARERA_CMEM_PAGE, months: rows.slice(0, 4).map((row) => ({ month: row.month, eurPerSmc: row.eurPerSmc, eurPerMwh: row.eurPerMwh })) };
    } catch (error) { return { url: ARERA_CMEM_PAGE, ...failure(error) }; }
  }, (code) => ({ status: "TIMEOUT", url: ARERA_CMEM_PAGE, error: code }));

  // Households' CDISPD (dispatching + capacity, TIV comma 48.9): the months the ARERA workbook holds today and any it cannot read.
  const cdispdRead = () => section<CdispdSection>(async (signal) => {
    const fetcher = limitedFetcher((input.cdispdFetcher ?? defaultFetch) as AnyFetcher, limits.perRequestMs, signal) as unknown as AreraFetcher;
    try {
      const workbook = await fetchAreraDomesticCdispdWorkbook(fetcher);
      const imported = parseAreraDomesticCdispdXlsx({ body: workbook.bytes, sourceReference: workbook.url, retrievedAt: now, discoveryReference: workbook.discoveryUrl });
      return { status: "OK", url: workbook.url, months: [...imported.records].sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom)).map((record) => ({ month: record.effectiveFrom.slice(0, 7), eurPerKwh: record.normalizedValue })), errors: imported.errors };
    } catch (error) { return failure(error); }
  }, (code) => ({ status: "TIMEOUT", error: code }));

  // The ARERA tariffs the nightly refresh reads (transport, oneri, BTA6, CDISPD), read the same way and not saved: what each
  // customer type gets, and each source that cannot be read with its reason.
  let tariffReader: ReturnType<typeof createAreraRegulatorySourceReader> | null = null;
  const tariffsRead = () => section<TariffsSection>(async (signal) => {
    const reader = createAreraRegulatorySourceReader({ fetcher: limitedFetcher((input.cdispdFetcher ?? defaultFetch) as AnyFetcher, limits.perRequestMs, signal) as unknown as AreraFetcher });
    tariffReader = reader;
    try {
      const records = await reader.load({ tenantId: "tenant_official-sources-check", retrievedAt: now });
      const byScope: Record<string, number> = {};
      for (const record of records) byScope[record.customerScope] = (byScope[record.customerScope] ?? 0) + 1;
      return { status: "OK", values: records.length, byScope, errors: reader.lastErrors?.() ?? [] };
    } catch (error) { return { errors: reader.lastErrors?.() ?? [], ...failure(error) }; }
  }, (code) => ({ status: "TIMEOUT", errors: (tariffReader as { lastErrors?: () => readonly string[] } | null)?.lastErrors?.() ?? [], error: code }));

  // Heaviest read first, at most `concurrency` reads at once.
  const reads: { readonly name: SectionName; readonly run: () => Promise<unknown> }[] = [{ name: "tariffs", run: tariffsRead }, { name: "terna", run: ternaRead }, { name: "psv", run: psvRead }, { name: "cdispd", run: cdispdRead }];
  const results = new Map<SectionName, unknown>();
  let next = 0;
  const worker = async () => { while (next < reads.length) { const item = reads[next++]; results.set(item.name, await item.run()); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limits.concurrency, reads.length)) }, worker));

  const tariffs = results.get("tariffs") as TariffsSection;
  const terna = results.get("terna") as TernaSection;
  const psv = results.get("psv") as PsvSection;
  const cdispd = results.get("cdispd") as CdispdSection;
  const statuses: Record<SectionName, SectionStatus> = { terna: terna.status, psv: psv.status, cdispd: cdispd.status, tariffs: tariffs.status };
  const names = (status: SectionStatus) => (Object.keys(statuses) as SectionName[]).filter((name) => statuses[name] === status);
  const withSourceErrors = [...(cdispd.status === "OK" && cdispd.errors?.length ? ["cdispd" as const] : []), ...(tariffs.status === "OK" && tariffs.errors?.length ? ["tariffs" as const] : [])];
  const completed = names("OK");
  const outcome: CheckOutcome = completed.length === reads.length && withSourceErrors.length === 0 ? "COMPLETE" : completed.length ? "PARTIAL" : "FAILED";
  return {
    checkedAt: now, outcome, durationMs: Date.now() - started, limits,
    summary: { completed, withSourceErrors, errors: names("ERROR"), timedOut: names("TIMEOUT") },
    terna, psv, cdispd, tariffs,
  };
}
