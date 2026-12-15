import assert from "node:assert/strict";

import { PLATFORM_TENANT_ID } from "../app/lib/access/types.ts";
import { TEST_AREA_LABEL, TEST_AREA_PDF_NOTICE, TEST_AREA_TENANT_ID, contextTarget, isTestAreaTenant } from "../app/lib/access/test-area.ts";
import { companyTenantId, createCompany, ensureTestArea, listCompanies, teamAuthority, testAreaState } from "../app/lib/access/service.ts";
import { changeCompanyStatus } from "../app/lib/access/company-status.ts";
import { LocalAccessDirectory } from "../app/lib/access/local-directory.ts";
import { authorizePrincipal } from "../app/lib/auth/authorization.ts";
import { SupabaseServerSessionAdapter, createProductionSession } from "../app/lib/production/supabase.ts";
import { switchProductionContext } from "../app/lib/production/context-switch.ts";
import { renderReceiptProposal } from "../app/lib/export/receipt-pdf.ts";
import { refreshTestAreaOfficialSource, testAreaAuditMetadata, testAreaRefreshOutcome } from "../app/lib/access/test-area-refresh.ts";
import { createAuditEvent } from "../app/lib/persistence/audit.ts";
import { readFile } from "node:fs/promises";
import { parseProposalPresentation } from "../app/lib/proposal/presentation.ts";

// Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): the platform owner uses, from the Control Room, the same Simulatore EE
// of the client companies in a dedicated tenant of kind PROVA, isolated on the server from every commercial company; same
// account, no new credentials; permanent «AREA DI PROVA» notice on screens and PDFs, commercial PDFs unchanged; the
// Area di Prova never writes client data and never starts an official-data acquisition.

const at = "2026-12-14T10:00:00.000Z";
const clone = (value) => structuredClone(value);
const ok = (condition, message) => assert.equal(condition, true, message);
const rejects = async (promise, code, message) => { await assert.rejects(promise, (error) => { assert.equal(error.message, code, message); return true; }, message); };

function memoryRepository() {
  const rows = new Map(); const key = (tenantId, recordId) => `${tenantId}|${recordId}`;
  const repository = {
    rows,
    async get(tenantId, recordId) { return clone(rows.get(key(tenantId, recordId)) ?? null); },
    async list(tenantId) { return [...rows.values()].filter((row) => row.tenantId === tenantId).map(clone); },
    async put({ tenantId, recordId, payload, expectedVersion, now = at }) {
      const existing = rows.get(key(tenantId, recordId));
      if ((existing?.version ?? undefined) !== expectedVersion) throw new Error("PERSISTENCE_VERSION_CONFLICT");
      const row = { schemaVersion: 1, tenantId, recordId, payload: clone(payload), version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? now, updatedAt: now };
      rows.set(key(tenantId, recordId), row); return clone(row);
    },
    async append(input) { return repository.put(input); },
  };
  return repository;
}
const principal = (userId, tenantId, role, source = "VERIFIED_SESSION") => ({ userId, tenantId, role, sessionId: `session_${userId.slice(5)}`, issuedAt: at, expiresAt: "2026-12-14T18:00:00.000Z", source });

// ---------- 1. reserved tenant, constants ----------
ok(TEST_AREA_TENANT_ID === "tenant_area-prova" && isTestAreaTenant(TEST_AREA_TENANT_ID) && !isTestAreaTenant("tenant_energia-priva"), "FIXED_RESERVED_TENANT");
assert.throws(() => companyTenantId("Area Prova"), /ACCESS_COMPANY_NAME_INVALID/, "NO_COMPANY_CAN_TAKE_THE_TEST_TENANT");
assert.throws(() => companyTenantId("AREA-PROVA"), /ACCESS_COMPANY_NAME_INVALID/, "NO_COMPANY_CAN_TAKE_THE_TEST_TENANT_ANY_CASE");
ok(companyTenantId("Area Prova Energia") === "tenant_area-prova-energia", "SIMILAR_NAMES_STILL_ALLOWED");
ok(contextTarget("AREA_DI_PROVA") === "AREA_DI_PROVA" && contextTarget("CONTROL_ROOM") === "CONTROL_ROOM", "TWO_FIXED_TARGETS");
ok(contextTarget("tenant_energia-priva") === null && contextTarget(TEST_AREA_TENANT_ID) === null && contextTarget(undefined) === null, "BROWSER_CANNOT_NAME_A_TENANT");

