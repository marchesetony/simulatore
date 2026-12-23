import type { AuthenticatedPrincipal } from "../auth/types.ts";
import type { RuntimeRepositories } from "../persistence/adapter.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "./types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { billVisibilityScope } from "../foundation/bill-visibility.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { resolveBillFeaturePermissions } from "../foundation/bill-feature-permissions.ts";

/**
 * Tony 23/12/2026, punto 7: the system's own anomalies (reading, CTE validation, missing official data, calculation errors)
 * are for the company administrator, the NEX owner and the users the administrator authorises one by one («Anomalie
 * interne» in «Permessi bolletta», default DENY). The anomalies of the competitor's bill are not covered here: every role that
 * may simulate sees their summary.
 */
export async function canSeeInternalAnomalies(principal: AuthenticatedPrincipal, repositories: Pick<RuntimeRepositories, "billFeaturePermissions" | "foundationMemberships"> & { readonly orgChain?: RuntimeRepositories["orgChain"] }): Promise<boolean> {
  if (principal.role === "ADMIN") return true; // company administrator; on tenant_piattaforma, the NEX owner
  if (principal.tenantId === PLATFORM_TENANT_ID) return false;
  try {
    const scope = await billVisibilityScope(principal, repositories);
    return (await resolveBillFeaturePermissions(principal, repositories, scope)).features.INTERNAL_ANOMALIES === true;
  } catch { return false; }
}
