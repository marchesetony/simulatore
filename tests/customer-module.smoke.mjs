import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "node:module";
import { searchBillSummaries, searchCustomerViews } from "../app/lib/customers/model.ts";

// Tony (3/12/2026, "MODULO CLIENTI", passi 1 e 2): «Clienti» is back (list, search, customer page with POD/PDR, bills,
// simulations, proposals) and «Dati letti» has a «Cliente» box that proposes the link or a new customer from the data read,
// always after the operator's confirmation, without stopping the flow. Server rules (company, perimeter, duplicates) are the
// ones tested in customer-registry*.smoke.mjs and are not changed. Synthetic data only.

register("./node-tsx-render-loader.mjs", import.meta.url);
const { CustomerBillLink, linkOptions, sameIdWithoutPod } = await import("../app/components/CustomerBillLink.tsx");
const plain = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");

const supply = (supplyId, reference, customerId, current = true) => ({ supplyId, tenantId: "t", vector: "EE", reference, address: "Via Roma 1", technical: { voltageLevel: null, powerKw: null, annualConsumption: null, distributor: null }, holders: [{ customerId, from: null, to: current ? null : "2026-01-01", reason: null }], history: [], current });
const customer = (customerId, name, extra = {}) => ({ customerId, tenantId: "t", kind: "COMPANY", name, taxCode: null, vatNumber: null, category: null, contacts: { email: null, phone: null, postalAddress: null }, ownerUserId: "u", history: [{ at: "2026-12-01T10:00:00Z", by: "u", action: "CREATED", changes: {}, reason: null }], ...extra });
const view = (c, supplies, billIds = []) => ({ customer: c, supplies, billIds, simulations: [], proposals: [], canEdit: true });
const rossi = view(customer("c1", "Rossi Impianti S.r.l.", { vatNumber: "01234567890" }), [supply("s1", "IT001E11111111", "c1")], ["b0"]);
const bianchi = view(customer("c2", "Mario Bianchi", { kind: "PERSON", taxCode: "BNCMRA80A01H501U" }), [supply("s2", "IT001E22222222", "c2")]);
const registry = { customers: [rossi, bianchi], canCreate: true };
const bill = (extra = {}) => ({ billId: "b1", customerName: "Rossi Impianti S.r.l.", taxIdentifier: "01234567890", customerType: "NON_RESIDENTIAL", vector: "EE", supplyReference: "IT001E11111111", supplyAddress: "Via Roma 1", supplier: "ELIOS", periodStart: "2026-10-01", periodEnd: "2026-10-31", linked: null, suggestedCustomerIds: ["c1"], ...extra });

// 1. Search: nominativo, ragione sociale, codice fiscale, partita IVA, POD (with or without spaces).
for (const [query, expected] of [["rossi", ["c1"]], ["rossi impianti", ["c1"]], ["mario bianchi", ["c2"]], ["BNCMRA80A01H501U".toLowerCase(), ["c2"]], ["01234567890", ["c1"]], ["IT001E22222222", ["c2"]], ["it001e 2222 2222", ["c2"]], ["", ["c1", "c2"]]]) {
  assert.deepEqual(searchCustomerViews(registry.customers, query).map((item) => item.customer.customerId), expected, `search «${query}»`);
}
assert.deepEqual(searchBillSummaries([bill(), bill({ billId: "b2", customerName: "Altro", taxIdentifier: null, supplyReference: "IT001E99999999" })], "99999999").map((item) => item.billId), ["b2"]);
console.log("SEARCH=PASS");

