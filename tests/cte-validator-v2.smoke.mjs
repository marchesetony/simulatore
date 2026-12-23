// Tony (22/12/2026 14:43Z, «correggere l'impostazione del validatore CTE»): «Ridurre drasticamente le revisioni manuali,
// mantenendo controlli economici e normativi rigorosi». Three outcomes, assessment per component, the conventional loss
// factor recognised only when applicable and documented, net/gross read per component, Scheda summaries never added, one
// finding per issue with all its sources, verified rules with version/period/customers/voltage, server blocks kept.
// Synthetic texts only (no DB, no network); no offer, supplier or constant of a real CTE is used as a model.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { cteRegulatoryCheck, cteValidationStatus, CTE_VALIDATION_STATUS_LABEL, despacedText, documentVerifiedFields, documentReadFields, documentVoltageScopedContract } from "../app/lib/cte/regulatory-check.ts";
import { applicableVerifiedRule, CTE_VERIFIED_RULES } from "../app/lib/cte/verified-rules.ts";
import { cteApprovalGate, tryBuildAuthoritativeCteContract, unreadKwhCharges } from "../app/lib/cte/review.ts";
import { approveCteIngestion } from "../app/lib/cte/ingestion.ts";
import { autoApproveVerifiedCte } from "../app/lib/cte/approval-service.ts";

const clone = (value) => structuredClone(value);
const doc = (pages, fileName = "cte.pdf") => {
  let text = ""; const pageStarts = [];
  for (const page of pages) { pageStarts.push(text.length); text += `${page}\n`; }
  return { documentId: `doc-${fileName}`, role: "CTE", fileName, contentType: "application/pdf", size: text.length, sha256: createHash("sha256").update(text).digest("hex"), addedAt: "2026-12-22T09:00:00.000Z", addedBy: "smoke", textStatus: "AVAILABLE", text, pageStarts };
};
const business = (patch = {}) => ({ ...clone(syntheticElectricityCte), validity: { periodStart: "2026-04-01", periodEnd: "2026-12-31" }, ...patch });
const domestic = (patch = {}) => { const contract = business(patch); contract.eligibility = { ...contract.eligibility, customerTypes: ["RESIDENTIAL"], voltageLevels: ["LV"] }; return contract; };
/** A household offer with only spread and one fixed charge (386/2025 structure). */
const household = () => { const contract = domestic(); contract.commercialTerms = { ...contract.commercialTerms, variableFees: [], imbalance: { status: "NOT_DECLARED" } }; return contract; };
const check = (contract, pages, extra = {}) => cteRegulatoryCheck({ vector: "EE", fields: [], contract, documents: [doc(pages)], ...extra });
const open = (result) => result.openFindings.map((finding) => finding.code);
const TIS = "Si applicano i corrispettivi di dispacciamento dell'art. 24 del TIS, incrementati del fattore per tenere conto delle perdite di rete pubblicato nella Tabella 4, colonna A, allegata al TIS.";

// Verified rules: version, period, customers and voltage are all checked.
{
  assert.ok(CTE_VERIFIED_RULES.every((rule) => rule.version >= 1 && rule.validFrom && rule.source && rule.text), "each rule carries version, period and source");
  const scope = { vector: "EE", customerTypes: ["NON_RESIDENTIAL"], voltageLevels: ["LV", "MV"], periodStart: "2026-01-01", periodEnd: "2026-12-31" };
  assert.ok(applicableVerifiedRule("LOSS_FACTOR_TIS_TABLE_4", scope));
  assert.equal(applicableVerifiedRule("LOSS_FACTOR_TIS_TABLE_4", { ...scope, periodStart: "2027-01-01", periodEnd: "2027-12-31" }), null, "2027 not verified yet");
  assert.equal(applicableVerifiedRule("LOSS_FACTOR_TIS_TABLE_4", { ...scope, voltageLevels: [] }), null, "voltage must be known");
  assert.equal(applicableVerifiedRule("LOSS_FACTOR_TIS_TABLE_4", { ...scope, vector: "GAS" }), null, "electricity only");
}

// Letter-spaced PDF text is read as printed.
assert.equal(despacedText("I l   p r e z z o   è   P U N   +   0 . 0 3 3   € / k W h"), "Il prezzo è PUN + 0.033 €/kWh");
assert.equal(despacedText("Quota fissa 15 €/mese"), "Quota fissa 15 €/mese", "normal text unchanged");