// ---------- 2. provisioning (owner only, idempotent, writes only the test tenant + its company record) ----------
const logins = memoryRepository();
const directory = new LocalAccessDirectory(logins);
const stores = { companies: memoryRepository(), accounts: memoryRepository(), memberships: memoryRepository(), orgChain: memoryRepository(), directory, companyProfiles: memoryRepository() };
const ownerLogin = await directory.createLogin({ email: "owner@example.test", password: "Proprietario2026", displayName: "Owner" });
await directory.linkUser({ userId: "user_owner", authUserId: ownerLogin.authUserId, displayName: "Owner" });
await directory.setMembership({ userId: "user_owner", tenantId: PLATFORM_TENANT_ID, role: "ADMIN", status: "ACTIVE" });
const owner = principal("user_owner", PLATFORM_TENANT_ID, "ADMIN");
const acme = await createCompany(stores, owner, { name: "Acme Energia", admin: { displayName: "Anna", email: "anna@acme.test", password: "Provvisoria2026" } }, at);
const acmeAdmin = principal(acme.admin.userId, acme.company.tenantId, "ADMIN");
const snapshot = (repo) => JSON.stringify([...repo.rows.entries()].filter(([key]) => !key.startsWith(`${TEST_AREA_TENANT_ID}|`) && key !== `${PLATFORM_TENANT_ID}|${TEST_AREA_TENANT_ID}`));
const before = Object.fromEntries(["companies", "accounts", "memberships", "orgChain", "companyProfiles"].map((name) => [name, snapshot(stores[name])]));
const loginsBefore = JSON.stringify((await logins.list(PLATFORM_TENANT_ID)).map((row) => ({ ...row.payload, memberships: row.payload.memberships.filter((item) => item.tenantId !== TEST_AREA_TENANT_ID) })));

await rejects(ensureTestArea(stores, acmeAdmin, at), "ACCESS_DENIED", "COMPANY_ADMIN_CANNOT_PROVISION");
await rejects(ensureTestArea(stores, principal("user_owner", PLATFORM_TENANT_ID, "ANALYST"), at), "ACCESS_DENIED", "PLATFORM_NON_ADMIN_CANNOT_PROVISION");
await rejects(testAreaState(stores, acmeAdmin), "ACCESS_DENIED", "COMPANY_ADMIN_CANNOT_SEE_TEST_AREA_STATE");
const empty = await testAreaState(stores, owner);
ok(empty.ready === false && ["COMPANY", "ACCOUNT", "MEMBERSHIP", "CHAIN_ROOT"].every((item) => empty.missing.includes(item)), "NOT_READY_BEFORE_PROVISIONING");

