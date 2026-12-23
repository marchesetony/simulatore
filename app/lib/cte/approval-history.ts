// Tony 23/12/2026 12:49Z, «STORICO APPROVAZIONI CTE», punti 1–5 e 9: the history is read from the existing audit
// (audit-events) and from the CTE records, never from a second register. Who reads what is decided here, on the server:
// - the NEX owner (ADMIN of tenant_piattaforma): every company, the Area di Prova and the Control Room's own refused attempts;
//   read only (the approval routes refuse the owner, approval-access.ts);
// - the company administrator: only the company's own records. An attempt by one of its people on another company's CTE
//   shows «Azienda diversa» without that company or its CTE; an attempt from outside on its own CTE shows that it happened,
//   without the identity or the company of the person who tried;
// - anybody else: refused, and the refusal is recorded.

import type { AuthenticatedPrincipal } from "../auth/types";
import type { RuntimeRepositories } from "../persistence/adapter";
import type { AuditEvent, FilteredRecordRead, TenantRecord } from "../persistence/types";
import type { AccessAccount } from "../access/types";
import type { CteIngestionRecord } from "./ingestion";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "../access/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TEST_AREA_COMPANY_NAME, TEST_AREA_TENANT_ID } from "../access/test-area.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { CTE_APPROVAL_ACCESS_DENIED, CTE_APPROVAL_ACCESS_NOTICE, CTE_APPROVAL_DENIAL_LABEL, CTE_APPROVAL_OPERATION_LABEL, CTE_APPROVAL_REFUSED, recordCteApprovalDenial } from "./approval-access.ts";
import type { CteApprovalDenialReason, CteApprovalOperation } from "./approval-access";

export type CteApprovalHistoryKind = "APPROVATA" | "APPROVATA_CON_RISERVA" | "REVOCATA" | "RIFIUTATA" | "NEGATA";
export const CTE_APPROVAL_HISTORY_KINDS: readonly CteApprovalHistoryKind[] = ["APPROVATA", "APPROVATA_CON_RISERVA", "REVOCATA", "RIFIUTATA", "NEGATA"];
export const CTE_APPROVAL_HISTORY_KIND_LABEL: Readonly<Record<CteApprovalHistoryKind, string>> = {
  APPROVATA: "Approvata",
  APPROVATA_CON_RISERVA: "Approvata con riserva",
  REVOCATA: "Revoca dell'approvazione con riserva",
  RIFIUTATA: "Rifiutata",
  NEGATA: "Accesso negato",
};

const REFUSAL_LABEL: Readonly<Record<string, string>> = {
  CTE_APPROVAL_BLOCKED: "controlli di approvazione non superati (campi, revisione o punti da chiarire)",
  CTE_REVIEW_REQUIRED: "revisione della lettura non completata",
  CTE_EXPIRED: "CTE già scaduta",
  CTE_APPROVED_VALIDITY_OVERLAP: "stessa offerta già approvata per un periodo sovrapposto",
  CTE_ARCHIVE_ALREADY_EXISTS: "contratto già presente in archivio",
  CTE_RESERVED_APPROVAL_MOTIVATION_INVALID: "motivazione mancante o non valida",
  CTE_RESERVED_APPROVAL_VERSION_CHANGED: "documenti cambiati rispetto a quelli valutati",
  CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN: "anomalia non più aperta",
  CTE_RESERVED_APPROVAL_NOT_ALLOWED: "anomalia non approvabile con riserva",
  CTE_RESERVED_APPROVAL_NOT_FOUND: "approvazione da revocare non trovata o già revocata",
};

