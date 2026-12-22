import { requestPrincipal } from "../../../../../lib/auth/request";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { type CteIngestionRepository } from "../../../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../lib/cte/ingestion-api";
import { cteValidationView, resolveCteIngestionId, validateCteIngestion } from "../../../../../lib/cte/regulatory-workflow";

export const runtime = "nodejs";
type Context = { readonly params: Promise<{ readonly id: string }> };

/** Tony 22/12/2026: «Stato validazione» and the verifiable history of the CTE's validations, for the requesting company only. Read only. */
export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "READ");
    const { id: requestedId } = await context.params;
    const repositories = runtimeRepositories();
    const repository = repositories.cteArchives as CteIngestionRepository;
    const id = await resolveCteIngestionId(repository, principal.tenantId, requestedId);
    const validation = await cteValidationView({ tenantId: principal.tenantId, ingestionId: id, repository, validations: repositories.cteValidations });
    return Response.json({ validation }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}

/** «Rivalida CTE»: one CTE at a time (never in bulk). An approved CTE with open questions is suspended for new simulations; nothing is approved or reactivated here. */
export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "WRITE");
    const { id: requestedId } = await context.params;
    const repositories = runtimeRepositories();
    const repository = repositories.cteArchives as CteIngestionRepository;
    const id = await resolveCteIngestionId(repository, principal.tenantId, requestedId);
    const outcome = await validateCteIngestion({ tenantId: principal.tenantId, ingestionId: id, trigger: "REVALIDATION", actor: principal.userId, repository, validations: repositories.cteValidations, archiveRepository: repositories.cteArchiveRepository });
    await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_REGULATORY_VALIDATION", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-regulatory-check-v1", metadata: { validationId: outcome.validation.validationId, outcome: outcome.result.outcome, suspended: outcome.suspended } });
    const validation = await cteValidationView({ tenantId: principal.tenantId, ingestionId: id, repository, validations: repositories.cteValidations });
    return Response.json({ validation, suspended: outcome.suspended }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
