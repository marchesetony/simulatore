import { requestPrincipal } from "../../../lib/auth/request";
import { isPlatformOwner } from "../../../lib/access/service";
import { officialDataTenants } from "../../../lib/automation/official-data-tenants";
import { configuredMarketRefreshTenants } from "../../../lib/market-refresh/config";
import { runtimeRepositories } from "../../../lib/persistence/adapter";
import { OFFICIAL_REFRESH_SOURCES, runOfficialRefreshSource, type OfficialRefreshSource } from "../../../lib/automation/official-refresh-sources";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Runs the nightly official-data refresh now, for every company (Tony, 27/10: "come aggiorno, manca il tasto" on Dati di
 *  mercato). GME, Terna and ARERA values are the same for everyone (Tony, 28/10: "gli archivi gme, terna, arera, sono
 *  centralizzati e valgono per tutti gli utenti"), so an administrator of any company refreshes them for all.
 *  The procedure for one source and one company lives in lib/automation/official-refresh-sources.ts (14/12/2026). */
const SOURCES = OFFICIAL_REFRESH_SOURCES;
type Source = OfficialRefreshSource;

const runSource = (source: Source, tenantId: string, repositories: ReturnType<typeof runtimeRepositories>) => runOfficialRefreshSource(source, tenantId, repositories);

async function platformPrincipal(request: Request): Promise<Response | Awaited<ReturnType<typeof requestPrincipal>>> {
  let principal;
  try { principal = await requestPrincipal(request, "ADMIN"); } catch {
    return Response.json({ error: { code: "AUTHORIZATION_DENIED", message: "Solo gli amministratori" } }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  // Tony (31/10): "gli archivi arera, terna gme, tutti i dati di mercato li gestisce solo l'azienda, no il cliente che compra
  // l'app": only the platform owner refreshes them; the nightly job keeps running for every company.
  if (!isPlatformOwner(principal)) return Response.json({ error: { code: "MARKET_OFFICIAL_DATA_READ_ONLY", message: "I dati ufficiali li aggiorna solo la piattaforma" } }, { status: 403, headers: { "cache-control": "no-store" } });
  return principal;
}

/** The companies and sources the page refreshes one request at a time (Tony, 6/11: HTTP_504 when everything ran in one request). */
export async function GET(request: Request): Promise<Response> {
  const principal = await platformPrincipal(request);
  if (principal instanceof Response) return principal;
  const repositories = runtimeRepositories();
  const tenants = [...new Set([principal.tenantId, ...await officialDataTenants(() => configuredMarketRefreshTenants(), repositories.companies)])];
  return Response.json({ tenants, sources: SOURCES }, { headers: { "cache-control": "no-store, private" } });
}

/** Runs the nightly official-data refresh now (Tony, 27/10: "come aggiorno, manca il tasto" on Dati di mercato). GME, Terna and
 *  ARERA values are the same for everyone (Tony, 28/10). With { tenantId, source } it runs one source for one company, so each
 *  request stays within the time limit; without it, everything for every company (as before). */
export async function POST(request: Request): Promise<Response> {
  const principal = await platformPrincipal(request);
  if (principal instanceof Response) return principal;
  const repositories = runtimeRepositories();
  const tenants = [...new Set([principal.tenantId, ...await officialDataTenants(() => configuredMarketRefreshTenants(), repositories.companies)])];
  const body = await request.json().catch(() => ({})) as { readonly tenantId?: unknown; readonly source?: unknown };
  if (body.source !== undefined || body.tenantId !== undefined) {
    const source = SOURCES.find((item) => item === body.source);
    if (!source || typeof body.tenantId !== "string" || !tenants.includes(body.tenantId)) return Response.json({ error: { code: "OFFICIAL_REFRESH_REQUEST_INVALID", message: "Azienda o fonte non prevista" } }, { status: 400, headers: { "cache-control": "no-store" } });
    return Response.json({ refreshedAt: new Date().toISOString(), tenantId: body.tenantId, source, result: await runSource(source, body.tenantId, repositories) }, { headers: { "cache-control": "no-store, private" } });
  }
  const results = [];
  for (const tenantId of tenants) {
    const entry: Record<string, unknown> = { tenantId };
    for (const source of SOURCES) entry[source] = await runSource(source, tenantId, repositories);
    results.push(entry);
  }
  return Response.json({ refreshedAt: new Date().toISOString(), results }, { headers: { "cache-control": "no-store, private" } });
}