export interface CteApprovalHistoryEntry {
  readonly id: string;
  readonly at: string;
  readonly kind: CteApprovalHistoryKind;
  readonly operation: CteApprovalOperation | null;
  readonly operationLabel: string;
  /** Company owning the CTE, when the viewer may know it. */
  readonly companyTenantId: string | null;
  readonly companyName: string;
  readonly cteId: string | null;
  readonly cteName: string;
  readonly version: string | null;
  readonly userName: string;
  readonly userRole: string;
  /** NEX owner only: the company of the person who acted, when it is not the CTE's company. */
  readonly actorCompanyName: string | null;
  /** NEX owner only: the company of the person who acted. */
  readonly actorTenantId: string | null;
  readonly motivation: string | null;
  readonly outcome: string;
  readonly reason: CteApprovalDenialReason | null;
  readonly reasonLabel: string | null;
  readonly findingLabel: string | null;
  readonly automatic: boolean;
}

export interface CteApprovalHistoryFilters {
  readonly tenantId: string | null;
  readonly cteId: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly kind: CteApprovalHistoryKind | null;
  /** Page of the answer (from 1), MAX_ENTRIES events per page, newest first: every event stays reachable. */
  readonly page: number;
}

export interface CteApprovalHistoryView {
  readonly scope: "PIATTAFORMA" | "AZIENDA";
  readonly companies: readonly { readonly tenantId: string; readonly name: string }[];
  readonly ctes: readonly { readonly tenantId: string; readonly cteId: string; readonly name: string }[];
  readonly filters: CteApprovalHistoryFilters;
  readonly entries: readonly CteApprovalHistoryEntry[];
  readonly total: number;
  readonly truncated: boolean;
  readonly page: number;
  readonly pages: number;
  readonly pageSize: number;
  /** False when a read could not be completed: the screen says so and names what is missing (never presented as complete). */
  readonly complete: boolean;
  readonly incomplete: readonly string[];
}

const MAX_ENTRIES = 500;
/** Rows Supabase returns per request by default; a plain list() that reaches it may have been cut. */
const PROVIDER_ROW_LIMIT = 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TENANT = /^tenant_[a-z0-9-]+$/;
const SAFE_ID = /^[A-Za-z0-9._:-]{1,160}$/;
const fail = (code: string): never => { throw new Error(code); };
const text = (value: unknown, max = 256): string | null => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
const romeDate = (iso: string): string => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** CTE name and version written in the audit of an approval, so the history keeps them even if the CTE changes later. */
export function approvalAuditDetails(payload: CteIngestionRecord): Readonly<Record<string, string>> {
  const contract = payload.reviewedCandidate ?? payload.candidate;
  const details = { cteName: text(contract?.offer?.name) ?? text(payload.fileName), offerCode: text(contract?.offer?.code, 80), versione: text(contract?.version, 80), archiveId: text(payload.approvedArchiveId, 160) };
  // The audit refuses null values: a missing detail is left out.
  return Object.fromEntries(Object.entries(details).filter((entry): entry is [string, string] => entry[1] !== null));
}

function cteName(payload: CteIngestionRecord | undefined): string {
  const contract = payload?.reviewedCandidate ?? payload?.candidate;
  const name = text(contract?.offer?.name) ?? text(payload?.fileName);
  const supplier = text(contract?.supplier?.name, 120);
  return name ? supplier && !name.includes(supplier) ? `${name} · ${supplier}` : name : "CTE non più presente";
}

const LEVEL_LABEL: Readonly<Record<string, string>> = { AMMINISTRATORE: "Amministratore", DIRETTORE: "Direttore", AREA_MANAGER: "Direttore", AGENTE: "Agente", SUB_AGENTE: "Subagente" };
const ROLE_LABEL: Readonly<Record<string, string>> = { ADMIN: "Amministratore", ANALYST: "Direttore", VIEWER: "Agente o Subagente" };

