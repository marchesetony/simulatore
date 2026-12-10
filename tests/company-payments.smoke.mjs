import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { createCompany } from "../app/lib/access/service.ts";
import { LocalAccessDirectory } from "../app/lib/access/local-directory.ts";
import { PLATFORM_TENANT_ID } from "../app/lib/access/types.ts";
import { isWriteCollision, updateCompanySubscription } from "../app/lib/access/company-contract.ts";
import { CHAIN_LOCK_TTL_MS, correctEntry, italianDay, paymentLedger, periodState, registerPeriod, registerReceipt } from "../app/lib/access/company-payments.ts";
import { companyPaymentState, euro, parseEuro } from "../app/lib/access/company-subscription.ts";

// Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): administrative register of what each company owes (periods) and what was received
// (manual receipts), with balance and state computed; owner only, right tenant, operator/date/values tracked, no duplicates,
// no overwrite, no silent deletion (corrections only); a manual registration is never a bank verification; nothing automatic.

const at = "2026-12-09T10:00:00.000Z";
const tick = () => new Promise((resolve) => setImmediate(resolve));
function memoryRepository({ supabaseErrors = false } = {}) {
  const rows = new Map();
  const key = (tenantId, recordId) => `${tenantId}|${recordId}`;
  // Supabase reports the code of the raised exception (P0001), not its text: the module must read it as a collision too.
  const conflict = (code) => { throw new Error(supabaseErrors ? "P0001" : code); };
  return {
    rows,
    async get(tenantId, recordId) { await tick(); return structuredClone(rows.get(key(tenantId, recordId)) ?? null); },
    async list(tenantId) { await tick(); return [...rows.values()].filter((row) => row.tenantId === tenantId).map((row) => structuredClone(row)); },
    async put({ tenantId, recordId, payload, expectedVersion, now = at }) {
      await tick();
      const existing = rows.get(key(tenantId, recordId));
      if ((existing?.version ?? undefined) !== expectedVersion) conflict("PERSISTENCE_VERSION_CONFLICT");
      const row = { schemaVersion: 1, tenantId, recordId, payload: structuredClone(payload), version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? now, updatedAt: now };
      rows.set(key(tenantId, recordId), row); return structuredClone(row);
    },
    async append(input) { await tick(); if (rows.has(key(input.tenantId, input.recordId))) conflict("PERSISTENCE_APPEND_ONLY_CONFLICT"); return this.put({ ...input, expectedVersion: undefined }); },
    async delete() { throw new Error("DELETE_NOT_EXPECTED"); },
  };
}
function principal(userId, tenantId, role) { return { userId, tenantId, role, sessionId: `session_${userId.slice(5)}`, issuedAt: at, expiresAt: "2026-12-09T18:00:00.000Z", source: "VERIFIED_SESSION" }; }
const logins = memoryRepository();
const payments = memoryRepository({ supabaseErrors: true });
const paymentHeads = memoryRepository({ supabaseErrors: true });
const stores = { companies: memoryRepository(), accounts: memoryRepository(), memberships: memoryRepository(), orgChain: memoryRepository(), directory: new LocalAccessDirectory(logins), subscriptions: memoryRepository(), subscriptionHistory: memoryRepository(), seatLedger: memoryRepository(), payments, paymentHeads };
const owner = principal("user_tony", PLATFORM_TENANT_ID, "ADMIN");
const a = await createCompany(stores, owner, { name: "Azienda Pagamenti A", admin: { displayName: "Anna", email: "anna@pag-a.test", password: "Amministra2026" } }, at);
const b = await createCompany(stores, owner, { name: "Azienda Pagamenti B", admin: { displayName: "Bruno", email: "bruno@pag-b.test", password: "Amministra2026" } }, at);
const tenantA = a.company.tenantId; const tenantB = b.company.tenantId;
const adminA = principal(a.admin.userId, tenantA, "ADMIN");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// 1. Helpers: euro typed the Italian way, states of a period.
assert.equal(parseEuro("1.234,56"), 123456); assert.equal(parseEuro("150"), 15000); assert.equal(parseEuro("150.5"), 15050); assert.equal(parseEuro(""), null); assert.equal(parseEuro("12,345"), "12,345", "not guessed: refused by the server");
assert.equal(euro(123456), "1.234,56 €"); assert.equal(euro(null), "Non disponibile");
assert.equal(periodState(10000, 0, null, "2026-12-09"), "NON_PAGATO"); assert.equal(periodState(10000, 4000, "2026-12-31", "2026-12-09"), "PARZIALE");
assert.equal(periodState(10000, 10000, "2026-11-01", "2026-12-09"), "PAGATO"); assert.equal(periodState(10000, 4000, "2026-12-08", "2026-12-09"), "SCADUTO");
assert.equal(periodState(10000, 0, "2026-12-09", "2026-12-09"), "NON_PAGATO", "due today is not yet past due");
assert.equal(italianDay("2026-12-09T23:30:00.000Z"), "2026-12-10", "Italian calendar day");
// Tony (10/12/2026, "STATO PAGAMENTO"): one state per company from the accounting data, «Da verificare» without periods.
const none = { NON_PAGATO: 0, PARZIALE: 0, PAGATO: 0, SCADUTO: 0 };
assert.equal(companyPaymentState(none, 0), "DA_VERIFICARE"); assert.equal(companyPaymentState({ ...none, PAGATO: 2, SCADUTO: 1 }, 100), "SCADUTO");
assert.equal(companyPaymentState({ ...none, PAGATO: 2 }, 100), "PAGATO"); assert.equal(companyPaymentState({ ...none, PAGATO: 1, NON_PAGATO: 1 }, 100), "PARZIALE");
assert.equal(companyPaymentState({ ...none, NON_PAGATO: 1 }, 0), "NON_PAGATO");
assert.equal(isWriteCollision(new Error("P0001")), true); assert.equal(isWriteCollision(new Error("23505")), true); assert.equal(isWriteCollision(new Error("PERSISTENCE_PROVIDER_ERROR")), false);
console.log("HELPERS=PASS");

