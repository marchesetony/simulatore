import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { changeAccountLevel, createAccount, createCompany, listTeam, setAccountStatus } from "../app/lib/access/service.ts";
import { LocalAccessDirectory } from "../app/lib/access/local-directory.ts";
import { PLATFORM_TENANT_ID } from "../app/lib/access/types.ts";
import { companyContract, readSubscription, reserveSeat, SEAT_RESERVATION_TTL_MS, updateCompanySubscription, verifySubscriptionHistory } from "../app/lib/access/company-contract.ts";
import { companyManagementSummary } from "../app/lib/access/company-subscription.ts";

// Tony (8/12/2026, "GESTIONE ABBONAMENTI NELLA CONTROL ROOM"): the platform owner records the contract of each company (payment
// state, dates, maximum agents and sub-agents, notes); limits enforced on the server at creation, reactivation and level change,
// also with concurrent requests; owner only; verifiable history; nothing invented, nothing paid, suspended or renewed automatically.

const at = "2026-12-08T10:00:00.000Z";
const tick = () => new Promise((resolve) => setImmediate(resolve));
/** In-memory store with the optimistic-version contract of the real adapters; every call yields so requests interleave. */
function memoryRepository() {
  const rows = new Map();
  const key = (tenantId, recordId) => `${tenantId}|${recordId}`;
  return {
    rows,
    async get(tenantId, recordId) { await tick(); return structuredClone(rows.get(key(tenantId, recordId)) ?? null); },
    async list(tenantId) { await tick(); return [...rows.values()].filter((row) => row.tenantId === tenantId).map((row) => structuredClone(row)); },
    async put({ tenantId, recordId, payload, expectedVersion, now = at }) {
      await tick();
      const existing = rows.get(key(tenantId, recordId));
      if ((existing?.version ?? undefined) !== expectedVersion) throw new Error("PERSISTENCE_VERSION_CONFLICT");
      const row = { schemaVersion: 1, tenantId, recordId, payload: structuredClone(payload), version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? now, updatedAt: now };
      rows.set(key(tenantId, recordId), row); return structuredClone(row);
    },
    async append(input) { await tick(); if (rows.has(key(input.tenantId, input.recordId))) throw new Error("PERSISTENCE_APPEND_ONLY_CONFLICT"); return this.put({ ...input, expectedVersion: undefined }); },
    async delete({ tenantId, recordId, expectedVersion }) {
      await tick();
      const existing = rows.get(key(tenantId, recordId));
      if (!existing || existing.version !== expectedVersion) throw new Error("PERSISTENCE_VERSION_CONFLICT");
      rows.delete(key(tenantId, recordId));
    },
  };
}
function principal(userId, tenantId, role) { return { userId, tenantId, role, sessionId: `session_${userId.slice(5)}`, issuedAt: at, expiresAt: "2026-12-08T18:00:00.000Z", source: "VERIFIED_SESSION" }; }
const logins = memoryRepository();
const stores = { companies: memoryRepository(), accounts: memoryRepository(), memberships: memoryRepository(), orgChain: memoryRepository(), directory: new LocalAccessDirectory(logins), subscriptions: memoryRepository(), subscriptionHistory: memoryRepository(), seatLedger: memoryRepository() };
const owner = principal("user_tony", PLATFORM_TENANT_ID, "ADMIN");
const empty = { contractId: null, status: null, feeCents: null, billingPeriod: null, startsOn: null, expiresOn: null, renewsOn: null, maxAgents: null, maxSubAgents: null, notes: null };

const created = await createCompany(stores, owner, { name: "Azienda Prova Contratti", admin: { displayName: "Anna Admin", email: "anna@prova.test", password: "Amministra2026" } }, at);
const tenantId = created.company.tenantId;
const admin = principal(created.admin.userId, tenantId, "ADMIN");
const direttore = await createAccount(stores, admin, { displayName: "Dario Direttore", email: "dario@prova.test", level: "DIRETTORE", password: "Direttore2026" }, at);
const dario = principal(direttore.userId, tenantId, "ANALYST");

