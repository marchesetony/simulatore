import { resolvePrincipal } from "../../../../../lib/auth/adapter";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { toPublicCteIngestion } from "../../../../../lib/cte/ingestion";
import { approveCteIngestionIntoArchive } from "../../../../../lib/cte/approval-service";
import { authorizeCteApproval, recordCteApprovalRefusal } from "../../../../../lib/cte/approval-access";
import { approvalAuditDetails } from "../../../../../lib/cte/approval-history";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../lib/cte/ingestion-api";

export const runtime = "nodejs";
type Context = { readonly params: Promise<{ readonly id: string }> };

/**
 * «Approva CTE». Tony 23/12/2026 12:49Z, punti 6–11: one server-side check (approval-access.ts) refuses the NEX owner, the roles
 * that may not approve, a revoked permission and another company's CTE, recording each refused attempt in the audit; a refusal
 * of the approval gate is recorded as «Rifiutata». The approval keeps CTE name and version in the audit for the history.
 */
export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const principal = await resolvePrincipal(request);
    const { id: requestedId } = await context.params;
    const repositories = runtimeRepositories();
    const id = await authorizeCteApproval({ principal, operation: "APPROVA_CTE", requestedId, repositories });
    let result: Awaited<ReturnType<typeof approveCteIngestionIntoArchive>>;
    try { result = await approveCteIngestionIntoArchive({ principal, ingestionId: id, repositories }); }
    catch (error) { await recordCteApprovalRefusal({ principal, operation: "APPROVA_CTE", ingestionId: id, error }); throw error; }
    await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: result.alreadyApproved ? "CTE_INGESTION_APPROVAL_IDEMPOTENT" : "CTE_INGESTION_APPROVAL", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-ocr-ingestion-v1", metadata: approvalAuditDetails(result.record.payload) });
    return Response.json({ ingestion: toPublicCteIngestion(result.record), approval: result.alreadyApproved ? "already-approved" : "approved" }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