// 2. Owner only and right tenant: a company administrator, an unknown company or the platform tenant are refused.
await assert.rejects(() => paymentLedger(stores, adminA, tenantA, at), /ACCESS_DENIED/);
await assert.rejects(() => registerPeriod(stores, adminA, { tenantId: tenantA, period: {} }, at), /ACCESS_DENIED/);
await assert.rejects(() => registerReceipt(stores, principal("user_x", PLATFORM_TENANT_ID, "ANALYST"), { tenantId: tenantA }, at), /ACCESS_DENIED/);
await assert.rejects(() => paymentLedger(stores, owner, "tenant_inesistente", at), /ACCESS_COMPANY_NOT_FOUND/);
await assert.rejects(() => paymentLedger(stores, owner, PLATFORM_TENANT_ID, at), /ACCESS_COMPANY_REQUIRED/);
await assert.rejects(() => paymentLedger(stores, owner, "../tenant_x", at), /ACCESS_COMPANY_REQUIRED/);
console.log("OWNER_ONLY=PASS");

// 3. Nothing invented: no contract identifier, no period; an empty register has zero totals and no state.
let view = await paymentLedger(stores, owner, tenantA, at);
assert.equal(view.contract, null); assert.deepEqual(view.periods, []); assert.deepEqual(view.totals, { dueCents: 0, paidCents: 0, balanceCents: 0, states: { NON_PAGATO: 0, PARZIALE: 0, PAGATO: 0, SCADUTO: 0 }, state: "DA_VERIFICARE" });
const november = { periodFrom: "2026-11-01", periodTo: "2026-11-30", amountDueCents: 15000, dueOn: "2026-12-05", notes: null };
await assert.rejects(() => registerPeriod(stores, owner, { tenantId: tenantA, period: november }, at), /ACCESS_PAYMENT_CONTRACT_REQUIRED/);
await updateCompanySubscription(stores, owner, { tenantId: tenantA, expectedVersion: null, subscription: { contractId: "CTR-A-2026", feeCents: 15000, billingPeriod: "MENSILE" } }, at);
await updateCompanySubscription(stores, owner, { tenantId: tenantB, expectedVersion: null, subscription: { contractId: "CTR-B-2026" } }, at);
assert.equal(payments.rows.size, 0, "a contract with a fee does not create any period or payment by itself");
console.log("NOTHING_INVENTED=PASS");

