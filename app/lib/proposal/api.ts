// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertInputSize, proposalFail } from "./integrity.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TEST_AREA_PDF_NOTICE, isTestAreaTenant } from "../access/test-area.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertProposalSnapshot } from "./service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { exportCsv, exportHtml, exportJson } from "../export/serialization.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { renderReceiptProposal } from "../export/receipt-pdf.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertExportAllowed, marketSourceKey, type MarketSources } from "../export/comparison-facts.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { parseProposalPresentation, presentationMatches, fallbackPresentation, type ProposalPresentation } from "./presentation.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { COMPANY_PROFILE_RECORD_ID } from "../company/profile.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { safeProposalFilename, assertProposalOutputSize } from "../export/serialization.ts";
import type { ProposalExportDocument } from "../export/types";
import type { ProposalExportFormat } from "./types";
import type { AuthenticatedPrincipal } from "../auth/types";
import { createHash } from "node:crypto";
import { runtimeRepositories } from "../persistence/adapter";
import { recordRuntimeAudit } from "../persistence/audit";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertCommerciallyActive } from "../calculation/engine.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertProposalInScope } from "./scope.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { companyProfileForProposal, readProposalReconstruction, recordPresentationEvidence } from "./reconstruction.ts";

export const PROPOSAL_CORRELATION_ID = "commercial-proposal-export-v1";

/** The special conditions of a forced offer, from its trace; none for any other offer. A trace that cannot be read stops the
 *  export rather than producing a forced offer's PDF without its conditions. */
export async function specialConditionCodesOf(repositories: Pick<ReturnType<typeof runtimeRepositories>, "cteForcingRecords">, tenantId: string, proposalId: string): Promise<readonly string[]> {
  const trace = await repositories.cteForcingRecords.get(tenantId, proposalId);
  if (!trace) return [];
  if (trace.payload.proposalId !== proposalId || trace.payload.tenantId !== tenantId) throw new Error("PROPOSAL_FORCING_TRACE_INVALID");
  return trace.payload.specialConditions.map((item) => item.code);
}

export async function readCanonicalProposal(tenantId: string, proposalId: string): Promise<{ readonly record: Awaited<ReturnType<ReturnType<typeof runtimeRepositories>["proposals"]["get"]>>; readonly proposal: ReturnType<typeof assertProposalSnapshot> }> {
  const record = await runtimeRepositories().proposals.get(tenantId, proposalId);
  if (!record) throw new Error("PROPOSAL_NOT_FOUND");
  if (record.recordId !== proposalId || record.payload.proposalId !== proposalId || record.payload.proposalFingerprint !== (record.payload.proposal as { readonly proposalFingerprint?: unknown }).proposalFingerprint) proposalFail("PROPOSAL_RECORD_INVALID");
  const proposal = assertProposalSnapshot(record.payload.proposal, tenantId);
  if (proposal.proposalId !== proposalId || proposal.proposalFingerprint !== record.payload.proposalFingerprint) proposalFail("PROPOSAL_RECORD_INVALID");
  return { record, proposal };
}

async function canonicalProposal(body: Record<string, unknown>, tenantId: string): Promise<ReturnType<typeof assertProposalSnapshot>> {
  const proposalId = body.proposalId;
  if (typeof proposalId !== "string" || !proposalId.trim()) throw new Error("PROPOSAL_ID_REQUIRED");
  return (await readCanonicalProposal(tenantId, proposalId)).proposal;
}

export function proposalError(error: unknown, fallback = "PROPOSAL_REQUEST_INVALID"): Response {
  const code = error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message) ? error.message : fallback;
  const status = code === "TENANT_ACCESS_DENIED" ? 403 : code.endsWith("NOT_FOUND") ? 404 : code.includes("MISMATCH") || code.includes("EXCLUDED") || code === "PROPOSAL_SAVING_NOT_DETERMINABLE" || code.startsWith("CTE_COMMERCIAL_") || code.startsWith("SOURCE_BILL_") ? 409 : 400;
  return Response.json({ error: { code, message: "Proposal request denied", correlationId: PROPOSAL_CORRELATION_ID } }, { status });
}

/**
 * Tony (31/10): the proposal PDF is laid out like a bill (scontrino), in Italian, with the company's logo and data. The
 * screen's figures come with the request; they are kept so the PDF can be downloaded again later.
 */
