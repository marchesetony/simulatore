import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { PLATFORM_TENANT_ID } from "../app/lib/access/types.ts";
import { changeCompanyStatus, companyAccessDecision, companyStatusView, readCompanyAccess, verifyCompanyStatusHistory } from "../app/lib/access/company-status.ts";
import { authenticateProductionLogin } from "../app/lib/production/login.ts";
import { SupabaseServerSessionAdapter, createProductionSession, resolveProductionIdentity, revokeProductionTenantSessions } from "../app/lib/production/supabase.ts";
import { AuthenticationError } from "../app/lib/auth/errors.ts";
import { clearProductionSessionAdapter, registerProductionSessionAdapter, resolvePrincipal } from "../app/lib/auth/adapter.ts";
import { clearAuditRepository, registerAuditRepository } from "../app/lib/persistence/audit.ts";
import { LocalFilesystemAdapter } from "../app/lib/persistence/local.ts";

// Tony (12/12/2026, "CONTROL ROOM — PASSO 1, LOGIN E CONTROLLO DI SOSPENSIONE", solo locale):
// 1. login with several contexts: the platform owner always lands in the Control Room, nobody else gets a tenant chosen for them;
// 2. one server-side company-state decision for every request, login and new session; nothing recorded = open (today's
//    companies), SUSPENDED or unreadable = closed; tenant_piattaforma never closed;
// 3. suspend / reactivate: platform owner only, confirmation with the company name, reason, audit before the write, chained
//    history, concurrent changes refused, open sessions revoked, nothing else touched.

const at = "2026-12-12T18:30:00.000Z";
const clone = (value) => structuredClone(value);
const ok = (condition, message) => assert.equal(condition, true, message);
const rejects = async (promise, code, message) => { await assert.rejects(promise, (error) => { assert.equal(error.message, code, message); return true; }, message); };

// ---------- fake Supabase client (same shape as production-auth.smoke.mjs, plus runtime_records and .is) ----------
class Query {
  constructor(client, table) { this.client = client; this.table = table; this.filters = []; this.nulls = []; this.single = false; this.mode = "select"; this.values = null; }
  select() { return this; }
  eq(column, value) { this.filters.push([column, value]); return this; }
  is(column, value) { this.nulls.push([column, value]); return this; }
  order(column, options) { this.orderColumn = column; this.orderAscending = options?.ascending !== false; return this; }
  maybeSingle() { this.single = true; return this; }
  insert(values) { this.mode = "insert"; this.values = values; return this; }
  update(values) { this.mode = "update"; this.values = values; return this; }
  then(resolve, reject) { try { resolve(this.execute()); } catch (error) { reject?.(error); } }
  execute() {
    if (this.client.failTables.has(this.table)) return { data: null, error: { message: "unavailable" } };
    const rows = this.client.tables[this.table] ?? (this.client.tables[this.table] = []);
    if (this.mode === "insert") { rows.push(clone(this.values)); return { data: null, error: null }; }
    const selected = rows.filter((row) => this.filters.every(([column, value]) => row[column] === value) && this.nulls.every(([column, value]) => (row[column] ?? null) === value));
    if (this.mode === "update") { selected.forEach((row) => Object.assign(row, clone(this.values))); return { data: null, error: null }; }
    const sorted = this.orderColumn ? [...selected].sort((a, b) => String(a[this.orderColumn]).localeCompare(String(b[this.orderColumn])) * (this.orderAscending ? 1 : -1)) : selected;
    return { data: this.single ? (sorted[0] ? clone(sorted[0]) : null) : sorted.map(clone), error: null };
  }
}
class FakeClient {
  constructor() { this.tables = { runtime_users: [], runtime_identities: [], runtime_memberships: [], runtime_sessions: [], runtime_records: [] }; this.failTables = new Set(); }
  from(table) { return new Query(this, table); }
}
let authCounter = 0;
function identityUser(client, userId, memberships) {
  const authUserId = `11111111-1111-4111-8111-${String(++authCounter).padStart(12, "0")}`;
  client.tables.runtime_users.push({ user_id: userId, display_name: userId, active: true });
  client.tables.runtime_identities.push({ auth_user_id: authUserId, user_id: userId, provider: "supabase" });
  client.tables.runtime_memberships.push(...memberships.map((membership) => ({ ...membership, user_id: userId })));
  return authUserId;
}
function statusRow(tenantId, payload) {
  return { collection: "company-status", tenant_id: PLATFORM_TENANT_ID, record_id: tenantId, schema_version: 1, version: 1, created_at: at, updated_at: at, payload, idempotency_key: null };
}
const suspendedPayload = (tenantId) => ({ tenantId, status: "SUSPENDED", reason: "Prova", changedAt: at, changedBy: { userId: "user_owner", tenantId: PLATFORM_TENANT_ID, role: "ADMIN" } });
const signIn = (authUserId) => ({ auth: { signInWithPassword: async () => ({ data: { user: { id: authUserId } }, error: null }) } });
const login = (client, authUserId) => authenticateProductionLogin(signIn(authUserId), client, { email: "x@example.test", password: "correct-password" }, "__Host-simulatore_session", 28_800);
const cookieRequest = (token) => new Request("https://example.test", { headers: { cookie: `__Host-simulatore_session=${token}` } });

