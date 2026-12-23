// Approval of a CTE reading into the archive, shared by «Approva CTE» and by the automatic approval of a verified CTE.
//
// Tony (22/12/2026 14:43Z, correzione del validatore CTE): «Il sistema deve approvare automaticamente le CTE quando i dati
// essenziali sono completi, coerenti e verificabili attraverso documenti e regole applicabili» and «Mantieni i blocchi di
// sicurezza lato server per CTE realmente non determinabili o non conformi». The automatic path is the same server path as
// the operator's: approveCteIngestion re-checks the whole approval gate (required data, reading gaps, open findings,
// expiry) and refuses otherwise; afterwards the APPROVAL validation is recorded for the approved archive version, which is
// what the engine requires before using the CTE (validatedArchiveVersions).

import type { AuthenticatedPrincipal } from "../auth/types";
import type { RuntimeRepositories } from "../persistence/adapter";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { recordRuntimeAudit } from "../persistence/audit.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { approveCteArchive, createCteArchive } from "./archive/service.ts";
import type { ApproveCteIngestionResult, CteIngestionRepository } from "./ingestion";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { approveCteIngestion } from "./ingestion.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cteApprovalGate } from "./review.ts";
import type { CteRegulatoryCheckResult } from "./regulatory-check";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { validateCteIngestion } from "./regulatory-workflow.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "../access/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { approvalAuditDetails } from "./approval-history.ts";

type Repositories = Pick<RuntimeRepositories, "cteArchives" | "cteArchiveRepository" | "cteValidations">;

export async function approveCteIngestionIntoArchive(input: { readonly principal: AuthenticatedPrincipal; readonly ingestionId: string; readonly repositories: Repositories; readonly automatic?: boolean }): Promise<ApproveCteIngestionResult> {
  const { principal, repositories } = input;
  // Tony 23/12/2026 12:49Z, punto 11: the NEX owner never approves a CTE, by hand or automatically (defence in depth: the
  // routes refuse first and record the attempt).
  if (principal.tenantId === PLATFORM_TENANT_ID) throw new Error("CTE_APPROVAL_FORBIDDEN");
  const result = await approveCteIngestion({
    tenantId: principal.tenantId,
    ingestionId: input.ingestionId,
    actor: principal.userId,
    repository: repositories.cteArchives as CteIngestionRepository,
    archive: {
      // A previous attempt may have created the archive record and then stopped: reuse it instead of failing as a duplicate.
      create: async (archiveInput) => {
        try { return await createCteArchive(repositories.cteArchiveRepository, archiveInput); } catch (error) {
          const existing = error instanceof Error && error.message === "CTE_ARCHIVE_ALREADY_EXISTS" ? await repositories.cteArchiveRepository.get(archiveInput.tenantId, archiveInput.contract.cteId) : null;
          if (existing && !existing.deletedAt) return existing;
          throw error;
        }
      },
      approve: async (tenantId, archiveId, versionId, actor, decisionId, audit) => {
        const existing = await repositories.cteArchiveRepository.get(tenantId, archiveId);
        if (existing?.currentApprovedVersionId === versionId) return existing;
        return approveCteArchive(repositories.cteArchiveRepository, tenantId, archiveId, versionId, actor, decisionId, undefined, audit);
      },
    },
    approvalAudit: async (event) => { await recordRuntimeAudit({ tenantId: event.tenantId, principal, action: "CTE_STATUS_CHANGE", resourceType: "CTE_ARCHIVE", resourceId: event.archiveId, outcome: "ALLOWED", correlationId: "cte-ocr-ingestion-v1", metadata: { cteId: event.cteId, versionId: event.versionId, previousState: event.previousState, newState: event.newState, actor: event.actor, timestamp: event.timestamp, automatic: input.automatic === true } }); },
  });
  // Tony 22/12/2026: the validation that enabled the CTE stays in its history, with the approved archive version.
  if (!result.alreadyApproved) await validateCteIngestion({ tenantId: principal.tenantId, ingestionId: input.ingestionId, trigger: "APPROVAL", actor: principal.userId, repository: repositories.cteArchives as CteIngestionRepository, validations: repositories.cteValidations, archiveRepository: repositories.cteArchiveRepository });
  return result;
}

/**
 * Approves the CTE when the validation just recorded is «Verificata automaticamente» and the approval gate has no blocker.
 * Returns whether it approved; any refusal of the server path leaves the CTE in review, as it was.
 */
export async function autoApproveVerifiedCte(input: { readonly principal: AuthenticatedPrincipal; readonly ingestionId: string; readonly repositories: Repositories; readonly result: CteRegulatoryCheckResult }): Promise<boolean> {
  if (input.result.status !== "VERIFICATA" || input.result.outcome !== "VALIDATA") return false;
  if (input.principal.tenantId === PLATFORM_TENANT_ID) return false;
  const repository = input.repositories.cteArchives as CteIngestionRepository;
  const current = await repository.get(input.principal.tenantId, input.ingestionId);
  if (!current || current.payload.status !== "REVIEW_REQUIRED") return false;
  if (!cteApprovalGate({ ...current.payload, tenantId: input.principal.tenantId }).approvalReady) return false;
  try {
    const approved = await approveCteIngestionIntoArchive({ principal: input.principal, ingestionId: input.ingestionId, repositories: input.repositories, automatic: true });
    await recordRuntimeAudit({ tenantId: input.principal.tenantId, principal: input.principal, action: "CTE_INGESTION_AUTO_APPROVAL", resourceType: "CTE_INGESTION", resourceId: input.ingestionId, outcome: "ALLOWED", correlationId: "cte-regulatory-check-v2", metadata: { alreadyApproved: approved.alreadyApproved, ...approvalAuditDetails(approved.record.payload) } });
    return !approved.alreadyApproved;
  } catch (error) {
    if (error instanceof Error && ["CTE_APPROVAL_BLOCKED", "CTE_REVIEW_REQUIRED"].includes(error.message)) return false;
    throw error;
  }
}
