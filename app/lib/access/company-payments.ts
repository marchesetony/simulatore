import { createHash } from "node:crypto";
import type { AuthenticatedPrincipal } from "../auth/types";
import type { TenantRecordRepository } from "../persistence/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "./types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cents, isWriteCollision, readSubscription } from "./company-contract.ts";
import type { CompanySubscriptionRecord } from "./company-contract";
import type { Company } from "./types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { companyPaymentState } from "./company-subscription.ts";
import type { CompanyPaymentState } from "./company-subscription";

/**
 * Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): administrative record, per company, of what is due and what was actually received.
 * - A PERIODO is an amount due for a period of the contract (period, amount due, optional payment deadline, notes).
 * - An INCASSO is a payment received for a period (amount, date, method, reference, notes). It is always a manual registration
 *   by the platform owner and never a bank verification: `source` is REGISTRAZIONE_MANUALE and `bankVerified` is false.
 * - Nothing is ever deleted or overwritten: a mistake is fixed by a RETTIFICA (correction or annulment) with its reason, which
 *   keeps the values before and after. Every entry carries who, when and its SHA-256.
 * - Balance and state of each period are computed from the entries: NON_PAGATO, PARZIALE, PAGATO, SCADUTO (deadline passed and
 *   not fully paid). Nothing is registered, charged, suspended or renewed automatically.
 * - Only the platform owner reads or writes; every entry belongs to one company (tenant) and to its contract identifier.
 * Storage: collection `company-payments` of the existing runtime_records table (platform tenant), append only; no migration.
 * Tony (10/12/2026, "INTEGRITÀ STORICO"): the entries of a company form one numbered chain (sequence 1, 2, 3 ... each with the
 * hash of the one before) and a head record (`company-payments-head`, one per company) keeps the number and hash of the last
 * entry. A missing entry in the middle breaks the chain; a missing LAST entry (or last correction) leaves the head pointing past
 * the end. The head is also the per-company write lock, so two writes cannot take the same number. This makes changes
 * detectable, not impossible: whoever can write the database directly can rewrite entries and head together.
 */

export type PaymentMethod = "BONIFICO" | "SDD" | "CARTA" | "ASSEGNO" | "CONTANTI" | "ALTRO";
export const PAYMENT_METHODS: readonly PaymentMethod[] = ["BONIFICO", "SDD", "CARTA", "ASSEGNO", "CONTANTI", "ALTRO"];
export type PeriodState = "NON_PAGATO" | "PARZIALE" | "PAGATO" | "SCADUTO";

export interface PeriodValues { readonly periodFrom: string; readonly periodTo: string; readonly amountDueCents: number; readonly dueOn: string | null; readonly notes: string | null }
export interface ReceiptValues { readonly amountCents: number; readonly paidOn: string; readonly method: PaymentMethod; readonly reference: string | null; readonly notes: string | null }
interface EntryBase { readonly entryId: string; readonly tenantId: string; readonly sequence: number; readonly previousEntryHash: string | null; readonly createdAt: string; readonly createdBy: string; readonly entryHash: string }
export type PeriodEntry = EntryBase & { readonly kind: "PERIODO"; readonly contractId: string; readonly values: PeriodValues };
export type ReceiptEntry = EntryBase & { readonly kind: "INCASSO"; readonly contractId: string; readonly periodEntryId: string; readonly values: ReceiptValues; readonly source: "REGISTRAZIONE_MANUALE"; readonly bankVerified: false };
export type CorrectionEntry = EntryBase & { readonly kind: "RETTIFICA"; readonly targetEntryId: string; readonly revision: number; readonly action: "CORREGGI" | "ANNULLA"; readonly previous: { readonly values: PeriodValues | ReceiptValues; readonly annulled: boolean }; readonly next: { readonly values: PeriodValues | ReceiptValues; readonly annulled: boolean }; readonly reason: string };
export type PaymentLedgerEntry = PeriodEntry | ReceiptEntry | CorrectionEntry;
/** Number and hash of the last entry of a company; `pending` while a write holds the per-company lock. */
export interface PaymentChainHead { readonly tenantId: string; readonly sequence: number; readonly lastHash: string | null; readonly pending: { readonly since: string; readonly by: string } | null; readonly updatedAt: string }

