import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AUTOMATIC_SUSPENSION_ENABLED, automaticSuspensionDue, companyManagementSummary } from "../app/lib/access/company-subscription.ts";

// Tony (4/12/2026, "CONTROL ROOM — SOSPENSIONE AZIENDE"): management view of the client companies for the platform owner only.
// This phase is read only: data not recorded are "not available", no state changes, no block, automatic suspension off.
const account = (level, status = "ACTIVE", name = level) => ({ userId: `user_${name.toLowerCase()}`, tenantId: "tenant_azienda-a", email: `${name.toLowerCase()}@example.test`, displayName: name, level, status, createdBy: "user_owner", createdAt: "2026-12-01T00:00:00.000Z" });
const company = { tenantId: "tenant_azienda-a", name: "Azienda A", createdBy: "user_owner", createdAt: "2026-12-01T00:00:00.000Z" };
const accounts = [account("AMMINISTRATORE", "ACTIVE", "Admin"), account("DIRETTORE"), account("AGENTE", "ACTIVE", "A1"), account("AGENTE", "ACTIVE", "A2"), account("AGENTE", "SUSPENDED", "A3"), account("SUB_AGENTE", "ACTIVE", "S1")];

let summary = companyManagementSummary(company, accounts);
assert.deepEqual(summary.operational, { status: "ACTIVE", source: "NOT_RECORDED" }, "no state recorded: works as active, said as such");
assert.equal(summary.subscription, null, "subscription not recorded: nothing invented");
// Tony (8/12/2026, "GESTIONE ABBONAMENTI"): registered accounts shown with active and suspended apart; only active ones use a seat.
assert.deepEqual(summary.agents, { active: 2, suspended: 1, registered: 3, limit: null, overLimit: false }, "suspended agents are not counted in the seats");
assert.deepEqual(summary.subAgents, { active: 1, suspended: 0, registered: 1, limit: null, overLimit: false });
assert.deepEqual(summary.administrators.map((a) => a.displayName), ["Admin"]);
summary = companyManagementSummary({ ...company, operationalStatus: "SUSPENDED", subscription: { status: "SCADUTO", startsOn: "2026-01-01", renewsOn: null, expiresOn: "2026-11-30", maxAgents: 1, maxSubAgents: 5, notes: null } }, accounts);
assert.equal(summary.operational.source, "RECORDED"); assert.equal(summary.agents.overLimit, true); assert.equal(summary.subAgents.overLimit, false);
console.log("SUMMARY=PASS");

assert.equal(AUTOMATIC_SUSPENSION_ENABLED, false);
assert.deepEqual(automaticSuspensionDue({ status: "NON_PAGATO", startsOn: null, renewsOn: null, expiresOn: "2026-01-01", maxAgents: null, maxSubAgents: null, notes: null }, null), { due: false, reason: "RULES_NOT_DEFINED" });
assert.equal(automaticSuspensionDue(null, { graceDaysAfterExpiry: 0, suspendOnUnpaid: true, suspendOnNotRenewed: true }).due, false, "never due while switched off");
console.log("AUTOMATIC_SUSPENSION_OFF=PASS");

const panel = await readFile(new URL("../app/components/AccessPanel.tsx", import.meta.url), "utf8");
const service = await readFile(new URL("../app/lib/access/service.ts", import.meta.url), "utf8");
const api = await readFile(new URL("../app/lib/access/api.ts", import.meta.url), "utf8");
assert.match(panel, /<button className="button secondary compact" type="button" disabled>Sospendi azienda<\/button>/);
assert.match(panel, /<button className="button secondary compact" type="button" disabled>Riattiva azienda<\/button>/);
assert.match(panel, /capabilities\.platformOwner \? <Companies \/>/, "only the platform owner sees the companies");
assert.match(service, /export async function listCompanies[^]*?if \(!isPlatformOwner\(principal\)\) fail\("ACCESS_DENIED"\)/, "server: platform owner only");
assert.doesNotMatch(api + service, /SUSPEND_COMPANY|suspendCompany|operationalStatus:/, "no state change in this phase");
const companiesRoute = await readFile(new URL("../app/api/access/companies/route.ts", import.meta.url), "utf8");
assert.deepEqual([...companiesRoute.matchAll(/export async function (\w+)/g)].map((m) => m[1]), ["GET", "POST"], "no server operation to suspend or reactivate: only list and create");
assert.match(api, /const companies = await listCompanies\(access, principal\);\n  const withContract/, "the summary is computed only after the platform-owner check");
console.log("READ_ONLY_VIEW=PASS");

