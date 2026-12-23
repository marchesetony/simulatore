// Tony (22/12/2026 18:02Z, «AUTORIZZO in locale le 10 correzioni previste dal rapporto diagnostico»): «Impedire approvazioni
// non giustificate, letture presunte, quadrature forzate e applicazioni di valori regolatori fuori dal loro periodo di
// validità». One block per rule of the protocol; every protective case has its control (the same input without the defect
// passes), so a correction never blocks what is correct. Synthetic texts only: no DB, no network, no real offer as a model.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { cteRegulatoryCheck, documentVerifiedFields, locateFieldClause } from "../app/lib/cte/regulatory-check.ts";
import { cteApprovalGate, tryBuildAuthoritativeCteContract, unreadOtherCharges } from "../app/lib/cte/review.ts";
import { invoiceReconciliation } from "../app/lib/quote/bill-reconciliation.ts";
import { sameCteHeadline } from "../app/lib/quote/receipt.ts";
import { resolveRegulatoryTimeline, verifiedOpenEndedUntil } from "../app/lib/calculation/regulatory-timeline.ts";

const clone = (value) => structuredClone(value);
const doc = (pages, fileName = "cte.pdf") => {
  let text = ""; const pageStarts = [];
  for (const page of pages) { pageStarts.push(text.length); text += `${page}\n`; }
  return { documentId: `doc-${fileName}`, role: "CTE", fileName, contentType: "application/pdf", size: text.length, sha256: createHash("sha256").update(text).digest("hex"), addedAt: "2026-12-22T18:30:00.000Z", addedBy: "smoke", textStatus: "AVAILABLE", text, pageStarts };
};
const business = () => ({ ...clone(syntheticElectricityCte), validity: { periodStart: "2026-11-01", periodEnd: "2026-12-31" } });
const open = (result) => result.openFindings.map((finding) => finding.code);
const LORDO = "I prezzi sono al lordo delle perdite di rete.";

// A complete reading of a synthetic household offer, each field citing the clause printed on the page.
const PAGES = [
  "Offerta Prova Casa, codice PROVA-CASA-01, valida dal 01/12/2026 al 31/12/2027. È un'offerta per la fornitura di energia elettrica riservata ai clienti finali titolari di utenze alimentate in Bassa Tensione di tipo Domestico.",
  `Corrispettivo fisso 120 €/POD/anno. F1: PUN INDEX GME + 0.030 €/kWh. ${LORDO} Tutti i corrispettivi sono al netto di IVA e imposte.`,
];
const field = (path, value, sourceText, page = 1) => ({ path, value, status: "CONFIRMED", confidence: 0.99, sourcePage: page, sourceText });
const reading = () => [
  field("documentType", "CTE", "Offerta Prova Casa"), field("vector", "EE", "energia elettrica"), field("currency", "EUR", "€"), field("supplier.name", "Fornitore di prova", "Fornitore di prova"),
  field("offer.name", "Offerta Prova Casa", "Offerta Prova Casa"), field("offer.code", "PROVA-CASA-01", "codice PROVA-CASA-01"),
  field("validity.periodStart", "01/12/2026", "valida dal 01/12/2026 al 31/12/2027"), field("validity.periodEnd", "31/12/2027", "valida dal 01/12/2026 al 31/12/2027"),
  field("eligibility.customerTypes", "Clienti finali titolari di utenze di tipo Domestico", "riservata ai clienti finali titolari di utenze alimentate in Bassa Tensione di tipo Domestico"),
  field("eligibility.voltageLevels", "BT", "alimentate in Bassa Tensione"), field("pricing.mode", "INDEXED", "F1: PUN INDEX GME + 0.030 €/kWh", 2), field("pricing.reference", "PUN", "F1: PUN INDEX GME + 0.030 €/kWh", 2),
  field("pricing.spread.amount", "0.030 €/kWh", "F1: PUN INDEX GME + 0.030 €/kWh", 2), field("taxTreatment", "al netto di IVA", "Tutti i corrispettivi sono al netto di IVA e imposte", 2),
  field("commercialTerms.fixedFees", "Corrispettivo fisso 120 €/POD/anno", "Corrispettivo fisso 120 €/POD/anno", 2),
];
// Simplified for the synthetic supplier name the document does not print: the supplier is not a verified path.
const record = (fields, pages = PAGES) => ({ ingestionId: "cte-ingestion-protocollo", documentId: "cte-ingestion-protocollo", tenantId: "tenant_protocollo", status: "REVIEW_REQUIRED", documentType: "CTE", vector: "EE", fields, candidate: null, extractionNotes: [], sourceDocuments: [doc(pages)], clarifications: [], regulatoryFindings: [] });