// ---------- 1. the decision ----------
ok(companyAccessDecision("tenant_acme", null) === "ALLOWED", "NOTHING_RECORDED_IS_OPEN");
ok(companyAccessDecision("tenant_acme", { payload: suspendedPayload("tenant_acme") }) === "SUSPENDED", "SUSPENDED_IS_CLOSED");
ok(companyAccessDecision("tenant_acme", { payload: { ...suspendedPayload("tenant_acme"), status: "ACTIVE" } }) === "ALLOWED", "ACTIVE_IS_OPEN");
ok(companyAccessDecision("tenant_acme", { payload: suspendedPayload("tenant_other") }) === "UNREADABLE", "STATE_OF_ANOTHER_COMPANY_CLOSES");
ok(companyAccessDecision("tenant_acme", { payload: { status: "PAUSED" } }) === "UNREADABLE", "UNKNOWN_STATE_CLOSES");
ok(companyAccessDecision("tenant_acme", { payload: "SUSPENDED" }) === "UNREADABLE", "MALFORMED_STATE_CLOSES");
ok(companyAccessDecision(PLATFORM_TENANT_ID, { payload: suspendedPayload(PLATFORM_TENANT_ID) }) === "ALLOWED", "PLATFORM_TENANT_NEVER_CLOSED");
ok(await readCompanyAccess({ get: async () => { throw new Error("DB_DOWN"); } }, "tenant_acme") === "UNREADABLE", "READ_ERROR_CLOSES");
ok(await readCompanyAccess({ get: async () => { throw new Error("DB_DOWN"); } }, PLATFORM_TENANT_ID) === "ALLOWED", "PLATFORM_TENANT_NOT_EVEN_READ");

