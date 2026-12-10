import { createHash, randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "../auth/types";
import type { TenantRecord, TenantRecordRepository } from "../persistence/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "./types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { SUBSCRIPTION_FIELDS } from "./company-subscription.ts";
import type { BillingPeriod, CompanySubscription, SubscriptionStatus } from "./company-subscription";
import type { AccessAccount, AccountLevel, Company } from "./types";

/**
 * Tony (8/12/2026, "GESTIONE ABBONAMENTI NELLA CONTROL ROOM"): the platform owner records, for each client company, the
 * subscription contract (payment state, start, expiry and renewal dates, maximum agents and sub-agents, administrative notes).
 * Rules enforced here, on the server:
 * - only the platform owner reads and changes the contract; company administrators and everybody else are refused;
 * - nothing is invented: a company without a recorded contract has none ("Non disponibile"), every field may stay empty, and the
 *   payment state is only what the owner chose (no payment integration, never "paid" by default);
 * - every change is kept in an append-only history with date, operator, previous and next values, chained by SHA-256 so that a
 *   missing or altered entry is detectable;
 * - the limits are applied when an agent or sub-agent is created, reactivated or moved to that level, also against concurrent
 *   requests (seat reservations with an optimistic version); accounts already over the limit are never suspended or touched;
 * - the payment state never suspends a company, blocks access or renews anything: the operational state stays separate.
 *
 * Storage: the generic runtime_records table already used by every collection (no migration). Production (main) does not know
 * these collections and never reads them.
 */

export const SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = ["PAGATO", "NON_PAGATO", "SCADUTO", "DA_VERIFICARE"];
export const BILLING_PERIODS: readonly BillingPeriod[] = ["MENSILE", "TRIMESTRALE", "SEMESTRALE", "ANNUALE"];
const MAX_CENTS = 100_000_000_000;
/** Tony (9/12/2026): euro amounts arrive as whole cents (the screen converts "1.234,56"); never negative, never fractional. */
export function cents(value: unknown, code: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_CENTS) fail(code);
  return value;
}
function contractCode(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") fail("ACCESS_CONTRACT_ID_INVALID");
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,59}$/.test(trimmed)) fail("ACCESS_CONTRACT_ID_INVALID");
  return trimmed;
}
export const SEAT_LEVELS = ["AGENTE", "SUB_AGENTE"] as const satisfies readonly AccountLevel[];
export type SeatLevel = (typeof SEAT_LEVELS)[number];
const MAX_SEATS = 100_000;
const MAX_NOTES = 2000;
/** A reservation not released (a request that died half-way) stops counting after this time. */
export const SEAT_RESERVATION_TTL_MS = 5 * 60_000;
const SEAT_LEDGER_ID = "seats";
const SEAT_ATTEMPTS = 4;

