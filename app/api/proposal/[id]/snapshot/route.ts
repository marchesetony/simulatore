import { requestPrincipal } from "../../../../lib/auth/request";
import { proposalError } from "../../../../lib/proposal/api";
import { assertProposalInScope } from "../../../../lib/proposal/scope";
import { runtimeRepositories } from "../../../../lib/persistence/adapter";
import { readProposalReconstruction, verifyProposalReconstruction } from "../../../../lib/proposal/reconstruction";

export const runtime = "nodejs";

// Tony (13/12/2026, D5): a proposal stays consultable from its photograph, even after the bill, the CTE or the official
// records it came from have been deleted. Read-only; the integrity and reproducibility check is returned with it.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const principal = await requestPrincipal(request, "READ");
    const { id } = await context.params;
    const repositories = runtimeRepositories();
    const snapshot = await readProposalReconstruction(repositories.proposalSnapshots, principal.tenantId, id);
    if (!snapshot) throw new Error("PROPOSAL_RECONSTRUCTION_NOT_FOUND");
    await assertProposalInScope(principal, repositories, snapshot.proposal);
    return Response.json({ snapshot, check: verifyProposalReconstruction(snapshot) }, { headers: { "cache-control": "no-store, private" } });
  } catch (error) { return proposalError(error); }
}
