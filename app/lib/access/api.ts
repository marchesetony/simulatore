import type { AuthenticatedPrincipal } from "../auth/types";
import { AuthenticationError } from "../auth/errors";
import { recordMutationAudit } from "../auth/mutation-audit";
import { runtimeRepositories } from "../persistence/adapter";
import { changeAccountLevel, changeOwnPassword, createAccount, createCompany, isPlatformOwner, listCompanies, listTeam, setAccountStatus, teamAuthority } from "./service";
import type { AccessStores } from "./types";
import { companyManagementSummary } from "./company-subscription";

const HEADERS = { "cache-control": "no-store, private", "vary": "Cookie, Authorization", "x-content-type-options": "nosniff" };

function stores(): AccessStores {
  const repositories = runtimeRepositories();
  return { companies: repositories.companies, accounts: repositories.accessAccounts, memberships: repositories.foundationMemberships, orgChain: repositories.orgChain, directory: repositories.accessDirectory };
}

/** What the signed-in person may manage: drives which access screens the shell shows. */
export async function accessCapabilitiesResponse(principal: AuthenticatedPrincipal): Promise<Response> {
  // Tony (24/11/2026): the screens follow what the server allows; a missing account or chain node manages nobody.
  const authority = isPlatformOwner(principal) ? null : await teamAuthority(stores(), principal).catch(() => null);
  return Response.json({ userId: principal.userId, platformOwner: isPlatformOwner(principal), teamManager: authority !== null, teamScope: authority?.scope ?? null, manageableLevels: authority?.levels ?? [] }, { headers: HEADERS });
}

export async function companiesResponse(principal: AuthenticatedPrincipal): Promise<Response> {
  // Tony (4/12/2026, "CONTROL ROOM — SOSPENSIONE AZIENDE"): each company also carries its management summary (read only).
  const companies = await listCompanies(stores(), principal);
  return Response.json({ companies: companies.map((company) => ({ ...company, management: companyManagementSummary(company, company.accounts) })) }, { headers: HEADERS });
}

export async function createCompanyResponse(principal: AuthenticatedPrincipal, body: Record<string, unknown>): Promise<Response> {
  const result = await createCompany(stores(), principal, body);
  await recordMutationAudit({ principal, action: "COMPANY_CREATED", resourceType: "COMPANY", resourceId: result.company.tenantId, targetUserId: result.admin.userId, metadata: { level: result.admin.level } });
  return Response.json(result, { status: 201, headers: HEADERS });
}

export async function teamResponse(principal: AuthenticatedPrincipal, tenantId: string | null): Promise<Response> {
  return Response.json({ accounts: await listTeam(stores(), principal, tenantId ?? undefined) }, { headers: HEADERS });
}

export async function createAccountResponse(principal: AuthenticatedPrincipal, body: Record<string, unknown>): Promise<Response> {
  const account = await createAccount(stores(), principal, body);
  await recordMutationAudit({ principal, action: "ACCOUNT_CREATED", resourceType: "ACCOUNT", resourceId: account.userId, targetUserId: account.userId, metadata: { level: account.level, tenantId: account.tenantId, byRole: principal.role } });
  return Response.json({ account }, { status: 201, headers: HEADERS });
}

export async function accountStatusResponse(principal: AuthenticatedPrincipal, body: Record<string, unknown>): Promise<Response> {
  const account = await setAccountStatus(stores(), principal, body);
  await recordMutationAudit({ principal, action: account.status === "ACTIVE" ? "ACCOUNT_REACTIVATED" : "ACCOUNT_SUSPENDED", resourceType: "ACCOUNT", resourceId: account.userId, targetUserId: account.userId, metadata: { tenantId: account.tenantId, byRole: principal.role } });
  return Response.json({ account }, { headers: HEADERS });
}

export async function accountLevelResponse(principal: AuthenticatedPrincipal, body: Record<string, unknown>): Promise<Response> {
  const result = await changeAccountLevel(stores(), principal, body);
  await recordMutationAudit({ principal, action: "ACCOUNT_ROLE_CHANGED", resourceType: "ACCOUNT", resourceId: result.account.userId, targetUserId: result.account.userId, metadata: { tenantId: result.account.tenantId, from: result.previousLevel, to: result.account.level, parentUserId: result.parentUserId, byRole: principal.role } });
  return Response.json({ account: result.account }, { headers: HEADERS });
}

export async function changePasswordResponse(principal: AuthenticatedPrincipal, body: Record<string, unknown>): Promise<Response> {
  await changeOwnPassword(stores(), principal, body);
  await recordMutationAudit({ principal, action: "PASSWORD_CHANGED", resourceType: "ACCOUNT", resourceId: principal.userId, targetUserId: principal.userId, metadata: {} });
  return Response.json({ changed: true }, { headers: HEADERS });
}

export function accessError(error: unknown): Response {
  const code = error instanceof AuthenticationError ? error.code : error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message) ? error.message : "ACCESS_REQUEST_INVALID";
  const status = error instanceof AuthenticationError
    ? code === "AUTHORIZATION_DENIED" || code === "TENANT_MISMATCH" ? 403 : code.startsWith("AUTH_") ? 503 : 401
    : code === "ACCESS_DENIED" || code === "ACCESS_SELF_EDIT_DENIED" || code === "ACCESS_LEVEL_CHANGE_ADMIN" || code === "ACCESS_SCOPE_DENIED" || code === "ACCESS_LEVEL_NOT_ALLOWED" ? 403
    : code.endsWith("_NOT_FOUND") ? 404
    : code === "ACCESS_EMAIL_TAKEN" || code === "ACCESS_COMPANY_EXISTS" || code === "PERSISTENCE_VERSION_CONFLICT" ? 409
    : code === "ACCESS_DIRECTORY_UNAVAILABLE" || code === "HIERARCHY_STORAGE_UNAVAILABLE" ? 503 : 422;
  return Response.json({ error: { code, message: "Access request denied" } }, { status, headers: HEADERS });
}
