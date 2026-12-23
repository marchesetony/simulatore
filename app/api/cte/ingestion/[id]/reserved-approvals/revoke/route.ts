import { resolvePrincipal } from "../../../../../../lib/auth/adapter";
import { jsonBody } from "../../../../../../lib/archive/api";
import { recordRuntimeAudit } from "../../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../../lib/persistence/adapter";
import { type CteIngestionRepository } from "../../../../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../../lib/cte/ingestion-api";
import { cteValidationView, revokeCteReservedApproval, validateCteIngestion } from "../../../../../../lib/cte/regulatory-workflow";
import { authorizeCteApproval, recordCteApprovalRefusal } from "../../../../../../lib/cte/approval-access";

export const runtime = "nodejs";
type Context = { readonly params: Promise<{ readonly id: string }> };

/** Tony 23/12/2026 11:39Z, punto 5: revocation of an «Approva con riserva». The new validation suspends an active CTE. */
export async function POST(request: Request, context: Context): Promise<Response> {
  const { id: requestedId } = await context.params;
  try {
    const principal = await resolvePrincipal(request);
    const repositories = runtimeRepositories();
    // Tony 23/12/2026 12:49Z: the same server-side check as the approval; refused attempts are audited, the CTE is not touched.
    const id = await authorizeCteApproval({ principal, operation: "REVOCA_RISERVA", requestedId, repositories });
    const body = await jsonBody(request);
    const repository = repositories.cteArchives as CteIngestionRepository;
    // Audited before it is stored, as the approval.
    const { revocation } = await revokeCteReservedApproval({ principal, ingestionId: id, approvalId: String(body.approvalId ?? ""), motivation: body.motivation, repository,
      beforeWrite: async (event) => { await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_RESERVED_APPROVAL_REVOKED", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-reserved-approval-v1", metadata: { approvalId: event.revokes ?? null, revocationId: event.approvalId, findingKey: event.findingKey, findingCode: event.findingCode, versioneCte: event.documentVersion, motivation: event.motivation, revokedAt: event.at } }); } })
      .catch(async (error: unknown) => { await recordCteApprovalRefusal({ principal, operation: "REVOCA_RISERVA", ingestionId: id, error }); throw error; });
    const outcome = await validateCteIngestion({ tenantId: principal.tenantId, ingestionId: id, trigger: "RESERVED_APPROVAL_REVOKED", actor: principal.userId, repository, validations: repositories.cteValidations, archiveRepository: repositories.cteArchiveRepository });
    const validation = await cteValidationView({ tenantId: principal.tenantId, ingestionId: id, repository, validations: repositories.cteValidations, principal });
    return Response.json({ validation, suspended: outcome.suspended }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