// 4. Validation of a period.
for (const [period, error] of [[{ ...november, periodTo: "2026-10-31" }, /ACCESS_PAYMENT_PERIOD_INVALID/], [{ ...november, periodFrom: "2026-02-30" }, /ACCESS_PAYMENT_PERIOD_INVALID/], [{ ...november, amountDueCents: -1 }, /ACCESS_PAYMENT_AMOUNT_INVALID/], [{ ...november, amountDueCents: null }, /ACCESS_PAYMENT_AMOUNT_INVALID/], [{ ...november, amountDueCents: 1.5 }, /ACCESS_PAYMENT_AMOUNT_INVALID/], [{ ...november, dueOn: "05/12/2026" }, /ACCESS_PAYMENT_DATE_INVALID/], [{ ...november, paid: true }, /ACCESS_PAYMENT_INVALID/]]) {
  await assert.rejects(() => registerPeriod(stores, owner, { tenantId: tenantA, period }, at), error);
}
assert.equal(payments.rows.size, 0);
console.log("PERIOD_VALIDATION=PASS");

// 5. A period is registered once, with operator, date, contract and its hash; the same period again (also at the same time) is refused.
const racing = await Promise.allSettled([1, 2].map(() => registerPeriod(stores, owner, { tenantId: tenantA, period: november }, at)));
assert.equal(racing.filter((item) => item.status === "fulfilled").length, 1, "two simultaneous registrations: one only");
assert.match(String(racing.find((item) => item.status === "rejected").reason), /ACCESS_PAYMENT_PERIOD_EXISTS/);
const periodN = racing.find((item) => item.status === "fulfilled").value;
assert.equal(periodN.contractId, "CTR-A-2026"); assert.equal(periodN.createdBy, owner.userId); assert.equal(periodN.createdAt, at); assert.match(periodN.entryHash, /^[0-9a-f]{64}$/);
await assert.rejects(() => registerPeriod(stores, owner, { tenantId: tenantA, period: { ...november, amountDueCents: 99 } }, at), /ACCESS_PAYMENT_PERIOD_EXISTS/, "a second amount for the same period is not an overwrite");
const december = await registerPeriod(stores, owner, { tenantId: tenantA, period: { periodFrom: "2026-12-01", periodTo: "2026-12-31", amountDueCents: 15000, dueOn: "2027-01-05", notes: "Canone dicembre" } }, at);
console.log("PERIOD_ONCE=PASS");

// 6. Receipts: manual, never a bank check; validated; idempotent per request; a twin needs explicit confirmation.
const receipt = (n, values, extra = {}) => registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(n), periodEntryId: periodN.entryId, receipt: { amountCents: 5000, paidOn: "2026-12-01", method: "BONIFICO", reference: "CRO 123", notes: null, ...values }, ...extra }, at);
for (const [values, error] of [[{ amountCents: 0 }, /ACCESS_PAYMENT_AMOUNT_INVALID/], [{ paidOn: "2026-12-10" }, /ACCESS_PAYMENT_DATE_FUTURE/], [{ method: "PAYPAL" }, /ACCESS_PAYMENT_METHOD_INVALID/], [{ reference: "x".repeat(121) }, /ACCESS_PAYMENT_REFERENCE_INVALID/], [{ bankVerified: true }, /ACCESS_PAYMENT_INVALID/]]) await assert.rejects(() => receipt(90, values), error);
await assert.rejects(() => registerReceipt(stores, owner, { tenantId: tenantA, requestId: "abc", periodEntryId: periodN.entryId, receipt: {} }, at), /ACCESS_PAYMENT_REQUEST_INVALID/);
await assert.rejects(() => registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(91), periodEntryId: "per-nope", receipt: { amountCents: 1, paidOn: "2026-12-01", method: "ALTRO" } }, at), /ACCESS_PAYMENT_PERIOD_NOT_FOUND/);
const first = await receipt(1, {});
assert.equal(first.repeated, false); assert.equal(first.entry.source, "REGISTRAZIONE_MANUALE"); assert.equal(first.entry.bankVerified, false); assert.equal(first.entry.createdBy, owner.userId);
const again = await receipt(1, {});
assert.equal(again.repeated, true, "same form sent twice: registered once"); assert.equal(again.entry.entryHash, first.entry.entryHash);
await assert.rejects(() => receipt(1, { amountCents: 7000 }), /ACCESS_PAYMENT_REQUEST_REUSED/, "same form, different values: refused, never overwritten");
await assert.rejects(() => receipt(2, {}), /ACCESS_PAYMENT_DUPLICATE/, "same amount, date and reference from another form: asks for confirmation");
const confirmed = await receipt(2, {}, { confirmDuplicate: true });
assert.equal(confirmed.repeated, false);
// Simultaneous submissions of one form: one entry.
const same = await Promise.allSettled([1, 2, 3].map(() => receipt(3, { amountCents: 1000, reference: "CRO 999" })));
assert.ok(same.every((item) => item.status === "fulfilled" || /ACCESS_PAYMENT_REQUEST_REUSED/.test(String(item.reason))));
assert.equal([...payments.rows.values()].filter((row) => row.payload.entryId === `inc-${uuid(3)}`).length, 1);
console.log("RECEIPTS=PASS");