// Punto 3: λ is the conventional loss factor only with (1+λ) on the index, a TIS/Authority reference and an applicable rule.
{
  const recognised = check(business(), [`Prezzo energia: PUN Index GME*(1+λ) + 0,012 €/kWh. ${TIS}`]);
  assert.deepEqual(open(recognised), []);
  assert.equal(recognised.status, "VERIFICATA");
  const factor = recognised.components.find((component) => component.component === "Fattore perdite «λ»");
  assert.equal(factor.assessment, "FONTE_REGOLATORIA");
  assert.equal(factor.rule, "LOSS_FACTOR_TIS_TABLE_4 v1");
  assert.deepEqual(recognised.verifiedRules.includes("LOSS_FACTOR_TIS_TABLE_4 v1"), true);
  assert.ok(open(check(business(), ["Prezzo energia: PUN Index GME*(1+λ) + 0,012 €/kWh. Il prezzo è al netto delle perdite di rete."])).includes("FORMULA_SYMBOL_UNDEFINED"), "no TIS/Authority reference: λ stays undefined");
  assert.ok(open(check(business(), [`Prezzo energia: PUN Index GME + λ × 0,012 €/kWh. ${TIS}`])).includes("FORMULA_SYMBOL_UNDEFINED"), "another use of λ is not the loss factor");
  assert.ok(open(check(business({ validity: { periodStart: "2027-01-01", periodEnd: "2027-12-31" } }), [`Prezzo energia: PUN Index GME*(1+λ) + 0,012 €/kWh. ${TIS}`])).includes("FORMULA_SYMBOL_UNDEFINED"), "outside the verified period");
  const k = check(business(), [`Prezzo energia: PUN*(1+λ) + K €/kWh. ${TIS}`]);
  assert.deepEqual(k.openFindings.map((finding) => finding.subject), ["K"], "K stays undefined");
}

// Punto 4: net/gross per component; an example index value is not a condition; the same charge net and gross is contradictory.
{
  const pages = [`Prezzo: PUN Index GME*(1+λ) + 0,012 €/kWh. ${TIS}`, "Commercializzazione pari a 0,002 €/kWh al netto delle perdite di rete;\nCapacity Market\nlibero pari a 0,0075 Eur/kWh al lordo delle perdite di rete.\nIl PUN di ottobre, in cui detto importo unitario, al netto delle perdite di rete, è stato pari a 0,23 €/kWh."];
  const result = check(business(), pages);
  assert.deepEqual(open(result), []);
  const names = result.components.filter((component) => component.component.startsWith("Perdite su")).map((component) => `${component.component}=${component.value}`);
  assert.deepEqual(names, ["Perdite su «Commercializzazione»=al netto delle perdite", "Perdite su «Capacity Market libero»=al lordo delle perdite"]);
  const both = check(business(), [`${TIS} Commercializzazione pari a 0,002 €/kWh al netto delle perdite di rete. Commercializzazione pari a 0,002 €/kWh al lordo delle perdite di rete.`]);
  assert.deepEqual(open(both), ["LOSS_TREATMENT_CONTRADICTORY"]);
  assert.equal(both.components.find((component) => component.assessment === "CONTRADDIZIONE")?.component, "Commercializzazione");
}

// Punto 5: the Scheda sintetica totals are summaries, never added; a reading that counts one as a charge is flagged.
{
  const pages = [`Prezzo: PUN Index GME*(1+λ) + 0,012 €/kWh. ${TIS}`, "SCHEDA SINTETICA\nTotale\nPUN Index GME*(1+λ) + 0,03 €/kWh\nTotale 0,041 €/kWh"];
  const summary = check(business(), pages);
  assert.deepEqual(open(summary), []);
  assert.deepEqual(summary.components.filter((component) => /Scheda/.test(component.component)).map((component) => component.assessment), ["FORMULA", "DOCUMENTO"]);
  assert.ok(summary.passedChecks.some((item) => /riepilogo/.test(item)));
  const counted = business();
  counted.commercialTerms = { ...counted.commercialTerms, variableFees: [{ feeId: "tot", label: "Totale", amount: 0.041, currency: "EUR", unit: "EUR_PER_KWH", taxTreatment: "EXCLUDED" }] };
  assert.ok(open(check(counted, pages)).includes("SCHEDA_TOTAL_COUNTED"));
}

// Punto 6: one finding per issue, with every page where it appears.
{
  const result = check(business(), ["Prezzo: PUN*(1+λ) + 0,012 €/kWh.", "Scheda: Totale PUN Index GME*(1+λ) + 0,03 €/kWh.", "Allegato: PUN × (1 + λ)."]);
  const lambda = result.openFindings.filter((finding) => finding.code === "FORMULA_SYMBOL_UNDEFINED");
  assert.equal(lambda.length, 1);
  assert.deepEqual(lambda[0].sources.map((source) => source.page), [1, 2, 3]);
}