export interface CompanySubscriptionRecord extends CompanySubscription {
  readonly tenantId: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface SubscriptionHistoryEntry {
  readonly tenantId: string;
  /** Version of the subscription record produced by this change: 1 for the first recording. */
  readonly subscriptionVersion: number;
  readonly changedAt: string;
  readonly changedBy: { readonly userId: string; readonly tenantId: string; readonly role: string };
  readonly changedFields: readonly (keyof CompanySubscription)[];
  /** null when the contract was recorded for the first time (before, nothing was recorded). */
  readonly previous: CompanySubscription | null;
  readonly next: CompanySubscription;
  readonly previousEntryHash: string | null;
  readonly entryHash: string;
}

export interface SeatReservation { readonly reservationId: string; readonly userId: string; readonly level: SeatLevel; readonly reservedAt: string; readonly expiresAt: string }
export interface SeatLedger { readonly tenantId: string; readonly reservations: readonly SeatReservation[] }

export interface ContractStores {
  readonly companies: TenantRecordRepository<Company>;
  readonly accounts: TenantRecordRepository<AccessAccount>;
  readonly subscriptions?: TenantRecordRepository<CompanySubscriptionRecord>;
  /** Read and append only: no code path of the app can overwrite or delete an entry. */
  readonly subscriptionHistory?: Pick<TenantRecordRepository<SubscriptionHistoryEntry>, "get" | "list" | "append">;
  readonly seatLedger?: TenantRecordRepository<SeatLedger>;
}

type Principal = Pick<AuthenticatedPrincipal, "userId" | "tenantId" | "role">;

function fail(code: string): never { throw new Error(code); }
function ownerOnly(principal: Principal): void { if (!(principal.tenantId === PLATFORM_TENANT_ID && principal.role === "ADMIN")) fail("ACCESS_DENIED"); }
function companyId(value: unknown): string {
  if (typeof value !== "string" || !/^tenant_[a-z0-9-]+$/.test(value) || value === PLATFORM_TENANT_ID) fail("ACCESS_COMPANY_REQUIRED");
  return value;
}
function store<T>(value: T | undefined): T { return value ?? fail("ACCESS_CONTRACT_STORAGE_UNAVAILABLE"); }

function isoDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail("ACCESS_CONTRACT_DATE_INVALID");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) fail("ACCESS_CONTRACT_DATE_INVALID");
  return value;
}
function seats(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_SEATS) fail("ACCESS_CONTRACT_LIMIT_INVALID");
  return value;
}
function notes(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") fail("ACCESS_CONTRACT_NOTES_INVALID");
  const trimmed = value.replace(/\r\n/g, "\n").trim();
  if (trimmed.length > MAX_NOTES) fail("ACCESS_CONTRACT_NOTES_INVALID");
  return trimmed || null;
}

/** The contract exactly as sent; unknown fields are refused, missing fields mean "not recorded". */
export function validateSubscription(body: Record<string, unknown>): CompanySubscription {
  const input = typeof body.subscription === "object" && body.subscription !== null && !Array.isArray(body.subscription) ? body.subscription as Record<string, unknown> : fail("ACCESS_CONTRACT_INVALID");
  if (Object.keys(input).some((key) => !(SUBSCRIPTION_FIELDS as readonly string[]).includes(key))) fail("ACCESS_CONTRACT_INVALID");
  const status = input.status === null || input.status === undefined || input.status === "" ? null : SUBSCRIPTION_STATUSES.includes(input.status as SubscriptionStatus) ? input.status as SubscriptionStatus : fail("ACCESS_CONTRACT_STATUS_INVALID");
  const billingPeriod = input.billingPeriod === null || input.billingPeriod === undefined || input.billingPeriod === "" ? null : BILLING_PERIODS.includes(input.billingPeriod as BillingPeriod) ? input.billingPeriod as BillingPeriod : fail("ACCESS_CONTRACT_PERIOD_INVALID");
  const subscription: CompanySubscription = { contractId: contractCode(input.contractId), status, feeCents: cents(input.feeCents, "ACCESS_CONTRACT_FEE_INVALID"), billingPeriod, startsOn: isoDate(input.startsOn), expiresOn: isoDate(input.expiresOn), renewsOn: isoDate(input.renewsOn), maxAgents: seats(input.maxAgents), maxSubAgents: seats(input.maxSubAgents), notes: notes(input.notes) };
  if (subscription.startsOn && subscription.expiresOn && subscription.expiresOn < subscription.startsOn) fail("ACCESS_CONTRACT_DATES_INCOHERENT");
  if (subscription.startsOn && subscription.renewsOn && subscription.renewsOn < subscription.startsOn) fail("ACCESS_CONTRACT_DATES_INCOHERENT");
  return subscription;
}