export function parseCteApprovalHistoryFilters(params: URLSearchParams): CteApprovalHistoryFilters {
  const value = (name: string) => { const item = params.get(name); return item === null || item === "" ? null : item; };
  const tenantId = value("azienda"); const cteId = value("cte"); const from = value("dal"); const to = value("al"); const kind = value("esito");
  if (tenantId !== null && !TENANT.test(tenantId)) fail("CTE_APPROVAL_HISTORY_FILTER_INVALID");
  if (cteId !== null && !SAFE_ID.test(cteId)) fail("CTE_APPROVAL_HISTORY_FILTER_INVALID");
  if ((from !== null && !DATE.test(from)) || (to !== null && !DATE.test(to)) || (from && to && from > to)) fail("CTE_APPROVAL_HISTORY_FILTER_INVALID");
  if (kind !== null && !CTE_APPROVAL_HISTORY_KINDS.includes(kind as CteApprovalHistoryKind)) fail("CTE_APPROVAL_HISTORY_FILTER_INVALID");
  const pageText = value("pagina");
  if (pageText !== null && !/^[1-9]\d{0,5}$/.test(pageText)) fail("CTE_APPROVAL_HISTORY_FILTER_INVALID");
  return { tenantId, cteId, from, to, kind: kind as CteApprovalHistoryKind | null, page: pageText === null ? 1 : Number(pageText) };
}

type Repositories = Pick<RuntimeRepositories, "auditEvents" | "cteArchives" | "companies" | "accessAccounts" | "cteArchiveRepository" | "foundationMemberships">;

interface TenantData { readonly tenantId: string; readonly name: string; readonly events: readonly AuditEvent[]; readonly incomplete: readonly string[]; readonly ctes: ReadonlyMap<string, CteIngestionRecord>; readonly accounts: ReadonlyMap<string, AccessAccount> }

async function tenantData(repositories: Repositories, tenantId: string, name: string): Promise<TenantData> {
  // Filtered read of the approval events only, paged to the end (persistence FilteredRecordRead); a repository without it
  // falls back to list(), which on Supabase may stop at the server's row limit: then completeness cannot be asserted.
  const filtered = (repositories.auditEvents as Partial<FilteredRecordRead<AuditEvent>>).listWhere;
  const [audit, ctes, accounts] = await Promise.all([
    typeof filtered === "function" ? filtered.call(repositories.auditEvents, tenantId, "action", [...RELEVANT]) : repositories.auditEvents.list(tenantId).then((records) => ({ records, complete: records.length < PROVIDER_ROW_LIMIT })),
    (repositories.cteArchives.list(tenantId) as Promise<readonly TenantRecord<CteIngestionRecord>[]>),
    repositories.accessAccounts.list(tenantId).catch(() => [] as readonly TenantRecord<AccessAccount>[]),
  ]);
  const byId = new Map<string, CteIngestionRecord>();
  for (const record of ctes) if (record.payload && typeof record.payload.ingestionId === "string") { byId.set(record.payload.ingestionId, record.payload); if (record.payload.approvedArchiveId) byId.set(record.payload.approvedArchiveId, record.payload); }
  const incomplete: string[] = [];
  if (!audit.complete) incomplete.push(`${name}: eventi di audit non letti per intero`);
  // CTE and accounts give names only; at the provider row limit a name may be missing, which is said instead of guessed.
  if (ctes.length >= PROVIDER_ROW_LIMIT) incomplete.push(`${name}: elenco delle CTE oltre ${PROVIDER_ROW_LIMIT}, alcuni nomi potrebbero mancare`);
  if (accounts.length >= PROVIDER_ROW_LIMIT) incomplete.push(`${name}: elenco degli utenti oltre ${PROVIDER_ROW_LIMIT}, alcuni nomi potrebbero mancare`);
  return { tenantId, name, incomplete, events: audit.records.map((record) => record.payload), ctes: byId, accounts: new Map(accounts.map((record) => [record.payload.userId, record.payload])) };
}

const RELEVANT = new Set(["CTE_INGESTION_APPROVAL", "CTE_INGESTION_AUTO_APPROVAL", "CTE_RESERVED_APPROVAL", "CTE_RESERVED_APPROVAL_REVOKED", CTE_APPROVAL_REFUSED, CTE_APPROVAL_ACCESS_DENIED, CTE_APPROVAL_ACCESS_NOTICE]);
const operationOf = (value: unknown): CteApprovalOperation | null => typeof value === "string" && value in CTE_APPROVAL_OPERATION_LABEL ? value as CteApprovalOperation : null;
const reasonOf = (value: unknown): CteApprovalDenialReason | null => typeof value === "string" && value in CTE_APPROVAL_DENIAL_LABEL ? value as CteApprovalDenialReason : null;

