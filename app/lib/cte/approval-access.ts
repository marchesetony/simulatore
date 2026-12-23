// Tony 23/12/2026 12:49Z, «STORICO APPROVAZIONI E AUDIT ACCESSI NEGATI», punti 6–11: one server-side check for the three CTE
// approval operations («Approva CTE», «Approva con riserva», «Revoca approvazione»), which records every refused attempt in
// the existing audit (no second audit system) before refusing, and never touches the CTE.
//
// - Who may act: «Approva CTE» the company's Amministratore or Direttore (the WRITE level the route always required);
//   «Approva con riserva» and its revocation only the Amministratore of the company owning the CTE (reserved-approval.ts).
//   The NEX owner (tenant_piattaforma) may do none of the three: the Control Room consults, it never approves.
// - Permission: the foundation membership of the person in that company (status and permissions, the existing records). A
//   membership that is no longer ACTIVE, revoked, or without the permission the operation needs refuses the operation even if
//   the session still carries the role. A person without a membership record keeps the behaviour of the role alone (accounts
//   created before the memberships existed): reported as a residual point, not invented as a refusal.
// - Resource: the CTE is looked up only in the caller's company. When it is not there, the server checks — without reading
//   it — whether it belongs to another company, to classify the attempt; the caller always gets «CTE non trovata».
// - The audit refuses null values and keys naming secrets: absent facts are left out, never written as null.
// - What is stored: identity, role, company, operation, resource id, date, reason and an attempt id; never a token, a password,
//   a cookie or the request body (the audit refuses such keys). In a cross-company attempt the owning company receives a notice
//   without the identity or the company of the person who tried; the NEX owner joins the two by the attempt id.

import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "../auth/types";
import type { RuntimeRepositories } from "../persistence/adapter";
import type { CteIngestionRepository } from "./ingestion";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { recordRuntimeAudit } from "../persistence/audit.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "../access/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TEST_AREA_TENANT_ID } from "../access/test-area.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { canApproveWithReserve } from "../access/reserved-approval.ts";

export type CteApprovalOperation = "APPROVA_CTE" | "APPROVA_CON_RISERVA" | "REVOCA_RISERVA" | "CONSULTA_STORICO";
export type CteApprovalDenialReason = "RUOLO_NON_AUTORIZZATO" | "AZIENDA_DIVERSA" | "PERMESSO_MANCANTE_O_REVOCATO" | "RISORSA_NON_ACCESSIBILE";

export const CTE_APPROVAL_OPERATION_LABEL: Readonly<Record<CteApprovalOperation, string>> = {
  APPROVA_CTE: "Approva CTE",
  APPROVA_CON_RISERVA: "Approva con riserva",
  REVOCA_RISERVA: "Revoca approvazione con riserva",
  CONSULTA_STORICO: "Consulta storico approvazioni",
};
export const CTE_APPROVAL_DENIAL_LABEL: Readonly<Record<CteApprovalDenialReason, string>> = {
  RUOLO_NON_AUTORIZZATO: "Ruolo non autorizzato",
  AZIENDA_DIVERSA: "Azienda diversa",
  PERMESSO_MANCANTE_O_REVOCATO: "Permesso mancante o revocato",
  RISORSA_NON_ACCESSIBILE: "Risorsa non accessibile",
};

/** Audit actions (existing audit-events collection). */
export const CTE_APPROVAL_ACCESS_DENIED = "CTE_APPROVAL_ACCESS_DENIED";
/** Written in the company owning the CTE when somebody from outside tried: no identity, no company of the caller. */
export const CTE_APPROVAL_ACCESS_NOTICE = "CTE_APPROVAL_ACCESS_NOTICE";
/** An authorised person was refused by the checks of the operation itself (gate, version, anomaly): «Rifiutata». */
export const CTE_APPROVAL_REFUSED = "CTE_APPROVAL_REFUSED";
export const CTE_APPROVAL_ACCESS_CORRELATION = "cte-approval-access-v1";

/** The existing membership permission each operation needs (foundation/memberships.ts). */
const REQUIRED_PERMISSION: Readonly<Record<Exclude<CteApprovalOperation, "CONSULTA_STORICO">, string>> = {
  APPROVA_CTE: "document:manage",
  APPROVA_CON_RISERVA: "tenant:manage",
  REVOCA_RISERVA: "tenant:manage",
};

const SAFE_ID = /^[A-Za-z0-9._:-]{1,160}$/;
const fail = (code: string): never => { throw new Error(code); };

