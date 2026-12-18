import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addSupply, autoAcquireBill, createCustomer, linkBill, registryView } from "../app/lib/customers/registry.ts";
import { runRegistryAction } from "../app/lib/customers/http.ts";
import { holderNameKey, validPersonTaxCode, validVatNumber } from "../app/lib/customers/acquisition.ts";
import { ingestBill, LocalBillRepository, LocalDocumentStorage } from "../app/lib/foundation/real-bill.ts";
import { LocalFilesystemAdapter } from "../app/lib/persistence/local.ts";

// Tony (3/12/2026, "ACQUISIZIONE AUTOMATICA CLIENTI"): after the bill is validated the customer is found or created and the POD
// and the bill linked by themselves only when the match is certain; conflicts, uncertain data and homonyms go to the operator;
// no duplicates after repeated runs or concurrent runs; audit, history and the company perimeter kept. Synthetic data only.

const A = "tenant_azienda-a"; const B = "tenant_azienda-b";
const root = await mkdtemp(path.join(os.tmpdir(), "customer-acquisition-"));
try {
  const local = new LocalFilesystemAdapter(root);
  const billRepository = new LocalBillRepository(root); const storage = new LocalDocumentStorage(root);
  // The operator's validation is the approved version: here marked on the bills as the registry reads them.
  const approvedIds = new Set();
  const approvedView = (document) => document && approvedIds.has(document.id) ? { ...document, currentApprovedVersionId: document.currentVersionId } : document;
  const billView = { async list(tenantId) { return (await billRepository.list(tenantId)).map(approvedView); }, async get(tenantId, id) { return approvedView(await billRepository.get(tenantId, id)); } };
  const repositories = { customers: local.collection("customers"), customerSupplies: local.collection("customer-supplies"), customerBillLinks: local.collection("customer-bill-links"), billRepository: billView, comparisonResults: { async list() { return []; } }, proposals: { async list() { return []; } } };
  const audits = []; let clock = 0;
  const principal = (userId, role, tenantId) => ({ userId, tenantId, role, sessionId: `s-${userId}`, issuedAt: "2026-12-03T00:00:00.000Z", expiresAt: "2026-12-04T00:00:00.000Z", source: "LOCAL_SYNTHETIC" });
  const scopes = { admin: { role: "SUPER_ADMIN", owners: [] }, agente1: { role: "AGENT", owners: ["agente1"] }, agente2: { role: "AGENT", owners: ["agente2"] }, adminB: { role: "SUPER_ADMIN", owners: [] } };
  const roles = { admin: "ADMIN", agente1: "VIEWER", agente2: "VIEWER", adminB: "ADMIN" };
  const as = (userId) => {
    const tenantId = userId === "adminB" ? B : A;
    return { principal: principal(userId, roles[userId], tenantId), scope: { tenantId, userId, role: scopes[userId].role, ownerUserIds: new Set([userId, ...scopes[userId].owners]), groupIds: new Set() }, repositories, now: () => new Date(Date.UTC(2026, 11, 3, 12, 0, clock++)).toISOString(), audit: async (event) => { audits.push({ userId, ...event }); } };
  };
  const pdf = new Uint8Array(Buffer.from("%PDF-1.7 customer-acquisition", "latin1"));
  const found = (value) => ({ value, status: "FOUND", confidence: 0.9, source: "DOCUMENT_AI" });
  const none = () => ({ value: null, status: "NOT_FOUND", confidence: 0, source: "DOCUMENT_AI" });
  const reading = ({ customer, pod, cf, type = "RESIDENTIAL" }) => ({ schemaVersion: 1, vector: found("EE"), supplier: found("Fornitore Prova"), customerName: customer ? found(customer) : none(), customerId: none(), customerType: found(type), customerTaxIdentifier: cf ? found(cf) : none(), billingPeriod: found({ from: "2026-08-01", to: "2026-08-31", raw: "01/08/2026 - 31/08/2026" }), totalAmount: found(50), annualConsumption: found(1200), billedConsumption: found(100), pod: pod ? found(pod) : none(), pdr: none(), voltageLevel: found("LV"), powerKw: found(3), f1Consumption: none(), f2Consumption: none(), f3Consumption: none(), smcConsumption: none(), conversionCoefficient: none(), pcs: none(), offerName: none(), offerCode: none(), extendedFacts: [{ code: "SUPPLY_ADDRESS", value: "Via Roma 1, 00100 Roma", status: "FOUND" }], economicChargeLines: [], analystExtractionStatus: "NOT_RUN" });
  // A bill as stored after the reading; `approved` = the operator validated it («Cerca le CTE utilizzabili»).
  const seedBill = async (ownerUserId, read, { approved = true, tenantId = A } = {}) => {
    const document = await ingestBill({ tenantId, fileName: "prova.pdf", contentType: "application/pdf", bytes: pdf, maxBytes: 100_000, storage, repository: billRepository, audit: { async record() {} }, extractor: { async extract() { return { text: ["Supplier: Fornitore Prova", read.pod ? `POD: ${read.pod}` : "", read.customer ? `Customer: ${read.customer}` : "", "Periodo: 01/08/2026 - 31/08/2026; Totale da pagare: 50"].filter(Boolean).join("; "), pages: 1 }; } } });
    const owned = { ...document, ownerUserId, versions: document.versions.map((version) => version.versionId === document.currentVersionId ? { ...version, structuredBill: reading(read) } : version) };
    await billRepository.save(owned); if (approved) approvedIds.add(owned.id); return owned;
  };
  const code = async (promise) => { try { await promise; return "OK"; } catch (error) { return error.message; } };
  const all = async () => ({ customers: await repositories.customers.list(A), supplies: await repositories.customerSupplies.list(A), links: await repositories.customerBillLinks.list(A) });

  // 0. Identifiers are reliable only with the right check character; names compare as words.
  assert.equal(validPersonTaxCode("RSSMRA80A01H501U"), true); assert.equal(validPersonTaxCode("RSSMRA80A01H501X"), false, "one wrong character: a reading error");
  assert.equal(validVatNumber("01234567897"), true); assert.equal(validVatNumber("01234567890"), false);
  assert.equal(holderNameKey("ROSSI MARIO"), holderNameKey("Mario  Rossi")); assert.equal(holderNameKey("Alfa S.r.l."), holderNameKey("ALFA SRL"));
  console.log("IDENTIFIERS=PASS");

  // 1. Not validated yet: nothing is written, the box says when it will happen.
  const draft = await seedBill("agente1", { customer: "ROSSI MARIO", pod: "IT001E11111111", cf: "RSSMRA80A01H501U" }, { approved: false });
  let result = await autoAcquireBill(as("agente1"), { billId: draft.id });
  assert.equal(result.plan.outcome, "WAITING"); assert.equal(result.applied, false);
  assert.equal((await all()).customers.length, 0, "nothing created before validation");
  console.log("WAIT_FOR_VALIDATION=PASS");

  // 2. New customer with a reliable identifier: customer, POD and link created by themselves, audit and history marked automatic.
  const first = await seedBill("agente1", { customer: "ROSSI MARIO", pod: "IT001E11111111", cf: "RSSMRA80A01H501U" });
  result = await autoAcquireBill(as("agente1"), { billId: first.id });
  assert.equal(result.applied, true); assert.equal(result.plan.outcome, "LINKED");
  let state = await all();
  assert.equal(state.customers.length, 1); assert.equal(state.supplies.length, 1); assert.equal(state.links.length, 1);
  const rossi = state.customers[0].payload;
  assert.equal(rossi.taxCode, "RSSMRA80A01H501U"); assert.equal(rossi.name, "ROSSI MARIO"); assert.equal(rossi.kind, "PERSON"); assert.equal(rossi.ownerUserId, "agente1", "created with the user's own permissions");
  assert.match(rossi.history[0].reason, /acquisizione automatica/);
  for (const action of ["CUSTOMER_CREATED", "SUPPLY_CREATED", "BILL_LINKED"]) assert.ok(audits.some((a) => a.action === action && a.metadata.automatic === true), `${action} audited as automatic`);
  console.log("AUTO_CREATE=PASS");

  // 3. Repeated runs and a second upload of the same bill: no duplicate, the new bill joins the same customer and POD.
  result = await autoAcquireBill(as("agente1"), { billId: first.id });
  assert.equal(result.applied, false); assert.equal(result.plan.outcome, "LINKED");
  const again = await seedBill("agente1", { customer: "Mario Rossi", pod: "IT001E 1111 1111", cf: "rssmra80a01h501u" });
  result = await runRegistryAction(as("agente1"), { action: "AUTO_ACQUIRE", billId: again.id });
  assert.equal(result.applied, true);
  state = await all();
  assert.equal(state.customers.length, 1, "same customer"); assert.equal(state.supplies.length, 1, "same POD");
  assert.deepEqual(state.links.map((l) => l.payload.customerId), [rossi.customerId, rossi.customerId]);
  console.log("IDEMPOTENT=PASS");

  // 4. Concurrent runs on two bills of a new customer: one customer, one POD (the record id comes from the identifier).
  const c1 = await seedBill("agente1", { customer: "BIANCHI LUCA", pod: "IT001E22222222", cf: "BNCLCU70B02F205V" });
  const c2 = await seedBill("agente1", { customer: "BIANCHI LUCA", pod: "IT001E22222222", cf: "BNCLCU70B02F205V" });
  const outcomes = await Promise.all([autoAcquireBill(as("agente1"), { billId: c1.id }), autoAcquireBill(as("agente1"), { billId: c2.id })]);
  assert.ok(outcomes.every((o) => o.plan.outcome === "LINKED"));
  state = await all();
  assert.equal(state.customers.filter((r) => r.payload.taxCode === "BNCLCU70B02F205V").length, 1, "no duplicate customer under concurrency");
  assert.equal(state.supplies.filter((r) => r.payload.reference === "IT001E22222222").length, 1, "no duplicate POD under concurrency");
  assert.equal(await code(createCustomer(as("admin"), { kind: "PERSON", name: "Luca Bianchi", taxCode: "BNCLCU70B02F205V" })), "CUSTOMER_ALREADY_REGISTERED", "manual creation finds it too");
  console.log("CONCURRENT=PASS");

  // 5. Known customer, new POD: the POD is added to the customer and the bill linked.
  const second = await seedBill("agente1", { customer: "Rossi Mario", pod: "IT001E33333333", cf: "RSSMRA80A01H501U" });
  result = await autoAcquireBill(as("agente1"), { billId: second.id });
  assert.equal(result.applied, true);
  state = await all();
  assert.equal(state.customers.filter((r) => r.payload.taxCode === "RSSMRA80A01H501U").length, 1);
  assert.equal(state.supplies.find((r) => r.payload.reference === "IT001E33333333").payload.holders[0].customerId, rossi.customerId);
  console.log("ADD_SUPPLY=PASS");

  // 6. Exceptions: nothing written, the reason is said.
  const gialli = await createCustomer(as("admin"), { kind: "PERSON", name: "Gialli Paolo", taxCode: null });
  await addSupply(as("admin"), gialli.customerId, { vector: "EE", reference: "IT001E99999999" });
  const before = await all();
  const expect = async (read, reason, user = "agente1") => { const bill = await seedBill(user, read); const outcome = await autoAcquireBill(as(user), { billId: bill.id }); assert.equal(outcome.plan.reason, reason); assert.equal(outcome.plan.outcome, "REVIEW", reason); assert.equal(outcome.applied, false); return bill; };
  await expect({ customer: "VERDI GIUSEPPE", pod: "IT001E44444444", cf: null }, "TAX_ID_NOT_READ");
  await expect({ customer: "VERDI GIUSEPPE", pod: "IT001E44444444", cf: "VRDGPP85C03L219X" }, "TAX_ID_INVALID");
  await expect({ customer: null, pod: "IT001E44444444", cf: "VRDGPP85C03L219C" }, "HOLDER_NOT_READ");
  await expect({ customer: "VERDI GIUSEPPE", pod: null, cf: "VRDGPP85C03L219C" }, "SUPPLY_NOT_READ");
  await expect({ customer: "VERDI GIUSEPPE", pod: "IT001E99999999", cf: "VRDGPP85C03L219C" }, "POD_OTHER_HOLDER", "admin");
  await expect({ customer: "VERDI GIUSEPPE", pod: "IT001E11111111", cf: "VRDGPP85C03L219C" }, "POD_READ_WITH_DIFFERENT_IDS", "admin");
  await expect({ customer: "ROSSI MARIA", pod: "IT001E55555555", cf: "RSSMRA80A01H501U" }, "NAME_MISMATCH");
  await expect({ customer: "Mario Rossi", pod: "IT001E66666666", cf: "VRDGPP85C03L219C" }, "POSSIBLE_HOMONYM");
  const after = await all();
  assert.equal(after.customers.length, before.customers.length, "no customer created by an exception");
  assert.equal(after.supplies.length, before.supplies.length, "no POD created by an exception");
  assert.equal(after.links.length, before.links.length, "no bill linked by an exception");
  console.log("EXCEPTIONS=PASS");

  // 7. Perimeter: an agent does not file a bill under a customer of another agent; another company sees nothing.
  const other = await expect({ customer: "ROSSI MARIO", pod: "IT001E77777777", cf: "RSSMRA80A01H501U" }, "OUT_OF_PERIMETER", "agente2");
  assert.equal(await code(autoAcquireBill(as("adminB"), { billId: other.id })), "BILL_NOT_FOUND", "company isolation");
  console.log("PERIMETER=PASS");

  // 8. A bill already linked by the operator is never moved by the automatic acquisition.
  const manual = await seedBill("admin", { customer: "NERI ANNA", pod: "IT001E88888888", cf: null });
  const neri = await createCustomer(as("admin"), { kind: "PERSON", name: "Neri Anna" });
  const neriPod = await addSupply(as("admin"), neri.customerId, { vector: "EE", reference: "IT001E88888888" });
  await linkBill(as("admin"), { billId: manual.id, customerId: neri.customerId, supplyId: neriPod.supplyId });
  result = await autoAcquireBill(as("admin"), { billId: manual.id });
  assert.equal(result.plan.outcome, "LINKED"); assert.equal(result.applied, false);
  console.log("MANUAL_KEPT=PASS");

  // 9. The view carries the plan: «Bollette da collegare» lists only the exceptions.
  const view = await registryView(as("admin"));
  assert.ok(view.bills.every((bill) => bill.acquisition && typeof bill.approved === "boolean"));
  assert.ok(view.bills.some((bill) => bill.acquisition.outcome === "REVIEW"));
  assert.ok(view.bills.filter((bill) => bill.linked).every((bill) => bill.acquisition.outcome === "LINKED"));
  console.log("VIEW_PLAN=PASS");
} finally { await rm(root, { recursive: true, force: true }); }