// Tony (9/12/2026, "ORGANIZZAZIONE CONTROL ROOM"): one contract sheet per company, always clear which company is concerned.
const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
for (const title of ["Azienda", "Contratto e pagamenti", "Servizi e licenze", "Stato operativo"]) assert.match(panel, new RegExp(`<h4 id=\\{\`[a-z]+-\\$\\{summary\\.tenantId\\}\`\\}>${title}</h4>`), `section ${title}`);
assert.match(panel, /<span className="company-detail-eyebrow">Azienda selezionata<\/span>\s*<h3>\{summary\.name\}<\/h3>/, "the selected company is named in the header");
assert.match(panel, /<code>\{summary\.tenantId\}<\/code> · Amministratore:/, "tenant and administrator in the header");
assert.match(css, /\.company-detail-head \{ position:sticky;/, "the header stays visible while scrolling");
// Tony (9/12/2026, "INTESTAZIONE SU TELEFONO"): on phones the full header scrolls away and a compact bar (name, state) replaces it.
assert.match(css, /@media \(max-width:560px\) \{ \.company-detail-head \{ position:static;/, "phones: the full header is not fixed");
assert.match(css, /\.company-detail-bar \{ display:block; position:sticky; top:var\(--app-header-height, 80px\); z-index:6; height:0; \}/, "phones: compact bar fixed, taking no room");
assert.match(css, /\.company-detail-bar > div \{[^}]*height:40px;/, "phones: one 40 px line");
assert.match(panel, /className=\{compact \? "company-detail-bar visible" : "company-detail-bar"\}[^]*?<strong>\{summary\.name\}<\/strong><span className=\{suspended/, "compact bar: company name and state");
assert.match(panel, /setSaved\(`Contratto di \$\{summary\.name\} salvato/, "the confirmation names the company");
assert.match(panel, /Stai modificando il contratto di <strong>\{companyName\}<\/strong>/, "the form names the company");
assert.match(panel, /`Salva contratto di \$\{companyName\}`/);
assert.doesNotMatch(panel, /price|<dt>Piano<\/dt>|piano tariffario|<dt>Importo<\/dt>/i, "no plan or price invented");
// Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): the fee is shown only as recorded by the owner, otherwise «Non disponibile».
assert.match(panel, /<dt>Canone concordato<\/dt><dd>\{subscription\?\.feeCents === null \|\| subscription\?\.feeCents === undefined \? NOT_AVAILABLE : /, "fee from the recorded contract only");
assert.match(panel, /<th>Massimo autorizzato<\/th><th>Posti disponibili<\/th><th>Stato<\/th>/, "licenses: maximum, available seats, state");
// Tony (10/12/2026, "STATO PAGAMENTO"): one payment state, from the payment register; the manual one is neither shown nor edited.
assert.match(panel, /<dt>Stato del pagamento<\/dt><dd><PaymentStateBadge view=\{payments\.view\}/);
assert.doesNotMatch(panel, /htmlFor=\{`\$\{id\}-status`\}|SUBSCRIPTION_LABEL\[subscription\.status\]/, "no second, manual payment state on screen");
assert.match(panel, /status: draft\.status \|\| null/, "the stored manual state is sent back unchanged (kept, not erased)");
console.log("CONTRACT_SHEET=PASS");