async function receiptPdf(proposal: Awaited<ReturnType<typeof canonicalProposal>>, tenantId: string, raw: unknown, repositories: ReturnType<typeof runtimeRepositories>): Promise<ProposalExportDocument> {
  const requested: ProposalPresentation | null = parseProposalPresentation(raw);
  if (requested && !presentationMatches(requested, proposal)) throw new Error("PROPOSAL_PRESENTATION_MISMATCH");
  const stored = await repositories.proposalPresentations.get(tenantId, proposal.proposalId).catch(() => null);
  const presentation: ProposalPresentation = requested ?? stored?.payload ?? fallbackPresentation(proposal);
  // Tony (19/12/2026, correzione 1): the commercial PDF with a saving is refused by the server when the overall comparison is
  // not documented (same rule as the screen); only the «prospetto tecnico parziale», without saving, can be issued.
  const gaps = assertExportAllowed("PDF", proposal, presentation);
  if (requested) await repositories.proposalPresentations.put({ tenantId, recordId: proposal.proposalId, payload: requested, ...(stored ? { expectedVersion: stored.version } : {}) }).catch(() => undefined);
  // Tony (13/12/2026, D5): what the customer is shown is kept beside the proposal's photograph (append-only, never
  // overwritten), and the PDF prints the company data and logo photographed with the proposal, not today's.
  const reconstruction = await readProposalReconstruction(repositories.proposalSnapshots, tenantId, proposal.proposalId);
  if (reconstruction) await recordPresentationEvidence(repositories.proposalSnapshots, { tenantId, proposalId: proposal.proposalId, presentation, now: new Date().toISOString() });
  const profile = companyProfileForProposal(reconstruction, (await repositories.companyProfiles.get(tenantId, COMPANY_PROFILE_RECORD_ID).catch(() => null))?.payload ?? null);
  // Tony (20/11/2026): a forced offer's PDF states the conditions applied, read from its trace (never from the request).
  // Tony (14/12/2026, «AREA DI PROVA»): PDFs generated in the Area di Prova say so on every page; commercial PDFs are unchanged.
  const marketSources = await marketSourcesOf(repositories, tenantId, proposal);
  const body = renderReceiptProposal(proposal, presentation, profile, await specialConditionCodesOf(repositories, tenantId, proposal.proposalId), { ...(isTestAreaTenant(tenantId) ? { testAreaNotice: TEST_AREA_PDF_NOTICE } : {}), gaps, marketSources });
  assertProposalOutputSize(body);
  return { format: "PDF", contentType: "application/pdf", filename: safeProposalFilename(proposal, "PDF"), body };
}

/**
 * Tony (19/12/2026, correzioni 4–6): the source of each market record the engine applied (PUN GME, PSV), read from the
 * archive by record and version; read-only, and a missing archive only leaves the source out of the PDF.
 */
async function marketSourcesOf(repositories: ReturnType<typeof runtimeRepositories>, tenantId: string, proposal: { readonly marketData: readonly { readonly recordId: string; readonly version: string }[] }): Promise<MarketSources> {
  if (!proposal.marketData?.length) return {};
  const wanted = new Set(proposal.marketData.map((item) => marketSourceKey(item.recordId, item.version)));
  const archives = await repositories.marketArchiveRepository.list(tenantId).catch(() => []);
  const sources: Record<string, { name: string; url?: string; publicationDate?: string | null; sha256?: string }> = {};
  for (const archive of archives) {
    const key = marketSourceKey(archive.record.recordId, archive.record.version);
    if (!wanted.has(key)) continue;
    sources[key] = { name: archive.record.source.name, url: archive.record.source.url, publicationDate: archive.record.publicationDate, ...(archive.record.source.sourceSha256 ? { sha256: archive.record.source.sourceSha256 } : {}) };
  }
  return sources;
}

export async function exportResponse(body: Record<string, unknown>, tenantId: string, format: ProposalExportFormat, principal?: AuthenticatedPrincipal): Promise<Response> {
  assertInputSize(body);
  const proposal = await canonicalProposal(body, tenantId);
  if (principal) await assertProposalInScope(principal, runtimeRepositories(), proposal);
  const repositories = runtimeRepositories();
  // Tony (19/12/2026, anomalia BTA6): with the BTA6 power quota not determinable only the partial PDF can be exported.
  if (format !== "PDF") assertExportAllowed(format, proposal, null);
  const document: ProposalExportDocument = format === "JSON" ? exportJson(proposal, tenantId) : format === "CSV" ? exportCsv(proposal, tenantId) : format === "HTML" ? exportHtml(proposal, tenantId) : await receiptPdf(proposal, tenantId, body.presentation, repositories);
  await assertCommerciallyActive(repositories.cteArchiveRepository, tenantId, proposal.cte.archiveId, proposal.cte.versionId);
  const contentFingerprint = createHash("sha256").update(document.body).digest("hex");
  await repositories.exports.put({ tenantId, recordId: `export_${contentFingerprint.slice(0, 32)}`, payload: { exportId: `export_${contentFingerprint.slice(0, 32)}`, proposalId: proposal.proposalId, format, contentFingerprint }, idempotencyKey: contentFingerprint });
  await recordRuntimeAudit({ tenantId, principal, action: "EXPORT_GENERATION", resourceType: "PROPOSAL_EXPORT", resourceId: `export_${contentFingerprint.slice(0, 32)}`, outcome: "ALLOWED", correlationId: PROPOSAL_CORRELATION_ID, metadata: { format, contentFingerprint } });
  const responseBody: BodyInit = typeof document.body === "string" ? document.body : document.body as unknown as ArrayBuffer;
  return new Response(responseBody, { status: 200, headers: { "content-type": document.contentType, "content-disposition": `attachment; filename="${document.filename}"`, "cache-control": "no-store" } });
}