// Punto 7 + old records: v1 findings settled by a verified rule are closed with the rule named; others stay open.
{
  const legacy = (n, code, label) => ({ key: `${code}:legacy${n}`, code, severity: "DA_CHIARIRE", label, clause: { document: "x", role: "CTE", page: 2, text: `clausola ${n}` }, norm: null, question: "?", kind: "AMBIGUITA", state: "APERTO" });
  const recordedFindings = [1, 2, 3].map((n) => legacy(n, "FORMULA_SYMBOL_UNDEFINED", "Formula di prezzo con il termine «λ» non definito nei documenti"));
  const contract = business();
  contract.commercialTerms = { ...contract.commercialTerms, lossSemantics: { present: true, rawText: "perdite", appliesTo: "UNSPECIFIED" } };
  recordedFindings.push(legacy(4, "LOSS_TREATMENT_UNSPECIFIED", "Le perdite di rete sono citate ma non è indicato a quali componenti si applicano"));
  const result = check(contract, [`Prezzo: PUN Index GME*(1+λ) + 0,012 €/kWh. ${TIS} Commercializzazione pari a 0,002 €/kWh al netto delle perdite di rete.`], { recordedFindings });
  assert.deepEqual(open(result), []);
  const closed = result.findings.filter((finding) => finding.state === "RISOLTO");
  assert.equal(closed.length, 2, "three old λ records are one issue");
  assert.ok(closed.every((finding) => /regola verificata/.test(finding.resolutionNote)));
  const unrelated = check(business(), [`Prezzo: PUN + 0,012 €/kWh. Il prezzo è al lordo delle perdite di rete.`], { recordedFindings: [legacy(9, "OFFER_CODE_INCONSISTENT", "Codice offerta «X1» diverso da quello della CTE «Y»")] });
  assert.deepEqual(open(unrelated), ["OFFER_CODE_INCONSISTENT"], "a correction of the reading alone never closes an old finding");
}

// Punto 7: households whose CTE sends dispatching to the ARERA values: the official source answers (CDISPD), no question.
{
  const home = check(domestic(), ["Prezzo = PUN + 0,012 €/kWh. Il prezzo è comprensivo delle perdite di rete stabilite dall'Autorità. I valori aggiornati dei corrispettivi ARERA sono consultabili sul sito dell'Autorità, nella pagina dedicata ai corrispettivi relativi al dispacciamento."]);
  assert.ok(!open(home).includes("DOMESTIC_DISPATCHING_NOT_CDISPD"));
  assert.equal(home.components.find((component) => component.component === "Dispacciamento (clienti domestici)")?.assessment, "FONTE_REGOLATORIA");
  assert.ok(open(check(domestic(), ["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete. Dispacciamento secondo l'art. 24 del TIS, aggiornato dall'ARERA."])).includes("DOMESTIC_DISPATCHING_NOT_CDISPD"), "business dispatching for households stays a finding");
}

// Punto 1: three outcomes; a penalty tied to an optional service is a question, a plain exit fee is a blocking non-compliance.
{
  const exit = (sourceText) => [{ path: "commercialTerms.exitFee", value: { amount: 69, currency: "EUR", sourceText }, sourcePage: 5, sourceText }];
  const option = cteRegulatoryCheck({ vector: "EE", fields: exit("In caso di recesso anticipato il cliente avrà una penale per l'opzione polizza di € 69,00."), contract: household(), documents: [doc(["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete.", "x", "x", "Oneri di recesso anticipato di € 69,00 come da scheda.", "In caso di recesso anticipato il cliente avrà una penale per l'opzione polizza di € 69,00."])] });
  assert.deepEqual(open(option), ["EXIT_FEE_SCOPE_UNCLEAR"]);
  assert.equal(option.status, "DA_CHIARIRE");
  assert.deepEqual(option.openFindings[0].sources.map((source) => source.page), [4, 5]);
  const plain = cteRegulatoryCheck({ vector: "EE", fields: exit("Onere di recesso anticipato di € 69,00."), contract: household(), documents: [doc(["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete."])] });
  // Tony 23/12/2026 11:39Z, punto 8: an exit fee is an anomaly to evaluate, neither presumed lawful nor unlawful.
  assert.equal(plain.status, "DA_CHIARIRE");
  assert.equal(plain.openFindings[0].kind, "AMBIGUITA");
  assert.match(plain.openFindings[0].label, /^Onere di recesso anticipato di 69 €.*da valutare rispetto alla norma, ammissibilità non presunta$/);
  assert.equal(CTE_VALIDATION_STATUS_LABEL.BLOCCATA, "Bloccata per difformità sostanziale");
  assert.equal(cteValidationStatus({ status: "POTENZIALE_DIFFORMITA" }, false), "BLOCCATA", "v1 records read as blocked");
  assert.equal(CTE_VALIDATION_STATUS_LABEL.VERIFICATA, "Verificata automaticamente");
}