export interface PaymentStores {
  readonly companies: TenantRecordRepository<Company>;
  readonly subscriptions?: TenantRecordRepository<CompanySubscriptionRecord>;
  /** Read and append only: no code path can overwrite or delete an entry. */
  readonly payments?: Pick<TenantRecordRepository<PaymentLedgerEntry>, "get" | "list" | "append">;
  /** Only the head record is rewritten (with its version), never an entry. */
  readonly paymentHeads?: Pick<TenantRecordRepository<PaymentChainHead>, "get" | "put">;
}
type Principal = Pick<AuthenticatedPrincipal, "userId" | "tenantId" | "role">;

function fail(code: string): never { throw new Error(code); }
function ownerOnly(principal: Principal): void { if (!(principal.tenantId === PLATFORM_TENANT_ID && principal.role === "ADMIN")) fail("ACCESS_DENIED"); }
function companyId(value: unknown): string {
  if (typeof value !== "string" || !/^tenant_[a-z0-9-]+$/.test(value) || value === PLATFORM_TENANT_ID) fail("ACCESS_COMPANY_REQUIRED");
  return value;
}
function ledger(stores: PaymentStores): NonNullable<PaymentStores["payments"]> { return stores.payments ?? fail("ACCESS_CONTRACT_STORAGE_UNAVAILABLE"); }
function heads(stores: PaymentStores): NonNullable<PaymentStores["paymentHeads"]> { return stores.paymentHeads ?? fail("ACCESS_CONTRACT_STORAGE_UNAVAILABLE"); }
function object(value: unknown, code: string): Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : fail(code); }
function only(input: Record<string, unknown>, keys: readonly string[], code: string): void { if (Object.keys(input).some((key) => !keys.includes(key))) fail(code); }
function date(value: unknown, code: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(code);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail(code);
  return value;
}
function optionalDate(value: unknown, code: string): string | null { return value === null || value === undefined || value === "" ? null : date(value, code); }
function text(value: unknown, max: number, code: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") fail(code);
  const trimmed = value.replace(/\r\n/g, "\n").trim();
  if (trimmed.length > max) fail(code);
  return trimmed || null;
}
function required(value: number | null, code: string): number { return value === null ? fail(code) : value; }
/** Today in Italy, as YYYY-MM-DD: deadlines and payment dates are Italian calendar days. */
export function italianDay(now: string): string { return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date(now)); }

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
function sealed<T extends PaymentLedgerEntry>(entry: Omit<T, "entryHash">): T { return { ...entry, entryHash: createHash("sha256").update(canonical(entry), "utf8").digest("hex") } as T; }
function short(value: string): string { return createHash("sha256").update(value, "utf8").digest("hex").slice(0, 16); }
const recordId = (tenantId: string, entryId: string) => `${tenantId}.${entryId}`;

export function validatePeriod(input: Record<string, unknown>, existing?: PeriodValues): PeriodValues {
  only(input, ["periodFrom", "periodTo", "amountDueCents", "dueOn", "notes"], "ACCESS_PAYMENT_INVALID");
  const periodFrom = existing ? existing.periodFrom : date(input.periodFrom, "ACCESS_PAYMENT_PERIOD_INVALID");
  const periodTo = existing ? existing.periodTo : date(input.periodTo, "ACCESS_PAYMENT_PERIOD_INVALID");
  if (existing && ((input.periodFrom !== undefined && input.periodFrom !== periodFrom) || (input.periodTo !== undefined && input.periodTo !== periodTo))) fail("ACCESS_PAYMENT_PERIOD_FIXED");
  if (periodTo < periodFrom) fail("ACCESS_PAYMENT_PERIOD_INVALID");
  return { periodFrom, periodTo, amountDueCents: required(cents(input.amountDueCents, "ACCESS_PAYMENT_AMOUNT_INVALID"), "ACCESS_PAYMENT_AMOUNT_INVALID"), dueOn: optionalDate(input.dueOn, "ACCESS_PAYMENT_DATE_INVALID"), notes: text(input.notes, 1000, "ACCESS_PAYMENT_NOTES_INVALID") };
}