/** Every field present, missing ones as null: contracts recorded before 9/12 have no identifier, fee or periodicity. */
export function plain(record: CompanySubscriptionRecord | CompanySubscription): CompanySubscription {
  return { contractId: record.contractId ?? null, feeCents: record.feeCents ?? null, billingPeriod: record.billingPeriod ?? null, status: record.status ?? null, startsOn: record.startsOn ?? null, expiresOn: record.expiresOn ?? null, renewsOn: record.renewsOn ?? null, maxAgents: record.maxAgents ?? null, maxSubAgents: record.maxSubAgents ?? null, notes: record.notes ?? null };
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
export function historyEntryHash(entry: Omit<SubscriptionHistoryEntry, "entryHash">): string {
  return createHash("sha256").update(canonical(entry), "utf8").digest("hex");
}
function historyRecordId(tenantId: string, version: number): string { return `${tenantId}.v${String(version).padStart(6, "0")}`; }

/** The contract of a company as recorded, or null when the owner never recorded one. */
export async function readSubscription(stores: Pick<ContractStores, "subscriptions">, tenantId: string): Promise<TenantRecord<CompanySubscriptionRecord> | null> {
  return stores.subscriptions ? stores.subscriptions.get(PLATFORM_TENANT_ID, tenantId) : null;
}

/**
 * The owner records or changes the contract. expectedVersion is the version the owner saw (null when none was recorded):
 * a contract changed in the meantime is refused, never overwritten.
 */
export async function updateCompanySubscription(stores: ContractStores, principal: Principal, body: Record<string, unknown>, now = new Date().toISOString()): Promise<{ readonly subscription: CompanySubscriptionRecord; readonly version: number; readonly entry: SubscriptionHistoryEntry | null }> {
  ownerOnly(principal);
  const tenantId = companyId(body.tenantId);
  const subscriptions = store(stores.subscriptions); const history = store(stores.subscriptionHistory);
  if (!(await stores.companies.get(PLATFORM_TENANT_ID, tenantId))) fail("ACCESS_COMPANY_NOT_FOUND");
  const next = validateSubscription(body);
  const expected = body.expectedVersion === null || body.expectedVersion === undefined ? null : Number.isSafeInteger(body.expectedVersion) && (body.expectedVersion as number) > 0 ? body.expectedVersion as number : fail("PERSISTENCE_VERSION_CONFLICT");
  const current = await subscriptions.get(PLATFORM_TENANT_ID, tenantId);
  if ((current?.version ?? null) !== expected) fail("PERSISTENCE_VERSION_CONFLICT");
  const previous = current ? plain(current.payload) : null;
  const changedFields = SUBSCRIPTION_FIELDS.filter((field) => (previous ? previous[field] : null) !== next[field]);
  if (current && changedFields.length === 0) return { subscription: current.payload, version: current.version, entry: null };
  const previousEntry = current ? await history.get(PLATFORM_TENANT_ID, historyRecordId(tenantId, current.version)) : null;
  const payload: CompanySubscriptionRecord = { ...next, tenantId, updatedAt: now, updatedBy: principal.userId };
  // The optimistic version makes concurrent changes fail instead of overwriting each other.
  const saved = await subscriptions.put({ tenantId: PLATFORM_TENANT_ID, recordId: tenantId, payload, expectedVersion: current?.version, now })
    .catch((error: unknown) => { throw isWriteCollision(error) ? new Error("PERSISTENCE_VERSION_CONFLICT") : error; });
  const unsigned: Omit<SubscriptionHistoryEntry, "entryHash"> = { tenantId, subscriptionVersion: saved.version, changedAt: now, changedBy: { userId: principal.userId, tenantId: principal.tenantId, role: principal.role }, changedFields, previous, next, previousEntryHash: previousEntry?.payload.entryHash ?? null };
  const entry: SubscriptionHistoryEntry = { ...unsigned, entryHash: historyEntryHash(unsigned) };
  try {
    await history.append({ tenantId: PLATFORM_TENANT_ID, recordId: historyRecordId(tenantId, saved.version), payload: entry, now });
  } catch (error) {
    // No change without its history entry: the contract goes back to what it was (the gap stays detectable by version).
    if (current) await subscriptions.put({ tenantId: PLATFORM_TENANT_ID, recordId: tenantId, payload: current.payload, expectedVersion: saved.version, now }).catch(() => undefined);
    throw error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message) ? error : new Error("ACCESS_CONTRACT_HISTORY_UNAVAILABLE");
  }
  return { subscription: saved.payload, version: saved.version, entry };
}

export interface HistoryVerification { readonly verified: boolean; readonly problems: readonly string[] }