// Tony 22/12/2026 15:31Z: «Non presumere che sia facoltativa». CASA PROTETTA p.4–5: the policy is INCLUDED in the offer
// and the 69 € is due on leaving the supply before 12 months → a mandatory exit fee of a variable-price household offer:
// (Superseded by Tony 23/12/2026 11:39Z punto 8: now an anomaly to evaluate.) Optional only when the documents say the customer chooses the service.
{
  const exit = (sourceText) => [{ path: "commercialTerms.exitFee", value: { amount: 69, currency: "EUR", sourceText }, sourcePage: 5, sourceText }];
  const casa = cteRegulatoryCheck({ vector: "EE", fields: exit("In caso di recesso anticipato prima dei 12 mesi di fornitura il cliente avrà una penale per l'opzione copertura polizza CASA PROTETTA di € 69,00."), contract: household(), documents: [doc(["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete. Non sono previsti prodotti e/o servizi aggiuntivi.", "x", "x", "INCLUSA nell'offerta CASA PROTETTA: polizza omaggio casa valida 12 mesi dalla data di sottoscrizione. In caso di recesso anticipato prima dei 12 mesi di fornitura sono previsti oneri di recesso come da condizioni ONERI DI RECESSO ANTICIPATO di € 69,00 come descritto nella scheda sintetica.", "In caso di recesso anticipato prima dei 12 mesi di fornitura il cliente avrà una penale per l'opzione copertura polizza CASA PROTETTA di € 69,00."])] });
  assert.deepEqual(open(casa), ["EXIT_FEE_NOT_ALLOWED"]);
  // Tony 23/12/2026 11:39Z, punto 8: «presenta la questione dei 69 € come anomalia da valutare, senza presumere che sia
  // automaticamente lecita o illecita». Clauses and norm stay on the finding; no verdict.
  assert.equal(casa.status, "DA_CHIARIRE");
  assert.equal(casa.openFindings[0].kind, "AMBIGUITA");
  assert.ok(casa.openFindings[0].norm, "the norm to consider is shown");
  assert.deepEqual(casa.openFindings[0].sources.map((source) => source.page), [4, 5]);
  assert.match(casa.openFindings[0].label, /servizio incluso nell'offerta, penale dovuta lasciando la fornitura/);
  const chosen = cteRegulatoryCheck({ vector: "EE", fields: exit("Per la polizza facoltativa è prevista una penale di € 69,00 se il cliente disdice la polizza prima di 12 mesi."), contract: household(), documents: [doc(["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete. La polizza casa è facoltativa, a scelta del cliente, con un costo separato.", "Per la polizza facoltativa è prevista una penale di € 69,00 se il cliente disdice la polizza prima di 12 mesi."])] });
  assert.deepEqual(open(chosen), [], "a penalty on a service the customer chose is not an exit fee of the supply");
  assert.ok(chosen.findings.some((finding) => finding.code === "EXIT_FEE_OPTIONAL_SERVICE" && finding.severity === "INFO"));
}

// Tony 22/12/2026 15:31Z: applicability limits, durations and contradictions across the documents of one offer.
{
  // Be Smile 11.26: CTE for business customers and a Scheda sintetica for households with another price, same offer code.
  const mixed = check(business(), ["L’offerta prevede la somministrazione ai Clienti Finali Non Domestici con utenze Altri Usi Business. Prezzo: PUN + 0,012 €/kWh, al lordo delle perdite di rete.", "x", "BE SMILE è un'offerta per la fornitura di energia elettrica riservata ai clienti finali titolari di utenze alimentate in Bassa Tensione di tipo Domestico. F1: PUN INDEX GME + 0.022 €/kWh"]);
  // Tony 22/12/2026 16:06Z: the CTE reserves the offer to business customers and its business documents agree; the household
  // Scheda under the same code is another offer, not applied, reported to the seller.
  assert.deepEqual(open(mixed), []);
  assert.equal(mixed.status, "VERIFICATA");
  const other = mixed.findings.find((finding) => finding.code === "OTHER_OFFER_DOCUMENT");
  assert.equal(other?.severity, "INFO");
  assert.match(other.label, /p\. 3\).*codice proprio/);
  // Documents that only name the other kind of customer, or a CTE for both kinds with documents for one: a question.
  const onlyOther = check(business(), ["Prezzo: PUN + 0,012 €/kWh, al lordo delle perdite di rete.", "Offerta riservata ai clienti finali titolari di utenze alimentate in Bassa Tensione di tipo Domestico."]);
  assert.deepEqual(open(onlyOther), ["CUSTOMER_SCOPE_CONTRADICTORY"]);
  assert.equal(onlyOther.status, "DA_CHIARIRE");
  assert.equal(check(business(), ["Prezzo: PUN + 0,012 €/kWh, al lordo delle perdite di rete. Nota: In caso di proposta contrattuale del cliente domestico o cliente non domestico, la proposta decade dopo 45 giorni."]).status, "VERIFICATA", "a note naming both customer kinds is not a contradiction");
  const notes = check(business(), ["Prezzo: PUN + 0,012 €/kWh, al lordo delle perdite di rete. L'offerta è riservata ai siti di clienti finali non domestici alimentati in bassa o in media tensione. Le condizioni economiche saranno applicate per 95677 mesi.", "Offerta riservata ai clienti altri usi in BT del mercato libero. Le presenti condizioni economiche saranno applicate per 12 mesi."]);
  assert.equal(notes.status, "VERIFICATA", "evidence only: the engine does not use the duration, BT bills are covered");
  const info = notes.findings.filter((finding) => finding.severity === "INFO").map((finding) => finding.code);
  for (const code of ["VOLTAGE_SCOPE_INCONSISTENT", "ECONOMIC_DURATION_INCONSISTENT"]) assert.ok(info.includes(code), code);
  // Tony 22/12/2026 18:02Z (regole 3, 4 e 9): «riservata ai clienti già in fornitura» in one document and the same customers
  // without that requirement in another is a contradiction, «Da chiarire», with both clauses; stated alone it stays a note.
  const restricted = check(business(), ["Prezzo: PUN + 0,012 €/kWh, al lordo delle perdite di rete. L'offerta è riservata ai siti di clienti finali non domestici alimentati in bassa o in media tensione.", "Offerta riservata ai clienti altri usi in BT del mercato libero.", "Offerta riservata ai clienti già in fornitura con il venditore."]);
  assert.deepEqual(open(restricted), ["COMMERCIAL_RESTRICTION_CONTRADICTORY"]);
  assert.equal(restricted.openFindings[0].sources.length, 2);
  const alone = check(business(), ["Prezzo: PUN + 0,012 €/kWh, al lordo delle perdite di rete. Offerta riservata ai clienti già in fornitura con il venditore, clienti finali non domestici."]);
  assert.equal(alone.status, "VERIFICATA");
  assert.ok(alone.findings.some((finding) => finding.code === "ELIGIBILITY_NOT_VERIFIABLE" && finding.severity === "INFO"));
}