// Regole 1 e 3 (errore E1): every field declared verified is compared with the full document, with page, clause and SHA-256.
{
  const control = cteApprovalGate(record(reading()), "2026-12-22T18:30:00.000Z");
  assert.equal(control.blockers.length, 0, JSON.stringify(control.blockers));
  const verified = documentVerifiedFields(reading(), [doc(PAGES)]);
  const spread = verified.find((item) => item.path === "pricing.spread.amount");
  assert.deepEqual([spread.status, spread.documentEvidence.found, spread.documentEvidence.page], ["CONFIRMED", true, 2]);
  assert.equal(spread.documentEvidence.sha256, doc(PAGES).sha256);
  // A restriction the reader «confirmed» but no page prints: not found, uncertain, approval blocked naming only that field.
  const invented = reading().map((item) => item.path === "eligibility.customerTypes" ? { ...item, value: "Clienti già in fornitura con il venditore, domestici", sourceText: "riservata ai clienti già in fornitura con il venditore" } : item);
  const gate = cteApprovalGate(record(invented), "2026-12-22T18:30:00.000Z");
  const blocker = gate.blockers.find((item) => item.code === "REQUIRED_FIELD_UNCERTAIN");
  assert.match(blocker.label, /^Dati non riscontrati sul documento originale: Tipo cliente \(p\. 1\): clausola non trovata nel documento\./);
  assert.equal(gate.approvalReady, false);
  // A director's correction is the audited answer and is kept; a field outside the verified paths is not re-checked.
  assert.equal(documentVerifiedFields([{ path: "pricing.spread.amount", status: "CORRECTED", sourceText: "testo non stampato" }], [doc(PAGES)])[0].status, "CORRECTED");
  assert.equal(documentVerifiedFields([{ path: "supplier.name", status: "CONFIRMED", sourceText: "testo non stampato da nessuna parte" }], [doc(PAGES)])[0].status, "CONFIRMED");
  assert.equal(locateFieldClause("PUN INDEX GME + 0.030 €/kWh … al lordo delle perdite di rete", [doc(PAGES)]).page, 2, "quoted parts across «…» are each found");
}

// Regole 3, 4 e 9 (errore E2): a restriction one document states and another leaves out is «Da chiarire», with both clauses.
{
  const contract = business(); contract.eligibility = { customerTypes: ["RESIDENTIAL"], voltageLevels: ["LV"] };
  contract.commercialTerms = { ...contract.commercialTerms, variableFees: [], commercialDiscounts: [], imbalance: { status: "NOT_DECLARED", reason: "NOT_PROVIDED" } };
  const both = cteRegulatoryCheck({ vector: "EE", fields: [], contract, documents: [doc(["Offerta riservata ai clienti già in fornitura con il venditore, finali titolari di utenze di tipo Domestico. " + LORDO, "Scheda sintetica. La presente offerta è dedicata alle utenze residenziali del mercato libero."])] });
  assert.deepEqual(open(both), ["COMMERCIAL_RESTRICTION_CONTRADICTORY"]);
  assert.deepEqual(both.openFindings[0].sources.map((source) => source.page), [1, 2]);
  const alone = cteRegulatoryCheck({ vector: "EE", fields: [], contract, documents: [doc(["Offerta riservata ai clienti già in fornitura con il venditore, finali titolari di utenze di tipo Domestico. " + LORDO])] });
  assert.equal(alone.status, "VERIFICATA", "stated by every document: a note to check before the proposal, no block");
}

