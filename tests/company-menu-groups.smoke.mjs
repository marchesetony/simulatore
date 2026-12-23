import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Tony (14/12/2026, «menu dell'Area di Prova»): main menu Nuova simulazione, Clienti, Bollette, Proposte; submenu «Gestione e
// configurazione» (Archivio CTE, Dati di mercato, Azienda, Catena e CTE, Accessi) that opens and closes, also on the phone;
// same pages and permissions; the same menu for client companies and the Area di Prova; Control Room unchanged.
const shell = await readFile("app/components/OperationalShell.tsx", "utf8");
const css = await readFile("app/globals.css", "utf8");
const quote = await readFile("app/components/QuickQuoteFlow.tsx", "utf8");
const banner = await readFile("app/components/TestAreaPanel.tsx", "utf8");
const list = (name) => JSON.parse(shell.match(new RegExp(`const ${name}: readonly SectionId\\[\\] = (\\[[^\\]]*\\]);`))[1]);
const roleList = (name) => JSON.parse(shell.match(new RegExp(`const ${name}: readonly string\\[\\] = (\\[[^\\]]*\\]);`))[1]);

assert.deepEqual(list("COMPANY_MAIN_MENU"), ["quote", "customers", "archive", "proposals"]);
// Tony (14/12/2026, accorpamenti approvati): «CTE» = Archivio CTE + Catena e CTE; «Azienda e squadra» = Azienda + Accessi;
// «Altre funzioni» inside «Gestione e configurazione». Pages stay separate, reached by tabs.
const entries = [...shell.matchAll(/\{ label: "([^"]+)", short: "[A-Z]", pages: (\[[^\]]*\]) \}/g)].map((match) => ({ label: match[1], pages: JSON.parse(match[2]) }));
// Tony (23/12/2026 12:49Z): «Storico approvazioni CTE» is a third page of «CTE», for the company administrator only.
assert.deepEqual(entries, [{ label: "CTE", pages: ["cte", "chain", "approvals"] }, { label: "Dati di mercato", pages: ["market"] }, { label: "Azienda e squadra", pages: ["company", "access"] }]);
// Every page a role saw before is still reachable: main + merged entries cover the company administrator's menu, nothing more.
const admin = roleList("COMPANY_ADMIN_SECTIONS");
assert.deepEqual([...list("COMPANY_MAIN_MENU"), ...entries.flatMap((entry) => entry.pages)].sort(), [...admin].sort(), "same pages, grouped");
// Permissions unchanged: entries and tabs keep only the pages the role already sees (same visibleSection rule).
assert.match(shell, /entry\.pages\.filter\(visible\)/);
assert.match(shell, /function CompanyPageTabs[\s\S]*entry\.pages\.filter\(visible\)/);
assert.match(shell, /<CompanyPageTabs section=\{section\} onSelect=\{setSection\} visible=\{visibleSection\} \/>/);
// «Altre funzioni» now inside the submenu, only for the company administrator.
assert.match(shell, /canShowAdvanced=\{companyAdmin\}/);
assert.match(shell, /id="nav-group-management"[^>]*>[\s\S]*\{canShowAdvanced \? <button className="nav-more"/);
assert.match(shell, /COMPANY_MAIN_MENU\.filter\(visible\)\.map\(item\)/);
assert.match(shell, /visible=\{visibleSection\}/);
// Labels: «Bollette» in the menu, one technical entry renamed so no two entries read the same.
assert.match(shell, /COMPANY_MENU_LABELS[^;]*archive: "Bollette", bills: "Bollette \(dettaglio tecnico\)"/);
// The submenu opens and closes, says so to screen readers, and the current page stays highlighted.
assert.match(shell, /aria-expanded=\{open\} aria-controls="nav-group-management" onClick=\{\(\) => setOpen\(\(value\) => !value\)\}/);
assert.match(shell, /id="nav-group-management" className="nav-group-items" hidden=\{!open\}/);
assert.match(shell, /aria-current=\{active \? "page" : undefined\}/);
assert.match(shell, /contains-current/);
assert.match(shell, /if \(current\) setOpen\(true\)/, "opening a page of the group opens the group");
assert.match(css, /@media \(max-width:760px\) \{\n  \.app-sidebar nav\.company-nav/);
// Control Room unchanged: the owner keeps its own nav.
assert.match(shell, /\{platformTenant \? <nav aria-label=\{platformTenant \? OWNER_AREA_NAME : "Navigazione principale"\} className=\{platformTenant \? "control-room-nav" : undefined\}>/);
// «Dati ufficiali» and «Area di Prova» never among a company's advanced entries.
assert.match(shell, /item\.id !== "official" && item\.id !== "testarea"/);
// Nuova simulazione no longer promises a saving.
assert.doesNotMatch(quote, /quanto risparmia/);
assert.match(quote, /un risparmio o un maggior costo/);
// The band stays permanent and recognisable, smaller.
assert.match(banner, /<div className="test-area-banner" role="status">\s*<strong>\{TEST_AREA_LABEL\}<\/strong>/);
console.log("company-menu-groups smoke: PASS");