// Engine (Tony 21/12 16:22Z + 22/12 15:31Z): the CTE's own «PUN Index GME*(1+λ) + K» is kept with the loss statement even
// when the reading put it with the price type (Be Smart MT), so λ is applied to the index only, as for Be Special.
{
  const field = (path, value, sourceText = typeof value === "string" ? value : JSON.stringify(value)) => ({ path, value, status: "CONFIRMED", confidence: 0.99, sourcePage: 1, sourceText });
  const reading = [field("documentType", "CTE"), field("vector", "EE"), field("currency", "EUR"), field("supplier.name", "Fornitore di prova"), field("offer.name", "Offerta prova MT"), field("offer.code", "PROVA-0002"), field("validity.periodStart", "01/12/2026"), field("validity.periodEnd", "31/12/2027"), field("eligibility.customerTypes", "Clienti Finali Non Domestici, Altri Usi"), field("eligibility.voltageLevels", "BT, MT"), field("pricing.mode", "INDEXED", "Offerta a prezzo variabile - Clienti non domestici; Prezzo Variabile; Totale PUN Index GME*(1+λ) + 0,04159 €/kWh"), field("pricing.reference", "PUN"), field("pricing.spread.amount", "0,01 €/kWh"), field("taxTreatment", "al netto di IVA"), field("commercialTerms.lossSemantics", { present: true, rawText: "Commercializzazione pari a 0,002 €/kWh al netto delle perdite di rete", appliesTo: "UNSPECIFIED", provenance: "p. 1" })];
  const built = tryBuildAuthoritativeCteContract({ ingestionId: "cte-ingestion-v2-mt", documentId: "cte-ingestion-v2-mt", tenantId: "tenant_cte-validator-v2", fields: reading, vector: "EE", documentType: "CTE" });
  assert.ok(built.contract, built.errorCode);
  assert.match(built.contract.commercialTerms.lossSemantics.rawText, /PUN Index GME\*\(1\+λ\) \+ 0,04159 €\/kWh$/);
  const engine = await readFile(new URL("../app/lib/calculation/engine.ts", import.meta.url), "utf8");
  assert.match(engine, /\/voltur\|subentr\|costo\\s\+pratica\/i\.test\(\(fee\.label \?\? ""\)\.split\(";"\)\[0\]\)/, "EE voltura/subentro costo pratica is not charged on a change of supplier");
}

