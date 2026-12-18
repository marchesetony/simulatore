import type { AuthenticatedPrincipal } from "../auth/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "../access/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TEST_AREA_TENANT_ID, type ContextTarget } from "../access/test-area.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { SupabaseRecordRepository, createProductionSession, revokeProductionSession } from "./supabase.ts";

type Client = Parameters<typeof createProductionSession>[0];

function fail(code: string): never { throw new Error(code); }

/**
 * Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): the platform owner moves between the Control Room and the Area di Prova
 * without signing in again. Rules, all on the server:
 * - the destination is one of two fixed contexts, never a tenant sent by the browser;
 * - Control Room → Area di Prova only for the platform owner (ADMIN of tenant_piattaforma) and only when the Area di Prova
 *   exists as a company of kind PROVA;
 * - Area di Prova → Control Room only from the Area di Prova;
 * - the new session is created by createProductionSession, which requires an ACTIVE membership with that exact role in the
 *   destination (nobody gains a context or a role they were not given) and an open company state;
 * - the previous session is revoked, so one browser holds one context at a time.
 */
export async function switchProductionContext(client: Client, input: { readonly principal: AuthenticatedPrincipal; readonly target: ContextTarget; readonly cookieName: string; readonly maxAgeSeconds: number }): Promise<{ readonly token: string; readonly sessionId: string; readonly tenantId: string; readonly role: "ADMIN" }> {
  const { principal, target } = input;
  if (principal.source !== "VERIFIED_SESSION") fail("CONTEXT_SWITCH_SESSION_REQUIRED");
  let destination: string;
  if (target === "AREA_DI_PROVA") {
    if (principal.tenantId !== PLATFORM_TENANT_ID || principal.role !== "ADMIN") fail("CONTEXT_SWITCH_DENIED");
    const company = await new SupabaseRecordRepository<{ readonly tenantId?: string; readonly kind?: string }>(client, "companies").get(PLATFORM_TENANT_ID, TEST_AREA_TENANT_ID);
    if (!company || company.payload.tenantId !== TEST_AREA_TENANT_ID || company.payload.kind !== "PROVA") fail("TEST_AREA_NOT_READY");
    destination = TEST_AREA_TENANT_ID;
  } else if (target === "CONTROL_ROOM") {
    if (principal.tenantId !== TEST_AREA_TENANT_ID) fail("CONTEXT_SWITCH_DENIED");
    destination = PLATFORM_TENANT_ID;
  } else fail("CONTEXT_SWITCH_DENIED");
  const session = await createProductionSession(client, { userId: principal.userId, tenantId: destination, role: "ADMIN" }, input.cookieName, input.maxAgeSeconds)
    .catch((error: unknown) => { throw new Error(error instanceof Error && error.message === "SESSION_MEMBERSHIP_DENIED" ? "CONTEXT_SWITCH_DENIED" : error instanceof Error ? error.message : "CONTEXT_SWITCH_FAILED"); });
  await revokeProductionSession(client, principal.sessionId);
  return { token: session.token, sessionId: session.sessionId, tenantId: destination, role: "ADMIN" };
}