/** Each entry recomputes its own hash, points to the one before, versions follow each other and the last matches the contract. */
export function verifySubscriptionHistory(entries: readonly SubscriptionHistoryEntry[], current: { readonly version: number; readonly payload: CompanySubscriptionRecord } | null): HistoryVerification {
  const problems: string[] = [];
  const sorted = [...entries].sort((left, right) => left.subscriptionVersion - right.subscriptionVersion);
  let previousHash: string | null = null; let previousNext: string | null = null; let expectedVersion = sorted[0]?.subscriptionVersion ?? 1;
  for (const entry of sorted) {
    const { entryHash, ...rest } = entry;
    if (historyEntryHash(rest) !== entryHash) problems.push(`HASH_MISMATCH:v${entry.subscriptionVersion}`);
    if (entry.subscriptionVersion !== expectedVersion) problems.push(`VERSION_GAP:v${expectedVersion}`);
    if (entry.previousEntryHash !== previousHash) problems.push(`CHAIN_BROKEN:v${entry.subscriptionVersion}`);
    // Compared field by field with missing fields as null: an entry written before a field existed is not a mismatch.
    if (previousNext !== null && canonical(entry.previous ? plain(entry.previous) : null) !== previousNext) problems.push(`PREVIOUS_MISMATCH:v${entry.subscriptionVersion}`);
    previousHash = entryHash; previousNext = canonical(plain(entry.next)); expectedVersion = entry.subscriptionVersion + 1;
  }
  if (current) {
    const last = sorted.at(-1);
    if (!last || last.subscriptionVersion !== current.version || canonical(plain(last.next)) !== canonical(plain(current.payload))) problems.push("CURRENT_NOT_IN_HISTORY");
  } else if (sorted.length) problems.push("HISTORY_WITHOUT_CONTRACT");
  return { verified: problems.length === 0, problems };
}

/** Contract, history (newest first) and its verification, for the platform owner only. */
export async function companyContract(stores: ContractStores, principal: Principal, requestedTenantId: unknown): Promise<{ readonly tenantId: string; readonly subscription: CompanySubscriptionRecord | null; readonly version: number | null; readonly history: readonly SubscriptionHistoryEntry[]; readonly verification: HistoryVerification }> {
  ownerOnly(principal);
  const tenantId = companyId(requestedTenantId);
  if (!(await stores.companies.get(PLATFORM_TENANT_ID, tenantId))) fail("ACCESS_COMPANY_NOT_FOUND");
  const current = await readSubscription(stores, tenantId);
  const prefix = `${tenantId}.v`;
  const entries = stores.subscriptionHistory ? (await stores.subscriptionHistory.list(PLATFORM_TENANT_ID)).filter((record) => record.recordId.startsWith(prefix) && record.payload.tenantId === tenantId).map((record) => record.payload) : [];
  return { tenantId, subscription: current?.payload ?? null, version: current?.version ?? null, history: [...entries].sort((left, right) => right.subscriptionVersion - left.subscriptionVersion), verification: verifySubscriptionHistory(entries, current) };
}

function isSeatLevel(level: AccountLevel): level is SeatLevel { return (SEAT_LEVELS as readonly string[]).includes(level); }
/**
 * A write lost against another one (version changed, record already there). Locally the message is the PERSISTENCE_* code; on
 * Supabase the client reports the code of the exception raised by runtime_put_record (P0001) or of the primary key (23505), as
 * already handled in customers/registry.ts. Collaudo 9/12: without P0001/23505 a concurrent write on Preview was not retried.
 */
export function isWriteCollision(error: unknown): boolean { return error instanceof Error && /^(?:PERSISTENCE_VERSION_CONFLICT|PERSISTENCE_RECORD_ALREADY_EXISTS|PERSISTENCE_APPEND_ONLY_CONFLICT|P0001|23505)$/.test(error.message); }
function retryable(error: unknown): boolean { return isWriteCollision(error); }

/**
 * Takes one seat of `level` for `userId` before the account becomes active. Returns null when the company has no limit for that
 * level (nothing recorded: nothing to enforce). The count is: active accounts of the level + reservations still running for
 * people not yet active + this one. The reservation is written with the version read before counting, so of two concurrent
 * requests only one can take the last seat; the other retries on the new state and is refused.
 */