/** One audit event as the viewer may see it, or null when it is not part of the approval history. */
function entryOf(event: AuditEvent, data: TenantData, platformViewer: boolean, names: ReadonlyMap<string, string>, cteOf: (tenantId: string, id: string) => CteIngestionRecord | undefined): CteApprovalHistoryEntry | null {
  if (!RELEVANT.has(event.action)) return null;
  const meta = event.metadata;
  const cte = event.resourceId ? data.ctes.get(event.resourceId) : undefined;
  // A resource that does not exist is named by the id that was requested, so the attempt stays readable.
  const missing = (id: string) => `${id} (non trovata)`;
  const account = event.principalId ? data.accounts.get(event.principalId) : undefined;
  const userName = account?.displayName ?? (event.principalId ? "Utente non più presente" : "—");
  const userRole = account ? LEVEL_LABEL[account.level] ?? account.level : event.role ? ROLE_LABEL[event.role] ?? event.role : "—";
  const base = { id: event.eventId, at: event.timestamp, companyTenantId: data.tenantId, companyName: data.name, cteId: event.resourceId ?? null, cteName: text(meta.cteName) ?? (event.resourceId ? cte ? cteName(cte) : missing(event.resourceId) : "—"), version: text(meta.versione) ?? null, userName, userRole, actorCompanyName: null, actorTenantId: platformViewer ? data.tenantId : null, motivation: null, reason: null, reasonLabel: null, findingLabel: null, automatic: false };
  const reserved = (id: unknown) => typeof id === "string" ? (cte as { reservedApprovals?: readonly { approvalId: string; findingLabel?: string; motivation?: string }[] } | undefined)?.reservedApprovals?.find((item) => item.approvalId === id) : undefined;
  switch (event.action) {
    case "CTE_INGESTION_APPROVAL":
    case "CTE_INGESTION_AUTO_APPROVAL": {
      if (event.outcome !== "ALLOWED" || meta.alreadyApproved === true) return null;
      const automatic = event.action === "CTE_INGESTION_AUTO_APPROVAL";
      const version = text(meta.versione) ?? (cte?.status === "APPROVED" ? text(cte.reviewedCandidate?.version, 80) : null);
      return { ...base, version, kind: "APPROVATA", operation: "APPROVA_CTE", operationLabel: automatic ? "Approvazione automatica (CTE verificata)" : CTE_APPROVAL_OPERATION_LABEL.APPROVA_CTE, outcome: automatic ? "Approvata automaticamente" : "Approvata", automatic };
    }
    case "CTE_RESERVED_APPROVAL":
    case "CTE_RESERVED_APPROVAL_REVOKED": {
      const revoke = event.action === "CTE_RESERVED_APPROVAL_REVOKED";
      const operation: CteApprovalOperation = revoke ? "REVOCA_RISERVA" : "APPROVA_CON_RISERVA";
      // Attempts refused before 23/12 12:49Z were recorded on this action with reason ROLE_NOT_COMPANY_ADMIN.
      if (event.outcome === "DENIED") return { ...base, cteName: "—", kind: "NEGATA", operation, operationLabel: CTE_APPROVAL_OPERATION_LABEL[operation], outcome: `Negata: ${CTE_APPROVAL_DENIAL_LABEL.RUOLO_NON_AUTORIZZATO}`, reason: "RUOLO_NON_AUTORIZZATO", reasonLabel: CTE_APPROVAL_DENIAL_LABEL.RUOLO_NON_AUTORIZZATO };
      if (event.outcome !== "ALLOWED") return null;
      const item = reserved(revoke ? meta.revocationId : meta.approvalId);
      const version = text(meta.versioneCte, 80);
      return { ...base, version: version ? `documenti ${version.slice(0, 12)}` : null, kind: revoke ? "REVOCATA" : "APPROVATA_CON_RISERVA", operation, operationLabel: CTE_APPROVAL_OPERATION_LABEL[operation], motivation: text(meta.motivation) ?? text(item?.motivation), findingLabel: text(item?.findingLabel) ?? text(meta.findingCode), outcome: revoke ? "Revocata" : "Approvata con riserva" };
    }
    case CTE_APPROVAL_REFUSED: {
      const operation = operationOf(meta.operation);
      const code = typeof meta.refusalCode === "string" ? meta.refusalCode : "";
      return { ...base, kind: "RIFIUTATA", operation, operationLabel: operation ? CTE_APPROVAL_OPERATION_LABEL[operation] : "—", outcome: `Rifiutata: ${REFUSAL_LABEL[code] ?? "controllo non superato"}`, findingLabel: text(meta.findingCode) };
    }
    case CTE_APPROVAL_ACCESS_DENIED: {
      const operation = operationOf(meta.operation);
      const reason = reasonOf(meta.reason);
      const owner = typeof meta.ownerTenantId === "string" ? meta.ownerTenantId : null;
      const reasonLabel = reason ? CTE_APPROVAL_DENIAL_LABEL[reason] : "Motivo non registrato";
      const crossCompany = owner !== null && owner !== data.tenantId;
      // Company view: the other company and its CTE are never named. NEX owner view: the CTE's company and the actor's one.
      const company = crossCompany ? platformViewer ? { companyTenantId: owner, companyName: names.get(owner) ?? owner, actorCompanyName: data.name } : { companyTenantId: null, companyName: "Altra azienda", actorCompanyName: null } : {};
      const foreignName = crossCompany && platformViewer && event.resourceId ? cteName(cteOf(owner as string, event.resourceId)) : null;
      return { ...base, ...company, cteName: crossCompany ? platformViewer ? foreignName as string : "CTE di un'altra azienda" : base.cteName, cteId: crossCompany && !platformViewer ? null : base.cteId, kind: "NEGATA", operation, operationLabel: operation ? CTE_APPROVAL_OPERATION_LABEL[operation] : "—", outcome: `Negata: ${reasonLabel}`, reason, reasonLabel };
    }
    case CTE_APPROVAL_ACCESS_NOTICE: {
      const operation = operationOf(meta.operation);
      const reason = reasonOf(meta.reason);
      const reasonLabel = reason ? CTE_APPROVAL_DENIAL_LABEL[reason] : "Motivo non registrato";
      const fromPlatform = meta.origin === "PIATTAFORMA";
      return { ...base, userName: fromPlatform ? "Proprietario della piattaforma" : "Utente di un'altra azienda", userRole: "—", kind: "NEGATA", operation, operationLabel: operation ? CTE_APPROVAL_OPERATION_LABEL[operation] : "—", outcome: `Negata: ${reasonLabel}`, reason, reasonLabel };
    }
    default: return null;
  }
}