// ---------- 2. login with several contexts ----------
{
  const client = new FakeClient();
  const owner = identityUser(client, "user_owner", [{ tenant_id: "tenant_area-prova", role: "ADMIN", status: "ACTIVE" }, { tenant_id: PLATFORM_TENANT_ID, role: "ADMIN", status: "ACTIVE" }]);
  const identity = await resolveProductionIdentity(client, owner);
  ok(identity.kind === "READY" && identity.membership.tenantId === PLATFORM_TENANT_ID && identity.membership.role === "ADMIN", "OWNER_WITH_SEVERAL_CONTEXTS_LANDS_IN_CONTROL_ROOM");
  const result = await login(client, owner);
  ok(result.kind === "AUTHENTICATED" && result.tenantId === PLATFORM_TENANT_ID, "OWNER_LOGIN_SESSION_ON_PLATFORM_TENANT");
  ok(client.tables.runtime_sessions.length === 1 && client.tables.runtime_sessions[0].tenant_id === PLATFORM_TENANT_ID, "ONLY_ONE_SESSION_AND_ONLY_ON_PLATFORM");

  const viewer = identityUser(client, "user_viewer", [{ tenant_id: PLATFORM_TENANT_ID, role: "VIEWER", status: "ACTIVE" }, { tenant_id: "tenant_acme", role: "ADMIN", status: "ACTIVE" }]);
  const viewerIdentity = await resolveProductionIdentity(client, viewer);
  ok(viewerIdentity.kind === "READY" && viewerIdentity.membership.tenantId === PLATFORM_TENANT_ID && viewerIdentity.membership.role === "VIEWER", "PLATFORM_CONTEXT_KEEPS_ITS_OWN_ROLE_NEVER_THE_OTHER");

  const multi = identityUser(client, "user_multi", [{ tenant_id: "tenant_a", role: "ADMIN", status: "ACTIVE" }, { tenant_id: "tenant_b", role: "VIEWER", status: "ACTIVE" }]);
  const before = client.tables.runtime_sessions.length;
  ok((await login(client, multi)).kind === "TENANT_SELECTION_REQUIRED" && client.tables.runtime_sessions.length === before, "OTHER_USERS_WITH_SEVERAL_COMPANIES_STILL_CHOOSE");

  const suspendedPlatform = identityUser(client, "user_ex-owner", [{ tenant_id: PLATFORM_TENANT_ID, role: "ADMIN", status: "SUSPENDED" }, { tenant_id: "tenant_a", role: "VIEWER", status: "ACTIVE" }]);
  const exOwner = await resolveProductionIdentity(client, suspendedPlatform);
  ok(exOwner.kind === "READY" && exOwner.membership.tenantId === "tenant_a" && exOwner.membership.role === "VIEWER", "SUSPENDED_PLATFORM_MEMBERSHIP_GIVES_NO_CONTROL_ROOM");

  const single = identityUser(client, "user_single", [{ tenant_id: "tenant_acme", role: "ANALYST", status: "ACTIVE" }]);
  const singleResult = await login(client, single);
  ok(singleResult.kind === "AUTHENTICATED" && singleResult.tenantId === "tenant_acme" && singleResult.role === "ANALYST", "SINGLE_CONTEXT_LOGIN_UNCHANGED");
}

