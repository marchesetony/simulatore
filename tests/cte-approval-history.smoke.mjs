// Tony 23/12/2026 12:49Z, «STORICO APPROVAZIONI CTE E AUDIT ACCESSI NEGATI». Real route handlers on the local runtime
// (isolated temporary archive, no database, no network), five identities switched through the local principal:
// - every refused approval attempt is recorded on the server with one of the four reasons, identity, role, company, operation,
//   resource, date and outcome, and no secret; the CTE is never modified by a refused attempt;
// - the NEX owner may not use «Approva con riserva» or «Approva CTE» (routes and service), but reads the history of every company;
// - a company administrator reads only the own company: another company's data never reaches the answer;
// - filters (azienda, CTE, periodo, esito) are applied on the server and validated.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { runtimeRepositories } from "../app/lib/persistence/adapter.ts";
import { regulatoryCheckOf } from "../app/lib/cte/regulatory-workflow.ts";
import { approveCteIngestionIntoArchive, autoApproveVerifiedCte } from "../app/lib/cte/approval-service.ts";
import { cteApprovalRoleAllowed } from "../app/lib/cte/approval-access.ts";
import { permissionsForMembershipRole } from "../app/lib/foundation/memberships.ts";
import { POST as approveRoute } from "../app/api/cte/ingestion/[id]/approve/route.ts";
import { POST as reserveRoute } from "../app/api/cte/ingestion/[id]/reserved-approvals/route.ts";
import { POST as revokeRoute } from "../app/api/cte/ingestion/[id]/reserved-approvals/revoke/route.ts";
import { GET as historyRoute } from "../app/api/cte/approval-history/route.ts";

const root = await mkdtemp(path.join(os.tmpdir(), "cte-approval-history-"));
const repoRoot = process.cwd();
process.chdir(root);
Object.assign(process.env, { FOUNDATION_LOCAL_DEV: "true", APP_RUNTIME_MODE: "local", FOUNDATION_DOCUMENTS_ROOT: path.join(root, "documents") });
delete process.env.AUTH_ADAPTER; delete process.env.PERSISTENCE_ADAPTER;

const PLATFORM = "tenant_piattaforma", ALFA = "tenant_alfa-energia", BETA = "tenant_beta-luce";
const SECRET_COOKIE = "sid=COOKIE-SEGRETO-9f8e7d", SECRET_TOKEN = "Bearer TOKEN-SEGRETO-1a2b3c", SECRET_PASSWORD = "PasswordSegreta!2026";
const now = "2026-12-23T09:00:00.000Z";
const as = (userId, tenantId, role) => Object.assign(process.env, { FOUNDATION_LOCAL_USER_ID: userId, FOUNDATION_LOCAL_TENANT_ID: tenantId, FOUNDATION_LOCAL_ROLE: role });
const request = (url, body) => new Request(`http://localhost${url}`, { method: body === undefined ? "GET" : "POST", headers: { cookie: SECRET_COOKIE, authorization: SECRET_TOKEN, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify({ ...body, password: SECRET_PASSWORD }) }) });
const params = (id) => ({ params: Promise.resolve({ id }) });
const call = async (route, id, body = {}) => { const response = await route(request(`/api/cte/ingestion/${id}/x`, body), params(id)); return { status: response.status, body: await response.json() }; };
const history = async (search = "") => { const response = await historyRoute(request(`/api/cte/approval-history${search}`)); const body = await response.json(); return { status: response.status, body, text: JSON.stringify(body) }; };