// Regola 5 (errore E3): no unit is presumed for a fixed fee; the fee stated with its period is read as printed.
{
  const build = (fields) => tryBuildAuthoritativeCteContract({ ingestionId: "u", documentId: "u", tenantId: "tenant_protocollo", fields, vector: "EE", documentType: "CTE" });
  const withoutUnit = build(reading().map((item) => item.path === "commercialTerms.fixedFees" ? { ...item, value: "Corrispettivo fisso 120", sourceText: "Corrispettivo fisso 120" } : item));
  assert.equal(withoutUnit.contract ?? null, null);
  assert.deepEqual(withoutUnit.validationPaths, ["commercialTerms.fixedFees"]);
  const stated = build(reading());
  assert.deepEqual(stated.contract.commercialTerms.fixedFees.map((fee) => [fee.amount, fee.unit, fee.period]), [[120, "EUR_PER_POD", "YEAR"]]);
}

// Regola 6 (errore E4): a charge read with doubt never enters the calculation before it is confirmed.
{
  const gate = cteApprovalGate(record(reading().map((item) => item.path === "commercialTerms.fixedFees" ? { ...item, status: "UNCERTAIN", sourceText: "Corrispettivo fisso 12O €/POD/anno" } : item)), "2026-12-22T18:30:00.000Z");
  assert.ok(gate.blockers.some((item) => item.code === "REQUIRED_FIELD_UNCERTAIN" && /Quote fisse \(p\. 2\): clausola non trovata/.test(item.label)));
  // Read with doubt but printed as read: the document settles it.
  assert.equal(cteApprovalGate(record(reading().map((item) => item.path === "commercialTerms.fixedFees" ? { ...item, status: "UNCERTAIN" } : item)), "2026-12-22T18:30:00.000Z").approvalReady, true);
}

// Regola 7 (errori E5, R2, R3): differences stay visible and motivated; nothing compensates them.
{
  const excluded = [{ label: "Altre partite - sollecito", amount: 9 }, { label: "Altre partite - RID", amount: 13 }];
  assert.deepEqual(invoiceReconciliation(211.23, excluded, 233.23), { comparable: 211.23, extraordinary: excluded, invoiceTotal: 233.23, status: "RICONCILIATA", gap: 0, cause: null });
  const missing = invoiceReconciliation(211.23, excluded.slice(0, 1), 233.23);
  assert.deepEqual([missing.status, missing.gap], ["NON_RICONCILIATA", 13]);
  assert.match(missing.cause, /dato mancante nella lettura/);
  const withUnknown = invoiceReconciliation(211.23, excluded, 235.23, [{ label: "Voce mai vista (voce non classificata)", amount: 2 }]);
  assert.equal(withUnknown.status, "NON_RICONCILIATA", "an unclassified line never lets the total reconcile");
  assert.equal(withUnknown.gap, 2);
  assert.match(withUnknown.cause, /non classificate, né confrontate né escluse: Voce mai vista \(voce non classificata\) 2,00 €/);
  assert.equal(invoiceReconciliation(211.23, [], null), null, "only an unknown total gives nothing to reconcile");
  assert.match(sameCteHeadline(0.95), /0,95% del totale\) da verificare voce per voce/, "no line-by-line comparison: never called a rounding");
  assert.match(sameCteHeadline(0.95, []), /0,95% del totale\) dovuto ad arrotondamenti documentati/);
  assert.match(sameCteHeadline(0.95, [{ label: "Quota fissa", current: 10, offer: null, difference: null, cause: "non letta" }]), /non determinabile: mancano dati/);
  assert.doesNotMatch(sameCteHeadline(0.5, []), /entro tolleranza/);
}