// 1. Nothing invented: no contract recorded means none, no limit, "Non disponibile" on screen.
assert.equal(await readSubscription(stores, tenantId), null);
let contract = await companyContract(stores, owner, tenantId);
assert.equal(contract.subscription, null); assert.equal(contract.version, null); assert.deepEqual(contract.history, []); assert.equal(contract.verification.verified, true);
const a1 = await createAccount(stores, admin, { displayName: "Agente Uno", email: "a1@prova.test", level: "AGENTE", parentUserId: direttore.userId, password: "AgenteUno2026" }, at);
const a2 = await createAccount(stores, dario, { displayName: "Agente Due", email: "a2@prova.test", level: "AGENTE", password: "AgenteDue2026" }, at);
const s1 = await createAccount(stores, admin, { displayName: "Sub Uno", email: "s1@prova.test", level: "SUB_AGENTE", parentUserId: a1.userId, password: "SubUno20261" }, at);
assert.equal((await stores.seatLedger.list(tenantId)).length, 0, "without a limit no seat is reserved, nothing is written");
console.log("NOTHING_INVENTED=PASS");

// 2. Only the platform owner reads or changes the contract.
for (const who of [admin, dario, principal("user_altro", PLATFORM_TENANT_ID, "ANALYST")]) {
  await assert.rejects(() => companyContract(stores, who, tenantId), /ACCESS_DENIED/);
  await assert.rejects(() => updateCompanySubscription(stores, who, { tenantId, expectedVersion: null, subscription: { maxAgents: 99 } }, at), /ACCESS_DENIED/);
}
await assert.rejects(() => updateCompanySubscription(stores, owner, { tenantId: "tenant_inesistente", subscription: {} }, at), /ACCESS_COMPANY_NOT_FOUND/);
await assert.rejects(() => updateCompanySubscription(stores, owner, { tenantId: PLATFORM_TENANT_ID, subscription: {} }, at), /ACCESS_COMPANY_REQUIRED/);
assert.equal(stores.subscriptions.rows.size, 0, "refused requests write nothing");
console.log("OWNER_ONLY=PASS");

// 3. Validation: every field optional, nothing guessed, wrong values refused.
const bad = [
  [{ status: "PAGATO_AUTO" }, /ACCESS_CONTRACT_STATUS_INVALID/], [{ startsOn: "2026-02-30" }, /ACCESS_CONTRACT_DATE_INVALID/], [{ expiresOn: "08/12/2026" }, /ACCESS_CONTRACT_DATE_INVALID/],
  [{ startsOn: "2026-12-01", expiresOn: "2026-11-30" }, /ACCESS_CONTRACT_DATES_INCOHERENT/], [{ startsOn: "2026-12-01", renewsOn: "2026-01-01" }, /ACCESS_CONTRACT_DATES_INCOHERENT/],
  [{ maxAgents: -1 }, /ACCESS_CONTRACT_LIMIT_INVALID/], [{ maxAgents: 2.5 }, /ACCESS_CONTRACT_LIMIT_INVALID/], [{ maxSubAgents: "3" }, /ACCESS_CONTRACT_LIMIT_INVALID/],
  [{ notes: "x".repeat(2001) }, /ACCESS_CONTRACT_NOTES_INVALID/], [{ paid: true }, /ACCESS_CONTRACT_INVALID/], [{ operationalStatus: "SUSPENDED" }, /ACCESS_CONTRACT_INVALID/],
];
for (const [subscription, error] of bad) await assert.rejects(() => updateCompanySubscription(stores, owner, { tenantId, expectedVersion: null, subscription }, at), error);
assert.equal(stores.subscriptions.rows.size, 0);
console.log("VALIDATION=PASS");