// 7. Balance and states: 15000 due, 5000 + 5000 + 1000 received → 4000 left; deadline 5/12 passed on 9/12 → scaduto.
view = await paymentLedger(stores, owner, tenantA, at);
let nov = view.periods.find((period) => period.entryId === periodN.entryId);
assert.equal(nov.dueCents, 15000); assert.equal(nov.paidCents, 11000); assert.equal(nov.balanceCents, 4000); assert.equal(nov.state, "SCADUTO");
assert.equal(view.periods.find((period) => period.entryId === december.entryId).state, "NON_PAGATO");
assert.equal(view.periods[0].entryId, december.entryId, "newest period first");
assert.deepEqual(view.totals, { dueCents: 30000, paidCents: 11000, balanceCents: 19000, states: { NON_PAGATO: 1, PARZIALE: 0, PAGATO: 0, SCADUTO: 1 }, state: "SCADUTO" });
assert.equal((await paymentLedger(stores, owner, tenantA, "2026-12-04T10:00:00.000Z")).periods.find((period) => period.entryId === periodN.entryId).state, "PARZIALE", "before the deadline it is partly paid");
assert.ok(nov.receipts.every((item) => item.source === "REGISTRAZIONE_MANUALE" && item.bankVerified === false));
assert.deepEqual(view.contract, { contractId: "CTR-A-2026", feeCents: 15000, billingPeriod: "MENSILE" });
assert.deepEqual(view.integrity, { verified: true, problems: [] });
console.log("BALANCE_STATES=PASS");