const first = await ensureTestArea(stores, owner, at);
ok(first.tenantId === TEST_AREA_TENANT_ID && ["COMPANY", "MEMBERSHIP", "ACCOUNT", "CHAIN_ROOT", "PROFILE"].every((item) => first.created.includes(item)), "PROVISIONING_CREATES_EVERYTHING");
const company = await stores.companies.get(PLATFORM_TENANT_ID, TEST_AREA_TENANT_ID);
ok(company.payload.kind === "PROVA" && company.payload.tenantId === TEST_AREA_TENANT_ID, "COMPANY_OF_KIND_PROVA");
const ownerRow = (await logins.list(PLATFORM_TENANT_ID)).find((row) => row.payload.userId === "user_owner");
ok(ownerRow.payload.memberships.some((item) => item.tenantId === TEST_AREA_TENANT_ID && item.role === "ADMIN" && item.status === "ACTIVE"), "SAME_OWNER_USER_GETS_TEST_MEMBERSHIP");
ok(ownerRow.payload.memberships.some((item) => item.tenantId === PLATFORM_TENANT_ID && item.role === "ADMIN" && item.status === "ACTIVE"), "OWNER_KEEPS_CONTROL_ROOM");
ok(ownerRow.payload.email === "owner@example.test", "SAME_CREDENTIALS");
ok((await stores.companyProfiles.get(TEST_AREA_TENANT_ID, "profile")).payload.name.startsWith(TEST_AREA_LABEL), "PROFILE_NAMED_AREA_DI_PROVA");
ok((await testAreaState(stores, owner)).ready === true, "READY_AFTER_PROVISIONING");

const second = await ensureTestArea(stores, owner, at);
ok(second.created.length === 0, "PROVISIONING_IS_IDEMPOTENT");
for (const name of Object.keys(before)) ok(snapshot(stores[name]) === before[name], `NO_OTHER_TENANT_TOUCHED_${name}`);
ok(JSON.stringify((await logins.list(PLATFORM_TENANT_ID)).map((row) => ({ ...row.payload, memberships: row.payload.memberships.filter((item) => item.tenantId !== TEST_AREA_TENANT_ID) }))) === loginsBefore, "NO_OTHER_LOGIN_OR_MEMBERSHIP_TOUCHED");
const listed = await listCompanies(stores, owner);
ok(listed.length === 1 && listed[0].tenantId === acme.company.tenantId, "TEST_AREA_NOT_LISTED_AMONG_CLIENT_COMPANIES");

{
  const conflict = { ...stores, companies: memoryRepository() };
  await conflict.companies.put({ tenantId: PLATFORM_TENANT_ID, recordId: TEST_AREA_TENANT_ID, payload: { tenantId: TEST_AREA_TENANT_ID, name: "Altro", createdBy: "x", createdAt: at } });
  await rejects(ensureTestArea(conflict, owner, at), "TEST_AREA_TENANT_CONFLICT", "NON_PROVA_RECORD_IS_NEVER_TAKEN_OVER");
  ok((await testAreaState(conflict, owner)).missing.includes("COMPANY_KIND"), "STATE_REPORTS_WRONG_KIND");
}

// The Area di Prova can never be suspended (nor confused with a client company).
{
  const suspensionStores = { companies: stores.companies, statuses: memoryRepository(), statusHistory: memoryRepository(), audit: async () => {}, revokeSessions: async () => {} };
  await rejects(changeCompanyStatus(suspensionStores, owner, { tenantId: TEST_AREA_TENANT_ID, action: "SUSPEND", reason: "Prova di sospensione", confirmName: "Area di Prova", expectedVersion: null }, at), "ACCESS_COMPANY_REQUIRED", "TEST_AREA_NEVER_SUSPENDED");
}

// ---------- 3. server-side isolation of the test principal ----------
const tester = principal("user_owner", TEST_AREA_TENANT_ID, "ADMIN");
ok(authorizePrincipal(tester, "READ", acme.company.tenantId).reason === "TENANT_MISMATCH", "TEST_PRINCIPAL_CANNOT_READ_ANOTHER_TENANT");
ok(authorizePrincipal(tester, "WRITE", "tenant_energia-priva").reason === "TENANT_MISMATCH", "TEST_PRINCIPAL_CANNOT_WRITE_ANOTHER_TENANT");
ok(authorizePrincipal(acmeAdmin, "READ", TEST_AREA_TENANT_ID).reason === "TENANT_MISMATCH", "CLIENT_COMPANY_CANNOT_READ_TEST_AREA");
ok(authorizePrincipal(tester, "WRITE", TEST_AREA_TENANT_ID).allowed === true, "TEST_ADMIN_WORKS_IN_ITS_TENANT");
await rejects(teamAuthority(stores, tester, acme.company.tenantId), "ACCESS_DENIED", "TEST_ADMIN_CANNOT_MANAGE_ANOTHER_COMPANY");
await rejects(listCompanies(stores, tester), "ACCESS_DENIED", "TEST_SESSION_IS_NOT_PLATFORM_OWNER");
await rejects(ensureTestArea(stores, tester, at), "ACCESS_DENIED", "TEST_SESSION_CANNOT_PROVISION");
const authority = await teamAuthority(stores, tester);
ok(authority.tenantId === TEST_AREA_TENANT_ID, "TEST_ADMIN_MANAGES_ONLY_ITS_OWN_TENANT");