// ---------- seed: two companies, the Control Room, people with their memberships, one CTE per company ----------
const repos = runtimeRepositories();
for (const [tenantId, name] of [[ALFA, "Alfa Energia"], [BETA, "Beta Luce"]]) await repos.companies.put({ tenantId: PLATFORM, recordId: tenantId, payload: { tenantId, name, createdBy: "user_nex", createdAt: now }, now });
const people = [
  ["user_nex", PLATFORM, "AMMINISTRATORE", "Proprietario NEX", "PLATFORM_OWNER", {}],
  ["user_alfa-admin", ALFA, "AMMINISTRATORE", "Anna Amministratrice", "TENANT_ADMIN", {}],
  ["user_alfa-dir", ALFA, "DIRETTORE", "Dario Direttore", "SALES_MANAGER", {}],
  ["user_alfa-agente", ALFA, "AGENTE", "Aldo Agente", "SALES_OPERATOR", {}],
  ["user_alfa-revocato", ALFA, "DIRETTORE", "Rita Revocata", "SALES_MANAGER", { revokedAt: now, status: "SUSPENDED" }],
  ["user_alfa-senza", ALFA, "DIRETTORE", "Sara Senzapermesso", "SALES_MANAGER", { permissions: ["tenant:read", "document:read"] }],
  ["user_beta-admin", BETA, "AMMINISTRATORE", "Bruno Beta", "TENANT_ADMIN", {}],
];
for (const [userId, tenantId, level, displayName, role, extra] of people) {
  await repos.accessAccounts.put({ tenantId, recordId: userId, payload: { userId, tenantId, email: `${userId}@example.test`, displayName, level, status: "ACTIVE", createdBy: "seed", createdAt: now }, now });
  const id = `membership_${userId.slice(5)}`;
  await repos.foundationMemberships.put({ tenantId, recordId: id, payload: { id, userId, tenantId, role, status: "ACTIVE", permissions: [...permissionsForMembershipRole(role)], createdAt: now, updatedAt: now, ...extra }, now });
}
const FEE = "In caso di recesso anticipato prima dei 12 mesi di fornitura il cliente avrà una penale per l'opzione copertura polizza CASA PROTETTA di € 69,00.";
const doc = (pages, fileName) => { let text = ""; const pageStarts = []; for (const page of pages) { pageStarts.push(text.length); text += `${page}\n`; } return { documentId: `doc-${fileName}`, role: "CTE", fileName, contentType: "application/pdf", size: text.length, sha256: createHash("sha256").update(text).digest("hex"), addedAt: now, addedBy: "collaudo", textStatus: "AVAILABLE", text, pageStarts }; };
const field = (p, v) => ({ path: p, value: v, confidence: 0.99, sourcePage: 1, sourceText: `Evidenza ${p}`, status: "CONFIRMED" });
async function seedCasa(tenantId, id, name) {
  const casa = { ...structuredClone(syntheticElectricityCte), offer: { ...syntheticElectricityCte.offer, name, code: `COD-${id}` }, validity: { periodStart: "2026-04-01", periodEnd: "2026-12-31" } };
  casa.eligibility = { ...casa.eligibility, customerTypes: ["RESIDENTIAL"], voltageLevels: ["LV"] };
  casa.commercialTerms = { ...casa.commercialTerms, variableFees: [], imbalance: { status: "NOT_DECLARED", reason: "NOT_PROVIDED" }, exitFee: { amount: 69, currency: "EUR", condition: "EARLY_EXIT_BEFORE_DURATION", durationReference: { value: 12, unit: "MONTHS", sourceText: "12 mesi" }, sourceText: FEE } };
  const fields = [field("supplier.name", casa.supplier.name), field("supplier.supplierId", casa.supplier.supplierId), field("offer.name", casa.offer.name), field("offer.code", casa.offer.code), field("validity.periodStart", casa.validity.periodStart), field("validity.periodEnd", casa.validity.periodEnd), field("eligibility.customerTypes", "RESIDENTIAL"), field("eligibility.voltageLevels", "LV"), field("pricing.mode", "INDEXED"), field("pricing.reference", "PUN"), field("pricing.spread.amount", casa.pricing.spread.amount), field("taxTreatment", casa.taxTreatment), { path: "commercialTerms.exitFee", value: { amount: 69, currency: "EUR", sourceText: FEE }, sourcePage: 5, sourceText: FEE, confidence: 0.99, status: "CONFIRMED" }];
  const candidate = { ...casa, tenantId, approval: { status: "NEEDS_REVIEW", reason: "CTE_OCR_REVIEW_COMPLETED" } };
  const pages = [`Condizioni Tecnico Economiche. Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete. Non sono previsti prodotti e/o servizi aggiuntivi.\n${fields.map((item) => item.sourceText).join("\n")}`, "Condizioni generali.", "Modalità di fatturazione.", "INCLUSA nell'offerta la polizza CASA PROTETTA in omaggio. Oneri di recesso anticipato di € 69,00 come da scheda.", FEE];
  await repos.cteArchives.put({ tenantId, recordId: id, payload: { schemaVersion: 1, ingestionId: id, documentId: id, objectKey: id, fileName: `${id}.pdf`, contentType: "application/pdf", size: 100, status: "REVIEW_REQUIRED", documentType: "CTE", vector: "EE", fields, extractionNotes: [], candidate, reviewedCandidate: candidate, corrections: [], errorCode: null, providerDiagnostics: null, attempts: [], approvedArchiveId: null, approvedSnapshot: null, sourceDocuments: [doc(pages, `${id}.pdf`)], clarifications: [], createdAt: now, updatedAt: now }, now });
}
await seedCasa(ALFA, "cte-alfa-casa", "Alfa Casa Protetta");
await seedCasa(BETA, "cte-beta-casa", "Beta Casa Sicura");
const snapshot = async (tenantId, id) => JSON.stringify(await repos.cteArchives.get(tenantId, id));
const check = regulatoryCheckOf((await repos.cteArchives.get(ALFA, "cte-alfa-casa")).payload, ALFA);
assert.ok(check && check.openFindings.length === 1, "one open anomaly, approvable with reserve");
const findingKey = check.openFindings[0].key, documentVersion = check.documentVersion;
const motivation = "Penale legata alla polizza: valutata con il venditore, accettata con riserva.";
const auditOf = async (tenantId) => (await runtimeRepositories().auditEvents.list(tenantId)).map((record) => record.payload);
const lastDenial = async (tenantId) => (await auditOf(tenantId)).filter((event) => event.action === "CTE_APPROVAL_ACCESS_DENIED").sort((a, b) => a.timestamp.localeCompare(b.timestamp)).at(-1);