// 8. Corrections instead of deletions: reason required, stale screen refused, values before/after kept, simultaneous ones serialized.
const fix = (body) => correctEntry(stores, owner, { tenantId: tenantA, ...body }, at);
await assert.rejects(() => fix({ action: "ANNULLA", targetEntryId: confirmed.entry.entryId, expectedRevision: 0, reason: "" }), /ACCESS_PAYMENT_REASON_REQUIRED/);
await assert.rejects(() => fix({ action: "ELIMINA", targetEntryId: confirmed.entry.entryId, expectedRevision: 0, reason: "doppio" }), /ACCESS_PAYMENT_CORRECTION_INVALID/);
await assert.rejects(() => fix({ action: "ANNULLA", targetEntryId: confirmed.entry.entryId, expectedRevision: 3, reason: "doppio" }), /PERSISTENCE_VERSION_CONFLICT/);
await assert.rejects(() => fix({ action: "ANNULLA", targetEntryId: periodN.entryId, expectedRevision: 0, reason: "periodo sbagliato" }), /ACCESS_PAYMENT_PERIOD_HAS_RECEIPTS/);
const twoAtOnce = await Promise.allSettled(["doppio inserimento", "registrato due volte"].map((reason) => fix({ action: "ANNULLA", targetEntryId: confirmed.entry.entryId, expectedRevision: 0, reason })));
assert.equal(twoAtOnce.filter((item) => item.status === "fulfilled").length, 1); assert.match(String(twoAtOnce.find((item) => item.status === "rejected").reason), /PERSISTENCE_VERSION_CONFLICT/);
const annulled = twoAtOnce.find((item) => item.status === "fulfilled").value;
assert.equal(annulled.revision, 1); assert.equal(annulled.previous.annulled, false); assert.equal(annulled.next.annulled, true); assert.equal(annulled.createdBy, owner.userId);
await assert.rejects(() => fix({ action: "ANNULLA", targetEntryId: confirmed.entry.entryId, expectedRevision: 1, reason: "ancora" }), /ACCESS_PAYMENT_ALREADY_ANNULLED/);
const corrected = await fix({ action: "CORREGGI", targetEntryId: first.entry.entryId, expectedRevision: 0, reason: "importo letto male", values: { amountCents: 6000, paidOn: "2026-12-01", method: "BONIFICO", reference: "CRO 123", notes: null } });
assert.equal(corrected.previous.values.amountCents, 5000); assert.equal(corrected.next.values.amountCents, 6000);
await assert.rejects(() => fix({ action: "CORREGGI", targetEntryId: first.entry.entryId, expectedRevision: 1, reason: "nessuna", values: corrected.next.values }), /ACCESS_PAYMENT_NO_CHANGE/);
await assert.rejects(() => fix({ action: "CORREGGI", targetEntryId: periodN.entryId, expectedRevision: 0, reason: "sposto", values: { periodFrom: "2026-10-01", amountDueCents: 15000 } }), /ACCESS_PAYMENT_PERIOD_FIXED/);
const periodFix = await fix({ action: "CORREGGI", targetEntryId: periodN.entryId, expectedRevision: 0, reason: "sconto concordato", values: { amountDueCents: 7000, dueOn: "2026-12-05", notes: "Sconto" } });
assert.equal(periodFix.next.values.periodFrom, "2026-11-01", "the period itself never changes");
view = await paymentLedger(stores, owner, tenantA, at);
nov = view.periods.find((period) => period.entryId === periodN.entryId);
assert.equal(nov.paidCents, 7000, "6000 corrected + 1000; the annulled twin no longer counts"); assert.equal(nov.dueCents, 7000); assert.equal(nov.balanceCents, 0); assert.equal(nov.state, "PAGATO");
assert.equal(nov.receipts.find((item) => item.entryId === confirmed.entry.entryId).annulled, true, "annulled, still listed");
assert.equal(view.log.length, payments.rows.size, "every entry stays in the log"); assert.equal(view.log.filter((entry) => entry.kind === "RETTIFICA").length, 3);
await assert.rejects(() => registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(4), periodEntryId: december.entryId, receipt: { amountCents: 100, paidOn: "2026-12-01", method: "ALTRO" } }, at).then(() => fix({ action: "ANNULLA", targetEntryId: december.entryId, expectedRevision: 0, reason: "errato" })), /ACCESS_PAYMENT_PERIOD_HAS_RECEIPTS/);
await fix({ action: "ANNULLA", targetEntryId: `inc-${uuid(4)}`, expectedRevision: 0, reason: "errato" });
await fix({ action: "ANNULLA", targetEntryId: december.entryId, expectedRevision: 0, reason: "periodo non dovuto" });
await assert.rejects(() => registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(5), periodEntryId: december.entryId, receipt: { amountCents: 100, paidOn: "2026-12-01", method: "ALTRO" } }, at), /ACCESS_PAYMENT_PERIOD_ANNULLED/);
await assert.rejects(() => fix({ action: "CORREGGI", targetEntryId: `inc-${uuid(4)}`, expectedRevision: 1, reason: "ripristino", values: { amountCents: 100, paidOn: "2026-12-01", method: "ALTRO", reference: null, notes: null } }), /ACCESS_PAYMENT_PERIOD_ANNULLED/);
view = await paymentLedger(stores, owner, tenantA, at);
assert.equal(view.periods.find((period) => period.entryId === december.entryId).state, null, "annulled period: no state, out of the totals");
assert.deepEqual(view.totals, { dueCents: 7000, paidCents: 7000, balanceCents: 0, states: { NON_PAGATO: 0, PARZIALE: 0, PAGATO: 1, SCADUTO: 0 }, state: "PAGATO" });
console.log("CORRECTIONS=PASS");