export async function reserveSeat(stores: Pick<ContractStores, "accounts" | "subscriptions" | "seatLedger">, tenantId: string, level: AccountLevel, userId: string, now = new Date().toISOString()): Promise<SeatReservation | null> {
  if (!isSeatLevel(level)) return null;
  for (let attempt = 0; attempt < SEAT_ATTEMPTS; attempt += 1) {
    const contract = await readSubscription(stores, tenantId);
    const limit = level === "AGENTE" ? contract?.payload.maxAgents ?? null : contract?.payload.maxSubAgents ?? null;
    if (limit === null) return null;
    // Verifica 9/12: a limit altered outside the app (not a whole number) blocks instead of being read loosely.
    if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0) fail("ACCESS_CONTRACT_LIMIT_INVALID");
    const ledgerStore = store(stores.seatLedger);
    const ledger = await ledgerStore.get(tenantId, SEAT_LEDGER_ID);
    const accounts = (await stores.accounts.list(tenantId)).map((record) => record.payload);
    const active = new Set(accounts.filter((account) => account.level === level && account.status === "ACTIVE" && account.userId !== userId).map((account) => account.userId));
    const nowMs = Date.parse(now);
    const stored = Array.isArray(ledger?.payload?.reservations) ? ledger.payload.reservations : [];
    const running = stored.filter((item) => item && typeof item.userId === "string" && Date.parse(item.expiresAt) > nowMs);
    const pending = running.filter((item) => item.level === level && item.userId !== userId && !active.has(item.userId));
    if (active.size + pending.length + 1 > limit) fail(level === "AGENTE" ? "ACCESS_AGENT_LIMIT_REACHED" : "ACCESS_SUB_AGENT_LIMIT_REACHED");
    const reservation: SeatReservation = { reservationId: `seat_${randomUUID()}`, userId, level, reservedAt: now, expiresAt: new Date(nowMs + SEAT_RESERVATION_TTL_MS).toISOString() };
    try {
      await ledgerStore.put({ tenantId, recordId: SEAT_LEDGER_ID, payload: { tenantId, reservations: [...running.filter((item) => item.userId !== userId), reservation] }, expectedVersion: ledger?.version, now });
      return reservation;
    } catch (error) {
      if (!retryable(error)) throw error;
    }
  }
  return fail("ACCESS_SEAT_BUSY");
}

/** Frees the reservation once the account is active (or the operation failed); an expired one stops counting anyway. */
export async function releaseSeat(stores: Pick<ContractStores, "seatLedger">, tenantId: string, reservation: SeatReservation | null, now = new Date().toISOString()): Promise<void> {
  if (!reservation || !stores.seatLedger) return;
  for (let attempt = 0; attempt < SEAT_ATTEMPTS; attempt += 1) {
    const ledger = await stores.seatLedger.get(tenantId, SEAT_LEDGER_ID).catch(() => null);
    const stored = Array.isArray(ledger?.payload?.reservations) ? ledger.payload.reservations : [];
    if (!ledger || !stored.some((item) => item?.reservationId === reservation.reservationId)) return;
    const nowMs = Date.parse(now);
    const reservations = stored.filter((item) => item && item.reservationId !== reservation.reservationId && Date.parse(item.expiresAt) > nowMs);
    try { await stores.seatLedger.put({ tenantId, recordId: SEAT_LEDGER_ID, payload: { tenantId, reservations }, expectedVersion: ledger.version, now }); return; }
    catch (error) { if (!retryable(error)) return; }
  }
}

/** Runs `operation` holding a seat of `level` for `userId`; the seat is always released at the end. */
export async function withSeat<T>(stores: Pick<ContractStores, "accounts" | "subscriptions" | "seatLedger">, tenantId: string, level: AccountLevel, userId: string, now: string, operation: () => Promise<T>): Promise<T> {
  const reservation = await reserveSeat(stores, tenantId, level, userId, now);
  try { return await operation(); }
  finally { await releaseSeat(stores, tenantId, reservation, now); }
}