export function validateReceipt(input: Record<string, unknown>, today: string): ReceiptValues {
  only(input, ["amountCents", "paidOn", "method", "reference", "notes"], "ACCESS_PAYMENT_INVALID");
  const amountCents = required(cents(input.amountCents, "ACCESS_PAYMENT_AMOUNT_INVALID"), "ACCESS_PAYMENT_AMOUNT_INVALID");
  if (amountCents === 0) fail("ACCESS_PAYMENT_AMOUNT_INVALID");
  const paidOn = date(input.paidOn, "ACCESS_PAYMENT_DATE_INVALID");
  if (paidOn > today) fail("ACCESS_PAYMENT_DATE_FUTURE");
  const method = PAYMENT_METHODS.includes(input.method as PaymentMethod) ? input.method as PaymentMethod : fail("ACCESS_PAYMENT_METHOD_INVALID");
  return { amountCents, paidOn, method, reference: text(input.reference, 120, "ACCESS_PAYMENT_REFERENCE_INVALID"), notes: text(input.notes, 1000, "ACCESS_PAYMENT_NOTES_INVALID") };
}

interface Effective<T> { readonly entry: T; readonly values: T extends PeriodEntry ? PeriodValues : ReceiptValues; readonly annulled: boolean; readonly revision: number; readonly corrections: readonly CorrectionEntry[] }
export interface PeriodView {
  readonly entryId: string; readonly contractId: string; readonly values: PeriodValues; readonly annulled: boolean; readonly revision: number;
  readonly createdAt: string; readonly createdBy: string;
  readonly receipts: readonly { readonly entryId: string; readonly values: ReceiptValues; readonly annulled: boolean; readonly revision: number; readonly source: "REGISTRAZIONE_MANUALE"; readonly bankVerified: false; readonly createdAt: string; readonly createdBy: string }[];
  readonly dueCents: number; readonly paidCents: number; readonly balanceCents: number; readonly state: PeriodState | null;
}
export interface PaymentLedgerView {
  readonly tenantId: string;
  readonly contract: { readonly contractId: string | null; readonly feeCents: number | null; readonly billingPeriod: string | null } | null;
  readonly periods: readonly PeriodView[];
  readonly totals: { readonly dueCents: number; readonly paidCents: number; readonly balanceCents: number; readonly states: Readonly<Record<PeriodState, number>>; readonly state: CompanyPaymentState };
  readonly log: readonly PaymentLedgerEntry[];
  readonly integrity: { readonly verified: boolean; readonly problems: readonly string[] };
}

/** Each base entry with its corrections applied in order (revision 1, 2, ...). */
function effective(entries: readonly PaymentLedgerEntry[]) {
  const corrections = new Map<string, CorrectionEntry[]>();
  for (const entry of entries) if (entry.kind === "RETTIFICA") corrections.set(entry.targetEntryId, [...(corrections.get(entry.targetEntryId) ?? []), entry]);
  const resolve = <T extends PeriodEntry | ReceiptEntry>(entry: T): Effective<T> => {
    const list = (corrections.get(entry.entryId) ?? []).sort((left, right) => left.revision - right.revision);
    const last = list.at(-1);
    return { entry, values: (last ? last.next.values : entry.values) as Effective<T>["values"], annulled: last ? last.next.annulled : false, revision: list.length, corrections: list };
  };
  const periods = entries.filter((entry): entry is PeriodEntry => entry.kind === "PERIODO").map(resolve);
  const receipts = entries.filter((entry): entry is ReceiptEntry => entry.kind === "INCASSO").map(resolve);
  return { periods, receipts };
}

/** State of a period: paid in full, partly, not at all, or past its deadline without being paid in full. */
export function periodState(dueCents: number, paidCents: number, dueOn: string | null, today: string): PeriodState {
  if (paidCents >= dueCents) return "PAGATO";
  if (dueOn !== null && dueOn < today) return "SCADUTO";
  return paidCents > 0 ? "PARZIALE" : "NON_PAGATO";
}

