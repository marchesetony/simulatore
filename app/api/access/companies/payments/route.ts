import { jsonBody } from "../../../../lib/archive/api";
import { requireRequestAccess } from "../../../../lib/auth/request";
import { accessError, companyPaymentsResponse, registerCompanyPaymentResponse } from "../../../../lib/access/api";

export const runtime = "nodejs";

// Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): administrative record of what a client company owes and what was received. Only the
// platform owner passes the check in company-payments.ts. Every payment is a manual registration, never a bank verification;
// there is no operation to charge, renew, suspend or delete: a mistake is fixed by a tracked correction (RETTIFICA).

export async function GET(request: Request): Promise<Response> {
  try { return await companyPaymentsResponse(await requireRequestAccess(request, "ADMIN"), new URL(request.url).searchParams.get("tenantId")); }
  catch (error) { return accessError(error); }
}

export async function POST(request: Request): Promise<Response> {
  try { const principal = await requireRequestAccess(request, "ADMIN"); return await registerCompanyPaymentResponse(principal, await jsonBody(request)); }
  catch (error) { return accessError(error); }
}
