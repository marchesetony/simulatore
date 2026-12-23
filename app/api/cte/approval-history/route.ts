import { requestPrincipal } from "../../../lib/auth/request";
import { runtimeRepositories } from "../../../lib/persistence/adapter";
import { cteApprovalHistory, parseCteApprovalHistoryFilters } from "../../../lib/cte/approval-history";
import { cteError, CTE_INGESTION_HEADERS } from "../../../lib/cte/ingestion-api";

export const runtime = "nodejs";

/**
 * Tony 23/12/2026 12:49Z, «Storico approvazioni CTE»: read only. The NEX owner reads every company, a company administrator
 * only its own; anybody else is refused and the attempt is recorded (approval-history.ts). Filters: azienda, cte, dal, al, esito.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "READ");
    const filters = parseCteApprovalHistoryFilters(new URL(request.url).searchParams);
    return Response.json(await cteApprovalHistory({ principal, filters, repositories: runtimeRepositories() }), { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