/** Who may read the history, decided on the server. Refused attempts are recorded as CONSULTA_STORICO. */
export async function assertCteApprovalHistoryAccess(principal: AuthenticatedPrincipal, filters: CteApprovalHistoryFilters): Promise<"PIATTAFORMA" | "AZIENDA"> {
  if (principal.tenantId === PLATFORM_TENANT_ID && principal.role === "ADMIN") return "PIATTAFORMA";
  if (principal.role !== "ADMIN" || principal.tenantId === PLATFORM_TENANT_ID) {
    await recordCteApprovalDenial({ principal, operation: "CONSULTA_STORICO", reason: "RUOLO_NON_AUTORIZZATO", resourceId: null });
    fail("CTE_APPROVAL_HISTORY_FORBIDDEN");
  }
  if (filters.tenantId !== null && filters.tenantId !== principal.tenantId) {
    await recordCteApprovalDenial({ principal, operation: "CONSULTA_STORICO", reason: "AZIENDA_DIVERSA", resourceId: null });
    fail("CTE_APPROVAL_HISTORY_FORBIDDEN");
  }
  return "AZIENDA";
}

export async function cteApprovalHistory(input: { readonly principal: AuthenticatedPrincipal; readonly filters: CteApprovalHistoryFilters; readonly repositories: Repositories }): Promise<CteApprovalHistoryView> {
  const { principal, filters, repositories } = input;
  const scope = await assertCteApprovalHistoryAccess(principal, filters);
  const companyRecords = (await repositories.companies.list(PLATFORM_TENANT_ID).catch(() => [])).map((record) => record.payload);
  const names = new Map<string, string>(companyRecords.map((company) => [company.tenantId, company.name]));
  names.set(TEST_AREA_TENANT_ID, TEST_AREA_COMPANY_NAME);
  names.set(PLATFORM_TENANT_ID, "Control Room (proprietario NEX)");
  const tenants = scope === "PIATTAFORMA" ? [...new Set([...companyRecords.map((company) => company.tenantId), TEST_AREA_TENANT_ID, PLATFORM_TENANT_ID])] : [principal.tenantId];
  const data = await Promise.all(tenants.map((tenantId) => tenantData(repositories, tenantId, names.get(tenantId) ?? (tenantId === principal.tenantId ? "La tua azienda" : tenantId))));
  // The NEX owner sees a cross-company attempt once, from the actor's record (which names both companies): the owner's
  // notice of the same attempt is left out. A company administrator sees only its own records, each as described above.
  const actorAttempts = new Set(data.flatMap((item) => item.events.filter((event) => event.action === CTE_APPROVAL_ACCESS_DENIED).map((event) => String(event.metadata.attemptId ?? ""))));
  const all = data.flatMap((item) => item.events
    .filter((event) => !(scope === "PIATTAFORMA" && event.action === CTE_APPROVAL_ACCESS_NOTICE && actorAttempts.has(String(event.metadata.attemptId ?? ""))))
    .map((event) => entryOf(event, item, scope === "PIATTAFORMA", names, (tenantId, id) => scope === "PIATTAFORMA" ? data.find((other) => other.tenantId === tenantId)?.ctes.get(id) : undefined))
    .filter((entry): entry is CteApprovalHistoryEntry => entry !== null));
  const matches = (entry: CteApprovalHistoryEntry) => {
    if (filters.tenantId && entry.companyTenantId !== filters.tenantId && entry.actorTenantId !== filters.tenantId) return false;
    if (filters.cteId) { const cte = entry.cteId ? data.find((item) => item.tenantId === entry.companyTenantId)?.ctes.get(entry.cteId) : undefined; if (entry.cteId !== filters.cteId && cte?.ingestionId !== filters.cteId && cte?.approvedArchiveId !== filters.cteId) return false; }
    const day = romeDate(entry.at);
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;
    if (filters.kind && entry.kind !== filters.kind) return false;
    return true;
  };
  const filtered = all.filter(matches).sort((left, right) => right.at.localeCompare(left.at) || left.id.localeCompare(right.id));
  const ctes = data.flatMap((item) => [...new Set(item.ctes.values())].map((payload) => ({ tenantId: item.tenantId, cteId: payload.ingestionId, name: cteName(payload) })))
    .filter((cte) => !filters.tenantId || cte.tenantId === filters.tenantId)
    .sort((left, right) => left.name.localeCompare(right.name, "it"));
  const companies = scope === "PIATTAFORMA" ? tenants.filter((tenantId) => tenantId !== PLATFORM_TENANT_ID).map((tenantId) => ({ tenantId, name: names.get(tenantId) ?? tenantId })).sort((left, right) => left.name.localeCompare(right.name, "it")) : [{ tenantId: principal.tenantId, name: names.get(principal.tenantId) ?? "La tua azienda" }];
  const incomplete = data.flatMap((item) => item.incomplete);
  const pages = Math.max(1, Math.ceil(filtered.length / MAX_ENTRIES));
  const page = Math.min(filters.page, pages);
  return { scope, companies, ctes, filters, entries: filtered.slice((page - 1) * MAX_ENTRIES, page * MAX_ENTRIES), total: filtered.length, truncated: pages > 1, page, pages, pageSize: MAX_ENTRIES, complete: incomplete.length === 0, incomplete };
}
