import type { AuthenticatedPrincipal } from "../auth/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "./types.ts";

/**
 * Tony 23/12/2026 11:39Z, punti 1 e 6: «Approva con riserva» is for the administrator of the company that owns the CTE only.
 * Directors (ANALYST), agents and sub-agents (VIEWER) cannot approve; the NEX owner (ADMIN of the platform tenant) and the users
 * allowed to see internal anomalies can see an approval but never grant or revoke it. Checked on the server.
 */
export function canApproveWithReserve(principal: Pick<AuthenticatedPrincipal, "role" | "tenantId">, ownerTenantId: string): boolean {
  return principal.role === "ADMIN" && principal.tenantId !== PLATFORM_TENANT_ID && principal.tenantId === ownerTenantId;
}