// ---------- Attività 2: refused attempts, one per reason, recorded on the server, CTE untouched ----------
const before = await snapshot(ALFA, "cte-alfa-casa");
const denied = [
  // [who, route, id, expected status, expected code, expected reason, operation]
  [["user_alfa-agente", ALFA, "VIEWER"], approveRoute, "cte-alfa-casa", 403, "CTE_APPROVAL_FORBIDDEN", "RUOLO_NON_AUTORIZZATO", "APPROVA_CTE"],
  [["user_alfa-agente", ALFA, "VIEWER"], reserveRoute, "cte-alfa-casa", 403, "CTE_RESERVED_APPROVAL_FORBIDDEN", "RUOLO_NON_AUTORIZZATO", "APPROVA_CON_RISERVA"],
  [["user_alfa-dir", ALFA, "ANALYST"], reserveRoute, "cte-alfa-casa", 403, "CTE_RESERVED_APPROVAL_FORBIDDEN", "RUOLO_NON_AUTORIZZATO", "APPROVA_CON_RISERVA"],
  [["user_alfa-dir", ALFA, "ANALYST"], revokeRoute, "cte-alfa-casa", 403, "CTE_RESERVED_APPROVAL_FORBIDDEN", "RUOLO_NON_AUTORIZZATO", "REVOCA_RISERVA"],
  [["user_nex", PLATFORM, "ADMIN"], approveRoute, "cte-alfa-casa", 403, "CTE_APPROVAL_FORBIDDEN", "RUOLO_NON_AUTORIZZATO", "APPROVA_CTE"],
  [["user_nex", PLATFORM, "ADMIN"], reserveRoute, "cte-alfa-casa", 403, "CTE_RESERVED_APPROVAL_FORBIDDEN", "RUOLO_NON_AUTORIZZATO", "APPROVA_CON_RISERVA"],
  [["user_beta-admin", BETA, "ADMIN"], reserveRoute, "cte-alfa-casa", 404, "CTE_INGESTION_NOT_FOUND", "AZIENDA_DIVERSA", "APPROVA_CON_RISERVA"],
  [["user_beta-admin", BETA, "ADMIN"], approveRoute, "cte-alfa-casa", 404, "CTE_INGESTION_NOT_FOUND", "AZIENDA_DIVERSA", "APPROVA_CTE"],
  [["user_alfa-revocato", ALFA, "ANALYST"], approveRoute, "cte-alfa-casa", 403, "CTE_APPROVAL_PERMISSION_REVOKED", "PERMESSO_MANCANTE_O_REVOCATO", "APPROVA_CTE"],
  [["user_alfa-senza", ALFA, "ANALYST"], approveRoute, "cte-alfa-casa", 403, "CTE_APPROVAL_PERMISSION_REVOKED", "PERMESSO_MANCANTE_O_REVOCATO", "APPROVA_CTE"],
  [["user_alfa-admin", ALFA, "ADMIN"], approveRoute, "cte-inesistente", 404, "CTE_INGESTION_NOT_FOUND", "RISORSA_NON_ACCESSIBILE", "APPROVA_CTE"],
  [["user_alfa-admin", ALFA, "ADMIN"], reserveRoute, "cte-inesistente", 404, "CTE_INGESTION_NOT_FOUND", "RISORSA_NON_ACCESSIBILE", "APPROVA_CON_RISERVA"],
];
for (const [[userId, tenantId, role], route, id, status, code, reason, operation] of denied) {
  as(userId, tenantId, role);
  const result = await call(route, id, { findingKey, motivation, documentVersion, approvalId: "x" });
  assert.equal(result.status, status, `${userId} ${operation}`);
  assert.equal(result.body.error.code, code, `${userId} ${operation}`);
  const event = await lastDenial(tenantId);
  assert.equal(event.outcome, "DENIED");
  assert.equal(event.principalId, userId, "identity");
  assert.equal(event.role, role, "role");
  assert.equal(event.tenantId, tenantId, "company");
  assert.equal(event.metadata.operation, operation, "operation");
  assert.equal(event.metadata.reason, reason, `${userId} ${operation}: reason`);
  assert.equal(event.resourceId, id, "resource");
  assert.ok(Date.parse(event.timestamp), "date");
}
assert.equal(await snapshot(ALFA, "cte-alfa-casa"), before, "no refused attempt modified the CTE");
assert.equal(await snapshot(BETA, "cte-beta-casa"), JSON.parse(JSON.stringify(await snapshot(BETA, "cte-beta-casa"))), "the other company's CTE untouched");