/**
 * Each entry recomputes its own hash and belongs to the company; numbers run 1..N without gaps, each entry carries the hash of
 * the one before; the head names the last number and hash, so removing the last entry (or the last correction) is detected too.
 */
export function verifyPaymentLedger(entries: readonly PaymentLedgerEntry[], tenantId: string, head: PaymentChainHead | null): { verified: boolean; problems: string[] } {
  const problems: string[] = [];
  const ids = new Set(entries.map((entry) => entry.entryId));
  const sorted = [...entries].sort((left, right) => left.sequence - right.sequence);
  let previous: PaymentLedgerEntry | null = null;
  for (const [index, entry] of sorted.entries()) {
    const { entryHash, ...rest } = entry;
    if (createHash("sha256").update(canonical(rest), "utf8").digest("hex") !== entryHash) problems.push(`HASH_MISMATCH:${entry.entryId}`);
    if (entry.tenantId !== tenantId) problems.push(`TENANT_MISMATCH:${entry.entryId}`);
    if (entry.sequence !== index + 1) problems.push(`SEQUENCE_GAP:${index + 1}`);
    if (entry.previousEntryHash !== (previous?.entryHash ?? null)) problems.push(`CHAIN_BROKEN:${entry.entryId}`);
    if (entry.kind === "RETTIFICA" && !ids.has(entry.targetEntryId)) problems.push(`TARGET_MISSING:${entry.entryId}`);
    if (entry.kind === "INCASSO" && !ids.has(entry.periodEntryId)) problems.push(`PERIOD_MISSING:${entry.entryId}`);
    previous = entry;
  }
  const revisions = new Map<string, number[]>();
  for (const entry of entries) if (entry.kind === "RETTIFICA") revisions.set(entry.targetEntryId, [...(revisions.get(entry.targetEntryId) ?? []), entry.revision]);
  for (const [target, list] of revisions) list.sort((a, b) => a - b).forEach((revision, index) => { if (revision !== index + 1) problems.push(`REVISION_GAP:${target}`); });
  const last = sorted.at(-1) ?? null;
  if (!head) { if (last) problems.push("HEAD_MISSING"); }
  else if (head.tenantId !== tenantId) problems.push("HEAD_TENANT_MISMATCH");
  else if ((last?.sequence ?? 0) < head.sequence) problems.push(`LAST_ENTRY_MISSING:${head.sequence}`);
  else if ((last?.sequence ?? 0) === head.sequence) { if ((last?.entryHash ?? null) !== head.lastHash) problems.push("HEAD_MISMATCH"); }
  // One entry past the head is a write still in progress (or interrupted), recognisable by its lock; more is not.
  else if (!(head.pending && last && last.sequence === head.sequence + 1 && last.previousEntryHash === head.lastHash)) problems.push("HEAD_BEHIND");
  return { verified: problems.length === 0, problems };
}

async function entriesOf(stores: PaymentStores, tenantId: string): Promise<PaymentLedgerEntry[]> {
  const prefix = `${tenantId}.`;
  return (await ledger(stores).list(PLATFORM_TENANT_ID)).filter((record) => record.recordId.startsWith(prefix) && record.payload.tenantId === tenantId).map((record) => record.payload);
}