// 4. The owner records the contract; empty fields stay empty (never "paid" by default); history with operator and values.
let saved = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: null, subscription: { startsOn: "2026-12-01", maxAgents: 3, maxSubAgents: 1, notes: "  Contratto firmato a mano  " } }, at);
assert.equal(saved.version, 1);
assert.deepEqual({ ...saved.subscription }, { ...empty, startsOn: "2026-12-01", maxAgents: 3, maxSubAgents: 1, notes: "Contratto firmato a mano", tenantId, updatedAt: at, updatedBy: owner.userId });
assert.equal(saved.subscription.status, null, "payment state not chosen: not available, never paid");
assert.equal(saved.entry.previous, null); assert.deepEqual(saved.entry.changedFields, ["startsOn", "maxAgents", "maxSubAgents", "notes"]);
assert.deepEqual(saved.entry.changedBy, { userId: owner.userId, tenantId: PLATFORM_TENANT_ID, role: "ADMIN" }); assert.equal(saved.entry.changedAt, at);
await assert.rejects(() => updateCompanySubscription(stores, owner, { tenantId, expectedVersion: null, subscription: { maxAgents: 50 } }, at), /PERSISTENCE_VERSION_CONFLICT/, "a stale screen never overwrites");
const later = "2026-12-08T11:00:00.000Z";
saved = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: 1, subscription: { status: "DA_VERIFICARE", startsOn: "2026-12-01", expiresOn: "2027-11-30", renewsOn: "2027-11-01", maxAgents: 3, maxSubAgents: 1, notes: "Contratto firmato a mano" } }, later);
assert.equal(saved.version, 2); assert.deepEqual(saved.entry.changedFields, ["status", "expiresOn", "renewsOn"]);
assert.equal(saved.entry.previous.status, null); assert.equal(saved.entry.next.status, "DA_VERIFICARE");
const unchanged = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: 2, subscription: { status: "DA_VERIFICARE", startsOn: "2026-12-01", expiresOn: "2027-11-30", renewsOn: "2027-11-01", maxAgents: 3, maxSubAgents: 1, notes: "Contratto firmato a mano" } }, later);
assert.equal(unchanged.entry, null); assert.equal(unchanged.version, 2, "no change, no new version, no history entry");
// Two owners saving at once from the same version: one wins, the other is refused, the history stays a chain.
const racing = await Promise.allSettled([1, 2].map((n) => updateCompanySubscription(stores, owner, { tenantId, expectedVersion: 2, subscription: { status: "DA_VERIFICARE", startsOn: "2026-12-01", expiresOn: "2027-11-30", renewsOn: "2027-11-01", maxAgents: 3, maxSubAgents: 1, notes: `Nota ${n}` } }, later)));
assert.equal(racing.filter((item) => item.status === "fulfilled").length, 1); assert.match(String(racing.find((item) => item.status === "rejected").reason), /PERSISTENCE_VERSION_CONFLICT/);
contract = await companyContract(stores, owner, tenantId);
assert.equal(contract.version, 3); assert.deepEqual(contract.history.map((entry) => entry.subscriptionVersion), [3, 2, 1]);
assert.deepEqual(contract.verification, { verified: true, problems: [] });
console.log("HISTORY=PASS");

// 5. Verifiable: an altered value, a removed entry or a contract changed outside the history is detected.
const entries = [...contract.history].reverse();
const current = { version: contract.version, payload: contract.subscription };
assert.match(verifySubscriptionHistory(entries.map((entry, index) => index === 1 ? { ...entry, next: { ...entry.next, maxAgents: 999 } } : entry), current).problems.join(), /HASH_MISMATCH:v2/);
assert.match(verifySubscriptionHistory([entries[0], entries[2]], current).problems.join(), /VERSION_GAP:v2/);
assert.match(verifySubscriptionHistory(entries, { version: 4, payload: { ...contract.subscription, maxAgents: 999 } }).problems.join(), /CURRENT_NOT_IN_HISTORY/);
// Tony (10/12/2026, "INTEGRITÀ STORICO"): removing the LAST history entry is detected too (the contract is ahead of its history).
assert.match(verifySubscriptionHistory(entries.slice(0, -1), current).problems.join(), /CURRENT_NOT_IN_HISTORY/);
console.log("VERIFIABLE=PASS");

// 6. Limits on the server: maxAgents 3 with 2 active → one more, then refused; nothing written for the refused one.
const loginsBefore = logins.rows.size;
const a3 = await createAccount(stores, admin, { displayName: "Agente Tre", email: "a3@prova.test", level: "AGENTE", parentUserId: direttore.userId, password: "AgenteTre2026" }, at);
await assert.rejects(() => createAccount(stores, admin, { displayName: "Agente Quattro", email: "a4@prova.test", level: "AGENTE", parentUserId: direttore.userId, password: "AgenteQuattro26" }, at), /ACCESS_AGENT_LIMIT_REACHED/);
await assert.rejects(() => createAccount(stores, owner, { tenantId, displayName: "Agente Quattro", email: "a4@prova.test", level: "AGENTE", parentUserId: direttore.userId, password: "AgenteQuattro26" }, at), /ACCESS_AGENT_LIMIT_REACHED/, "the limit holds for the owner too: the contract is raised first");
await assert.rejects(() => createAccount(stores, admin, { displayName: "Sub Due", email: "s2@prova.test", level: "SUB_AGENTE", parentUserId: a1.userId, password: "SubDue20262" }, at), /ACCESS_SUB_AGENT_LIMIT_REACHED/);
assert.equal(logins.rows.size, loginsBefore + 1, "refused creations leave no login behind");
assert.deepEqual((await stores.seatLedger.get(tenantId, "seats")).payload.reservations, [], "seats released after use");
// Directors and administrators are not limited by the contract.
await createAccount(stores, admin, { displayName: "Secondo Direttore", email: "d2@prova.test", level: "DIRETTORE", password: "Direttore2027" }, at);
console.log("LIMIT_CREATE=PASS");