export function cteApprovalRoleAllowed(principal: Pick<AuthenticatedPrincipal, "role" | "tenantId">, operation: Exclude<CteApprovalOperation, "CONSULTA_STORICO">): boolean {
  if (principal.tenantId === PLATFORM_TENANT_ID) return false; // punto 11: the NEX owner never approves
  if (operation === "APPROVA_CTE") return principal.role === "ADMIN" || principal.role === "ANALYST";
  return canApproveWithReserve(principal, principal.tenantId);
}

type Repositories = Pick<RuntimeRepositories, "cteArchives" | "cteArchiveRepository" | "companies" | "foundationMemberships" | "accessAccounts">;

/** "OK", "REVOKED" (no longer active, revoked or without the permission) or "NOT_RECORDED" (no membership record at all: refused too). */
export async function cteApprovalPermission(repositories: Pick<Repositories, "foundationMemberships" | "accessAccounts">, principal: AuthenticatedPrincipal, operation: Exclude<CteApprovalOperation, "CONSULTA_STORICO">): Promise<"OK" | "REVOKED" | "NOT_RECORDED"> {
  const account = await repositories.accessAccounts.get(principal.tenantId, principal.userId).catch(() => null);
  if (account && account.payload.status !== "ACTIVE") return "REVOKED";
  const membership = (await repositories.foundationMemberships.list(principal.tenantId)).find((record) => record.payload.userId === principal.userId)?.payload;
  if (!membership) return "NOT_RECORDED";
  if (membership.status !== "ACTIVE" || membership.revokedAt) return "REVOKED";
  return (membership.permissions as readonly string[]).includes(REQUIRED_PERMISSION[operation]) ? "OK" : "REVOKED";
}

async function ownIngestionId(repositories: Repositories, tenantId: string, id: string): Promise<string | null> {
  if (!SAFE_ID.test(id)) return null;
  const repository = repositories.cteArchives as CteIngestionRepository;
  if (await repository.get(tenantId, id)) return id;
  return (await repository.list(tenantId)).find((record) => record.payload.approvedArchiveId === id)?.payload.ingestionId ?? null;
}

/** The company owning a CTE id outside the caller's company, if any. Only existence is checked; nothing is read or returned. */
export async function foreignCteOwner(repositories: Repositories, ownTenantId: string, id: string): Promise<string | null> {
  if (!SAFE_ID.test(id)) return null;
  const companies = (await repositories.companies.list(PLATFORM_TENANT_ID).catch(() => [])).map((record) => record.payload.tenantId);
  const tenants = [...new Set([...companies, TEST_AREA_TENANT_ID])].filter((tenantId) => tenantId !== ownTenantId && tenantId !== PLATFORM_TENANT_ID);
  for (const tenantId of tenants) {
    if (await (repositories.cteArchives as CteIngestionRepository).get(tenantId, id).catch(() => null)) return tenantId;
    if (await repositories.cteArchiveRepository.get(tenantId, id).catch(() => null)) return tenantId;
  }
  return null;
}

/** Records a refused attempt (and, across companies, the notice for the owner). Never throws: the refusal goes on anyway. */
export async function recordCteApprovalDenial(input: { readonly principal: AuthenticatedPrincipal; readonly operation: CteApprovalOperation; readonly reason: CteApprovalDenialReason; readonly resourceId: string | null; readonly ownerTenantId?: string | null; readonly attemptId?: string }): Promise<string> {
  const attemptId = input.attemptId ?? `tentativo_${randomUUID()}`;
  const resourceId = input.resourceId && SAFE_ID.test(input.resourceId) ? input.resourceId : undefined;
  const owner = input.ownerTenantId && input.ownerTenantId !== input.principal.tenantId ? input.ownerTenantId : null;
  try {
    await recordRuntimeAudit({ tenantId: input.principal.tenantId, principal: input.principal, action: CTE_APPROVAL_ACCESS_DENIED, resourceType: "CTE_INGESTION", ...(resourceId ? { resourceId } : {}), outcome: "DENIED", correlationId: CTE_APPROVAL_ACCESS_CORRELATION, metadata: { operation: input.operation, reason: input.reason, attemptId, ...(owner ? { ownerTenantId: owner } : {}), resourceValid: resourceId !== undefined } });
  } catch { console.error("cte-approval-denial-audit-failure", { reason: input.reason }); }
  if (owner) {
    try {
      await recordRuntimeAudit({ tenantId: owner, action: CTE_APPROVAL_ACCESS_NOTICE, resourceType: "CTE_INGESTION", ...(resourceId ? { resourceId } : {}), outcome: "DENIED", correlationId: CTE_APPROVAL_ACCESS_CORRELATION, metadata: { operation: input.operation, reason: input.reason, attemptId, origin: input.principal.tenantId === PLATFORM_TENANT_ID ? "PIATTAFORMA" : "ALTRA_AZIENDA" } });
    } catch { console.error("cte-approval-notice-audit-failure", { reason: input.reason }); }
  }
  return attemptId;
}

