import { isPlatformOwner } from "../../../lib/access/service";
import { requestPrincipal } from "../../../lib/auth/request";
import { checkOfficialSources } from "../../../lib/regulatory-refresh/official-sources-check";

export const runtime = "nodejs";
// The check stops itself after OFFICIAL_SOURCES_CHECK_LIMITS.overallMs (75 s); 90 s leaves room to answer (Tony 13/12/2026).
export const maxDuration = 90;

/** The platform owner checks, from the server, what Terna and ARERA publish today. Nothing is saved. */
export async function POST(request: Request): Promise<Response> {
  try {
    // Official sources are platform configuration, not something the companies using the app manage.
    if (!isPlatformOwner(await requestPrincipal(request, "ADMIN"))) throw new Error("AUTHORIZATION_DENIED");
  } catch {
    return Response.json({ error: { code: "AUTHORIZATION_DENIED", message: "Solo il proprietario della piattaforma" } }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  try {
    return Response.json(await checkOfficialSources(), { headers: { "cache-control": "no-store, private" } });
  } catch {
    // Every source error is already inside the report: this is an unexpected failure of the check itself, answered as JSON.
    return Response.json({ error: { code: "OFFICIAL_SOURCES_CHECK_FAILED", message: "Controllo delle fonti non riuscito" } }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