// ---------- 3. suspension at login, on new sessions and on open sessions ----------
{
  const client = new FakeClient();
  const admin = identityUser(client, "user_acme-admin", [{ tenant_id: "tenant_acme", role: "ADMIN", status: "ACTIVE" }]);
  const owner = identityUser(client, "user_owner", [{ tenant_id: PLATFORM_TENANT_ID, role: "ADMIN", status: "ACTIVE" }]);
  const other = identityUser(client, "user_other", [{ tenant_id: "tenant_other", role: "ADMIN", status: "ACTIVE" }]);
  const open = await login(client, admin);
  ok(open.kind === "AUTHENTICATED", "OPEN_COMPANY_SIGNS_IN");
  const ownerSession = await login(client, owner);
  const otherSession = await login(client, other);
  const adapter = new SupabaseServerSessionAdapter(client, "__Host-simulatore_session");
  ok((await adapter.resolve(cookieRequest(open.token)))?.tenantId === "tenant_acme", "OPEN_SESSION_RESOLVES_WITHOUT_STATE_RECORD");

  client.tables.runtime_records.push(statusRow("tenant_acme", suspendedPayload("tenant_acme")));
  await assert.rejects(adapter.resolve(cookieRequest(open.token)), (error) => error instanceof AuthenticationError && error.code === "COMPANY_SUSPENDED", "OPEN_SESSION_STOPS_ON_NEXT_REQUEST");
  const sessions = client.tables.runtime_sessions.length;
  const refused = await login(client, admin);
  ok(refused.kind === "COMPANY_SUSPENDED" && client.tables.runtime_sessions.length === sessions, "SUSPENDED_COMPANY_LOGIN_REFUSED_WITHOUT_SESSION");
  await rejects(createProductionSession(client, { userId: "user_acme-admin", tenantId: "tenant_acme", role: "ADMIN" }, "__Host-simulatore_session", 28_800), "COMPANY_SUSPENDED", "NO_NEW_SESSION_FOR_SUSPENDED_COMPANY");
  ok((await adapter.resolve(cookieRequest(ownerSession.token)))?.tenantId === PLATFORM_TENANT_ID, "OWNER_UNAFFECTED");
  ok((await adapter.resolve(cookieRequest(otherSession.token)))?.tenantId === "tenant_other", "OTHER_COMPANIES_UNAFFECTED");
  ok(client.tables.runtime_memberships.every((row) => row.status === "ACTIVE"), "NO_MEMBERSHIP_TOUCHED");

  client.tables.runtime_records[0].payload = { status: "SUSPENDED" };
  await assert.rejects(adapter.resolve(cookieRequest(open.token)), (error) => error instanceof AuthenticationError && error.code === "COMPANY_STATUS_UNAVAILABLE", "INVALID_STATE_CLOSES_SESSION");
  client.tables.runtime_records[0].payload = { ...suspendedPayload("tenant_acme"), status: "ACTIVE" };
  ok((await adapter.resolve(cookieRequest(open.token)))?.tenantId === "tenant_acme", "REACTIVATED_COMPANY_SESSION_RESOLVES_AGAIN");

  client.failTables.add("runtime_records");
  await assert.rejects(adapter.resolve(cookieRequest(open.token)), (error) => error instanceof AuthenticationError && error.code === "COMPANY_STATUS_UNAVAILABLE", "UNREADABLE_STATE_CLOSES_SESSION");
  ok((await login(client, admin)).kind === "AUTHENTICATION_UNAVAILABLE", "UNREADABLE_STATE_LOGIN_UNAVAILABLE");
  ok((await adapter.resolve(cookieRequest(ownerSession.token)))?.tenantId === PLATFORM_TENANT_ID, "OWNER_SIGNED_IN_EVEN_WHEN_STATE_UNREADABLE");
  client.failTables.delete("runtime_records");

  // Revoking the sessions of one company only; the platform tenant cannot be targeted.
  const adminSessions = client.tables.runtime_sessions.filter((row) => row.tenant_id === "tenant_acme");
  await revokeProductionTenantSessions(client, "tenant_acme", new Date(at));
  ok(adminSessions.length > 0 && client.tables.runtime_sessions.filter((row) => row.tenant_id === "tenant_acme").every((row) => row.revoked_at === at), "TENANT_SESSIONS_REVOKED");
  ok(client.tables.runtime_sessions.filter((row) => row.tenant_id !== "tenant_acme").every((row) => !row.revoked_at), "OTHER_SESSIONS_UNTOUCHED");
  await rejects(revokeProductionTenantSessions(client, PLATFORM_TENANT_ID), "SESSION_TENANT_INVALID", "PLATFORM_SESSIONS_NEVER_REVOKED_IN_BULK");
}

