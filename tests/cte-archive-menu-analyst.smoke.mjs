// Tony (12/11, opzione A): "Archivio CTE" visibile a Direttore e Area Manager (ANALYST);
// permessi server invariati, scadenza/ricarico/assegnazioni riservati all'Amministratore.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const shell = read("app/components/OperationalShell.tsx");
const list = (name) => JSON.parse(shell.match(new RegExp(`const ${name}: readonly string\\[\\] = (\\[[^\\]]*\\]);`))[1]);
const PLATFORM = list("PLATFORM_SECTIONS");
const SALES = list("SALES_SECTIONS");
const ADMIN = list("COMPANY_ADMIN_SECTIONS");
const MANAGER = list("COMPANY_MANAGER_SECTIONS");

// The menu rule as written in the shell, evaluated per role.
assert.match(shell, /const visibleSection = \(id: SectionId\): boolean => platformTenant \? PLATFORM_SECTIONS\.includes\(id\) : id === "access" && branchManager \? true : \(companyAdmin \? COMPANY_ADMIN_SECTIONS : context\?\.role === "ANALYST" \? COMPANY_MANAGER_SECTIONS : SALES_SECTIONS\)\.includes\(id\);/);
assert.match(shell, /const companyAdmin = context\?\.role === "ADMIN";/);
const menu = (role, tenantId = "tenant_x") => tenantId === "tenant_piattaforma" ? PLATFORM : role === "ADMIN" ? ADMIN : role === "ANALYST" ? MANAGER : SALES;

// Tony (20/11/2026, Fase 2): "Archivio bollette" added for every company role (declared change of the expected menus).
// Tony (24/11/2026, "SEMPLIFICAZIONE ARCHIVIO BOLLETTE", decisione definitiva): one menu entry, «Archivio bollette»; the
// «Clienti e Forniture» / «Clienti e POD» screens are removed, the customer records stay internal.
// Tony (3/12/2026, "MODULO CLIENTI"): «Clienti» is back for every company role (expectation changed: removed on 24/11).
for (const role of ["ADMIN", "ANALYST", "VIEWER"]) assert.ok(menu(role).includes("customers"), `${role}: voce Clienti`);
assert.doesNotMatch(shell, /Clienti e Forniture|Clienti e POD/, "the 24/11 combined module stays gone");
assert.match(shell, /<CustomerRegistryPanel /, "«Clienti» is its own screen (3/12/2026)");
assert.deepEqual(shell.match(/label: "Archivio bollette"/g), ['label: "Archivio bollette"'], "una sola voce Archivio bollette");
// Tony (3/12/2026, "ANAGRAFICA AZIENDA E LOGO"): the company administrator has its own «Azienda» entry for data and logo.
// Tony (23/12/2026 12:49Z): «Storico approvazioni CTE» for the company administrator (not for the Direttore).
assert.deepEqual(menu("ADMIN"), ["quote", "customers", "archive", "proposals", "company", "cte", "market", "chain", "access", "approvals"], "Amministratore: Archivio bollette e Azienda in più");
assert.deepEqual(menu("ANALYST"), ["quote", "customers", "archive", "proposals", "cte"], "Direttore/Area Manager: Archivio CTE e Archivio bollette");
assert.deepEqual(menu("VIEWER"), ["quote", "customers", "archive", "proposals"], "Agente: Archivio bollette (solo le sue)");
// Tony (14/12/2026, «Control Room semplificata»): Riepilogo, Aziende, Dati ufficiali, Manutenzione (declared change of the expected menu).
// Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): fifth entry «Area di Prova»; inside the Area di Prova the owner has the
// same menu as a company administrator (declared change of the expected menu).
// Tony (23/12/2026 12:49Z): sixth section «Storico approvazioni CTE», read only.
assert.deepEqual(menu("ADMIN", "tenant_piattaforma"), ["dashboard", "access", "approvals", "official", "testarea", "system"], "Piattaforma: Control Room in sei sezioni");
assert.deepEqual(menu("ADMIN", "tenant_area-prova"), menu("ADMIN"), "Area di Prova: stesso menu dell'amministratore aziendale");
for (const role of ["ADMIN", "ANALYST", "VIEWER"]) for (const id of ["quote", "proposals"]) assert.ok(menu(role).includes(id), `${role} conserva ${id}`);
for (const id of ["market", "chain", "access"]) assert.ok(!menu("ANALYST").includes(id), `ANALYST non vede ${id}`);

// The panel keeps admin-only controls behind the ADMIN role and write controls behind readonly.
assert.match(shell, /section === "cte" \? <><CteIngestionPanel readonly=\{readonly\} canAdjust=\{context\?\.role === "ADMIN"\} \/><\/>/);
const panel = read("app/components/CteIngestionPanel.tsx");
assert.match(panel, /<ExpiryEditor record=\{record\} canEdit=\{canAdjust && !readonly\} \/>/);
assert.match(panel, /\{canAdjust && record\.commercialAdjustment \? <CommercialAdjustment/);
assert.match(read("app/components/CommercialDiscountPanel.tsx"), /if \(!loaded\?\.canManage\) return null;/);

// Server permissions unchanged: write for ADMIN/ANALYST, admin-only expiry/adjustment/assignments.
const auth = read("app/lib/auth/authorization.ts");
assert.match(auth, /access === "READ" \|\| access === "OPERATE" \|\| role === "ADMIN" \|\| role === "ANALYST" && access === "WRITE"/);
for (const route of ["app/api/cte/archive/[id]/expiry/route.ts", "app/api/cte/archive/[id]/adjustment/route.ts", "app/api/cte/assignments/route.ts"]) assert.match(read(route), /"ADMIN"/, `${route} resta ADMIN`);
console.log("cte-archive-menu-analyst: ok");
