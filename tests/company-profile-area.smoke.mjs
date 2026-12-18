import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Tony (3/12/2026, "ANAGRAFICA AZIENDA E LOGO"): the company data and logo (31/10, 0d9cc5f) have their own «Azienda» entry for
// the company administrator; the same record feeds the PDF header; the seller of the offer stays the CTE's; saving checks the
// version opened and is audited.
const shell = await readFile(new URL("../app/components/OperationalShell.tsx", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/company/profile/route.ts", import.meta.url), "utf8");
const pdf = await readFile(new URL("../app/lib/export/receipt-pdf.ts", import.meta.url), "utf8");
const api = await readFile(new URL("../app/lib/proposal/api.ts", import.meta.url), "utf8");

assert.match(shell, /\{ id: "company", label: "Azienda", short: "I" \}/);
assert.match(shell, /const COMPANY_ADMIN_SECTIONS: readonly string\[\] = \[[^\]]*"company"/);
for (const list of ["SALES_SECTIONS", "COMPANY_MANAGER_SECTIONS", "PLATFORM_SECTIONS"]) assert.doesNotMatch(shell.match(new RegExp(`const ${list}: readonly string\\[\\] = \\[[^\\]]*\\]`))[0], /"company"/, `${list} without Azienda`);
assert.match(shell, /section === "company" && companyAdmin && !platformTenant \? <div className="content-stack"><SectionHeader eyebrow="AZIENDA"[^]*<CompanyProfilePanel readonly=\{operateReadonly\} \/>/);
assert.doesNotMatch(shell, /section === "proposals" && companyAdmin && !platformTenant \? <CompanyProfilePanel/, "no longer inside «Proposte»");
assert.match(shell, /expectedVersion: version/);
console.log("COMPANY_AREA=PASS");

assert.match(route, /requestPrincipal\(request, "ADMIN"\)/, "only the administrator changes the data");
assert.match(route, /COMPANY_PROFILE_CHANGED/); assert.match(route, /status: 409/);
assert.ok(route.indexOf("recordRuntimeAudit(") < route.indexOf("repository.put("), "audit before the write");
console.log("COMPANY_SAVE_GUARDED=PASS");

assert.match(api, /companyProfiles\.get\(tenantId, COMPANY_PROFILE_RECORD_ID\)/, "the PDF reads the company record");
assert.match(pdf, /\["Fornitore", presentation\.offerSupplier \|\| proposal\.selectedOffer\.supplier\]/, "the offer's seller stays the CTE's");
console.log("COMPANY_PDF_LINK=PASS");