// ---------- 4. resolvePrincipal: real reason in the audit, usual code to the caller ----------
{
  const original = { ...process.env };
  const auditRoot = await mkdtemp(path.join(os.tmpdir(), "company-suspension-audit-"));
  const audit = new LocalFilesystemAdapter(auditRoot).collection("audit-events");
  registerAuditRepository(audit);
  Object.assign(process.env, { APP_RUNTIME_MODE: "production", FOUNDATION_LOCAL_DEV: "false", AUTH_ADAPTER: "server-session", PERSISTENCE_ADAPTER: "provider" });
  try {
    registerProductionSessionAdapter({ resolve: async () => { throw new AuthenticationError("COMPANY_SUSPENDED"); } });
    await assert.rejects(resolvePrincipal(new Request("https://example.test")), (error) => error instanceof AuthenticationError && error.code === "AUTHENTICATION_REQUIRED", "CALLER_GETS_401_CODE");
    registerProductionSessionAdapter({ resolve: async () => { throw new AuthenticationError("COMPANY_STATUS_UNAVAILABLE"); } });
    await assert.rejects(resolvePrincipal(new Request("https://example.test")), (error) => error instanceof AuthenticationError && error.code === "AUTHENTICATION_INVALID", "CALLER_GETS_INVALID_CODE");
    registerProductionSessionAdapter({ resolve: async () => { throw new Error("SOMETHING_ELSE"); } });
    await assert.rejects(resolvePrincipal(new Request("https://example.test")), (error) => error instanceof AuthenticationError && error.code === "AUTHENTICATION_INVALID", "OTHER_ADAPTER_ERRORS_UNCHANGED");
    const { readdir, readFile } = await import("node:fs/promises");
    const files = [];
    const walk = async (dir) => { for (const entry of await readdir(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) await walk(full); else files.push(full); } };
    await walk(auditRoot);
    const events = await Promise.all(files.filter((file) => file.endsWith(".json")).map(async (file) => JSON.parse(await readFile(file, "utf8"))));
    const found = events.map((event) => event.payload?.metadata?.failureCategory ?? event.metadata?.failureCategory).filter(Boolean);
    ok(found.includes("COMPANY_SUSPENDED") && found.includes("COMPANY_STATUS_UNAVAILABLE"), "AUDIT_KEEPS_REAL_REASON");
  } finally {
    clearProductionSessionAdapter(); clearAuditRepository();
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
    await rm(auditRoot, { recursive: true, force: true });
  }
}

// ---------- 5. local mode uses the same decision ----------
{
  const original = { ...process.env }; const cwd = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), "company-suspension-local-"));
  process.chdir(root);
  const auditRoot = await mkdtemp(path.join(os.tmpdir(), "company-suspension-local-audit-"));
  registerAuditRepository(new LocalFilesystemAdapter(auditRoot).collection("audit-events"));
  Object.assign(process.env, { APP_RUNTIME_MODE: "local", FOUNDATION_LOCAL_DEV: "true", AUTH_ADAPTER: "local", PERSISTENCE_ADAPTER: "filesystem", FOUNDATION_LOCAL_TENANT_ID: "tenant_acme", FOUNDATION_LOCAL_USER_ID: "user_acme-admin", FOUNDATION_LOCAL_ROLE: "ADMIN" });
  try {
    ok((await resolvePrincipal(new Request("https://example.test"))).tenantId === "tenant_acme", "LOCAL_OPEN_WITHOUT_STATE");
    await new LocalFilesystemAdapter(path.join(root, "var/phase6")).collection("company-status").put({ tenantId: PLATFORM_TENANT_ID, recordId: "tenant_acme", payload: suspendedPayload("tenant_acme"), now: at });
    await assert.rejects(resolvePrincipal(new Request("https://example.test")), (error) => error instanceof AuthenticationError && error.code === "AUTHENTICATION_REQUIRED", "LOCAL_SUSPENDED_REFUSED");
    process.env.FOUNDATION_LOCAL_TENANT_ID = PLATFORM_TENANT_ID;
    ok((await resolvePrincipal(new Request("https://example.test"))).tenantId === PLATFORM_TENANT_ID, "LOCAL_PLATFORM_OPEN");
  } finally {
    clearAuditRepository(); process.chdir(cwd);
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
    await rm(root, { recursive: true, force: true }); await rm(auditRoot, { recursive: true, force: true });
  }
}