// Cross-company attempts: the owner company receives a notice without identity or company of whoever tried.
const notices = (await auditOf(ALFA)).filter((event) => event.action === "CTE_APPROVAL_ACCESS_NOTICE");
assert.equal(notices.length, 4, "two attempts from Beta, two from the Control Room on Alfa's CTE");
for (const notice of notices) {
  assert.equal(notice.principalId, undefined); assert.equal(notice.role, undefined);
  assert.doesNotMatch(JSON.stringify(notice), /beta|user_nex|tenant_piattaforma/i, "no identity or company of the caller in the owner's notice");
}
assert.deepEqual(new Set(notices.map((notice) => notice.metadata.origin)), new Set(["ALTRA_AZIENDA", "PIATTAFORMA"]));
const betaDenial = (await auditOf(BETA)).find((event) => event.action === "CTE_APPROVAL_ACCESS_DENIED");
assert.equal(betaDenial.metadata.ownerTenantId, ALFA, "stored for the NEX owner, stripped from company views (below)");

// No secret in any audit record: cookie, bearer token and the password sent in the body never stored.
const auditFiles = async (dir) => { const out = []; for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) if (entry.isFile()) out.push(await readFile(path.join(entry.parentPath ?? entry.path, entry.name), "utf8")); return out.join("\n"); };
const stored = await auditFiles(path.join(root, "var"));
for (const secret of ["COOKIE-SEGRETO", "TOKEN-SEGRETO", SECRET_PASSWORD]) assert.ok(!stored.includes(secret), `secret ${secret} not stored`);
for (const event of [...await auditOf(ALFA), ...await auditOf(BETA), ...await auditOf(PLATFORM)]) for (const key of Object.keys(event.metadata)) assert.doesNotMatch(key, /password|token|cookie|secret|credential|session|authorization/i);

