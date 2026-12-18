// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { runPsvMarketRefresh } from "../market-refresh/psv.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { runPunMarketRefresh } from "../market-refresh/service.ts";
import type { runtimeRepositories } from "../persistence/adapter";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { runAreraCapacityRefresh } from "../regulatory-refresh/arera-capacity.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { runRegulatoryRefresh } from "../regulatory-refresh/service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { runTernaCapacityRefresh, runTernaDispatchingRefresh } from "../regulatory-refresh/terna.ts";

/**
 * The ordinary official-data refresh, one source for one company (moved unchanged from /api/system/official-refresh so that
 * the Control Room and the Area di Prova run exactly the same procedure). GME, ARERA and Terna values are read, verified and
 * written with source, period and version by each source's own procedure; nothing is estimated here.
 */
export const OFFICIAL_REFRESH_SOURCES = ["pun", "psv", "arera", "terna", "capacity", "dispatching"] as const;
export type OfficialRefreshSource = typeof OFFICIAL_REFRESH_SOURCES[number];
export type OfficialRefreshOutcome = { readonly status: string; readonly errors: readonly string[]; readonly months?: unknown };

const failure = (error: unknown) => ({ status: "FAILED", errors: [error instanceof Error ? error.message : "REFRESH_FAILED"] });

export async function runOfficialRefreshSource(source: OfficialRefreshSource, tenantId: string, repositories: ReturnType<typeof runtimeRepositories>): Promise<OfficialRefreshOutcome> {
  const run = source === "pun" ? runPunMarketRefresh({ tenantId, repositories, trigger: "MANUAL" })
    : source === "psv" ? runPsvMarketRefresh({ tenantId, repositories })
    : source === "arera" ? runRegulatoryRefresh({ tenantId, repositories, trigger: "MANUAL" })
    : source === "terna" ? runTernaCapacityRefresh({ tenantId, repositories, trigger: "MANUAL" })
    : source === "capacity" ? runAreraCapacityRefresh({ tenantId, repositories, trigger: "MANUAL" })
    : runTernaDispatchingRefresh({ tenantId, repositories, trigger: "MANUAL" });
  const result = await (run as Promise<{ readonly status: string; readonly errors: readonly string[] }>).catch(failure);
  return { status: result.status, errors: result.errors, ...("months" in result ? { months: (result as { readonly months: unknown }).months } : {}) };
}
