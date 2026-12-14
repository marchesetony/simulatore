import { createHash } from "node:crypto";
import type { AuthenticatedPrincipal } from "../auth/types";
import type { TenantRecord, TenantRecordRepository } from "../persistence/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "./types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TEST_AREA_TENANT_ID } from "./test-area.ts";
import type { Company } from "./types";

/**
 * Tony (12/12/2026, "CONTROL ROOM — PASSO 1, LOGIN E CONTROLLO DI SOSPENSIONE"): server-side checks for suspending and
 * reactivating a client company. Rules enforced here:
 * - the operational state is separate from the contract (Tony 8/12): its own record in the platform tenant, keyed by company;
 * - one decision used everywhere (every request, login, new sessions): a company is open when nothing is recorded (all the
 *   companies of today), closed when SUSPENDED, closed when the state cannot be read or is not valid (fail-closed);
 * - tenant_piattaforma is never closed: the platform owner can never lock themselves out;
 * - only the platform owner changes the state, typing the company name to confirm and giving a reason; the change is audited
 *   before it is written, kept in a history chained by SHA-256 and never overwrites a concurrent change;
 * - suspending revokes the open sessions of the company; nothing else is touched (no account, membership or data is changed),
 *   so reactivating gives back exactly the situation before, accounts suspended one by one included.
 * Storage: runtime_records (no migration). main (4949ba5) has no database adapter and never reads these collections.
 * Step 1 (Tony, 12/12): prepared and tested locally only; no route changes the state yet.
 */

export const COMPANY_STATUS_COLLECTION = "company-status";
export const COMPANY_STATUS_HISTORY_COLLECTION = "company-status-history";
export type CompanyOperationalState = "ACTIVE" | "SUSPENDED";
export type CompanyStatusAction = "SUSPEND" | "REACTIVATE";
export type CompanyAccessDecision = "ALLOWED" | "SUSPENDED" | "UNREADABLE";

interface Actor { readonly userId: string; readonly tenantId: string; readonly role: string }

export interface CompanyStatusRecord {
  readonly tenantId: string;
  readonly status: CompanyOperationalState;
  readonly reason: string;
  readonly changedAt: string;
  readonly changedBy: Actor;
}

export interface CompanyStatusHistoryEntry {
  readonly tenantId: string;
  /** Version of the status record produced by this change. */
  readonly statusVersion: number;
  readonly action: CompanyStatusAction;
  readonly previous: CompanyOperationalState;
  readonly next: CompanyOperationalState;
  readonly reason: string;
  readonly changedAt: string;
  readonly changedBy: Actor;
  readonly previousEntryHash: string | null;
  readonly entryHash: string;
}

export interface CompanyStatusAudit {
  readonly principal: Pick<AuthenticatedPrincipal, "userId" | "tenantId" | "role">;
  readonly action: "COMPANY_SUSPENDED" | "COMPANY_REACTIVATED";
  readonly tenantId: string;
  readonly reason: string;
  readonly at: string;
}

export interface CompanyStatusStores {
  readonly companies: Pick<TenantRecordRepository<Company>, "get">;
  readonly statuses: Pick<TenantRecordRepository<CompanyStatusRecord>, "get" | "put">;
  /** Read and append only. */
  readonly statusHistory: Pick<TenantRecordRepository<CompanyStatusHistoryEntry>, "get" | "list" | "append">;
  /** Written before any change: when it fails nothing is changed. */
  readonly audit: (event: CompanyStatusAudit) => Promise<void>;
  /** Revokes the open sessions of the company (runtime_sessions in production). */
  readonly revokeSessions?: (tenantId: string, at: string) => Promise<void>;
}

type Principal = Pick<AuthenticatedPrincipal, "userId" | "tenantId" | "role">;

const TENANT_PATTERN = /^tenant_[a-z0-9-]+$/;
const REASON_MIN = 5;
const REASON_MAX = 500;

function fail(code: string): never { throw new Error(code); }
function ownerOnly(principal: Principal): void { if (!(principal.tenantId === PLATFORM_TENANT_ID && principal.role === "ADMIN")) fail("ACCESS_DENIED"); }
function companyId(value: unknown): string {
  // The Area di Prova (reserved tenant, Tony 14/12) is not a client company and is never suspended.
  if (typeof value !== "string" || !TENANT_PATTERN.test(value) || value === PLATFORM_TENANT_ID || value === TEST_AREA_TENANT_ID) fail("ACCESS_COMPANY_REQUIRED");
  return value;
}
function clean(value: unknown): string { return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : ""; }

/** A stored state is used only when it is exactly what this module writes, for that company. */
export function validStatusRecord(tenantId: string, payload: unknown): payload is CompanyStatusRecord {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return record.tenantId === tenantId && (record.status === "ACTIVE" || record.status === "SUSPENDED") && typeof record.reason === "string" && typeof record.changedAt === "string" && typeof record.changedBy === "object" && record.changedBy !== null;
}

