import { createHash } from "node:crypto";
import { requestPrincipal } from "../../../../../lib/auth/request";
import { recordRuntimeAudit } from "../../../../../lib/persistence/audit";
import { runtimeRepositories } from "../../../../../lib/persistence/adapter";
import { toPublicCteIngestion, type CteIngestionRepository } from "../../../../../lib/cte/ingestion";
import { cteError, CTE_INGESTION_HEADERS } from "../../../../../lib/cte/ingestion-api";
import { uploadedFile } from "../../../../../lib/foundation/large-upload";
import { addCteSourceDocument, resolveCteIngestionId } from "../../../../../lib/cte/regulatory-workflow";

export const runtime = "nodejs";
export const maxDuration = 120;
type Context = { readonly params: Promise<{ readonly id: string }> };

/** Tony 22/12/2026: «Allega Scheda sintetica»: attaches the Scheda sintetica, an attachment or the seller's clarification to a CTE (?role=SCHEDA_SINTETICA|ALLEGATO|CHIARIMENTO). Original kept, SHA-256 recorded; «Rivalida CTE» re-checks. */
export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "WRITE");
    const { id: requestedId } = await context.params;
    const repositories = runtimeRepositories();
    const file = await uploadedFile(request, repositories.documentStorage, principal.tenantId);
    if (!file) throw new Error("CTE_FILE_REQUIRED");
    const repository = repositories.cteArchives as CteIngestionRepository;
    const id = await resolveCteIngestionId(repository, principal.tenantId, requestedId);
    const role = new URL(request.url).searchParams.get("role") ?? "";
    const record = await addCteSourceDocument({ tenantId: principal.tenantId, ingestionId: id, role, fileName: file.fileName, contentType: file.contentType, bytes: file.bytes, actor: principal.userId, repository, storage: repositories.documentStorage });
    const sha256 = createHash("sha256").update(file.bytes).digest("hex");
    const attached = record.payload.sourceDocuments?.find((item) => item.sha256 === sha256) ?? null;
    await recordRuntimeAudit({ tenantId: principal.tenantId, principal, action: "CTE_SOURCE_DOCUMENT_ADDED", resourceType: "CTE_INGESTION", resourceId: id, outcome: "ALLOWED", correlationId: "cte-regulatory-check-v1", metadata: { role: attached?.role ?? role, sha256 } });
    return Response.json({ ingestion: toPublicCteIngestion(record), sourceDocumentId: attached?.documentId ?? null }, { status: 201, headers: CTE_INGESTION_HEADERS });
  } catch (error) { return cteError(error); }
}