// 7. Reactivation and level change take a seat too; suspension is never blocked.
const team = async () => new Map((await listTeam(stores, admin)).map((item) => [item.userId, item]));
let byId = await team();
await setAccountStatus(stores, admin, { userId: a3.userId, status: "SUSPENDED", expectedVersion: byId.get(a3.userId).version }, at);
byId = await team();
await assert.rejects(() => changeAccountLevel(stores, admin, { userId: s1.userId, level: "AGENTE", parentUserId: direttore.userId, expectedVersion: byId.get(s1.userId).version }, at).then(async () => {
  // one seat was free (a3 suspended): the move succeeds, then a3 cannot come back.
  byId = await team();
  await setAccountStatus(stores, admin, { userId: a3.userId, status: "ACTIVE", expectedVersion: byId.get(a3.userId).version }, at);
}), /ACCESS_AGENT_LIMIT_REACHED/);
byId = await team();
assert.equal(byId.get(s1.userId).level, "AGENTE"); assert.equal(byId.get(a3.userId).status, "SUSPENDED", "reactivation refused at the limit, nothing changed");
assert.equal((await stores.memberships.get(tenantId, `membership_${a3.userId.slice(5)}`)).payload.status, "SUSPENDED");
await setAccountStatus(stores, admin, { userId: a2.userId, status: "SUSPENDED", expectedVersion: byId.get(a2.userId).version }, at);
byId = await team();
assert.equal((await setAccountStatus(stores, admin, { userId: a3.userId, status: "ACTIVE", expectedVersion: byId.get(a3.userId).version }, at)).status, "ACTIVE", "a freed seat can be used");
console.log("LIMIT_REACTIVATE_LEVEL=PASS");

// 8. Concurrent creations (also through the API, one request each): only the free seats are taken.
saved = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: 3, subscription: { ...contract.subscription, tenantId: undefined, updatedAt: undefined, updatedBy: undefined, maxSubAgents: 2 } }, later).catch(() => null);
assert.equal(saved, null, "unknown fields (record metadata) are refused");
const plain = Object.fromEntries(["contractId", "status", "feeCents", "billingPeriod", "startsOn", "expiresOn", "renewsOn", "maxAgents", "maxSubAgents", "notes"].map((field) => [field, contract.subscription[field]]));
saved = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: 3, subscription: { ...plain, maxSubAgents: 2 } }, later);
const burst = await Promise.allSettled([1, 2, 3, 4, 5, 6].map((n) => createAccount(stores, admin, { displayName: `Sub Corsa ${n}`, email: `corsa${n}@prova.test`, level: "SUB_AGENTE", parentUserId: a1.userId, password: `SubCorsa2026${n}` }, at)));
const ok = burst.filter((item) => item.status === "fulfilled").length;
const subs = (await stores.accounts.list(tenantId)).filter((record) => record.payload.level === "SUB_AGENTE" && record.payload.status === "ACTIVE").length;
assert.equal(ok, 2, "exactly the two free seats are taken"); assert.equal(subs, 2, "never more active sub-agents than the limit");
for (const item of burst.filter((entry) => entry.status === "rejected")) assert.match(String(item.reason), /ACCESS_SUB_AGENT_LIMIT_REACHED|ACCESS_SEAT_BUSY/);
console.log("CONCURRENCY=PASS");

// 9. A reservation of a request that died half-way stops counting after its time; a live one counts.
const ghost = await reserveSeat(stores, tenantId, "AGENTE", "user_fantasma", at).catch((error) => error);
assert.match(String(ghost), /ACCESS_AGENT_LIMIT_REACHED/, "agents are at the limit");
saved = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: 4, subscription: { ...plain, maxSubAgents: 3 } }, later);
assert.ok(await reserveSeat(stores, tenantId, "SUB_AGENTE", "user_fantasma", at));
await assert.rejects(() => reserveSeat(stores, tenantId, "SUB_AGENTE", "user_altro-fantasma", at), /ACCESS_SUB_AGENT_LIMIT_REACHED/);
assert.ok(await reserveSeat(stores, tenantId, "SUB_AGENTE", "user_altro-fantasma", new Date(Date.parse(at) + SEAT_RESERVATION_TTL_MS + 1000).toISOString()));
console.log("RESERVATION_EXPIRY=PASS");