// 2. The link proposes only the customer holding the POD read on the bill; nothing happens until the operator confirms.
assert.deepEqual(linkOptions(bill(), registry).map((item) => [item.customerId, item.supplyId, item.suggested]), [["c1", "s1", true]]);
assert.deepEqual(linkOptions(bill({ supplyReference: "IT001E33333333", suggestedCustomerIds: [] }), registry), [], "another POD: no link proposed");
assert.deepEqual(sameIdWithoutPod(bill({ supplyReference: "IT001E33333333" }), registry), ["Rossi Impianti S.r.l."], "same VAT, POD not registered: the POD must be added first");
const actions = [];
const render = (b, extra = {}) => plain(renderToStaticMarkup(createElement(CustomerBillLink, { bill: b, view: registry, busy: false, readonly: false, onAction: (body) => actions.push(body), ...extra })));
const proposed = render(bill());
assert.match(proposed, /Rossi Impianti S\.r\.l\. · POD IT001E11111111/);
assert.match(proposed, /Collega/);
assert.doesNotMatch(proposed, /Crea cliente dai dati letti/, "an existing customer is never duplicated");
const fresh = render(bill({ customerName: "Nuova Srl", taxIdentifier: "09876543210", supplyReference: "IT001E44444444", suggestedCustomerIds: [] }));
assert.match(fresh, /Crea cliente dai dati letti/);
assert.doesNotMatch(render(bill({ customerName: "Nuova Srl", taxIdentifier: "09876543210", supplyReference: "IT001E44444444", suggestedCustomerIds: [] }), { readonly: true }), /Crea cliente|Collega/, "read-only users only see");
assert.match(render(bill({ customerName: null, suggestedCustomerIds: [], supplyReference: "IT001E55555555" })), /Intestatario non letto/);
assert.match(render(bill({ linked: { customerId: "c1", supplyId: "s1" } })), /Collegata a Rossi Impianti S\.r\.l\. · POD IT001E11111111/);
assert.deepEqual(actions, [], "rendering never links or creates");
const linkSource = await readFile("app/components/CustomerBillLink.tsx", "utf8");
assert.equal((linkSource.match(/onAction\(/g) ?? []).length, 1, "one place sends an action");
assert.match(linkSource, /onClick=\{\(\) => \{ onAction\(pending\.kind === "link" \? \{ action: "LINK_BILL"[^]*: \{ action: "CREATE_FROM_BILL", billId: bill\.billId \}\); setPending\(null\); \}\}>\{pending\.kind === "link" \? "Conferma collegamento" : "Conferma creazione"\}/, "only the confirmation button acts");
console.log("LINK_WITH_CONFIRMATION=PASS");

// 3. «Dati letti»: the box is there, optional, and does not touch «Cerca le CTE utilizzabili».
const flow = await readFile("app/components/QuickQuoteFlow.tsx", "utf8");
assert.match(flow, /<BillCustomerBox billId=\{draft\.id\} readonly=\{readonly\} \/>/);
assert.match(flow, />\{pending === "confirm" \? "Ricerca in corso" : "Cerca le CTE utilizzabili"\}<\/button>/);
assert.doesNotMatch(flow, /BillCustomerBox[^\n]*disabled|customer[^\n]*confirm\(\)/i, "the search never waits for the customer");
assert.match(linkSource, /Facoltativo: la simulazione prosegue anche senza cliente collegato\./);
assert.match(linkSource, /Puoi proseguire con la simulazione e collegare il cliente in seguito/);
// A bill chosen in «Clienti» reopens in «Nuova simulazione» through the existing openBill.
assert.match(flow, /if \(!openRequest \|\| openedRequest\.current === openRequest\.at\) return;\s+openedRequest\.current = openRequest\.at;\s+void openBill\(openRequest\.billId\);/);
console.log("READ_DATA_BOX=PASS");

// 4. The menu: «Clienti» for every company role (the server limits each to its perimeter), never on the platform tenant.
const shell = await readFile("app/components/OperationalShell.tsx", "utf8");
for (const list of ["SALES_SECTIONS", "COMPANY_ADMIN_SECTIONS", "COMPANY_MANAGER_SECTIONS"]) assert.match(shell, new RegExp(`const ${list}: readonly string\\[\\] = \\["quote", "customers",`));
// Tony (14/12/2026, «Control Room semplificata»): Riepilogo, Aziende, Dati ufficiali, Manutenzione; still no «Clienti».
// Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): plus «Area di Prova» (declared change of the expected menu).
// Tony (23/12/2026 12:49Z): «Storico approvazioni CTE» added to the Control Room (read only).
assert.match(shell, /const PLATFORM_SECTIONS: readonly string\[\] = \["dashboard", "access", "approvals", "official", "testarea", "system"\];/);
assert.match(shell, /\{ id: "customers", label: "Clienti", short: "K" \}/);
assert.match(shell, /<CustomerRegistryPanel readonly=\{operateReadonly\} onOpenBill=\{\(billId\) => \{ setBillToOpen\(\{ billId, at: Date\.now\(\) \}\); setSection\("quote"\); \}\} \/>/);
const panel = await readFile("app/components/CustomerRegistryPanel.tsx", "utf8");
assert.equal((panel.match(/requestJson[^(]*\("\/api\/customers"/g) ?? []).length, 2, "the same API, read and write");
assert.doesNotMatch(panel, /\/api\/bills\b[^"]*"[^)]*method: "DELETE"/, "no deletion in this step");
console.log("MENU_AND_API=PASS");
console.log("customer-module: ok");
