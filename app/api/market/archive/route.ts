import { archiveError, jsonBody, localTenant } from "../../../lib/archive/api";
import { createMarketArchive, queryApprovedHistoricalMarketData } from "../../../lib/market/service";
import { runtimeRepositories } from "../../../lib/persistence/adapter";
import { requestPrincipal } from "../../../lib/auth/request";
import { isPlatformOwner } from "../../../lib/access/service";
import { recordRuntimeAudit } from "../../../lib/persistence/audit";

export const runtime = "nodejs";
export async function GET(request: Request): Promise<Response> {
  try { const tenantId = await localTenant(request); const repository = runtimeRepositories().marketArchiveRepository; const params = new URL(request.url).searchParams; const effectiveDate = params.get("effectiveDate"); const vectorValue = params.get("vector"); if (vectorValue !== null && vectorValue !== "EE" && vectorValue !== "GAS") throw new Error("VECTOR_INVALID"); if (effectiveDate) return Response.json({ records: await queryApprovedHistoricalMarketData(repository, tenantId, effectiveDate, vectorValue as "EE" | "GAS" | null ?? undefined) }); return Response.json({ records: await repository.list(tenantId) }); } catch (error) { return archiveError(error); }
}

/**
 * Tony 17/12/2026 (regola definitiva GME): the PUN (PUN Index, F1/F2/F3) is never entered by hand through this API: F1/F2/F3 come
 * only from GME «Prezzo medio per fasce» through the official procedures, and the monthly PUN Index has no authorised source.
 */
export async function POST(request: Request): Promise<Response> {
  try { const tenantId = await localTenant(request); const principal = await requestPrincipal(request, "WRITE"); if (!isPlatformOwner(principal)) throw new Error("MARKET_OFFICIAL_DATA_READ_ONLY"); const repository = runtimeRepositories().marketArchiveRepository; const body = await jsonBody(request); const input = (body.record ?? body) as { readonly vector?: unknown; readonly index?: unknown }; if (input?.vector === "EE" && input.index === "PUN") throw new Error("MARKET_PUN_MANUAL_ENTRY_DISABLED"); const record = await createMarketArchive(repository, { tenantId, record: input as never, actor: principal.userId, now: typeof body.now === "string" ? body.now : undefined, archiveId: typeof body.archiveId === "string" ? body.archiveId : undefined }); await recordRuntimeAudit({ tenantId, principal, action: "MARKET_CREATION", resourceType: "MARKET_ARCHIVE", resourceId: record.archiveId, outcome: "ALLOWED", correlationId: "cte-market-archive-v1" }); return Response.json({ record }, { status: 201 }); } catch (error) { return archiveError(error); }
}
