import type { AuthenticatedPrincipal } from "../auth/types";
import type { TenantRecordRepository } from "../persistence/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID, type Company } from "./types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TEST_AREA_TENANT_ID } from "./test-area.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { OFFICIAL_REFRESH_SOURCES, type OfficialRefreshOutcome, type OfficialRefreshSource } from "../automation/official-refresh-sources.ts";

/**
 * Tony (14/12/2026, «Aggiorna dati ufficiali dell'Area di Prova»): the ordinary official-data refresh, run from the Control
 * Room for the Area di Prova only.
 * - Only the platform owner (ADMIN of tenant_piattaforma) starts it.
 * - The destination is decided here: always tenant_area-prova. The browser sends only the source, never a tenant; a request
 *   carrying anything else is refused.
 * - The Area di Prova must exist as a company of kind PROVA.
 * - One source per request, so the screen shows the real outcome of each source and every request stays within the limit.
 * - Same procedure as the Control Room refresh (runOfficialRefreshSource): values read and verified from GME, ARERA and Terna,
 *   with source, period and version; nothing estimated, a source that cannot be read writes nothing.
 * - Audit before the run (refused if it cannot be written) and after, with the outcome.
 */
export type TestAreaRefreshOutcome = "RIUSCITA" | "PARZIALE" | "FALLITA";
export type TestAreaRefreshResult = { readonly source: OfficialRefreshSource; readonly tenantId: string; readonly outcome: TestAreaRefreshOutcome; readonly status: string; readonly errors: readonly string[]; readonly months?: unknown };
export type TestAreaRefreshDependencies = {
  readonly companies: Pick<TenantRecordRepository<Company>, "get">;
  readonly run: (source: OfficialRefreshSource, tenantId: string) => Promise<OfficialRefreshOutcome>;
  readonly audit: (event: { readonly action: string; readonly source: OfficialRefreshSource; readonly tenantId: string; readonly outcome?: TestAreaRefreshOutcome; readonly status?: string; readonly errorCount?: number }) => Promise<void>;
};

function fail(code: string): never { throw new Error(code); }

export function testAreaRefreshSource(body: unknown): OfficialRefreshSource {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("TEST_AREA_REFRESH_REQUEST_INVALID");
  const keys = Object.keys(body);
  const source = (body as { readonly source?: unknown }).source;
  if (keys.length !== 1 || keys[0] !== "source" || !OFFICIAL_REFRESH_SOURCES.includes(source as OfficialRefreshSource)) fail("TEST_AREA_REFRESH_REQUEST_INVALID");
  return source as OfficialRefreshSource;
}

/**
 * Metadata of the two audit events, in the form the runtime audit accepts (lib/persistence/audit.ts, safeMetadata): flat
 * values, no key that names an error, a document, a request or a session. Diagnosis 15/12/2026: the route sent
 * `errorCount` (also as null on the STARTED event) and the audit refused the whole event with AUDIT_REDACTION_REQUIRED, so
 * no source ever started. The audit is not weakened: only the number of failures is renamed `failureCount`.
 */
export function testAreaAuditMetadata(event: Parameters<TestAreaRefreshDependencies["audit"]>[0]): Readonly<Record<string, string | number>> {
  return {
    source: event.source,
    tenantId: event.tenantId,
    ...(event.outcome !== undefined ? { outcome: event.outcome } : {}),
    ...(event.status !== undefined ? { status: event.status.slice(0, 64) } : {}),
    ...(event.errorCount !== undefined ? { failureCount: event.errorCount } : {}),
  };
}

export function testAreaRefreshOutcome(status: string): TestAreaRefreshOutcome {
  return status === "SUCCESS" ? "RIUSCITA" : status === "PARTIAL_FAILURE" ? "PARZIALE" : "FALLITA";
}

export async function refreshTestAreaOfficialSource(dependencies: TestAreaRefreshDependencies, principal: AuthenticatedPrincipal, body: unknown): Promise<TestAreaRefreshResult> {
  if (principal.tenantId !== PLATFORM_TENANT_ID || principal.role !== "ADMIN") fail("ACCESS_DENIED");
  const source = testAreaRefreshSource(body);
  const tenantId = TEST_AREA_TENANT_ID;
  const company = await dependencies.companies.get(PLATFORM_TENANT_ID, tenantId);
  if (!company || company.payload.tenantId !== tenantId || company.payload.kind !== "PROVA") fail("TEST_AREA_NOT_READY");
  await dependencies.audit({ action: "TEST_AREA_OFFICIAL_REFRESH_STARTED", source, tenantId });
  const result = await dependencies.run(source, tenantId);
  const outcome = testAreaRefreshOutcome(result.status);
  await dependencies.audit({ action: "TEST_AREA_OFFICIAL_REFRESH_COMPLETED", source, tenantId, outcome, status: result.status, errorCount: result.errors.length }).catch(() => undefined);
  return { source, tenantId, outcome, status: result.status, errors: result.errors, ...(result.months !== undefined ? { months: result.months } : {}) };
}