// Regola 8 (errori E6, E7, R1): fixed fees, one-off amounts, penalties and duplicated charges, not only €/kWh.
{
  const contract = business();
  const lost = unreadOtherCharges(["Corrispettivo per servizi digitali pari a 4,50 €/mese. Penale per recesso anticipato pari a 69 €."], contract);
  assert.equal(lost.length, 2, JSON.stringify(lost));
  assert.deepEqual(unreadOtherCharges(["Per i clienti con bollettino postale è previsto un deposito cauzionale di € 29,00. Spesa annua stimata 689,60 €. Interessi di mora."], contract), [], "deposits, estimates and interest are not seller charges");
  const twice = clone(contract);
  twice.commercialTerms = { ...twice.commercialTerms, variableFees: [...twice.commercialTerms.variableFees, { ...twice.commercialTerms.variableFees[0], feeId: "copy" }] };
  assert.ok(open(cteRegulatoryCheck({ vector: "EE", fields: [], contract: twice, documents: [doc([`Prezzo: PUN Index GME + 0,012 €/kWh. ${LORDO}`])] })).includes("COMMERCIAL_CHARGE_DUPLICATED"));
  assert.deepEqual(open(cteRegulatoryCheck({ vector: "EE", fields: [], contract, documents: [doc([`Prezzo: PUN Index GME + 0,012 €/kWh. ${LORDO}`])] })), []);
}

// Regole 4 e 5 (riesame integrale delle 6 CTE): a threshold printed without its value, a fixed fee different between CTE and
// Scheda sintetica (shown, the CTE prevails), documents with different validity periods.
{
  const contract = business();
  contract.commercialTerms = { ...contract.commercialTerms, fixedFees: [{ feeId: "q", label: "Quota fissa business", amount: 15, currency: "EUR", unit: "EUR_PER_MONTH", taxTreatment: "EXCLUDED" }] };
  const run = (pages) => cteRegulatoryCheck({ vector: "EE", fields: [], contract, documents: [doc(pages)] });
  assert.deepEqual(open(run([`Offerta per clienti non domestici con un consumo annuo superiore a\nkWh/A. Quota fissa business pari a 15 €/mese. ${LORDO}`])), ["ELIGIBILITY_THRESHOLD_MISSING"]);
  assert.deepEqual(open(run([`Offerta per clienti non domestici con un consumo annuo superiore a 10.000\nkWh/A. Quota fissa business pari a 15 €/mese. ${LORDO}`])), []);
  const fee = run([`Quota fissa business pari a 15 €/mese. ${LORDO}`, "Scheda sintetica. Costo fisso anno\nCosto per potenza impegnata\n181,11 €/anno*\n0,00 €/kW*"]);
  // Tony 23/12/2026 09:56Z: the CTE is the economic reference; the Scheda's different figure is shown, it does not block.
  assert.deepEqual(open(fee), []);
  const feeNote = fee.findings.find((finding) => finding.code === "FIXED_FEE_CONTRADICTORY");
  assert.equal(feeNote.severity, "INFO");
  assert.match(feeNote.label, /180 €\/anno secondo la CTE, 181,11 €\/anno nella Scheda sintetica\. Nel calcolo vale la CTE\. Anomalia interna riservata/);
  assert.equal(feeNote.sources.length, 2);
  assert.deepEqual(open(run([`Quota fissa business pari a 15 €/mese. ${LORDO}`, "Scheda sintetica. Costo fisso anno\nCosto per potenza impegnata\n180 €/POD/anno *\n0 €/kW *"])), []);
  const validity = run([`VALIDITÀ OFFERTA DAL 03/08/2026 AL 31/12/2026. Quota fissa business pari a 15 €/mese. ${LORDO}`, "OFFERTA ENERGIA ELETTRICA VALIDA DAL 01/10/2026 AL 31/12/2028"]);
  assert.equal(validity.status, "VERIFICATA");
  assert.ok(validity.findings.some((finding) => finding.code === "OFFER_VALIDITY_INCONSISTENT" && finding.severity === "INFO"));
}