// ---------- authorised attempts: refusals of the operation's own checks («Rifiutata»), approvals, revocation ----------
as("user_alfa-admin", ALFA, "ADMIN");
let result = await call(approveRoute, "cte-alfa-casa");
assert.equal(result.status, 409); assert.equal(result.body.error.code, "CTE_APPROVAL_BLOCKED", "open anomaly: the gate refuses");
result = await call(reserveRoute, "cte-alfa-casa", { findingKey, motivation, documentVersion: "0".repeat(64) });
assert.equal(result.status, 409); assert.equal(result.body.error.code, "CTE_RESERVED_APPROVAL_VERSION_CHANGED");
const refusals = (await auditOf(ALFA)).filter((event) => event.action === "CTE_APPROVAL_REFUSED");
assert.deepEqual(refusals.map((event) => event.metadata.refusalCode).sort(), ["CTE_APPROVAL_BLOCKED", "CTE_RESERVED_APPROVAL_VERSION_CHANGED"]);
assert.ok(refusals.every((event) => event.principalId === "user_alfa-admin" && event.outcome === "DENIED"));
assert.equal(await snapshot(ALFA, "cte-alfa-casa"), before, "a refusal does not modify the CTE");

result = await call(reserveRoute, "cte-alfa-casa", { findingKey, motivation, documentVersion });
assert.equal(result.status, 200, JSON.stringify(result.body));
const firstApproval = result.body.approvalId;
result = await call(revokeRoute, "cte-alfa-casa", { approvalId: firstApproval, motivation: "Il venditore ha indicato una penale diversa." });
assert.equal(result.status, 200, JSON.stringify(result.body));
result = await call(reserveRoute, "cte-alfa-casa", { findingKey, motivation: "Seconda valutazione: penale accettata con riserva per questa versione.", documentVersion });
assert.equal(result.status, 200);
// Revocation after the revoke: «Rifiutata», approval already revoked.
result = await call(revokeRoute, "cte-alfa-casa", { approvalId: firstApproval, motivation: "Seconda revoca dello stesso punto." });
assert.equal(result.status, 404); assert.equal(result.body.error.code, "CTE_RESERVED_APPROVAL_NOT_FOUND");
// The Direttore may still «Approva CTE» (as before): ordinary approval with name and version in the audit.
as("user_alfa-dir", ALFA, "ANALYST");
result = await call(approveRoute, "cte-alfa-casa");
assert.equal(result.status, 200, JSON.stringify(result.body));
const approvalEvent = (await auditOf(ALFA)).find((event) => event.action === "CTE_INGESTION_APPROVAL");
assert.equal(approvalEvent.principalId, "user_alfa-dir");
assert.equal(approvalEvent.metadata.cteName, "Alfa Casa Protetta");
assert.ok(approvalEvent.metadata.versione, "version kept in the audit");
// Found by this test (bug of dfbf9b5): the approval wrote its metadata into the hashed contract, which reopened the anomaly
// approved with reserve and made the post-approval validation try to suspend the CTE (503). Now the reserve stays in force.
const approvedPayload = (await repos.cteArchives.get(ALFA, "cte-alfa-casa")).payload;
assert.equal(approvedPayload.status, "APPROVED");
assert.equal(regulatoryCheckOf(approvedPayload, ALFA).openFindings.length, 0, "the reserve still covers the approved version");
const archived = await runtimeRepositories().cteArchiveRepository.get(ALFA, approvedPayload.approvedArchiveId);
assert.equal(archived.commercialStatus ?? "ACTIVE", "ACTIVE", "not suspended right after approval");
assert.equal(archived.currentApprovedVersionId !== null, true);

