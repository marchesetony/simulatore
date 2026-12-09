import { jsonBody } from "../../../../lib/archive/api";
import { requireRequestAccess } from "../../../../lib/auth/request";
import { accessError, companyContractResponse, updateCompanyContractResponse } from "../../../../lib/access/api";

export const runtime = "nodejs";

// Tony (8/12/2026, "GESTIONE ABBONAMENTI NELLA CONTROL ROOM"): contract of a client company. Only the platform owner passes the
// check in company-contract.ts; there is no operation here to suspend, block, renew or mark as paid automatically.

export async function GET(request: Request): Promise<Response> {
  try { return await companyContractResponse(await requireRequestAccess(request, "ADMIN"), new URL(request.url).searchParams.get("tenantId")); }
  catch (error) { return accessError(error); }
}

export async function PUT(request: Request): Promise<Response> {
  try { const principal = await requireRequestAccess(request, "ADMIN"); return await updateCompanyContractResponse(principal, await jsonBody(request)); }
  catch (error) { return accessError(error); }
}