// Regola 9 (errore E8): an ARERA value archived without an end date applies only to the quarters its resolutions prove;
// annual network tariffs to their calendar year. Past that the component is not determinable. Stored data are not changed.
{
  const value = (componentCode, effectiveFrom, sourceReference, confirmationSource) => ({ id: `${componentCode}-${effectiveFrom}`, tenantId: "t", componentCode, customerScope: "DOMESTIC_RESIDENT", normalizedUnit: "EUR_PER_KWH", normalizedValue: 0.02, effectiveFrom: `${effectiveFrom}T00:00:00.000Z`, effectiveTo: null, authority: "ARERA", sourceType: "RESOLUTION", sourceReference, publicationDate: "2025-12-27", retrievedAt: "2025-12-28T00:00:00Z", applicationBasis: "test", officialIdentifier: "test", sourceSha256: "0".repeat(64), conversionProvenance: [], checksum: "x", version: "1", ...(confirmationSource ? { confirmationSource } : {}) });
  const arim = value("ARIM", "2026-01-01", "https://example.test/588-2025-R-com.xlsx", "https://example.test/227-2026-R-com.pdf");
  const asos = value("ASOS", "2026-07-01", "https://example.test/227-2026-R-com.xlsx");
  const network = value("NETWORK_FIXED", "2026-01-01", "https://example.test/588-2025-R-com.xlsx");
  const archive = [arim, asos, network];
  assert.equal(new Date(verifiedOpenEndedUntil(arim, archive)).toISOString().slice(0, 10), "2026-10-01", "confirmed by the resolution of July: through September");
  assert.equal(new Date(verifiedOpenEndedUntil(value("ARIM", "2026-01-01", "https://example.test/588-2025-R-com.xlsx"), archive)).toISOString().slice(0, 10), "2026-04-01", "no confirmation: its own quarter");
  assert.equal(new Date(verifiedOpenEndedUntil(network, archive)).toISOString().slice(0, 10), "2027-01-01", "annual tariff: the calendar year");
  const bridge = { list: async (_tenant, query) => archive.filter((item) => query.componentCode === undefined || item.componentCode === query.componentCode) };
  const ask = (componentCode, periodStart, periodEnd) => ({ tenantId: "t", componentCode, customerScope: "DOMESTIC_RESIDENT", normalizedUnit: "EUR_PER_KWH", periodStart, periodEnd, verifiedApplicability: true });
  assert.equal((await resolveRegulatoryTimeline(bridge, ask("ARIM", "2026-08-01", "2026-09-01"))).segments.length, 1);
  await assert.rejects(() => resolveRegulatoryTimeline(bridge, ask("ARIM", "2026-10-01", "2026-11-01")), /REGULATORY_TIMELINE_UNVERIFIED/);
  assert.equal((await resolveRegulatoryTimeline(bridge, ask("NETWORK_FIXED", "2026-11-01", "2026-12-01"))).segments.length, 1);
  assert.equal(archive[0].effectiveTo, null, "the archive is never rewritten");
  const { verifiedApplicability, ...plain } = ask("ARIM", "2026-10-01", "2026-11-01");
  assert.equal(verifiedApplicability, true);
  assert.equal((await resolveRegulatoryTimeline(bridge, plain)).segments.length, 1, "only the calculation asks for proven applicability");
}

console.log("protocollo affidabilità smoke: ok (riscontro sul documento integrale, restrizioni contraddittorie, unità mai presunte, voci incerte fuori dal calcolo, scostamenti visibili, quote fisse/una tantum/penali/duplicati, soglia senza valore, quota fissa CTE/Scheda, validità, periodo ARERA verificabile)");
