import { requestPrincipal } from "../../../../../lib/auth/request";
import { jsonBody } from "../../../../../lib/archive/api";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { type CteIngestionRepository } from "../../../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../lib/cte/ingestion-api";
import { approveCteFindingWithReserve, cteValidationView, resolveCteIngestionId, validateCteIngestion } from "../../../../../lib/cte/regulatory-workflow";
import { canApproveWithReserve } from "../../../../../lib/access/reserved-approval";

export const runtime = "nodejs";
type Context = { readonly params: Promise<{ readonly id: string }> };

/**
 * Tony 23/12/2026 11:39Z: «Approva con riserva» of one open anomaly, by the administrator of the company owning the CTE only
 * (directors, agents, sub-agents and the NEX owner are refused here, whatever the screen shows). The approval is recorded and
 * audited, then a new validation decides; the CTE still needs the existing approval and every economic check before use.
 */
export async function POST(request: Request, context: Context): Promise<Response> {
  const { id: requestedId } = await context.params;
  try {
    const principal = await requestPrincipal(request, "WRITE");
    const repositories = runtimeRepositories();
    if (!canApproveWithReserve(principal, principal.tenantId)) {
      await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_RESERVED_APPROVAL", resourceType: "CTE_INGESTION", outcome: "DENIED", correlationId: "cte-reserved-approval-v1", metadata: { reason: "ROLE_NOT_COMPANY_ADMIN" } });
      throw new Error("CTE_RESERVED_APPROVAL_FORBIDDEN");
    }
    const body = await jsonBody(request);
    const repository = repositories.cteArchives as CteIngestionRepository;
    const id = await resolveCteIngestionId(repository, principal.tenantId, requestedId);
    // Punto 4: identity, company, date, motivation, document version and the anomaly approved. Audited before it is stored.
    // (The audit refuses keys naming «document»: the version of the documents goes under «versioneCte».)
    const { approval } = await approveCteFindingWithReserve({ principal, ingestionId: id, findingKey: String(body.findingKey ?? ""), motivation: body.motivation, expectedDocumentVersion: typeof body.documentVersion === "string" ? body.documentVersion : null, repository,
      beforeWrite: async (event) => { await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_RESERVED_APPROVAL", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-reserved-approval-v1", metadata: { approvalId: event.approvalId, findingKey: event.findingKey, findingCode: event.findingCode, versioneCte: event.documentVersion, motivation: event.motivation, approvedAt: event.at } }); } });
    const outcome = await validateCteIngestion({ tenantId: principal.tenantId, ingestionId: id, trigger: "RESERVED_APPROVAL", actor: principal.userId, repository, validations: repositories.cteValidations, archiveRepository: repositories.cteArchiveRepository });
    const validation = await cteValidationView({ tenantId: principal.tenantId, ingestionId: id, repository, validations: repositories.cteValidations, principal });
    return Response.json({ validation, approvalId: approval.approvalId, outcome: outcome.result.status }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
