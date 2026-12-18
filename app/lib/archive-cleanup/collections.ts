/**
 * Tony (13/12/2026, «Bonifica archivi»): the only collections the archive cleanup may open. It deletes only bills (with
 * their PDF metadata and analyses), rejected official documents, retired PUN versions and regulatory values; it writes only
 * its own register. Every other listed collection is read to find links.
 */
export const ARCHIVE_CLEANUP_COLLECTIONS = ["bills", "document-metadata", "bill-analyses", "official-documents", "official-publications", "market-archives", "regulatory-values", "regulatory-approval-domains", "proposals", "proposal-snapshots", "proposal-presentations", "comparisons", "calculations", "cte-archives", "cte-records", "eligibility-overrides", "exports", "customer-bill-links", "cte-forcing-records", "archive-cleanup-register"] as const;
export type ArchiveCleanupCollectionName = (typeof ARCHIVE_CLEANUP_COLLECTIONS)[number];
