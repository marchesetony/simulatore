import { requireRequestAccess } from "../../../../lib/auth/request";
import { isSameOriginRequest } from "../../../../lib/auth/origin";
import { accessError } from "../../../../lib/access/api";
import { recordMutationAudit } from "../../../../lib/auth/mutation-audit";
import { runtimeRepositories } from "../../../../lib/persistence/adapter";
import { runOfficialRefreshSource } from "../../../../lib/automation/official-refresh-sources";
import { refreshTestAreaOfficialSource } from "../../../../lib/access/test-area-refresh";

export const runtime = "nodejs";
export const maxDuration = 300;

// Tony (14/12/2026): «Aggiorna dati ufficiali dell'Area di Prova». One source per request; the server always writes to the
// Area di Prova (lib/access/test-area-refresh.ts), never to a tenant named by the browser. Writes to the database: used only
// with Tony's authorization.
export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) return Response.json({ error: { code: "ORIGIN_REJECTED", message: "Richiesta non autorizzata" } }, { status: 403 });
  try {
    const principal = await requireRequestAccess(request, "ADMIN");
    const body = await request.json().catch(() => null);
    const repositories = runtimeRepositories();
    const result = await refreshTestAreaOfficialSource({
      companies: repositories.companies,
      run: (source, tenantId) => runOfficialRefreshSource(source, tenantId, repositories),
      audit: (event) => recordMutationAudit({ principal, action: event.action, resourceType: "OFFICIAL_DATA", resourceId: event.tenantId, metadata: { source: event.source, tenantId: event.tenantId, outcome: event.outcome ?? null, status: event.status ?? null, errorCount: event.errorCount ?? null } }),
    }, principal, body);
    return Response.json({ refresh: result }, { headers: { "cache-control": "no-store, private" } });
  } catch (error) { return accessError(error); }
}