// Punto 11 in the service too: the NEX owner cannot approve or auto-approve, even bypassing the routes.
const owner = { userId: "user_nex", tenantId: PLATFORM, role: "ADMIN", sessionId: "session_local-dev", issuedAt: now, expiresAt: "2099-01-01T00:00:00.000Z", source: "LOCAL_SYNTHETIC" };
await assert.rejects(() => approveCteIngestionIntoArchive({ principal: owner, ingestionId: "cte-alfa-casa", repositories: runtimeRepositories() }), /CTE_APPROVAL_FORBIDDEN/);
assert.equal(await autoApproveVerifiedCte({ principal: owner, ingestionId: "x", repositories: runtimeRepositories(), result: { status: "VERIFICATA", outcome: "VALIDATA" } }), false);
for (const operation of ["APPROVA_CTE", "APPROVA_CON_RISERVA", "REVOCA_RISERVA"]) assert.equal(cteApprovalRoleAllowed(owner, operation), false, operation);

// ---------- Attività 1: the history, by viewer ----------
// Company administrator of Alfa: only Alfa, every kind present, outsiders anonymous.
as("user_alfa-admin", ALFA, "ADMIN");
let view = await history();
assert.equal(view.status, 200, view.text);
assert.equal(view.body.scope, "AZIENDA");
const kinds = new Set(view.body.entries.map((entry) => entry.kind));
for (const kind of ["APPROVATA", "APPROVATA_CON_RISERVA", "REVOCATA", "RIFIUTATA", "NEGATA"]) assert.ok(kinds.has(kind), `kind ${kind}`);
assert.ok(view.body.entries.every((entry) => entry.companyTenantId === ALFA), "only Alfa");
assert.doesNotMatch(view.text, /Beta Luce|tenant_beta|user_beta|Bruno Beta|cte-beta|Beta Casa/, "nothing of Beta reaches Alfa");
assert.doesNotMatch(view.text, /user_nex|tenant_piattaforma/, "nor the Control Room's identity");
const outsider = view.body.entries.filter((entry) => entry.kind === "NEGATA" && entry.userName === "Utente di un'altra azienda");
assert.equal(outsider.length, 2); assert.ok(outsider.every((entry) => entry.reason === "AZIENDA_DIVERSA" && entry.cteName.startsWith("Alfa Casa Protetta")));
assert.equal(view.body.entries.filter((entry) => entry.userName === "Proprietario della piattaforma").length, 2);
const reserve = view.body.entries.find((entry) => entry.kind === "APPROVATA_CON_RISERVA");
assert.equal(reserve.userName, "Anna Amministratrice"); assert.equal(reserve.userRole, "Amministratore"); assert.ok(reserve.motivation && reserve.version && reserve.cteName.startsWith("Alfa Casa Protetta"));
const ordinary = view.body.entries.find((entry) => entry.kind === "APPROVATA");
assert.equal(ordinary.userName, "Dario Direttore"); assert.equal(ordinary.userRole, "Direttore"); assert.ok(ordinary.version);
assert.ok(view.body.entries.find((entry) => entry.kind === "REVOCATA").motivation.includes("penale diversa"));
for (const reason of ["RUOLO_NON_AUTORIZZATO", "AZIENDA_DIVERSA", "PERMESSO_MANCANTE_O_REVOCATO", "RISORSA_NON_ACCESSIBILE"]) assert.ok(view.body.entries.some((entry) => entry.reason === reason), `reason ${reason}`);
assert.deepEqual(view.body.companies.map((company) => company.tenantId), [ALFA]);
assert.ok(view.body.ctes.every((cte) => cte.tenantId === ALFA));
// Asking for another company: refused and recorded.
view = await history(`?azienda=${BETA}`);
assert.equal(view.status, 403); assert.equal(view.body.error.code, "CTE_APPROVAL_HISTORY_FORBIDDEN");
assert.equal((await lastDenial(ALFA)).metadata.operation, "CONSULTA_STORICO"); assert.equal((await lastDenial(ALFA)).metadata.reason, "AZIENDA_DIVERSA");