// 10. Lowering a limit never suspends anybody; the payment state never blocks or suspends; operational state stays separate.
saved = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: 5, subscription: { ...plain, status: "NON_PAGATO", maxAgents: 1, maxSubAgents: null } }, later);
const accounts = (await stores.accounts.list(tenantId)).map((record) => record.payload);
assert.equal(accounts.filter((item) => item.level === "AGENTE" && item.status === "ACTIVE").length, 3, "over the limit: nobody is touched");
const summary = companyManagementSummary({ ...created.company, subscription: saved.subscription }, accounts);
assert.deepEqual(summary.agents, { active: 3, suspended: 1, registered: 4, limit: 1, overLimit: true });
assert.deepEqual(summary.operational, { status: "ACTIVE", source: "NOT_RECORDED" }, "NON_PAGATO does not suspend the company");
assert.equal((await createAccount(stores, admin, { displayName: "Sub Libero", email: "libero@prova.test", level: "SUB_AGENTE", parentUserId: a1.userId, password: "SubLibero2026" }, at)).status, "ACTIVE", "no sub-agent limit and unpaid: still works");
console.log("SEPARATE_STATES=PASS");

// 10b. Verifica 9/12: below the limit after a reduction, nobody comes back until seats are free; then reactivation, creation and
// level change racing for the same last seat: exactly one wins, in any mix.
byId = await team();
await setAccountStatus(stores, admin, { userId: a3.userId, status: "SUSPENDED", expectedVersion: byId.get(a3.userId).version }, at);
byId = await team();
for (const who of [a2, a3]) await assert.rejects(() => setAccountStatus(stores, admin, { userId: who.userId, status: "ACTIVE", expectedVersion: byId.get(who.userId).version }, at), /ACCESS_AGENT_LIMIT_REACHED/, "still over the reduced limit: no reactivation");
const libero = [...byId.values()].find((item) => item.email === "libero@prova.test");
saved = await updateCompanySubscription(stores, owner, { tenantId, expectedVersion: saved.version, subscription: { ...plain, status: "NON_PAGATO", maxAgents: 3, maxSubAgents: null } }, later);
const mixed = await Promise.allSettled([
  setAccountStatus(stores, admin, { userId: a2.userId, status: "ACTIVE", expectedVersion: byId.get(a2.userId).version }, at),
  setAccountStatus(stores, admin, { userId: a3.userId, status: "ACTIVE", expectedVersion: byId.get(a3.userId).version }, at),
  createAccount(stores, admin, { displayName: "Agente Corsa", email: "acorsa@prova.test", level: "AGENTE", parentUserId: direttore.userId, password: "AgenteCorsa26" }, at),
  changeAccountLevel(stores, admin, { userId: libero.userId, level: "AGENTE", parentUserId: direttore.userId, expectedVersion: byId.get(libero.userId).version }, at),
]);
assert.equal(mixed.filter((item) => item.status === "fulfilled").length, 1, "one free seat, one winner");
for (const item of mixed.filter((entry) => entry.status === "rejected")) assert.match(String(item.reason), /ACCESS_AGENT_LIMIT_REACHED|ACCESS_SEAT_BUSY/);
assert.equal((await stores.accounts.list(tenantId)).filter((record) => record.payload.level === "AGENTE" && record.payload.status === "ACTIVE").length, 3, "never more active agents than the limit");
assert.equal(logins.rows.size, [...(await stores.accounts.list(tenantId))].length + 0, "no orphan login from the refused creation");
// A limit altered outside the app is not read loosely; a missing seat ledger is simply created again.
const contractRow = stores.subscriptions.rows.get(`${PLATFORM_TENANT_ID}|${tenantId}`);
const original = contractRow.payload.maxAgents; contractRow.payload.maxAgents = "99";
await assert.rejects(() => createAccount(stores, admin, { displayName: "Agente Manomesso", email: "manomesso@prova.test", level: "AGENTE", parentUserId: direttore.userId, password: "Manomesso2026" }, at), /ACCESS_CONTRACT_LIMIT_INVALID/);
contractRow.payload.maxAgents = original;
stores.seatLedger.rows.delete(`${tenantId}|seats`);
await assert.rejects(() => reserveSeat(stores, tenantId, "AGENTE", "user_nuovo", at), /ACCESS_AGENT_LIMIT_REACHED/);
assert.equal(await reserveSeat(stores, tenantId, "DIRETTORE", "user_nuovo", at), null, "levels outside the contract take no seat");
console.log("REDUCED_LIMIT_MIXED_CONCURRENCY=PASS");