// Tony 22/12/2026 16:49Z, three corrections (Be Smile 11.26, Be Relax, Be Smart per MT).
{
  const field = (path, value, sourceText = typeof value === "string" ? value : JSON.stringify(value)) => ({ path, value, status: "CONFIRMED", confidence: 0.99, sourcePage: 1, sourceText });
  const base = (variableText, imbalanceText, extra = []) => [field("documentType", "CTE"), field("vector", "EE"), field("currency", "EUR"), field("supplier.name", "Fornitore di prova"), field("offer.name", "Offerta business"), field("offer.code", "PROVA-0003"), field("validity.periodStart", "17/11/2026"), field("validity.periodEnd", "31/12/2028"), field("eligibility.customerTypes", "Clienti Finali Non Domestici con utenze Altri Usi Business"), field("eligibility.voltageLevels", "BT, MT"), field("pricing.mode", "INDEXED"), field("pricing.reference", "PUN"), field("pricing.spread.amount", "0.02 €/kWh"), field("taxTreatment", "al netto di IVA"), field("commercialTerms.variableFees", variableText), field("commercialTerms.imbalance", imbalanceText), ...extra];
  const build = (fields) => { const built = tryBuildAuthoritativeCteContract({ ingestionId: "cte-ingestion-v2-c", documentId: "cte-ingestion-v2-c", tenantId: "tenant_cte-validator-v2", fields, vector: "EE", documentType: "CTE" }); assert.ok(built.contract, built.errorCode); return built.contract; };
  // 1. Every €/kWh item: «Maggiorazione Corrispettivo mercato capacità» is the CTE's own capacity charge, applied as written.
  const smile = build(base("Componente fissa di commercializzazione pari a 0.003 €/kWh; Maggiorazione Corrispettivo mercato capacità pari a 0.007500 €/kWh", "Sbilanciamento pari a 0.005 €/kWh"));
  assert.deepEqual(smile.commercialTerms.variableFees.map((fee) => fee.amount), [0.003]);
  assert.deepEqual(smile.commercialTerms.capacityMarketSchedule.filter((entry) => entry.mode === "FIXED_VALUE").map((entry) => [entry.value, entry.lossTreatment]), [[0.0075, "NOT_DECLARED"]]);
  const smart = build(base("Commercializzazione pari a 0,002 €/kWh al netto delle perdite di rete; Capacity Market libero pari a 0,0075 Eur/kWh al lordo delle perdite di rete", "Sbilanciamento pari a 0,005 €/kWh al netto delle perdite di rete"));
  assert.deepEqual(smart.commercialTerms.capacityMarketSchedule.filter((entry) => entry.mode === "FIXED_VALUE").map((entry) => [entry.value, entry.lossTreatment]), [[0.0075, "GROSS_OF_LOSSES"]]);
  // 2. Losses on commercializzazione and sbilanciamento only as the CTE states them, never by default.
  assert.equal(smile.commercialTerms.variableFees[0].lossTreatment, undefined, "silent CTE: no losses on commercializzazione");
  assert.equal(smile.commercialTerms.imbalance.component.lossTreatment, undefined, "silent CTE: no losses on sbilanciamento");
  assert.equal(smart.commercialTerms.variableFees[0].lossTreatment, "NET_OF_LOSSES");
  assert.equal(smart.commercialTerms.imbalance.component.lossTreatment, "NET_OF_LOSSES");
  // A €/kWh charge the reading did not carry into the contract blocks approval (server-side gate).
  const cte = "Quota fissa business pari a 15 €/mese. Sbilanciamento pari a 0.005 €/kWh. Componente fissa di commercializzazione pari a 0.003 €/kWh. Dispacciamento attualmente pari a 0,01088 Eur/kWh. Maggiorazione Corrispettivo mercato capacità pari a 0.007500 €/kWh. Il valore massimo del PUN è stato pari a 0.230817 €/kWh.";
  assert.deepEqual(unreadKwhCharges([cte], smile), []);
  const lost = { ...smile, commercialTerms: { ...smile.commercialTerms, capacityMarketSchedule: [] } };
  assert.equal(unreadKwhCharges([cte], lost).length, 1);
  assert.match(unreadKwhCharges([cte], lost)[0], /Maggiorazione Corrispettivo mercato capacità pari a 0\.007500/);
  // 3. CTE «bassa o media tensione», Scheda «altri usi in BT»: limited to low voltage, prices untouched; also on a built contract.
  const documents = [doc(["L'offerta economica è riservata esclusivamente ai siti relativi a clienti finali non domestici alimentati in bassa o in media tensione.", "Offerta riservata ai clienti altri usi in BT del mercato libero."])];
  const scoped = build(documentReadFields(base("Componente fissa di commercializzazione pari a 0.003 €/kWh", "Sbilanciamento pari a 0.005 €/kWh"), documents));
  assert.deepEqual(scoped.eligibility.voltageLevels, ["LV"]);
  assert.equal(scoped.pricing.spread.amount, 0.02);
  assert.deepEqual(documentVoltageScopedContract(smile, documents).eligibility.voltageLevels, ["LV"]);
  assert.deepEqual(documentVoltageScopedContract(smile, [doc(["Offerta per clienti in bassa o media tensione."])]).eligibility.voltageLevels, ["LV", "MV"], "MT kept when the documents agree");
  const gate = cteApprovalGate({ ingestionId: "cte-ingestion-v2-c", documentId: "cte-ingestion-v2-c", tenantId: "tenant_cte-validator-v2", status: "REVIEW_REQUIRED", documentType: "CTE", vector: "EE", fields: base("Componente fissa di commercializzazione pari a 0.003 €/kWh", "Sbilanciamento pari a 0.005 €/kWh"), candidate: smile, sourceDocuments: documents, clarifications: [] });
  assert.ok(gate.regulatoryCheck.findings.some((finding) => finding.code === "VOLTAGE_SCOPE_INCONSISTENT" && /limitata ai clienti in bassa tensione/.test(finding.label)));
  const ingestion = await readFile(new URL("../app/lib/cte/ingestion.ts", import.meta.url), "utf8");
  assert.match(ingestion, /documentVoltageScopedContract\(persisted, payload\.sourceDocuments\)/, "approval stores the low-voltage contract");
}