/** The single decision: nothing recorded = open; SUSPENDED = closed; anything not valid = closed. */
export function companyAccessDecision(tenantId: string, record: Pick<TenantRecord<unknown>, "payload"> | null): CompanyAccessDecision {
  if (tenantId === PLATFORM_TENANT_ID) return "ALLOWED";
  if (!TENANT_PATTERN.test(tenantId)) return "UNREADABLE";
  if (record === null) return "ALLOWED";
  if (!validStatusRecord(tenantId, record.payload)) return "UNREADABLE";
  return record.payload.status === "SUSPENDED" ? "SUSPENDED" : "ALLOWED";
}

/** Reads the state of the company of a session or login; a read that fails closes access. The platform tenant is never read. */
export async function readCompanyAccess(statuses: Pick<TenantRecordRepository<unknown>, "get">, tenantId: string): Promise<CompanyAccessDecision> {
  if (tenantId === PLATFORM_TENANT_ID) return "ALLOWED";
  let record: TenantRecord<unknown> | null;
  try { record = await statuses.get(PLATFORM_TENANT_ID, tenantId); } catch { return "UNREADABLE"; }
  return companyAccessDecision(tenantId, record);
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
export function statusEntryHash(entry: Omit<CompanyStatusHistoryEntry, "entryHash">): string { return createHash("sha256").update(canonical(entry), "utf8").digest("hex"); }
function historyRecordId(tenantId: string, version: number): string { return `${tenantId}.v${String(version).padStart(6, "0")}`; }

/**
 * Suspends or reactivates a client company. body: tenantId, action (SUSPEND | REACTIVATE), reason, confirmName (the company
 * name as shown), expectedVersion (the version of the state the owner saw; null when nothing was recorded).
 */
export async function changeCompanyStatus(stores: CompanyStatusStores, principal: Principal, body: Record<string, unknown>, now = new Date().toISOString()): Promise<{ readonly status: CompanyStatusRecord; readonly version: number; readonly entry: CompanyStatusHistoryEntry; readonly sessionsRevoked: boolean }> {
  ownerOnly(principal);
  const tenantId = companyId(body.tenantId);
  const action: CompanyStatusAction = body.action === "SUSPEND" || body.action === "REACTIVATE" ? body.action : fail("COMPANY_STATUS_ACTION_INVALID");
  const company = await stores.companies.get(PLATFORM_TENANT_ID, tenantId);
  if (!company) fail("ACCESS_COMPANY_NOT_FOUND");
  if (clean(body.confirmName) !== clean(company.payload.name)) fail("COMPANY_CONFIRMATION_MISMATCH");
  const reason = clean(body.reason);
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) fail("COMPANY_STATUS_REASON_REQUIRED");
  const expected = body.expectedVersion === null || body.expectedVersion === undefined ? null : Number.isSafeInteger(body.expectedVersion) && (body.expectedVersion as number) > 0 ? body.expectedVersion as number : fail("PERSISTENCE_VERSION_CONFLICT");
  const current = await stores.statuses.get(PLATFORM_TENANT_ID, tenantId);
  if (current && !validStatusRecord(tenantId, current.payload)) fail("COMPANY_STATUS_UNREADABLE");
  if ((current?.version ?? null) !== expected) fail("PERSISTENCE_VERSION_CONFLICT");
  const previous: CompanyOperationalState = current?.payload.status ?? "ACTIVE";
  const next: CompanyOperationalState = action === "SUSPEND" ? "SUSPENDED" : "ACTIVE";
  if (previous === next) fail(action === "SUSPEND" ? "COMPANY_ALREADY_SUSPENDED" : "COMPANY_NOT_SUSPENDED");
  const changedBy: Actor = { userId: principal.userId, tenantId: principal.tenantId, role: principal.role };
  // Audit first: when it cannot be written, nothing changes.
  await stores.audit({ principal, action: action === "SUSPEND" ? "COMPANY_SUSPENDED" : "COMPANY_REACTIVATED", tenantId, reason, at: now });
  const previousEntry = current ? await stores.statusHistory.get(PLATFORM_TENANT_ID, historyRecordId(tenantId, current.version)) : null;
  const payload: CompanyStatusRecord = { tenantId, status: next, reason, changedAt: now, changedBy };
  const saved = await stores.statuses.put({ tenantId: PLATFORM_TENANT_ID, recordId: tenantId, payload, expectedVersion: current?.version, now })
    .catch((error: unknown) => { throw error instanceof Error && /PERSISTENCE_VERSION_CONFLICT|PERSISTENCE_RECORD_ALREADY_EXISTS|^P0001$|^23505$/.test(error.message) ? new Error("PERSISTENCE_VERSION_CONFLICT") : error; });
  const unsigned: Omit<CompanyStatusHistoryEntry, "entryHash"> = { tenantId, statusVersion: saved.version, action, previous, next, reason, changedAt: now, changedBy, previousEntryHash: previousEntry?.payload.entryHash ?? null };
  const entry: CompanyStatusHistoryEntry = { ...unsigned, entryHash: statusEntryHash(unsigned) };
  try {
    await stores.statusHistory.append({ tenantId: PLATFORM_TENANT_ID, recordId: historyRecordId(tenantId, saved.version), payload: entry, now });
  } catch (error) {
    // No change without its history entry: the state goes back to what it was (the gap stays detectable by version).
    const restored: CompanyStatusRecord = current ? current.payload : { tenantId, status: "ACTIVE", reason: "Ripristino automatico: storico non registrato", changedAt: now, changedBy };
    await stores.statuses.put({ tenantId: PLATFORM_TENANT_ID, recordId: tenantId, payload: restored, expectedVersion: saved.version, now }).catch(() => undefined);
    throw error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message) ? error : new Error("COMPANY_STATUS_HISTORY_UNAVAILABLE");
  }
  // Open sessions stop at once anyway (every request reads the state); revoking them also ends them for good.
  let sessionsRevoked = false;
  if (next === "SUSPENDED" && stores.revokeSessions) sessionsRevoked = await stores.revokeSessions(tenantId, now).then(() => true, () => false);
  return { status: saved.payload, version: saved.version, entry, sessionsRevoked };
}

