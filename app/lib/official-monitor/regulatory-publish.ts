import type { OfficialDocumentRecord } from "./documents";
import { regulatoryUploadRecords, type RegulatoryUploadCode } from "./regulatory-upload";
import { ternaQuarterFor } from "../foundation/terna-electricity-regulatory";
import { CALCULATED_REGULATORY_DOMAINS, regulatoryDomainKey } from "../regulatory-refresh/registry";
import { runRegulatoryRefresh, type RegulatoryRefreshDependencies } from "../regulatory-refresh/service";
import { runTernaCapacityRefresh, runTernaDispatchingRefresh } from "../regulatory-refresh/terna";

/** Apply only the records reconstructed from the approved original; source discovery is deliberately absent. */
export async function applyApprovedRegulatoryUpload(input: {
  readonly document: OfficialDocumentRecord;
  readonly original: Uint8Array;
  readonly tenants: readonly string[];
  readonly repositories: RegulatoryRefreshDependencies["repositories"];
  readonly now: string;
}): Promise<readonly { readonly tenantId: string; readonly status: string; readonly created: number; readonly replaced: number }[]> {
  const { document, original, repositories, now } = input;
  if (!input.tenants.length || !document.manualSourceUrl || !document.manualPublicationDate || !document.regulatoryValues) throw new Error("OFFICIAL_PUBLISH_REGULATORY_UNAVAILABLE");
  const url = document.manualSourceUrl;
  const [yearText, quarterText] = document.period.split("-Q");
  const expectedFrom = `${yearText}-${String((Number(quarterText) - 1) * 3 + 1).padStart(2, "0")}-01`;
  const results = [];
  for (const tenantId of input.tenants) {
    const records = regulatoryUploadRecords({ code: document.code as RegulatoryUploadCode, bytes: original, period: document.period, sourceUrl: url, publicationDate: document.manualPublicationDate, now, tenantId });
    if (!records.length || records.some((record) => record.sourceReference !== url || record.effectiveFrom !== expectedFrom || record.sourceSha256 !== document.sha256)) throw new Error("OFFICIAL_PUBLISH_CONTENT_CHANGED");
    if (document.code === "ARERA_QUARTERLY_TABLES") {
      const preview = document.regulatoryValues;
      if (records.length !== preview.length || records.some((record) => !preview.some((value) => value.componentCode === record.componentCode && value.customerScope === record.customerScope && value.regulatoryVariant === (record.regulatoryVariant ?? null) && value.unit === record.originalUnit && value.value === record.originalValue))) throw new Error("OFFICIAL_PUBLISH_CONTENT_CHANGED");
      const domains = CALCULATED_REGULATORY_DOMAINS.filter((domain) => records.some((record) => domain.componentCode === record.componentCode && domain.customerScope === record.customerScope && domain.normalizedUnit === record.normalizedUnit && (domain.regulatoryVariant ?? null) === (record.regulatoryVariant ?? null)));
      if (!domains.length) throw new Error("OFFICIAL_PUBLISH_REGULATORY_UNAVAILABLE");
      const result = await runRegulatoryRefresh({ tenantId, repositories, trigger: "MANUAL", now, sourceReader: { adapterName: "ARERA_ELECTRICITY", load: async () => records }, domainKeys: domains.map(regulatoryDomainKey) });
      if (!result.sourceChecks.some((check) => check.status === "PASS" && check.sourceReference === url)) throw new Error("OFFICIAL_PUBLISH_UPLOADED_SOURCE_NOT_USED");
      results.push({ tenantId, status: result.status, created: result.createdCount, replaced: result.replacedCount });
    } else {
      const quarter = ternaQuarterFor(expectedFrom);
      const source = { url, title: `${document.code} ${document.period}`, publicationDate: document.manualPublicationDate, sourceSha256: document.sha256 };
      const result = document.code === "TERNA_CAPACITY_PDF"
        ? await runTernaCapacityRefresh({ tenantId, repositories, trigger: "MANUAL", now, sourceReader: { load: async () => [{ quarter, import: { quarter, document: source, records } }] } })
        : await runTernaDispatchingRefresh({ tenantId, repositories, trigger: "MANUAL", now, tideSourceReader: { load: async () => [{ quarter, records, url }] } });
      const imported = result.quarters.find((item) => item.status === "IMPORTED" && item.sourceReference === url);
      if (!imported) throw new Error("OFFICIAL_PUBLISH_UPLOADED_SOURCE_NOT_USED");
      if (!document.regulatoryValues.every((value) => imported.values?.[value.componentCode] === value.value)) throw new Error("OFFICIAL_PUBLISH_CONTENT_CHANGED");
      results.push({ tenantId, status: result.status, created: result.createdCount, replaced: result.replacedCount });
    }
  }
  return results;
}
