import type { AuthenticatedPrincipal } from "../auth/types";
import { AuthenticationError } from "../auth/errors";
import { recordMutationAudit } from "../auth/mutation-audit";
import { runtimeRepositories } from "../persistence/adapter";
import { changeAccountLevel, changeOwnPassword, createAccount, createCompany, ensureTestArea, isPlatformOwner, listCompanies, listTeam, setAccountStatus, teamAuthority, testAreaState } from "./service";
import type { AccessStores } from "./types";
import { companyManagementSummary } from "./company-subscription";
import { companyContract, readSubscription, updateCompanySubscription } from "./company-contract";
import { correctEntry, paymentLedger, registerPeriod, registerReceipt } from "./company-payments";
import type { PaymentStores } from "./company-payments";

const HEADERS = { "cache-control": "no-store, private", "vary": "Cookie, Authorization", "x-content-type-options": "nosniff" };

function stores(): AccessStores {
  const repositories = runtimeRepositories();
  return { companies: repositories.companies, accounts: repositories.accessAccounts, memberships: repositories.foundationMemberships, orgChain: repositories.orgChain, directory: repositories.accessDirectory, subscriptions: repositories.companySubscriptions, subscriptionHistory: repositories.companySubscriptionHistory, seatLedger: repositories.companySeatLedger };
}

/** What the signed-in person may manage: drives which access screens the shell shows. */
export async function accessCapabilitiesResponse(principal: AuthenticatedPrincipal): Promise<Response> {
  // Tony (24/11/2026): the screens follow what the server allows; a missing account or chain node manages nobody.
  const authority = isPlatformOwner(principal) ? null : await teamAuthority(stores(), principal).catch(() => null);
  return Response.json({ userId: principal.userId, platformOwner: isPlatformOwner(principal), teamManager: authority !== null, teamScope: authority?.scope ?? null, manageableLevels: authority?.levels ?? [] }, { headers: HEADERS });
}

export async function companiesResponse(principal: AuthenticatedPrincipal): Promise<Response> {
  // Tony (4/12/2026, "CONTROL ROOM — SOSPENSIONE AZIENDE"): each company also carries its management summary (read only).
  // Tony (8/12/2026, "GESTIONE ABBONAMENTI"): with the contract recorded by the owner, if any ("Non disponibile" otherwise).
  const access = stores();
  const companies = await listCompanies(access, principal);
  const withContract = await Promise.all(companies.map(async (company) => ({ company, contract: await readSubscription(access, company.tenantId) })));
  return Response.json({ companies: withContract.map(({ company, contract }) => ({ ...company, subscriptionVersion: contract?.version ?? null, management: companyManagementSummary({ ...company, subscription: contract?.payload ?? null }, company.accounts) })) }, { headers: HEADERS });
}

/** Tony (8/12/2026, "GESTIONE ABBONAMENTI"): contract, history and its verification of one company, platform owner only. */
export async function companyContractResponse(principal: AuthenticatedPrincipal, tenantId: string | null): Promise<Response> {
  return Response.json(await companyContract(stores(), principal, tenantId), { headers: HEADERS });
}

export async function updateCompanyContractResponse(principal: AuthenticatedPrincipal, body: Record<string, unknown>): Promise<Response> {
  const result = await updateCompanySubscription(stores(), principal, body);
  if (result.entry) await recordMutationAudit({ principal, action: "COMPANY_SUBSCRIPTION_CHANGED", resourceType: "COMPANY", resourceId: result.subscription.tenantId, metadata: { subscriptionVersion: result.version, changedFields: result.entry.changedFields.join(","), entryHash: result.entry.entryHash } });
  return Response.json({ subscription: result.subscription, version: result.version, changed: result.entry !== null }, { headers: HEADERS });
}

function paymentStores(): PaymentStores {
  const repositories = runtimeRepositories();
  return { companies: repositories.companies, subscriptions: repositories.companySubscriptions, payments: repositories.companyPayments, paymentHeads: repositories.companyPaymentHeads };
}

/** Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): periods due, manual receipts and corrections of one company, owner only. */
export async function companyPaymentsResponse(principal: AuthenticatedPrincipal, tenantId: string | null): Promise<Response> {
  return Response.json(await paymentLedger(paymentStores(), principal, tenantId), { headers: HEADERS });
}

