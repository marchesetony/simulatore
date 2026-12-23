import { resolvePrincipal } from "../../../../../lib/auth/adapter";
import { jsonBody } from "../../../../../lib/archive/api";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { type CteIngestionRepository } from "../../../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../lib/cte/ingestion-api";
import { approveCteFindingWithReserve, cteValidationView, validateCteIngestion } from "../../../../../lib/cte/regulatory-workflow";
import { authorizeCteApproval, recordCteApprovalRefusal } from "../../../../../lib/cte/approval-access";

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
    const principal = await resolvePrincipal(request);
    const repositories = runtimeRepositories();
    // Tony 23/12/2026 12:49Z, punti 6–11: role (company administrator only, never the NEX owner), permission, company and
    // resource are checked here, on the server; every refused attempt is recorded before the refusal, the CTE is not touched.
    const id = await authorizeCteApproval({ principal, operation: "APPROVA_CON_RISERVA", requestedId, repositories });
    const body = await jsonBody(request);
    const repository = repositories.cteArchives as CteIngestionRepository;
    // Punto 4: identity, company, date, motivation, document version and the anomaly approved. Audited before it is stored.
    // (The audit refuses keys naming «document»: the version of the documents goes under «versioneCte».)
    const findingKey = String(body.findingKey ?? "");
    const { approval } = await approveCteFindingWithReserve({ principal, ingestionId: id, findingKey, motivation: body.motivation, expectedDocumentVersion: typeof body.documentVersion === "string" ? body.documentVersion : null, repository,
      beforeWrite: async (event) => { await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_RESERVED_APPROVAL", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-reserved-approval-v1", metadata: { approvalId: event.approvalId, findingKey: event.findingKey, findingCode: event.findingCode, versioneCte: event.documentVersion, motivation: event.motivation, approvedAt: event.at } }); } })
      .catch(async (error: unknown) => { await recordCteApprovalRefusal({ principal, operation: "APPROVA_CON_RISERVA", ingestionId: id, error }); throw error; });
    const outcome = await validateCteIngestion({ tenantId: principal.tenantId, ingestionId: id, trigger: "RESERVED_APPROVAL", actor: principal.userId, repository, validations: repositories.cteValidations, archiveRepository: repositories.cteArchiveRepository });
    const validation = await cteValidationView({ tenantId: principal.tenantId, ingestionId: id, repository, validations: repositories.cteValidations, principal });
    return Response.json({ validation, approvalId: approval.approvalId, outcome: outcome.result.status }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
