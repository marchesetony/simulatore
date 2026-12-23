import { requireRequestAccess } from "../../../lib/auth/request";
import { isSameOriginRequest } from "../../../lib/auth/origin";
import { accessError, ensureTestAreaResponse, testAreaResponse } from "../../../lib/access/api";

export const runtime = "nodejs";

// Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): state and creation of the Area di Prova, for the platform owner only
// (checked in access/service.ts). POST writes to the shared database and is used only with Tony's authorization.

export async function GET(request: Request): Promise<Response> {
  try { return await testAreaResponse(await requireRequestAccess(request, "ADMIN")); }
  catch (error) { return accessError(error); }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) return Response.json({ error: { code: "ORIGIN_REJECTED", message: "Richiesta non autorizzata" } }, { status: 403 });
  try { return await ensureTestAreaResponse(await requireRequestAccess(request, "ADMIN")); }
  catch (error) { return accessError(error); }
}