export interface StatusHistoryVerification { readonly verified: boolean; readonly problems: readonly string[] }

/** Each entry recomputes its own hash, points to the one before, versions follow each other and the last matches the state. */
export function verifyCompanyStatusHistory(entries: readonly CompanyStatusHistoryEntry[], current: { readonly version: number; readonly payload: CompanyStatusRecord } | null): StatusHistoryVerification {
  const problems: string[] = [];
  const sorted = [...entries].sort((left, right) => left.statusVersion - right.statusVersion);
  let previousHash: string | null = null; let previousNext: CompanyOperationalState = "ACTIVE"; let expectedVersion = 1;
  for (const entry of sorted) {
    const { entryHash, ...rest } = entry;
    if (statusEntryHash(rest) !== entryHash) problems.push(`HASH_MISMATCH:v${entry.statusVersion}`);
    if (entry.statusVersion !== expectedVersion) problems.push(`VERSION_GAP:v${expectedVersion}`);
    if (entry.previousEntryHash !== previousHash) problems.push(`CHAIN_BROKEN:v${entry.statusVersion}`);
    if (entry.previous !== previousNext) problems.push(`PREVIOUS_MISMATCH:v${entry.statusVersion}`);
    previousHash = entryHash; previousNext = entry.next; expectedVersion = entry.statusVersion + 1;
  }
  if (current) {
    const last = sorted.at(-1);
    if (!last || last.statusVersion !== current.version || last.next !== current.payload.status) problems.push("CURRENT_NOT_IN_HISTORY");
  } else if (sorted.length) problems.push("HISTORY_WITHOUT_STATE");
  return { verified: problems.length === 0, problems };
}

/** State, history (newest first) and its verification, for the platform owner only. */
export async function companyStatusView(stores: Pick<CompanyStatusStores, "companies" | "statuses" | "statusHistory">, principal: Principal, requestedTenantId: unknown): Promise<{ readonly tenantId: string; readonly status: CompanyOperationalState; readonly recorded: CompanyStatusRecord | null; readonly version: number | null; readonly history: readonly CompanyStatusHistoryEntry[]; readonly verification: StatusHistoryVerification }> {
  ownerOnly(principal);
  const tenantId = companyId(requestedTenantId);
  if (!(await stores.companies.get(PLATFORM_TENANT_ID, tenantId))) fail("ACCESS_COMPANY_NOT_FOUND");
  const current = await stores.statuses.get(PLATFORM_TENANT_ID, tenantId);
  if (current && !validStatusRecord(tenantId, current.payload)) fail("COMPANY_STATUS_UNREADABLE");
  const prefix = `${tenantId}.v`;
  const entries = (await stores.statusHistory.list(PLATFORM_TENANT_ID)).filter((record) => record.recordId.startsWith(prefix) && record.payload.tenantId === tenantId).map((record) => record.payload);
  return { tenantId, status: current?.payload.status ?? "ACTIVE", recorded: current?.payload ?? null, version: current?.version ?? null, history: [...entries].sort((left, right) => right.statusVersion - left.statusVersion), verification: verifyCompanyStatusHistory(entries, current) };
}
