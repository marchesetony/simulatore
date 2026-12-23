import { cookies } from "next/headers";
import { requestPrincipal } from "../../../lib/auth/request";
import { getRuntimeConfig } from "../../../lib/auth/config";
import { isSameOriginRequest } from "../../../lib/auth/origin";
import { accessError } from "../../../lib/access/api";
import { contextTarget } from "../../../lib/access/test-area";
import { recordRuntimeAudit } from "../../../lib/persistence/audit";
import { createSupabaseProviderClient, readProductionProviderConfig } from "../../../lib/production/supabase";
import { switchProductionContext } from "../../../lib/production/context-switch";

export const runtime = "nodejs";
const HEADERS = { "cache-control": "no-store, private", "vary": "Cookie" };

/**
 * Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): Control Room ↔ Area di Prova with the same signed-in account. The body
 * names a fixed context (AREA_DI_PROVA or CONTROL_ROOM), never a tenant; every check is in context-switch.ts.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) return Response.json({ error: { code: "ORIGIN_REJECTED", message: "Richiesta non autorizzata" } }, { status: 403, headers: HEADERS });
  try {
    const principal = await requestPrincipal(request, "ADMIN");
    const body = await request.json().catch(() => ({})) as { readonly target?: unknown };
    const target = contextTarget(body.target);
    if (!target) throw new Error("CONTEXT_SWITCH_DENIED");
    // Local mode has one synthetic identity from the environment: the context is chosen with FOUNDATION_LOCAL_TENANT_ID.
    if (getRuntimeConfig().runtimeMode !== "production") throw new Error("CONTEXT_SWITCH_LOCAL_UNAVAILABLE");
    const provider = readProductionProviderConfig();
    if (!provider.valid) throw new Error("ACCESS_DIRECTORY_UNAVAILABLE");
    const client = createSupabaseProviderClient(provider.config);
    const switched = await switchProductionContext(client, { principal, target, cookieName: provider.config.sessionCookieName, maxAgeSeconds: provider.config.sessionMaxAgeSeconds });
    await recordRuntimeAudit({ principal, action: "CONTEXT_SWITCH", resourceType: "SESSION", resourceId: principal.sessionId, outcome: "ALLOWED", correlationId: "context-switch", metadata: { target, destinationTenantId: switched.tenantId, newSessionId: switched.sessionId } }).catch(() => undefined);
    await recordRuntimeAudit({ tenantId: switched.tenantId, action: "CONTEXT_SWITCH", resourceType: "SESSION", resourceId: switched.sessionId, outcome: "ALLOWED", correlationId: "context-switch", metadata: { target, fromTenantId: principal.tenantId, userId: principal.userId } }).catch(() => undefined);
    const cookieStore = await cookies();
    cookieStore.set({ name: provider.config.sessionCookieName, value: switched.token, httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: provider.config.sessionMaxAgeSeconds });
    return Response.json({ switched: true, target, tenantId: switched.tenantId }, { headers: HEADERS });
  } catch (error) {
    return accessError(error);
  }
}
