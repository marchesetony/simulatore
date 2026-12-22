import { archiveError, localTenant } from "../../../../../lib/archive/api";
import { reactivateCteArchive } from "../../../../../lib/cte/archive/service";
import { requestPrincipal } from "../../../../../lib/auth/request";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { assertCteReactivationAllowed } from "../../../../../lib/cte/regulatory-workflow";
import type { CteIngestionRepository } from "../../../../../lib/cte/ingestion";

export const runtime = "nodejs";
type Context = { readonly params: Promise<{ readonly id: string }> };

export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const tenantId = await localTenant(request, "WRITE");
    const principal = await requestPrincipal(request, "WRITE");
    const { id } = await context.params;
    const repositories = runtimeRepositories();
    // Tony 22/12/2026: a CTE suspended for open questions comes back only after a new validation without open questions.
    await assertCteReactivationAllowed({ tenantId, archiveId: id, actor: principal.userId, repository: repositories.cteArchives as CteIngestionRepository, validations: repositories.cteValidations, archiveRepository: repositories.cteArchiveRepository });
    const record = await reactivateCteArchive(repositories.cteArchiveRepository, tenantId, id, principal.userId);
    await recordRuntimeAudit({ tenantId, principal, action: "CTE_COMMERCIAL_REACTIVATE", resourceType: "CTE_ARCHIVE", resourceId: id, outcome: "ALLOWED", correlationId: "cte-commercial-lifecycle-v1", metadata: { commercialStatus: record.commercialStatus ?? "ACTIVE" } });
    return Response.json({ record });
  } catch (error) { return archiveError(error); }
}