// 9. Tenant isolation: company B sees nothing of A, and an entry of A cannot be corrected or paid through B.
let viewB = await paymentLedger(stores, owner, tenantB, at);
assert.deepEqual(viewB.periods, []); assert.deepEqual(viewB.log, []);
await assert.rejects(() => correctEntry(stores, owner, { tenantId: tenantB, action: "ANNULLA", targetEntryId: first.entry.entryId, expectedRevision: 1, reason: "altro tenant" }, at), /ACCESS_PAYMENT_ENTRY_NOT_FOUND/);
await assert.rejects(() => registerReceipt(stores, owner, { tenantId: tenantB, requestId: uuid(6), periodEntryId: periodN.entryId, receipt: { amountCents: 100, paidOn: "2026-12-01", method: "ALTRO" } }, at), /ACCESS_PAYMENT_PERIOD_NOT_FOUND/);
const periodB = await registerPeriod(stores, owner, { tenantId: tenantB, period: november }, at);
assert.notEqual(periodB.entryId, periodN.entryId, "same dates, other contract: another period"); assert.equal(periodB.contractId, "CTR-B-2026");
viewB = await paymentLedger(stores, owner, tenantB, at);
assert.equal(viewB.periods.length, 1); assert.equal(viewB.totals.dueCents, 15000);
console.log("TENANT_ISOLATION=PASS");

// 10. Integrity (Tony 10/12/2026, "INTEGRITÀ STORICO"): numbered chain + head. Detected: an altered amount, a removed entry in the
// middle, the removal of the LAST correction or of the LAST event, a missing head. Writes in a row keep the numbers 1..N.
const verified = async (tenant = tenantA) => (await paymentLedger(stores, owner, tenant, at)).integrity;
assert.deepEqual(await verified(), { verified: true, problems: [] });
const all = [...payments.rows.values()].filter((row) => row.payload.tenantId === tenantA).sort((x, y) => x.payload.sequence - y.payload.sequence);
assert.deepEqual(all.map((row) => row.payload.sequence), all.map((_, index) => index + 1), "numbers 1..N without gaps, also after simultaneous requests");
assert.ok(all.every((row, index) => row.payload.previousEntryHash === (index ? all[index - 1].payload.entryHash : null)), "each entry carries the hash of the one before");
const keyOf = (row) => `${row.tenantId}|${row.recordId}`;
const without = async (row, check) => { payments.rows.delete(keyOf(row)); try { await check(); } finally { payments.rows.set(keyOf(row), row); } };
// Altered amount.
const tampered = all.find((row) => row.payload.entryId === first.entry.entryId); const original = structuredClone(tampered.payload);
tampered.payload.values.amountCents = 999999;
assert.match((await verified()).problems.join(), new RegExp(`HASH_MISMATCH:${first.entry.entryId}`));
tampered.payload = original;
// Last event of the company (here the annulment of December, a correction): removed → detected.
const lastRow = all.at(-1);
assert.equal(lastRow.payload.kind, "RETTIFICA");
await without(lastRow, async () => assert.match((await verified()).problems.join(), new RegExp(`LAST_ENTRY_MISSING:${lastRow.payload.sequence}`)));
// Last receipt of company B after a new one: removing the last INCASSO is detected as well.
const lastB = await registerReceipt(stores, owner, { tenantId: tenantB, requestId: uuid(7), periodEntryId: periodB.entryId, receipt: { amountCents: 100, paidOn: "2026-12-01", method: "ALTRO" } }, at);
const lastBRow = [...payments.rows.values()].find((row) => row.payload.entryId === lastB.entry.entryId);
await without(lastBRow, async () => assert.match((await verified(tenantB)).problems.join(), /LAST_ENTRY_MISSING:2/));
// An entry in the middle.
const middle = all[Math.floor(all.length / 2)];
await without(middle, async () => assert.match((await verified()).problems.join(), /SEQUENCE_GAP|CHAIN_BROKEN/));
// The head itself.
const headRow = paymentHeads.rows.get(`${PLATFORM_TENANT_ID}|${tenantA}`);
paymentHeads.rows.delete(`${PLATFORM_TENANT_ID}|${tenantA}`);
assert.match((await verified()).problems.join(), /HEAD_MISSING/);
paymentHeads.rows.set(`${PLATFORM_TENANT_ID}|${tenantA}`, headRow);
assert.deepEqual(await verified(), { verified: true, problems: [] });
assert.equal(headRow.payload.pending, null, "no lock left after the writes");
// Lock: a fresh lock makes writes wait and then refuse (nothing written); a lock left by an interrupted request expires, and an
// entry that request had already appended is adopted as the next number, so the chain stays complete.
headRow.payload = { ...headRow.payload, pending: { since: at, by: "user_altro" } };
await assert.rejects(() => registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(8), periodEntryId: periodN.entryId, receipt: { amountCents: 100, paidOn: "2026-12-01", method: "ALTRO" } }, at), /ACCESS_PAYMENT_BUSY/);
const later = new Date(Date.parse(at) + CHAIN_LOCK_TTL_MS + 1000).toISOString();
const resumed = await registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(8), periodEntryId: periodN.entryId, receipt: { amountCents: 100, paidOn: "2026-12-01", method: "ALTRO" } }, later);
assert.equal(resumed.entry.sequence, all.length + 1);
assert.deepEqual(await verified(), { verified: true, problems: [] });
// Interrupted after the append (the head is not moved and keeps its lock): the register still reads as complete, and the next
// write, once the lock has expired, adopts that entry and continues from it.
const realPut = paymentHeads.put.bind(paymentHeads); let calls = 0;
paymentHeads.put = async (input) => { calls += 1; if (calls === 2) throw new Error("NETWORK_DOWN"); return realPut(input); };
const interrupted = await registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(9), periodEntryId: periodN.entryId, receipt: { amountCents: 200, paidOn: "2026-12-01", method: "ALTRO" } }, later);
paymentHeads.put = realPut;
assert.equal(paymentHeads.rows.get(`${PLATFORM_TENANT_ID}|${tenantA}`).payload.sequence, interrupted.entry.sequence - 1, "head not moved");
assert.deepEqual(await verified(), { verified: true, problems: [] }, "one entry past a locked head is a write in progress");
const afterTtl = new Date(Date.parse(later) + CHAIN_LOCK_TTL_MS + 1000).toISOString();
const next = await registerReceipt(stores, owner, { tenantId: tenantA, requestId: uuid(10), periodEntryId: periodN.entryId, receipt: { amountCents: 300, paidOn: "2026-12-01", method: "ALTRO" } }, afterTtl);
assert.equal(next.entry.sequence, interrupted.entry.sequence + 1); assert.equal(next.entry.previousEntryHash, interrupted.entry.entryHash);
assert.deepEqual(await verified(), { verified: true, problems: [] });
console.log("INTEGRITY=PASS");