// ---------- 4. context switch (production sessions) ----------
class Query {
  constructor(client, table) { this.client = client; this.table = table; this.filters = []; this.nulls = []; this.single = false; this.mode = "select"; this.values = null; }
  select() { return this; }
  eq(column, value) { this.filters.push([column, value]); return this; }
  is(column, value) { this.nulls.push([column, value]); return this; }
  order() { return this; }
  maybeSingle() { this.single = true; return this; }
  insert(values) { this.mode = "insert"; this.values = values; return this; }
  update(values) { this.mode = "update"; this.values = values; return this; }
  then(resolve, reject) { try { resolve(this.execute()); } catch (error) { reject?.(error); } }
  execute() {
    const rows = this.client.tables[this.table] ?? (this.client.tables[this.table] = []);
    if (this.mode === "insert") { rows.push(clone(this.values)); return { data: null, error: null }; }
    const selected = rows.filter((row) => this.filters.every(([column, value]) => row[column] === value) && this.nulls.every(([column, value]) => (row[column] ?? null) === value));
    if (this.mode === "update") { selected.forEach((row) => Object.assign(row, clone(this.values))); return { data: null, error: null }; }
    return { data: this.single ? (selected[0] ? clone(selected[0]) : null) : selected.map(clone), error: null };
  }
}
class FakeClient { constructor() { this.tables = { runtime_users: [], runtime_identities: [], runtime_memberships: [], runtime_sessions: [], runtime_records: [] }; } from(table) { return new Query(this, table); } }
const cookie = "__Host-simulatore_session";
const companyRow = (payload) => ({ collection: "companies", tenant_id: PLATFORM_TENANT_ID, record_id: TEST_AREA_TENANT_ID, schema_version: 1, version: 1, created_at: at, updated_at: at, payload, idempotency_key: null });
function user(client, userId, memberships) {
  client.tables.runtime_users.push({ user_id: userId, display_name: userId, active: true });
  client.tables.runtime_memberships.push(...memberships.map(([tenant_id, role]) => ({ user_id: userId, tenant_id, role, status: "ACTIVE" })));
}
async function sessionFor(client, userId, tenantId, role) {
  const created = await createProductionSession(client, { userId, tenantId, role }, cookie, 28_800);
  return { ...principal(userId, tenantId, role), sessionId: created.sessionId, token: created.token };
}
const request = (token) => new Request("https://example.test", { headers: { cookie: `${cookie}=${token}` } });
const switchTo = (client, who, target) => switchProductionContext(client, { principal: who, target, cookieName: cookie, maxAgeSeconds: 28_800 });
{
  const client = new FakeClient();
  user(client, "user_owner", [[PLATFORM_TENANT_ID, "ADMIN"], [TEST_AREA_TENANT_ID, "ADMIN"]]);
  user(client, "user_acme-admin", [["tenant_acme", "ADMIN"]]);
  user(client, "user_platform-analyst", [[PLATFORM_TENANT_ID, "ANALYST"], [TEST_AREA_TENANT_ID, "ANALYST"]]);
  user(client, "user_tester", [[TEST_AREA_TENANT_ID, "ADMIN"]]);
  user(client, "user_no-test", [[PLATFORM_TENANT_ID, "ADMIN"]]);
  const adapter = new SupabaseServerSessionAdapter(client, cookie);
  const ownerSession = await sessionFor(client, "user_owner", PLATFORM_TENANT_ID, "ADMIN");

  await rejects(switchTo(client, ownerSession, "AREA_DI_PROVA"), "TEST_AREA_NOT_READY", "NO_SWITCH_BEFORE_PROVISIONING");
  client.tables.runtime_records.push(companyRow({ tenantId: TEST_AREA_TENANT_ID, name: "Area di Prova", createdBy: "x", createdAt: at }));
  await rejects(switchTo(client, ownerSession, "AREA_DI_PROVA"), "TEST_AREA_NOT_READY", "NO_SWITCH_TO_A_RECORD_NOT_OF_KIND_PROVA");
  client.tables.runtime_records[0].payload.kind = "PROVA";
  ok(client.tables.runtime_sessions.length === 1, "REFUSED_SWITCHES_CREATE_NO_SESSION");

  const entered = await switchTo(client, ownerSession, "AREA_DI_PROVA");
  ok(entered.tenantId === TEST_AREA_TENANT_ID && entered.role === "ADMIN", "OWNER_ENTERS_TEST_AREA_WITHOUT_NEW_CREDENTIALS");
  const resolved = await adapter.resolve(request(entered.token));
  ok(resolved.tenantId === TEST_AREA_TENANT_ID && resolved.userId === "user_owner" && resolved.role === "ADMIN", "NEW_SESSION_RESOLVES_TO_TEST_TENANT");
  ok(client.tables.runtime_sessions.find((row) => row.session_id === ownerSession.sessionId).revoked_at !== null, "PREVIOUS_CONTROL_ROOM_SESSION_REVOKED");
  const old = await adapter.resolve(request(ownerSession.token)).then((value) => value, (error) => error);
  ok(!old || old instanceof Error, "OLD_CONTROL_ROOM_TOKEN_NO_LONGER_VALID");

  const inside = { ...principal("user_owner", TEST_AREA_TENANT_ID, "ADMIN"), sessionId: entered.sessionId };
  await rejects(switchTo(client, inside, "AREA_DI_PROVA"), "CONTEXT_SWITCH_DENIED", "NO_TEST_TO_TEST_SWITCH");
  const back = await switchTo(client, inside, "CONTROL_ROOM");
  ok(back.tenantId === PLATFORM_TENANT_ID && (await adapter.resolve(request(back.token))).tenantId === PLATFORM_TENANT_ID, "OWNER_RETURNS_TO_CONTROL_ROOM");
  ok(client.tables.runtime_sessions.find((row) => row.session_id === entered.sessionId).revoked_at !== null, "TEST_SESSION_REVOKED_ON_RETURN");

  const acmeSession = await sessionFor(client, "user_acme-admin", "tenant_acme", "ADMIN");
  await rejects(switchTo(client, acmeSession, "AREA_DI_PROVA"), "CONTEXT_SWITCH_DENIED", "COMPANY_ADMIN_CANNOT_ENTER_TEST_AREA");
  await rejects(switchTo(client, acmeSession, "CONTROL_ROOM"), "CONTEXT_SWITCH_DENIED", "COMPANY_ADMIN_CANNOT_REACH_CONTROL_ROOM");
  const analyst = await sessionFor(client, "user_platform-analyst", PLATFORM_TENANT_ID, "ANALYST");
  await rejects(switchTo(client, analyst, "AREA_DI_PROVA"), "CONTEXT_SWITCH_DENIED", "PLATFORM_NON_ADMIN_CANNOT_ENTER");
  const noTest = await sessionFor(client, "user_no-test", PLATFORM_TENANT_ID, "ADMIN");
  await rejects(switchTo(client, noTest, "AREA_DI_PROVA"), "CONTEXT_SWITCH_DENIED", "NO_TEST_MEMBERSHIP_NO_ENTRY");
  const testerSession = await sessionFor(client, "user_tester", TEST_AREA_TENANT_ID, "ADMIN");
  await rejects(switchTo(client, testerSession, "CONTROL_ROOM"), "CONTEXT_SWITCH_DENIED", "FUTURE_AUTHORISED_TESTER_NEVER_GAINS_CONTROL_ROOM");
  await rejects(switchTo(client, { ...ownerSession, source: "LOCAL_SYNTHETIC" }, "AREA_DI_PROVA"), "CONTEXT_SWITCH_SESSION_REQUIRED", "ONLY_VERIFIED_SESSIONS_SWITCH");
  await rejects(switchTo(client, back.sessionId ? { ...principal("user_owner", PLATFORM_TENANT_ID, "ADMIN"), sessionId: back.sessionId } : null, "tenant_acme"), "CONTEXT_SWITCH_DENIED", "UNKNOWN_TARGET_REFUSED");
  ok(client.tables.runtime_sessions.every((row) => row.tenant_id !== "tenant_acme" || row.user_id === "user_acme-admin"), "NO_SESSION_EVER_CREATED_IN_A_CLIENT_TENANT");
  ok(client.tables.runtime_memberships.length === 7 && client.tables.runtime_records.length === 1, "SWITCHING_WRITES_NO_MEMBERSHIP_OR_RECORD");
}

