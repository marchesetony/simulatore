import { requestPrincipal } from "../../../../../lib/auth/request";
import { jsonBody } from "../../../../../lib/archive/api";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { toPublicCteIngestion, type CteIngestionRepository } from "../../../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../lib/cte/ingestion-api";
import { recordCteClarification, resolveCteIngestionId } from "../../../../../lib/cte/regulatory-workflow";

export const runtime = "nodejs";
type Context = { readonly params: Promise<{ readonly id: string }> };

/** Tony 22/12/2026: «Rispondi al chiarimento». Records the answer as given (with the seller's document, if attached). It never edits the contract nor approves the CTE: «Rivalida CTE» judges it. */
export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "WRITE");
    const { id: requestedId } = await context.params;
    const body = await jsonBody(request);
    const repositories = runtimeRepositories();
    const repository = repositories.cteArchives as CteIngestionRepository;
    const id = await resolveCteIngestionId(repository, principal.tenantId, requestedId);
    const record = await recordCteClarification({ tenantId: principal.tenantId, ingestionId: id, findingKey: String(body.findingKey ?? ""), answer: String(body.answer ?? ""), sourceDocumentId: typeof body.sourceDocumentId === "string" ? body.sourceDocumentId : null, actor: principal.userId, repository });
    await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_CLARIFICATION_RECORDED", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-regulatory-check-v1", metadata: { findingKey: String(body.findingKey ?? "").slice(0, 120), sellerAttachment: typeof body.sourceDocumentId === "string" } });
    return Response.json({ ingestion: toPublicCteIngestion(record) }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