// ---------- 6. suspend / reactivate ----------
const tick = () => new Promise((resolve) => setImmediate(resolve));
function memoryRepository() {
  const rows = new Map(); const key = (tenantId, recordId) => `${tenantId}|${recordId}`;
  const repository = {
    rows, failAppend: false,
    async get(tenantId, recordId) { await tick(); return clone(rows.get(key(tenantId, recordId)) ?? null); },
    async list(tenantId) { await tick(); return [...rows.values()].filter((row) => row.tenantId === tenantId).map(clone); },
    async put({ tenantId, recordId, payload, expectedVersion, now = at }) {
      await tick();
      const existing = rows.get(key(tenantId, recordId));
      if ((existing?.version ?? undefined) !== expectedVersion) throw new Error("PERSISTENCE_VERSION_CONFLICT");
      const row = { schemaVersion: 1, tenantId, recordId, payload: clone(payload), version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? now, updatedAt: now };
      rows.set(key(tenantId, recordId), row); return clone(row);
    },
    async append(input) { await tick(); if (repository.failAppend) throw new Error("HISTORY_DOWN"); if (rows.has(key(input.tenantId, input.recordId))) throw new Error("PERSISTENCE_APPEND_ONLY_CONFLICT"); return repository.put({ ...input, expectedVersion: undefined }); },
  };
  return repository;
}
function suspensionStores() {
  const companies = memoryRepository(); const statuses = memoryRepository(); const statusHistory = memoryRepository();
  const audits = []; const revoked = [];
  const stores = { companies, statuses, statusHistory, failAudit: false, audit: async (event) => { if (stores.failAudit) throw new Error("AUDIT_DOWN"); audits.push(event); }, revokeSessions: async (tenantId, when) => { revoked.push({ tenantId, when }); } };
  return { stores, audits, revoked };
}
const owner = { userId: "user_owner", tenantId: PLATFORM_TENANT_ID, role: "ADMIN" };
{
  const { stores, audits, revoked } = suspensionStores();
  await stores.companies.put({ tenantId: PLATFORM_TENANT_ID, recordId: "tenant_acme", payload: { tenantId: "tenant_acme", name: "Acme Energia S.r.l.", createdBy: "user_owner", createdAt: at } });
  const suspend = { tenantId: "tenant_acme", action: "SUSPEND", reason: "Contratto non rinnovato", confirmName: "Acme Energia S.r.l.", expectedVersion: null };

  await rejects(changeCompanyStatus(stores, { userId: "user_acme-admin", tenantId: "tenant_acme", role: "ADMIN" }, suspend, at), "ACCESS_DENIED", "COMPANY_ADMIN_CANNOT_SUSPEND");
  await rejects(changeCompanyStatus(stores, { ...owner, role: "ANALYST" }, suspend, at), "ACCESS_DENIED", "NON_ADMIN_OF_PLATFORM_CANNOT_SUSPEND");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, tenantId: PLATFORM_TENANT_ID }, at), "ACCESS_COMPANY_REQUIRED", "PLATFORM_TENANT_CANNOT_BE_SUSPENDED");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, tenantId: "tenant_ghost" }, at), "ACCESS_COMPANY_NOT_FOUND", "UNKNOWN_COMPANY_REFUSED");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, confirmName: "Acme" }, at), "COMPANY_CONFIRMATION_MISMATCH", "CONFIRMATION_NAME_REQUIRED");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, reason: "no" }, at), "COMPANY_STATUS_REASON_REQUIRED", "REASON_REQUIRED");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, action: "DELETE" }, at), "COMPANY_STATUS_ACTION_INVALID", "ONLY_SUSPEND_OR_REACTIVATE");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, action: "REACTIVATE" }, at), "COMPANY_NOT_SUSPENDED", "ACTIVE_COMPANY_NOT_REACTIVATED");
  stores.failAudit = true;
  await rejects(changeCompanyStatus(stores, owner, suspend, at), "AUDIT_DOWN", "NO_AUDIT_NO_CHANGE");
  stores.failAudit = false;
  ok(stores.statuses.rows.size === 0 && stores.statusHistory.rows.size === 0 && audits.length === 0 && revoked.length === 0, "REFUSALS_WRITE_NOTHING");

  // Two owners suspending at the same time: only one change is written.
  const both = await Promise.allSettled([changeCompanyStatus(stores, owner, suspend, at), changeCompanyStatus(stores, owner, suspend, at)]);
  ok(both.filter((item) => item.status === "fulfilled").length === 1 && both.some((item) => item.status === "rejected" && item.reason.message === "PERSISTENCE_VERSION_CONFLICT"), "CONCURRENT_SUSPENSIONS_ONE_WINS");
  const done = both.find((item) => item.status === "fulfilled").value;
  ok(done.status.status === "SUSPENDED" && done.version === 1 && done.sessionsRevoked === true && revoked.length === 1 && revoked[0].tenantId === "tenant_acme", "SUSPENDED_AND_SESSIONS_REVOKED");
  ok(audits.some((event) => event.action === "COMPANY_SUSPENDED" && event.tenantId === "tenant_acme" && event.reason === "Contratto non rinnovato"), "SUSPENSION_AUDITED");
  ok(companyAccessDecision("tenant_acme", await stores.statuses.get(PLATFORM_TENANT_ID, "tenant_acme")) === "SUSPENDED", "WRITTEN_STATE_CLOSES_ACCESS");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, expectedVersion: 1 }, at), "COMPANY_ALREADY_SUSPENDED", "DOUBLE_SUSPENSION_REFUSED");
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, action: "REACTIVATE", expectedVersion: null }, at), "PERSISTENCE_VERSION_CONFLICT", "STALE_VIEW_REFUSED");

  // History failure: the state goes back.
  stores.statusHistory.failAppend = true;
  await rejects(changeCompanyStatus(stores, owner, { ...suspend, action: "REACTIVATE", reason: "Pagamento ricevuto", expectedVersion: 1 }, at), "HISTORY_DOWN", "NO_HISTORY_NO_CHANGE");
  stores.statusHistory.failAppend = false;
  const afterFailure = await stores.statuses.get(PLATFORM_TENANT_ID, "tenant_acme");
  ok(afterFailure.payload.status === "SUSPENDED" && afterFailure.version === 3, "STATE_RESTORED_AFTER_HISTORY_FAILURE");

  const reactivated = await changeCompanyStatus(stores, owner, { ...suspend, action: "REACTIVATE", reason: "Pagamento ricevuto", expectedVersion: 3 }, "2026-12-12T19:00:00.000Z");
  ok(reactivated.status.status === "ACTIVE" && reactivated.sessionsRevoked === false && revoked.length === 1, "REACTIVATED_WITHOUT_REVOKING");
  const view = await companyStatusView(stores, owner, "tenant_acme");
  ok(view.status === "ACTIVE" && view.history.length === 2 && view.history[0].action === "REACTIVATE" && view.history[0].changedBy.userId === "user_owner", "HISTORY_KEPT_NEWEST_FIRST");
  ok(view.verification.verified === false && view.verification.problems.some((problem) => problem.startsWith("VERSION_GAP")), "GAP_OF_FAILED_CHANGE_IS_VISIBLE");
  await rejects(companyStatusView(stores, { userId: "user_acme-admin", tenantId: "tenant_acme", role: "ADMIN" }, "tenant_acme"), "ACCESS_DENIED", "ONLY_OWNER_SEES_STATE");
}
{
  // Clean chain verifies; an altered entry is detected.
  const { stores } = suspensionStores();
  await stores.companies.put({ tenantId: PLATFORM_TENANT_ID, recordId: "tenant_acme", payload: { tenantId: "tenant_acme", name: "Acme", createdBy: "user_owner", createdAt: at } });
  await changeCompanyStatus(stores, owner, { tenantId: "tenant_acme", action: "SUSPEND", reason: "Verifica amministrativa", confirmName: "Acme", expectedVersion: null }, at);
  await changeCompanyStatus(stores, owner, { tenantId: "tenant_acme", action: "REACTIVATE", reason: "Verifica conclusa", confirmName: " Acme ", expectedVersion: 1 }, at);
  const view = await companyStatusView(stores, owner, "tenant_acme");
  ok(view.verification.verified === true, "CLEAN_HISTORY_VERIFIED");
  const entries = view.history.map((entry) => ({ ...entry }));
  entries[1] = { ...entries[1], reason: "Motivo cambiato" };
  ok(verifyCompanyStatusHistory(entries, { version: view.version, payload: view.recorded }).problems.some((problem) => problem.startsWith("HASH_MISMATCH")), "ALTERED_ENTRY_DETECTED");
}

console.log("company-suspension-login: PASS");