// Punto 2: each component is assessed; an amount the document does not print is «Non determinabile».
{
  const contract = business();
  contract.commercialTerms = { ...contract.commercialTerms, fixedFees: [{ feeId: "f", label: "Quota fissa", amount: 15, currency: "EUR", unit: "EUR_PER_MONTH", taxTreatment: "EXCLUDED" }] };
  const result = check(contract, [`Prezzo: PUN + ${String(contract.pricing.spread.amount).replace(".", ",")} €/kWh, al lordo delle perdite di rete.`]);
  assert.equal(result.components.find((component) => component.component === "Corrispettivo aggiuntivo (spread)").assessment, "DOCUMENTO");
  assert.equal(result.components.find((component) => component.component === "Quota fissa").assessment, "NON_DETERMINABILE");
}

// Reading: uncertain fields verified on the kept document; a customer type after a first clause; an index restated as a fee.
{
  const documents = [doc(["È prevista l'applicazione dei corrispettivi di dispacciamento di cui all'Art. 24 del TIS e periodicamente aggiornati dall'ARERA e da Terna."])];
  const fields = [{ path: "a", status: "UNCERTAIN", sourceText: "È prevista l'applicazione dei corrispettivi di dispacciamento di cui all'Art. 24 del TIS e periodicamente aggiornati" }, { path: "b", status: "UNCERTAIN", sourceText: "Un'altra clausola che nel documento non compare affatto, in nessuna pagina." }];
  assert.deepEqual(documentVerifiedFields(fields, documents).map((field) => field.status), ["CONFIRMED", "UNCERTAIN"]);
  const field = (path, value) => ({ path, value, status: "CONFIRMED", confidence: 0.99, sourcePage: 1, sourceText: typeof value === "string" ? value : JSON.stringify(value) });
  const reading = [field("documentType", "CTE"), field("vector", "EE"), field("currency", "EUR"), field("supplier.name", "Fornitore di prova"), field("offer.name", "Offerta prova"), field("offer.code", "PROVA-0001"), field("validity.periodStart", "01/12/2026"), field("validity.periodEnd", "31/12/2027"), field("eligibility.customerTypes", "Clienti già in fornitura con il venditore, finali titolari di utenze di tipo Domestico"), field("eligibility.voltageLevels", "BT"), field("pricing.mode", "INDEXED"), field("pricing.reference", "PUN"), field("pricing.spread.amount", "0.033 €/kWh"), field("taxTreatment", "al netto di IVA"), field("commercialTerms.variableFees", "Contributo al consumo: F1: PUN INDEX GME + 0.033 €/kWh; F2: PUN INDEX GME + 0.033 €/kWh")];
  const built = tryBuildAuthoritativeCteContract({ ingestionId: "cte-ingestion-v2", documentId: "cte-ingestion-v2", tenantId: "tenant_cte-validator-v2", fields: reading, vector: "EE", documentType: "CTE" });
  assert.ok(built.contract, built.errorCode);
  assert.deepEqual(built.contract.eligibility.customerTypes, ["RESIDENTIAL"]);
  assert.deepEqual(built.contract.commercialTerms.variableFees, [], "«F1: PUN + spread» is the energy price, not a 1 €/kWh fee");
}