export async function paymentLedger(stores: PaymentStores, principal: Principal, requestedTenantId: unknown, now = new Date().toISOString()): Promise<PaymentLedgerView> {
  ownerOnly(principal);
  const tenantId = companyId(requestedTenantId);
  if (!(await stores.companies.get(PLATFORM_TENANT_ID, tenantId))) fail("ACCESS_COMPANY_NOT_FOUND");
  const contract = await readSubscription(stores, tenantId);
  const entries = stores.payments ? await entriesOf(stores, tenantId) : [];
  const head = stores.paymentHeads ? (await stores.paymentHeads.get(PLATFORM_TENANT_ID, tenantId))?.payload ?? null : null;
  const today = italianDay(now);
  const { periods, receipts } = effective(entries);
  const states: Record<PeriodState, number> = { NON_PAGATO: 0, PARZIALE: 0, PAGATO: 0, SCADUTO: 0 };
  let dueTotal = 0; let paidTotal = 0;
  const views: PeriodView[] = periods.map((period) => {
    const own = receipts.filter((receipt) => receipt.entry.periodEntryId === period.entry.entryId);
    const paidCents = own.filter((receipt) => !receipt.annulled).reduce((sum, receipt) => sum + receipt.values.amountCents, 0);
    const dueCents = period.values.amountDueCents;
    const state = period.annulled ? null : periodState(dueCents, paidCents, period.values.dueOn, today);
    if (state) { states[state] += 1; dueTotal += dueCents; paidTotal += paidCents; }
    return {
      entryId: period.entry.entryId, contractId: period.entry.contractId, values: period.values, annulled: period.annulled, revision: period.revision, createdAt: period.entry.createdAt, createdBy: period.entry.createdBy,
      receipts: own.map((receipt) => ({ entryId: receipt.entry.entryId, values: receipt.values, annulled: receipt.annulled, revision: receipt.revision, source: receipt.entry.source, bankVerified: receipt.entry.bankVerified, createdAt: receipt.entry.createdAt, createdBy: receipt.entry.createdBy })).sort((left, right) => right.values.paidOn.localeCompare(left.values.paidOn)),
      dueCents, paidCents, balanceCents: dueCents - paidCents, state,
    };
  }).sort((left, right) => right.values.periodFrom.localeCompare(left.values.periodFrom));
  return {
    tenantId,
    contract: contract ? { contractId: contract.payload.contractId ?? null, feeCents: contract.payload.feeCents ?? null, billingPeriod: contract.payload.billingPeriod ?? null } : null,
    periods: views,
    totals: { dueCents: dueTotal, paidCents: paidTotal, balanceCents: dueTotal - paidTotal, states, state: companyPaymentState(states, paidTotal) },
    log: [...entries].sort((left, right) => right.sequence - left.sequence),
    integrity: verifyPaymentLedger(entries, tenantId, head),
  };
}

const CHAIN_ATTEMPTS = 12;
/** A lock older than this was left by an interrupted request and may be taken over. */
export const CHAIN_LOCK_TTL_MS = 30_000;
const pause = (attempt: number) => new Promise((resolve) => setTimeout(resolve, Math.min(25 * (attempt + 1), 200)));
type Chain = { readonly sequence: number; readonly previousEntryHash: string | null };
type Work<R> = (entries: PaymentLedgerEntry[], chain: Chain) => Promise<{ readonly entry: PaymentLedgerEntry | null; readonly result: R }> | { readonly entry: PaymentLedgerEntry | null; readonly result: R };

/**
 * Takes the per-company lock on the head, reads the entries under it, lets `work` validate and build the next entry with the next
 * number and the previous hash, appends it and moves the head. The lock is released (with the head moved or not) in every case.
 */
