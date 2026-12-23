import { requestPrincipal } from "../../../../../lib/auth/request";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { type CteIngestionRepository } from "../../../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../lib/cte/ingestion-api";
import { cteValidationView, resolveCteIngestionId, validateCteIngestion } from "../../../../../lib/cte/regulatory-workflow";
import { autoApproveVerifiedCte } from "../../../../../lib/cte/approval-service";
import { canSeeInternalAnomalies } from "../../../../../lib/access/internal-anomalies";

export const runtime = "nodejs";
type Context = { readonly params: Promise<{ readonly id: string }> };

/** Tony 22/12/2026: «Stato validazione» and the verifiable history of the CTE's validations, for the requesting company only. Read only. */
export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "READ");
    const { id: requestedId } = await context.params;
    const repositories = runtimeRepositories();
    // Tony 23/12/2026, punto 7: «Stato validazione» holds the system's own anomalies; reserved, checked on the server.
    if (!await canSeeInternalAnomalies(principal, repositories)) return Response.json({ error: { code: "INTERNAL_ANOMALIES_RESERVED", message: "Le anomalie interne della CTE sono riservate all'amministratore aziendale e agli utenti autorizzati", correlationId: "cte-regulatory-check-v2" } }, { status: 403, headers: CTE_INGESTION_HEADERS });
    const repository = repositories.cteArchives as CteIngestionRepository;
    const id = await resolveCteIngestionId(repository, principal.tenantId, requestedId);
    const validation = await cteValidationView({ tenantId: principal.tenantId, ingestionId: id, repository, validations: repositories.cteValidations, principal });
    return Response.json({ validation }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}

/** «Rivalida CTE»: one CTE at a time (never in bulk). An approved CTE with open questions is suspended for new simulations; a CTE in review verified automatically is approved; nothing is reactivated here. */
export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "WRITE");
    const { id: requestedId } = await context.params;
    const repositories = runtimeRepositories();
    const repository = repositories.cteArchives as CteIngestionRepository;
    const id = await resolveCteIngestionId(repository, principal.tenantId, requestedId);
    const outcome = await validateCteIngestion({ tenantId: principal.tenantId, ingestionId: id, trigger: "REVALIDATION", actor: principal.userId, repository, validations: repositories.cteValidations, archiveRepository: repositories.cteArchiveRepository });
    await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_REGULATORY_VALIDATION", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-regulatory-check-v2", metadata: { validationId: outcome.validation.validationId, outcome: outcome.result.outcome, suspended: outcome.suspended } });
    // Tony 22/12/2026 14:43Z: «Rivalida CTE» on a CTE still in review approves it when it is verified automatically; an
    // approved and blocked CTE is never reactivated here (reactivation stays the separate, checked action).
    const approved = await autoApproveVerifiedCte({ principal, ingestionId: id, repositories, result: outcome.result });
    const validation = await cteValidationView({ tenantId: principal.tenantId, ingestionId: id, repository, validations: repositories.cteValidations, principal });
    return Response.json({ validation, suspended: outcome.suspended, approved }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