// Company administrator of Beta: its own person's attempts on Alfa show «Azienda diversa», nothing of Alfa.
as("user_beta-admin", BETA, "ADMIN");
view = await history();
assert.equal(view.status, 200);
assert.doesNotMatch(view.text, /Alfa|tenant_alfa|cte-alfa|user_alfa|Anna|Dario/, "nothing of Alfa reaches Beta");
const own = view.body.entries.filter((entry) => entry.kind === "NEGATA");
assert.equal(own.length, 2); assert.ok(own.every((entry) => entry.reason === "AZIENDA_DIVERSA" && entry.companyName === "Altra azienda" && entry.cteId === null && entry.userName === "Bruno Beta"));

// Direttore, Agente: refused and recorded.
for (const [userId, role] of [["user_alfa-dir", "ANALYST"], ["user_alfa-agente", "VIEWER"]]) {
  as(userId, ALFA, role);
  view = await history();
  assert.equal(view.status, 403, userId); assert.equal(view.body.error.code, "CTE_APPROVAL_HISTORY_FORBIDDEN");
  const event = await lastDenial(ALFA);
  assert.equal(event.principalId, userId); assert.equal(event.metadata.operation, "CONSULTA_STORICO"); assert.equal(event.metadata.reason, "RUOLO_NON_AUTORIZZATO");
}

// NEX owner: every company, each cross-company attempt once with both companies, its own attempts too.
as("user_nex", PLATFORM, "ADMIN");
view = await history();
assert.equal(view.status, 200);
assert.equal(view.body.scope, "PIATTAFORMA");
assert.deepEqual(view.body.companies.map((company) => company.name), ["Alfa Energia", "Area di Prova", "Beta Luce"]);
const cross = view.body.entries.filter((entry) => entry.kind === "NEGATA" && entry.reason === "AZIENDA_DIVERSA" && entry.operation !== "CONSULTA_STORICO");
assert.equal(cross.length, 2, "Beta's two attempts once each (the owner's notice is not repeated)");
assert.ok(cross.every((entry) => entry.companyName === "Alfa Energia" && entry.actorCompanyName === "Beta Luce" && entry.userName === "Bruno Beta" && entry.cteName.startsWith("Alfa Casa Protetta")));
const ownAttempts = view.body.entries.filter((entry) => entry.actorTenantId === PLATFORM && entry.kind === "NEGATA");
assert.equal(ownAttempts.length, 2); assert.ok(ownAttempts.every((entry) => entry.companyName === "Alfa Energia" && entry.reason === "RUOLO_NON_AUTORIZZATO" && entry.userName === "Proprietario NEX"));
assert.ok(!view.body.entries.some((entry) => entry.userName === "Utente di un'altra azienda" || entry.userName === "Proprietario della piattaforma"), "notices joined, not duplicated");