// 11. Static guarantees: owner-only route with GET/POST only, no delete, no payment provider, no automatic action.
const route = await readFile(new URL("../app/api/access/companies/payments/route.ts", import.meta.url), "utf8");
const lib = await readFile(new URL("../app/lib/access/company-payments.ts", import.meta.url), "utf8");
const api = await readFile(new URL("../app/lib/access/api.ts", import.meta.url), "utf8");
const panel = await readFile(new URL("../app/components/AccessPanel.tsx", import.meta.url), "utf8");
assert.deepEqual([...route.matchAll(/export async function (\w+)/g)].map((m) => m[1]), ["GET", "POST"]);
assert.match(route, /requireRequestAccess\(request, "ADMIN"\)/);
assert.match(lib, /function ownerOnly[^]*?PLATFORM_TENANT_ID && principal\.role === "ADMIN"/);
assert.match(lib, /"get" \| "list" \| "append"/, "the register can only read and append");
assert.deepEqual([...lib.matchAll(/(\w+)\.put\(/g)].map((m) => m[1]), ["headStore", "headStore"], "only the head is rewritten, never an entry");
assert.doesNotMatch(lib, /\.delete\(|fetch\(|stripe|paypal|nexi|satispay|setInterval|operationalStatus|suspend\(/i);
assert.match(api, /COMPANY_PAYMENT_RECEIPT_REGISTERED[^]*?bankVerified: false/);
assert.match(panel, /const MANUAL_BADGE = "Registrazione manuale · non verificata in banca";/);
assert.match(panel, /Pagamenti di \{companyName\}/); assert.match(panel, /`Registra incasso per \$\{companyName\}`/); assert.match(panel, /`Registra rettifica per \$\{companyName\}`/);
assert.doesNotMatch(panel, /\/api\/access\/companies\/payments[^"`]*", \{ method: "(?:DELETE|PUT|PATCH)"/);
console.log("STATIC=PASS");
console.log("company-payments: ok");