async function withChain<R>(stores: PaymentStores, principal: Principal, tenantId: string, now: string, collisionCode: string, work: Work<R>): Promise<R> {
  const headStore = heads(stores); const entryStore = ledger(stores);
  for (let attempt = 0; attempt < CHAIN_ATTEMPTS; attempt += 1) {
    const current = await headStore.get(PLATFORM_TENANT_ID, tenantId);
    const state = current?.payload ?? { tenantId, sequence: 0, lastHash: null, pending: null, updatedAt: now };
    if (state.pending && Date.parse(now) - Date.parse(state.pending.since) < CHAIN_LOCK_TTL_MS) { await pause(attempt); continue; }
    let locked: { readonly version: number };
    try { locked = await headStore.put({ tenantId: PLATFORM_TENANT_ID, recordId: tenantId, payload: { ...state, tenantId, pending: { since: now, by: principal.userId }, updatedAt: now }, expectedVersion: current?.version, now }); }
    catch (error) { if (isWriteCollision(error)) { await pause(attempt); continue; } throw error; }
    const entries = await entriesOf(stores, tenantId);
    // An interrupted earlier write may have appended its entry without moving the head: it is adopted, it is the next number.
    const landed = state.pending ? entries.find((entry) => entry.sequence === state.sequence + 1 && entry.previousEntryHash === state.lastHash) : undefined;
    let next: { sequence: number; lastHash: string | null } = landed ? { sequence: landed.sequence, lastHash: landed.entryHash } : { sequence: state.sequence, lastHash: state.lastHash };
    try {
      const { entry, result } = await work(entries, { sequence: next.sequence + 1, previousEntryHash: next.lastHash });
      if (entry) {
        try { await entryStore.append({ tenantId: PLATFORM_TENANT_ID, recordId: recordId(tenantId, entry.entryId), payload: entry, now }); }
        catch (error) { if (isWriteCollision(error)) fail(collisionCode); throw error; }
        next = { sequence: entry.sequence, lastHash: entry.entryHash };
      }
      return result;
    } finally {
      await headStore.put({ tenantId: PLATFORM_TENANT_ID, recordId: tenantId, payload: { tenantId, sequence: next.sequence, lastHash: next.lastHash, pending: null, updatedAt: now }, expectedVersion: locked.version, now }).catch(() => undefined);
    }
  }
  return fail("ACCESS_PAYMENT_BUSY");
}

async function guard(stores: PaymentStores, principal: Principal, body: Record<string, unknown>): Promise<string> {
  ownerOnly(principal);
  const tenantId = companyId(body.tenantId);
  ledger(stores); heads(stores);
  if (!(await stores.companies.get(PLATFORM_TENANT_ID, tenantId))) fail("ACCESS_COMPANY_NOT_FOUND");
  return tenantId;
}

/** An amount due for a period of the contract; the same contract and period cannot be registered twice. */
export async function registerPeriod(stores: PaymentStores, principal: Principal, body: Record<string, unknown>, now = new Date().toISOString()): Promise<PeriodEntry> {
  const tenantId = await guard(stores, principal, body);
  const contractId = (await readSubscription(stores, tenantId))?.payload.contractId ?? fail("ACCESS_PAYMENT_CONTRACT_REQUIRED");
  const values = validatePeriod(object(body.period, "ACCESS_PAYMENT_INVALID"));
  // The identifier is made of contract and period: a second registration of the same period is refused, also at the same time.
  const entryId = `per-${short(`${contractId}|${values.periodFrom}|${values.periodTo}`)}`;
  return withChain(stores, principal, tenantId, now, "ACCESS_PAYMENT_PERIOD_EXISTS", (entries, chain) => {
    if (entries.some((entry) => entry.entryId === entryId)) fail("ACCESS_PAYMENT_PERIOD_EXISTS");
    const entry = sealed<PeriodEntry>({ kind: "PERIODO", entryId, tenantId, ...chain, contractId, values, createdAt: now, createdBy: principal.userId });
    return { entry, result: entry };
  });
}

/**
 * A payment received, registered by hand by the owner. requestId (one per opened form) makes a repeated submission harmless;
 * the same amount, date and reference already registered for the period is refused unless the owner confirms it.
 */