// Punto 9: server blocks kept. An open finding blocks approval; automatic approval needs «Verificata automaticamente».
{
  const tenantId = "tenant_cte-validator-v2";
  const candidate = { ...business(), tenantId, approval: { status: "DRAFT", reason: "CTE_OCR_REVIEW_REQUIRED" } };
  const fields = [["supplier.name", candidate.supplier.name], ["supplier.supplierId", candidate.supplier.supplierId], ["offer.name", candidate.offer.name], ["offer.code", candidate.offer.code], ["validity.periodStart", candidate.validity.periodStart], ["validity.periodEnd", candidate.validity.periodEnd], ["eligibility.customerTypes", "NON_RESIDENTIAL"], ["eligibility.voltageLevels", "LV, MV"], ["pricing.mode", "INDEXED"], ["pricing.reference", "PUN"], ["pricing.spread.amount", candidate.pricing.spread.amount], ["taxTreatment", candidate.taxTreatment]].map(([path, value]) => ({ path, value, confidence: 0.99, sourcePage: 1, sourceText: `Evidenza ${path}`, status: "CONFIRMED" }));
  const payload = { schemaVersion: 1, ingestionId: "cte-ingestion-v2", documentId: "cte-ingestion-v2", status: "REVIEW_REQUIRED", documentType: "CTE", vector: "EE", fields, extractionNotes: [], candidate, reviewedCandidate: candidate, corrections: [], sourceDocuments: [doc(["Prezzo: PUN*(1+λ) + 0,012 €/kWh."])], clarifications: [] };
  const rows = new Map([[`${tenantId}:${payload.ingestionId}`, { tenantId, recordId: payload.ingestionId, version: 1, payload }]]);
  const repository = { get: async (tenant, id) => clone(rows.get(`${tenant}:${id}`) ?? null), list: async () => [...rows.values()], put: async () => assert.fail("nothing is written") };
  const gate = cteApprovalGate({ ...payload, tenantId });
  assert.equal(gate.approvalReady, false);
  assert.equal(gate.blockers.filter((blocker) => blocker.code === "CLARIFICATION_REQUIRED").length, 1, "one concise blocker, not one per finding");
  await assert.rejects(() => approveCteIngestion({ tenantId, ingestionId: payload.ingestionId, actor: "reviewer", repository, archive: { create: async () => assert.fail("no archive"), approve: async () => assert.fail("no approval") } }), /CTE_APPROVAL_BLOCKED/);
  const principal = { userId: "user_smoke", tenantId, role: "ADMIN" };
  assert.equal(await autoApproveVerifiedCte({ principal, ingestionId: payload.ingestionId, repositories: { cteArchives: repository }, result: gate.regulatoryCheck }), false, "a CTE to clarify is never approved automatically");
  assert.equal(await autoApproveVerifiedCte({ principal, ingestionId: payload.ingestionId, repositories: { cteArchives: repository }, result: { ...gate.regulatoryCheck, status: "VERIFICATA", outcome: "VALIDATA" } }), false, "the server gate is re-checked, whatever the result says");
}

// Routes: automatic approval only after the validation, through the same server path as «Approva CTE»; answers and documents never approve.
{
  const source = async (name) => readFile(new URL(name, import.meta.url), "utf8");
  const upload = await source("../app/api/cte/ingestion/route.ts");
  const revalidate = await source("../app/api/cte/ingestion/[id]/validation/route.ts");
  const approve = await source("../app/api/cte/ingestion/[id]/approve/route.ts");
  const service = await source("../app/lib/cte/approval-service.ts");
  for (const route of [upload, revalidate]) assert.match(route, /validateCteIngestion\([\s\S]*autoApproveVerifiedCte\(/);
  assert.match(approve, /approveCteIngestionIntoArchive\(/);
  assert.match(service, /status !== "VERIFICATA"[\s\S]*cteApprovalGate\([\s\S]*approveCteIngestionIntoArchive\(/);
  assert.doesNotMatch(revalidate, /reactivateCteArchive/, "revalidation never reactivates a blocked CTE");
  for (const name of ["documents", "clarifications"]) assert.doesNotMatch(await source(`../app/api/cte/ingestion/[id]/${name}/route.ts`), /autoApproveVerifiedCte|approveCteIngestion/);
}

console.log("cte validator v2 smoke: ok (verified rules, de-spacing, loss factor, net/gross, Scheda summaries, dedupe, old records, official answers, three outcomes, components, reading, server blocks, routes)");