// ---------- 5. PDF notice only in the Area di Prova ----------
{
  const proposal = { generatedAt: "2026-12-14T00:00:00.000Z", customer: { displayName: "Cliente di prova" }, selectedOffer: { supplier: "Venditore", offerCode: "T" } };
  const presentation = parseProposalPresentation(JSON.parse(JSON.stringify({
    customerName: "Cliente di prova", supplyLabel: "", billSupplier: "Fornitore", billOfferName: "", offerSupplier: "Venditore", offerName: "Offerta", offerCode: "T",
    periodLabel: "01/10/2026 - 31/10/2026", consumptionLabel: "", taxesIncluded: false, sameOffer: false, currentTotal: 70, offerTotal: 66, savings: 4, savingsPercent: 5.71,
    annualSaving: 48, annualCurrent: 840, annualBasisLabel: "", validUntil: null, rows: [], comparison: [], excluded: [], scontrino: [], billScontrino: [], costs: null,
  })));
  let commercial, defaulted, test;
  try {
    commercial = Buffer.from(renderReceiptProposal(proposal, presentation, null)).toString("latin1");
    defaulted = Buffer.from(renderReceiptProposal(proposal, presentation, null, [], {})).toString("latin1");
    test = Buffer.from(renderReceiptProposal(proposal, presentation, null, [], { testAreaNotice: TEST_AREA_PDF_NOTICE })).toString("latin1");
  } catch (error) { throw new Error(`PDF_RENDER_FAILED ${error.message}`); }
  const strip = (pdf) => pdf.replace(/\/CreationDate \([^)]*\)/g, "").replace(/\/ID \[[^\]]*\]/g, "");
  ok(strip(commercial) === strip(defaulted), "COMMERCIAL_PDF_UNCHANGED");
  ok(!commercial.includes("AREA DI PROVA"), "COMMERCIAL_PDF_WITHOUT_NOTICE");
  ok(test.includes("AREA DI PROVA") && test.includes("documento di collaudo"), "TEST_PDF_CARRIES_NOTICE");
}