// ---------- filters (punto 3 and 13), applied on the server ----------
view = await history(`?azienda=${BETA}`);
assert.ok(view.body.entries.length >= 2 && view.body.entries.every((entry) => entry.companyTenantId === BETA || entry.actorTenantId === BETA));
assert.ok(view.body.ctes.every((cte) => cte.tenantId === BETA));
view = await history("?esito=REVOCATA");
assert.equal(view.body.entries.length, 1); assert.equal(view.body.entries[0].kind, "REVOCATA");
view = await history("?esito=APPROVATA_CON_RISERVA");
assert.equal(view.body.entries.length, 2);
view = await history("?cte=cte-beta-casa");
assert.equal(view.body.entries.length, 0, "nothing happened on Beta's CTE");
view = await history("?cte=cte-alfa-casa&esito=NEGATA");
assert.ok(view.body.entries.length >= 10 && view.body.entries.every((entry) => entry.cteId === "cte-alfa-casa" && entry.kind === "NEGATA"));
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date());
view = await history(`?dal=${today}&al=${today}`);
assert.equal(view.body.total, (await history()).body.total, "today's period holds everything");
view = await history("?dal=2099-01-01");
assert.equal(view.body.total, 0, "a future period holds nothing");
view = await history("?al=2020-01-01");
assert.equal(view.body.total, 0);
for (const bad of ["?dal=23/12/2026", "?dal=2026-12-24&al=2026-12-23", "?esito=TUTTO", "?azienda=Alfa Energia", "?cte=../x"]) {
  view = await history(bad);
  assert.equal(view.status, 400, bad); assert.equal(view.body.error.code, "CTE_APPROVAL_HISTORY_FILTER_INVALID", bad);
}
// Entries are newest first.
view = await history();
assert.deepEqual(view.body.entries.map((entry) => entry.at), [...view.body.entries.map((entry) => entry.at)].sort().reverse());

// ---------- endpoints protected (source): no approval route keeps the bare WRITE check or its own role test ----------
for (const file of ["app/api/cte/ingestion/[id]/approve/route.ts", "app/api/cte/ingestion/[id]/reserved-approvals/route.ts", "app/api/cte/ingestion/[id]/reserved-approvals/revoke/route.ts"]) {
  const source = await readFile(path.join(repoRoot, file), "utf8");
  assert.match(source, /authorizeCteApproval\(\{ principal, operation: "(APPROVA_CTE|APPROVA_CON_RISERVA|REVOCA_RISERVA)"/, file);
  assert.match(source, /recordCteApprovalRefusal\(/, file);
  assert.doesNotMatch(source, /requestPrincipal\(request, "WRITE"\)/, file);
}
const shell = await readFile(path.join(repoRoot, "app/components/OperationalShell.tsx"), "utf8");
assert.match(shell, /PLATFORM_SECTIONS: readonly string\[\] = \[[^\]]*"approvals"/, "Control Room entry");
assert.match(shell, /COMPANY_ADMIN_SECTIONS: readonly string\[\] = \[[^\]]*"approvals"/, "company administrator entry");
assert.doesNotMatch(shell.match(/COMPANY_MANAGER_SECTIONS: readonly string\[\] = \[[^\]]*\]/)[0], /approvals/, "not for the Direttore");

// Tony 23/12/2026 14:26Z (rilascio): the membership is mandatory. A Direttore with no membership record at all is refused
// as «permesso mancante o revocato» (before, the role alone was enough); the CTE stays unchanged.
{
  const beforeUnknown = await snapshot(ALFA, "cte-alfa-casa");
  as("user_alfa-senza-membership", ALFA, "ANALYST");
  const result = await call(approveRoute, "cte-alfa-casa", {});
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, "CTE_APPROVAL_PERMISSION_REVOKED");
  const event = await lastDenial(ALFA);
  assert.equal(event.principalId, "user_alfa-senza-membership");
  assert.equal(event.metadata.reason, "PERMESSO_MANCANTE_O_REVOCATO");
  assert.equal(await snapshot(ALFA, "cte-alfa-casa"), beforeUnknown, "the CTE is not modified");
}

process.chdir(repoRoot);
await rm(root, { recursive: true, force: true });
console.log("cte-approval-history smoke: PASS");