// 10b. Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): contract identifier, agreed fee (cents) and periodicity, all optional and
// validated. A separate company, so the earlier steps are untouched.
{
  const other = (await createCompany(stores, owner, { name: "Azienda Campi Contratto", admin: { displayName: "Carla Admin", email: "carla@campi.test", password: "Amministra2026" } }, at)).company.tenantId;
  const base = { status: "DA_VERIFICARE", startsOn: "2026-12-01", maxAgents: 3 };
  const first = await updateCompanySubscription(stores, owner, { tenantId: other, expectedVersion: null, subscription: base }, at);
  for (const [extra, error] of [[{ contractId: "x".repeat(61) }, /ACCESS_CONTRACT_ID_INVALID/], [{ contractId: "<script>" }, /ACCESS_CONTRACT_ID_INVALID/], [{ feeCents: -1 }, /ACCESS_CONTRACT_FEE_INVALID/], [{ feeCents: 12.5 }, /ACCESS_CONTRACT_FEE_INVALID/], [{ feeCents: "15000" }, /ACCESS_CONTRACT_FEE_INVALID/], [{ billingPeriod: "SETTIMANALE" }, /ACCESS_CONTRACT_PERIOD_INVALID/]]) {
    await assert.rejects(() => updateCompanySubscription(stores, owner, { tenantId: other, expectedVersion: 1, subscription: { ...base, ...extra } }, later), error);
  }
  // A history entry written before 9/12 has no contractId/feeCents/billingPeriod: it must still verify as the same contract.
  const old = await stores.subscriptionHistory.get(PLATFORM_TENANT_ID, `${other}.v000001`);
  assert.ok(old, "history record id as expected");
  const withFee = await updateCompanySubscription(stores, owner, { tenantId: other, expectedVersion: first.version, subscription: { ...base, contractId: "CTR-2026/001", feeCents: 15000, billingPeriod: "MENSILE" } }, later);
  assert.equal(withFee.version, 2); assert.deepEqual(withFee.entry.changedFields, ["contractId", "feeCents", "billingPeriod"]);
  assert.equal(withFee.entry.previous.contractId, null); assert.equal(withFee.subscription.feeCents, 15000);
  assert.deepEqual((await companyContract(stores, owner, other)).verification, { verified: true, problems: [] });
  const legacy = structuredClone(old.payload); for (const key of ["contractId", "feeCents", "billingPeriod"]) delete legacy.next[key];
  const view = await companyContract(stores, owner, other);
  const asStored = [...view.history].reverse().map((entry) => entry.subscriptionVersion === 1 ? legacy : entry);
  assert.match(verifySubscriptionHistory(asStored, { version: view.version, payload: view.subscription }).problems.join(), /^HASH_MISMATCH:v1$/, "only the hash of the edited copy changes: missing fields are not read as a different contract");
}
console.log("CONTRACT_FIELDS=PASS");

// 11. Static guarantees: owner-only route with GET/PUT only, no payment integration, no automatic suspension or renewal.
const route = await readFile(new URL("../app/api/access/companies/subscription/route.ts", import.meta.url), "utf8");
const lib = await readFile(new URL("../app/lib/access/company-contract.ts", import.meta.url), "utf8");
const panel = await readFile(new URL("../app/components/AccessPanel.tsx", import.meta.url), "utf8");
assert.deepEqual([...route.matchAll(/export async function (\w+)/g)].map((m) => m[1]), ["GET", "PUT"]);
assert.match(lib, /function ownerOnly[^]*?PLATFORM_TENANT_ID && principal\.role === "ADMIN"/);
assert.doesNotMatch(lib, /fetch\(|stripe|paypal|nexi|setMembership|operationalStatus|AUTOMATIC_SUSPENSION_ENABLED\s*=\s*true/i);
assert.match(panel, /<option value="">\{NOT_AVAILABLE\}<\/option>/, "the payment state starts from «Non disponibile»");
assert.match(panel, /<button className="button secondary compact" type="button" disabled>Sospendi azienda<\/button>/);
console.log("STATIC=PASS");
console.log("company-subscription-contract: ok");