const DENIAL_CODE: Readonly<Record<CteApprovalDenialReason, string>> = {
  RUOLO_NON_AUTORIZZATO: "CTE_APPROVAL_FORBIDDEN",
  PERMESSO_MANCANTE_O_REVOCATO: "CTE_APPROVAL_PERMISSION_REVOKED",
  // Never tell the caller that the CTE exists in another company.
  AZIENDA_DIVERSA: "CTE_INGESTION_NOT_FOUND",
  RISORSA_NON_ACCESSIBILE: "CTE_INGESTION_NOT_FOUND",
};

/**
 * The check every approval route runs first, on the session principal. Returns the ingestion id in the caller's company, or
 * records the refusal and throws. Order: another company's CTE (or the NEX owner) → role → permission → resource.
 */
export async function authorizeCteApproval(input: { readonly principal: AuthenticatedPrincipal; readonly operation: Exclude<CteApprovalOperation, "CONSULTA_STORICO">; readonly requestedId: string; readonly repositories: Repositories }): Promise<string> {
  const { principal, operation, requestedId, repositories } = input;
  const platform = principal.tenantId === PLATFORM_TENANT_ID;
  const own = platform ? null : await ownIngestionId(repositories, principal.tenantId, requestedId);
  const foreign = own ? null : await foreignCteOwner(repositories, principal.tenantId, requestedId);
  let reason: CteApprovalDenialReason | null = null;
  if (platform || !cteApprovalRoleAllowed(principal, operation)) reason = foreign && !platform ? "AZIENDA_DIVERSA" : "RUOLO_NON_AUTORIZZATO";
  else if (foreign) reason = "AZIENDA_DIVERSA";
  // Tony 23/12/2026 14:26Z (rilascio): the membership is now mandatory. Checked read-only on the real database the same day:
  // every active company user has an ACTIVE foundation membership with the needed permission, so nobody legitimate is excluded.
  else if (await cteApprovalPermission(repositories, principal, operation) !== "OK") reason = "PERMESSO_MANCANTE_O_REVOCATO";
  else if (!own) reason = "RISORSA_NON_ACCESSIBILE";
  if (reason) {
    await recordCteApprovalDenial({ principal, operation, reason, resourceId: requestedId, ownerTenantId: foreign });
    // The reserved-approval screens already explain this code; keep it for those two operations.
    fail(reason === "RUOLO_NON_AUTORIZZATO" && operation !== "APPROVA_CTE" ? "CTE_RESERVED_APPROVAL_FORBIDDEN" : DENIAL_CODE[reason]);
  }
  return own as string;
}

/** Codes of the operation's own checks that make an authorised attempt «Rifiutata» in the history. */
export const CTE_APPROVAL_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "CTE_APPROVAL_BLOCKED", "CTE_REVIEW_REQUIRED", "CTE_EXPIRED", "CTE_APPROVED_VALIDITY_OVERLAP", "CTE_ARCHIVE_ALREADY_EXISTS",
  "CTE_RESERVED_APPROVAL_MOTIVATION_INVALID", "CTE_RESERVED_APPROVAL_VERSION_CHANGED", "CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN", "CTE_RESERVED_APPROVAL_NOT_ALLOWED", "CTE_RESERVED_APPROVAL_NOT_FOUND",
]);

/** Records «Rifiutata» for an authorised attempt the operation refused; never throws, never writes the CTE. */
export async function recordCteApprovalRefusal(input: { readonly principal: AuthenticatedPrincipal; readonly operation: Exclude<CteApprovalOperation, "CONSULTA_STORICO">; readonly ingestionId: string; readonly error: unknown; readonly findingCode?: string | null }): Promise<void> {
  const code = input.error instanceof Error ? input.error.message : "";
  if (!CTE_APPROVAL_REFUSAL_CODES.has(code)) return;
  try {
    await recordRuntimeAudit({ tenantId: input.principal.tenantId, principal: input.principal, action: CTE_APPROVAL_REFUSED, resourceType: "CTE_INGESTION", resourceId: input.ingestionId, outcome: "DENIED", correlationId: CTE_APPROVAL_ACCESS_CORRELATION, metadata: { operation: input.operation, refusalCode: code, ...(input.findingCode ? { findingCode: input.findingCode } : {}) } });
  } catch { console.error("cte-approval-refusal-audit-failure", { code }); }
}