// ---------- 6. «Aggiorna dati ufficiali dell'Area di Prova» (Tony 14/12/2026) ----------
{
  const companies = memoryRepository();
  const calls = []; const audits = [];
  const deps = (overrides = {}) => ({ companies, run: async (source, tenantId) => { calls.push({ source, tenantId }); return { status: source === "psv" ? "PARTIAL_FAILURE" : source === "terna" ? "FAILED" : "SUCCESS", errors: source === "terna" ? ["fetch failed"] : [] }; }, audit: async (event) => { audits.push(event); }, ...overrides });
  const platformOwner = principal("user_owner", PLATFORM_TENANT_ID, "ADMIN");
  await rejects(refreshTestAreaOfficialSource(deps(), platformOwner, { source: "pun" }), "TEST_AREA_NOT_READY", "REFRESH_REFUSED_BEFORE_ACTIVATION");
  await companies.put({ tenantId: PLATFORM_TENANT_ID, recordId: TEST_AREA_TENANT_ID, payload: { tenantId: TEST_AREA_TENANT_ID, name: "Area di Prova", createdBy: "x", createdAt: at } });
  await rejects(refreshTestAreaOfficialSource(deps(), platformOwner, { source: "pun" }), "TEST_AREA_NOT_READY", "REFRESH_REFUSED_ON_A_RECORD_NOT_OF_KIND_PROVA");
  await companies.put({ tenantId: PLATFORM_TENANT_ID, recordId: TEST_AREA_TENANT_ID, payload: { tenantId: TEST_AREA_TENANT_ID, name: "Area di Prova", kind: "PROVA", createdBy: "x", createdAt: at }, expectedVersion: 1 });
  for (const who of [principal("user_acme-admin", "tenant_acme", "ADMIN"), principal("user_owner", TEST_AREA_TENANT_ID, "ADMIN"), principal("user_owner", PLATFORM_TENANT_ID, "ANALYST"), principal("user_owner", PLATFORM_TENANT_ID, "VIEWER")]) {
    await rejects(refreshTestAreaOfficialSource(deps(), who, { source: "pun" }), "ACCESS_DENIED", `REFRESH_ONLY_FOR_PLATFORM_OWNER_${who.tenantId}_${who.role}`);
  }
  for (const body of [{ source: "pun", tenantId: "tenant_energia-priva" }, { source: "pun", tenantId: TEST_AREA_TENANT_ID }, { tenantId: "tenant_acme" }, { source: "all" }, { source: "PUN" }, null, [], "pun", {}]) {
    await rejects(refreshTestAreaOfficialSource(deps(), platformOwner, body), "TEST_AREA_REFRESH_REQUEST_INVALID", `REFRESH_BODY_REFUSED_${JSON.stringify(body)}`);
  }
  ok(calls.length === 0 && audits.length === 0, "REFUSED_REQUESTS_RUN_NOTHING_AND_WRITE_NOTHING");
  const results = [];
  for (const source of ["pun", "psv", "arera", "terna", "capacity", "dispatching"]) results.push(await refreshTestAreaOfficialSource(deps(), platformOwner, { source }));
  ok(calls.length === 6 && calls.every((call) => call.tenantId === TEST_AREA_TENANT_ID), "EVERY_SOURCE_RUNS_ONLY_FOR_THE_TEST_TENANT");
  ok(results.every((result) => result.tenantId === TEST_AREA_TENANT_ID), "RESULT_NAMES_THE_TEST_TENANT");
  ok(results.find((r) => r.source === "pun").outcome === "RIUSCITA" && results.find((r) => r.source === "psv").outcome === "PARZIALE" && results.find((r) => r.source === "terna").outcome === "FALLITA", "REAL_OUTCOME_PER_SOURCE");
  ok(results.find((r) => r.source === "terna").errors[0] === "fetch failed", "ERRORS_REPORTED_AS_RETURNED");
  ok(testAreaRefreshOutcome("ALREADY_RUNNING") === "FALLITA" && testAreaRefreshOutcome("anything") === "FALLITA", "UNKNOWN_STATUS_NEVER_SHOWN_AS_SUCCESS");
  ok(audits.length === 12 && audits.filter((a) => a.action === "TEST_AREA_OFFICIAL_REFRESH_STARTED").length === 6 && audits.filter((a) => a.action === "TEST_AREA_OFFICIAL_REFRESH_COMPLETED" && a.outcome).length === 6 && audits.every((a) => a.tenantId === TEST_AREA_TENANT_ID), "AUDIT_BEFORE_AND_AFTER_EVERY_SOURCE");
  const before = calls.length;
  await rejects(refreshTestAreaOfficialSource(deps({ audit: async () => { throw new Error("AUDIT_DOWN"); } }), platformOwner, { source: "pun" }), "AUDIT_DOWN", "NO_AUDIT_NO_REFRESH");
  ok(calls.length === before, "NOTHING_RUN_WITHOUT_AUDIT");

  // Diagnosis 15/12/2026 (AUDIT_REDACTION_REQUIRED in the Area di Prova): the events go through the real runtime audit. The old
  // metadata (key `errorCount`, also null on STARTED) is refused by the audit, which stays as strict as before; the new one passes.
  const auditOf = (metadata) => createAuditEvent({ tenantId: PLATFORM_TENANT_ID, principal: platformOwner, action: "TEST_AREA_OFFICIAL_REFRESH_STARTED", resourceType: "OFFICIAL_DATA", resourceId: TEST_AREA_TENANT_ID, outcome: "ALLOWED", correlationId: "foundation-test_area_official_refresh_started", metadata });
  assert.throws(() => auditOf({ source: "pun", tenantId: TEST_AREA_TENANT_ID, outcome: null, status: null, errorCount: null }), /AUDIT_REDACTION_REQUIRED/, "OLD_METADATA_REPRODUCES_AUDIT_REDACTION_REQUIRED");
  for (const event of audits) {
    const recorded = auditOf(testAreaAuditMetadata(event));
    ok(recorded.metadata.source === event.source && recorded.metadata.tenantId === TEST_AREA_TENANT_ID && !("errorCount" in recorded.metadata), `AUDIT_ACCEPTS_${event.action}_${event.source}`);
    if (event.action.endsWith("COMPLETED")) ok(recorded.metadata.failureCount === event.errorCount && recorded.metadata.outcome === event.outcome, `AUDIT_KEEPS_OUTCOME_AND_FAILURES_${event.source}`);
  }
  assert.throws(() => auditOf({ errorCount: 1 }), /AUDIT_REDACTION_REQUIRED/, "AUDIT_NOT_WEAKENED");
  ok(/metadata: testAreaAuditMetadata\(event\)/.test(await readFile("app/api/access/test-area/official-refresh/route.ts", "utf8")), "ROUTE_USES_THE_AUDITED_METADATA");

  // Same ordinary procedure as the Control Room refresh, and the screen never sends a tenant.
  const route = await readFile("app/api/system/official-refresh/route.ts", "utf8");
  ok(/runOfficialRefreshSource\(source, tenantId, repositories\)/.test(route), "CONTROL_ROOM_REFRESH_USES_THE_SAME_PROCEDURE");
  const testRoute = await readFile("app/api/access/test-area/official-refresh/route.ts", "utf8");
  ok(/runOfficialRefreshSource\(source, tenantId, repositories\)/.test(testRoute) && !/officialDataTenants|tenantId: body|body\.tenantId/.test(testRoute), "TEST_AREA_ROUTE_NEVER_READS_A_TENANT_FROM_THE_REQUEST");
  const panel = await readFile("app/components/TestAreaPanel.tsx", "utf8");
  ok(/JSON\.stringify\(\{ source: item\.id \}\)/.test(panel) && !/tenantId: /.test(panel.slice(panel.indexOf("function TestAreaOfficialRefresh"))), "SCREEN_SENDS_ONLY_THE_SOURCE");
  ok(/"Aggiorna dati ufficiali dell'Area di Prova"/.test(panel) && /Confermo, aggiorna/.test(panel), "BUTTON_WITH_CONFIRMATION");
}

console.log("test-area smoke: PASS");
