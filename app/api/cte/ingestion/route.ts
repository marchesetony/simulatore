import { requestPrincipal } from "../../../lib/auth/request";
import { recordRuntimeAudit } from "../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../lib/persistence/adapter";
import { CTE_MAX_DOCUMENT_BYTES, createCteIngestion, getConfiguredCteOcrProvider, toPublicCteIngestion, type CteIngestionRepository } from "../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../lib/cte/ingestion-api";
import { uploadedFile } from "../../../lib/foundation/large-upload";
import { validateCteIngestion } from "../../../lib/cte/regulatory-workflow";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "READ");
    const records = await (runtimeRepositories().cteArchives as CteIngestionRepository).list(principal.tenantId);
    const requestedVector = new URL(request.url).searchParams.get("vector");
    const filtered = records.filter((record) => record.payload.status !== "APPROVED" && (requestedVector === null || requestedVector === "" || record.payload.vector === requestedVector || record.payload.vector === "UNKNOWN"));
    return Response.json({ ingestions: filtered.map(toPublicCteIngestion) }, { headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "WRITE");
    const repositories = runtimeRepositories();
    const file = await uploadedFile(request, repositories.documentStorage, principal.tenantId);
    if (!file) return cteError(new Error("CTE_FILE_REQUIRED"));
    let provider;
    let providerErrorCode;
    try { provider = getConfiguredCteOcrProvider(); } catch (error) { provider = undefined; const code = error instanceof Error ? error.message : ""; providerErrorCode = ["CTE_OCR_PROVIDER_NOT_CONFIGURED", "ANTHROPIC_API_KEY_MISSING", "ANTHROPIC_MODEL_MISSING", "ANTHROPIC_CTE_MAX_TOKENS_INVALID", "ANTHROPIC_CTE_TIMEOUT_INVALID"].includes(code) ? code as "CTE_OCR_PROVIDER_NOT_CONFIGURED" | "ANTHROPIC_API_KEY_MISSING" | "ANTHROPIC_MODEL_MISSING" | "ANTHROPIC_CTE_MAX_TOKENS_INVALID" | "ANTHROPIC_CTE_TIMEOUT_INVALID" : "CTE_OCR_PROVIDER_NOT_CONFIGURED"; }
    const ingestionRepository = repositories.cteArchives as CteIngestionRepository;
    const ingestion = await createCteIngestion({
      tenantId: principal.tenantId,
      fileName: file.fileName,
      contentType: file.contentType,
      bytes: file.bytes,
      maxBytes: CTE_MAX_DOCUMENT_BYTES,
      repository: ingestionRepository,
      storage: repositories.documentStorage,
      provider,
      providerErrorCode,
      idempotencyKey: request.headers.get("x-idempotency-key") ?? undefined,
    });
    // Tony 22/12/2026: every CTE read is validated at once; the verifiable record is kept per company.
    let validated = ingestion;
    if (ingestion.payload.status === "REVIEW_REQUIRED") {
      try {
        await validateCteIngestion({ tenantId: principal.tenantId, ingestionId: ingestion.recordId, trigger: "UPLOAD", actor: principal.userId, repository: ingestionRepository, validations: repositories.cteValidations });
        validated = await ingestionRepository.get(principal.tenantId, ingestion.recordId) ?? ingestion;
      } catch (error) { if (!(error instanceof Error && error.message === "CTE_REVIEW_CANDIDATE_UNAVAILABLE")) throw error; }
    }
    await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_DOCUMENT_UPLOAD", resourceType: "CTE_INGESTION", resourceId: ingestion.recordId, outcome: "ALLOWED", correlationId: "cte-ocr-ingestion-v1" });
    return Response.json({ ingestion: toPublicCteIngestion(validated) }, { status: 201, headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