/** One manual registration per request (PERIODO, INCASSO or RETTIFICA); nothing is charged, verified in a bank or deleted. */
export async function registerCompanyPaymentResponse(principal: AuthenticatedPrincipal, body: Record<string, unknown>): Promise<Response> {
  const access = paymentStores();
  if (body.action === "PERIODO") {
    const entry = await registerPeriod(access, principal, body);
    await recordMutationAudit({ principal, action: "COMPANY_PAYMENT_PERIOD_REGISTERED", resourceType: "COMPANY", resourceId: entry.tenantId, metadata: { entryId: entry.entryId, contractId: entry.contractId, amountDueCents: entry.values.amountDueCents, entryHash: entry.entryHash } });
    return Response.json({ entry }, { status: 201, headers: HEADERS });
  }
  if (body.action === "INCASSO") {
    const { entry, repeated } = await registerReceipt(access, principal, body);
    if (!repeated) await recordMutationAudit({ principal, action: "COMPANY_PAYMENT_RECEIPT_REGISTERED", resourceType: "COMPANY", resourceId: entry.tenantId, metadata: { entryId: entry.entryId, periodEntryId: entry.periodEntryId, amountCents: entry.values.amountCents, source: entry.source, bankVerified: false, entryHash: entry.entryHash } });
    return Response.json({ entry, repeated }, { status: repeated ? 200 : 201, headers: HEADERS });
  }
  if (body.action === "RETTIFICA") {
    const entry = await correctEntry(access, principal, { ...body, action: body.correction });
    await recordMutationAudit({ principal, action: "COMPANY_PAYMENT_ENTRY_CORRECTED", resourceType: "COMPANY", resourceId: entry.tenantId, metadata: { entryId: entry.entryId, targetEntryId: entry.targetEntryId, revision: entry.revision, correction: entry.action, entryHash: entry.entryHash } });
    return Response.json({ entry }, { status: 201, headers: HEADERS });
  }
  throw new Error("ACCESS_PAYMENT_INVALID");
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

/** Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): state of the Area di Prova, platform owner only (read only). */
export async function testAreaResponse(principal: AuthenticatedPrincipal): Promise<Response> {
  return Response.json({ testArea: await testAreaState(stores(), principal) }, { headers: HEADERS });
}

/** Creates or completes the Area di Prova (writes to the shared database: only with Tony's authorization). */
export async function ensureTestAreaResponse(principal: AuthenticatedPrincipal): Promise<Response> {
  if (!isPlatformOwner(principal)) throw new Error("ACCESS_DENIED");
  await recordMutationAudit({ principal, action: "TEST_AREA_PROVISIONING", resourceType: "COMPANY", resourceId: "tenant_area-prova", metadata: {} });
  const result = await ensureTestArea({ ...stores(), companyProfiles: runtimeRepositories().companyProfiles }, principal);
  return Response.json({ testArea: await testAreaState(stores(), principal), created: result.created }, { headers: HEADERS });
}

export function accessError(error: unknown): Response {
  const code = error instanceof AuthenticationError ? error.code : error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message) ? error.message : "ACCESS_REQUEST_INVALID";
  const status = error instanceof AuthenticationError
    ? code === "AUTHORIZATION_DENIED" || code === "TENANT_MISMATCH" ? 403 : code.startsWith("AUTH_") ? 503 : 401
    : code === "ACCESS_DENIED" || code === "ACCESS_SELF_EDIT_DENIED" || code === "ACCESS_LEVEL_CHANGE_ADMIN" || code === "ACCESS_SCOPE_DENIED" || code === "ACCESS_LEVEL_NOT_ALLOWED" ? 403
    : code === "CONTEXT_SWITCH_DENIED" ? 403
    : code.endsWith("_NOT_FOUND") || code === "TEST_AREA_NOT_READY" ? 404
    : code === "ACCESS_EMAIL_TAKEN" || code === "ACCESS_COMPANY_EXISTS" || code === "PERSISTENCE_VERSION_CONFLICT" || code === "ACCESS_AGENT_LIMIT_REACHED" || code === "ACCESS_SUB_AGENT_LIMIT_REACHED" || code === "ACCESS_SEAT_BUSY" || code === "ACCESS_PAYMENT_BUSY" || code === "ACCESS_PAYMENT_PERIOD_EXISTS" || code === "ACCESS_PAYMENT_DUPLICATE" || code === "ACCESS_PAYMENT_REQUEST_REUSED" || code === "ACCESS_PAYMENT_PERIOD_HAS_RECEIPTS" || code === "ACCESS_PAYMENT_ALREADY_ANNULLED" || code === "TEST_AREA_TENANT_CONFLICT" || code === "CONTEXT_SWITCH_LOCAL_UNAVAILABLE" ? 409
    : code === "ACCESS_DIRECTORY_UNAVAILABLE" || code === "HIERARCHY_STORAGE_UNAVAILABLE" || code === "ACCESS_CONTRACT_STORAGE_UNAVAILABLE" ? 503 : 422;
  return Response.json({ error: { code, message: "Access request denied" } }, { status, headers: HEADERS });
}