export async function registerReceipt(stores: PaymentStores, principal: Principal, body: Record<string, unknown>, now = new Date().toISOString()): Promise<{ readonly entry: ReceiptEntry; readonly repeated: boolean }> {
  const tenantId = await guard(stores, principal, body);
  const requestId = typeof body.requestId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(body.requestId) ? body.requestId : fail("ACCESS_PAYMENT_REQUEST_INVALID");
  const values = validateReceipt(object(body.receipt, "ACCESS_PAYMENT_INVALID"), italianDay(now));
  const entryId = `inc-${requestId}`;
  return withChain<{ readonly entry: ReceiptEntry; readonly repeated: boolean }>(stores, principal, tenantId, now, "ACCESS_PAYMENT_REQUEST_REUSED", (entries, chain) => {
    const existing = entries.find((entry) => entry.entryId === entryId);
    if (existing) {
      if (existing.kind === "INCASSO" && existing.periodEntryId === body.periodEntryId && canonical(existing.values) === canonical(values)) return { entry: null, result: { entry: existing, repeated: true } };
      fail("ACCESS_PAYMENT_REQUEST_REUSED");
    }
    const { periods, receipts } = effective(entries);
    const period = periods.find((item) => item.entry.entryId === body.periodEntryId) ?? fail("ACCESS_PAYMENT_PERIOD_NOT_FOUND");
    if (period.annulled) fail("ACCESS_PAYMENT_PERIOD_ANNULLED");
    const twin = receipts.some((receipt) => !receipt.annulled && receipt.entry.periodEntryId === period.entry.entryId && receipt.values.amountCents === values.amountCents && receipt.values.paidOn === values.paidOn && (receipt.values.reference ?? "") === (values.reference ?? ""));
    if (twin && body.confirmDuplicate !== true) fail("ACCESS_PAYMENT_DUPLICATE");
    const entry = sealed<ReceiptEntry>({ kind: "INCASSO", entryId, tenantId, ...chain, contractId: period.entry.contractId, periodEntryId: period.entry.entryId, values, source: "REGISTRAZIONE_MANUALE", bankVerified: false, createdAt: now, createdBy: principal.userId });
    return { entry, result: { entry, repeated: false } };
  });
}

/**
 * Correction or annulment of a period or a payment, never a deletion. expectedRevision is the revision the owner saw: a change
 * made in the meantime is refused, and two simultaneous corrections cannot both become revision N.
 */
export async function correctEntry(stores: PaymentStores, principal: Principal, body: Record<string, unknown>, now = new Date().toISOString()): Promise<CorrectionEntry> {
  const tenantId = await guard(stores, principal, body);
  const action = body.action === "CORREGGI" || body.action === "ANNULLA" ? body.action : fail("ACCESS_PAYMENT_CORRECTION_INVALID");
  const reason = text(body.reason, 500, "ACCESS_PAYMENT_REASON_REQUIRED");
  if (!reason || reason.length < 3) fail("ACCESS_PAYMENT_REASON_REQUIRED");
  return withChain(stores, principal, tenantId, now, "PERSISTENCE_VERSION_CONFLICT", (entries, chain) => {
    const { periods, receipts } = effective(entries);
    const target = [...periods, ...receipts].find((item) => item.entry.entryId === body.targetEntryId) ?? fail("ACCESS_PAYMENT_ENTRY_NOT_FOUND");
    if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision !== target.revision) fail("PERSISTENCE_VERSION_CONFLICT");
    let next: { values: PeriodValues | ReceiptValues; annulled: boolean };
    if (action === "ANNULLA") {
      if (target.annulled) fail("ACCESS_PAYMENT_ALREADY_ANNULLED");
      if (target.entry.kind === "PERIODO" && receipts.some((receipt) => !receipt.annulled && receipt.entry.periodEntryId === target.entry.entryId)) fail("ACCESS_PAYMENT_PERIOD_HAS_RECEIPTS");
      next = { values: target.values, annulled: true };
    } else {
      const input = object(body.values, "ACCESS_PAYMENT_INVALID");
      const values = target.entry.kind === "PERIODO" ? validatePeriod(input, target.values as PeriodValues) : validateReceipt(input, italianDay(now));
      if (!target.annulled && canonical(values) === canonical(target.values)) fail("ACCESS_PAYMENT_NO_CHANGE");
      if (target.entry.kind === "INCASSO" && target.annulled && periods.find((item) => item.entry.entryId === (target.entry as ReceiptEntry).periodEntryId)?.annulled) fail("ACCESS_PAYMENT_PERIOD_ANNULLED");
      next = { values, annulled: false };
    }
    const revision = target.revision + 1;
    const entry = sealed<CorrectionEntry>({ kind: "RETTIFICA", entryId: `${target.entry.entryId}.r${revision}`, tenantId, ...chain, targetEntryId: target.entry.entryId, revision, action, previous: { values: target.values, annulled: target.annulled }, next, reason, createdAt: now, createdBy: principal.userId });
    return { entry, result: entry };
  });
}
