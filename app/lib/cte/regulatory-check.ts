// Tony (22/12/2026, «VALIDAZIONE NORMATIVA ED ECONOMICA» delle CTE, opzione B): every CTE is checked against the ARERA
// rules that apply to its period, vector and customers before it can be used in simulations. The check never changes
// the contract: an ambiguous, incomplete or potentially non-compliant clause becomes «Da chiarire» with the clause, the
// rule and the question to ask the seller, and the CTE stays out of new simulations until the answer is recorded and a
// new validation passes. Tony: «Non introdurre la formula PUN × (1+λ) + K come regola generale»; «Le CTE BPower devono
// rimanere casi di collaudo, non modelli universali»: every check below is generic and no offer, supplier or constant
// is named in it.
//
// It reuses what exists: the normative archive (normative/archive.ts) for the applicable rules, the approval gate
// (review.ts) to block approval, the price-index support (price-index-support.ts) and the gas index check
// (gas-index.ts) for what the engine cannot calculate yet, and the commercial block (archive/service.ts) to suspend an
// approved CTE. Nothing here is a second validation system: the findings are approval blockers of the same gate.

import { createHash } from "node:crypto";
import type { CteContract, CteFeeComponent } from "./types";
import type { NormativeAudience, NormativeRule } from "../normative/archive";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { normativeRules } from "../normative/archive.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { unsupportedPriceIndex } from "./price-index-support.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { gasIndexDefinitionFromReading, verifyGasIndex } from "./gas-index.ts";

export const CTE_REGULATORY_CHECK_VERSION = "cte-regulatory-check-v1" as const;
/** Text kept for each source document: enough for any CTE, Scheda sintetica or attachment seen so far. */
export const CTE_SOURCE_DOCUMENT_TEXT_MAX = 200_000;

export type CteSourceDocumentRole = "CTE" | "SCHEDA_SINTETICA" | "ALLEGATO" | "CHIARIMENTO";

/** One original document of a CTE, kept unchanged in storage; its text and fingerprint are the evidence of the check. */
export interface CteSourceDocument {
  readonly documentId: string;
  readonly role: CteSourceDocumentRole;
  readonly fileName: string;
  readonly contentType: string;
  readonly size: number;
  readonly sha256: string;
  readonly addedAt: string;
  readonly addedBy: string | null;
  readonly textStatus: "AVAILABLE" | "NOT_AVAILABLE";
  readonly textReason?: string;
  readonly text: string;
  /** Offset in text where each page starts (page 1 at index 0). */
  readonly pageStarts: readonly number[];
}

/**
 * The answer to a «Da chiarire» question. It is recorded as given and never edits the contract nor approves the CTE
 * (Tony 22/12/2026 10:11Z: «Una risposta non deve approvare automaticamente la CTE»): only a new validation decides, from
 * the answer's text and the seller's document, whether the anomaly is actually resolved.
 */
export interface CteClarification {
  readonly clarificationId: string;
  readonly findingKey: string;
  readonly question: string;
  readonly answer: string;
  readonly sourceDocumentId: string | null;
  readonly answeredBy: string;
  readonly answeredAt: string;
}

export type CteRegulatoryFindingCode =
  | "FORMULA_SYMBOL_UNDEFINED"
  | "LOSS_TREATMENT_NOT_STATED"
  | "LOSS_TREATMENT_UNSPECIFIED"
  | "LOSS_TREATMENT_CONTRADICTORY"
  | "DOMESTIC_SEPARATE_SUPPLY_CHARGES"
  | "DOMESTIC_MULTIPLE_FIXED_CHARGES"
  | "DOMESTIC_DISPATCHING_NOT_CDISPD"
  | "REGULATED_CHARGE_DUPLICATED"
  | "OFFER_CODE_INCONSISTENT"
  | "SCHEDA_SPREAD_INCONSISTENT"
  | "FIXED_PRICE_NOTICE_MISSING"
  | "EXIT_FEE_NOT_ALLOWED"
  | "INDEX_NOT_CALCULABLE"
  | "NORMATIVE_PERIOD_NOT_COVERED"
  | "DOCUMENT_TEXT_UNAVAILABLE";

/** DA_CHIARIRE blocks approval and simulations; NON_CALCOLABILE is not a non-compliance (the engine blocks the calculation); INFO is evidence only. */
export type CteRegulatoryFindingSeverity = "DA_CHIARIRE" | "NON_CALCOLABILE" | "INFO";
/** AMBIGUITA: ambiguous or incomplete clause. DIFFORMITA: clause potentially incompatible with a mandatory rule. */
export type CteRegulatoryFindingKind = "AMBIGUITA" | "DIFFORMITA";
/** Tony 22/12/2026 10:11Z, «Stato validazione». */
export type CteValidationStatus = "VERIFICATA" | "DA_CHIARIRE" | "POTENZIALE_DIFFORMITA" | "SCADUTA";
const DIFFORMITA_CODES: ReadonlySet<string> = new Set(["DOMESTIC_SEPARATE_SUPPLY_CHARGES", "DOMESTIC_MULTIPLE_FIXED_CHARGES", "DOMESTIC_DISPATCHING_NOT_CDISPD", "EXIT_FEE_NOT_ALLOWED", "FIXED_PRICE_NOTICE_MISSING"]);

export interface CteClauseReference {
  readonly document: string;
  readonly role: CteSourceDocumentRole | "CAMPO_LETTO";
  readonly page: number | null;
  readonly text: string;
}

export interface CteNormReference {
  readonly ruleId: string;
  readonly source: string;
  readonly reference: string;
  readonly text: string;
}

export interface CteRegulatoryFinding {
  readonly key: string;
  readonly code: CteRegulatoryFindingCode;
  readonly severity: CteRegulatoryFindingSeverity;
  readonly label: string;
  readonly clause: CteClauseReference | null;
  readonly norm: CteNormReference | null;
  readonly question: string | null;
  readonly kind: CteRegulatoryFindingKind;
  /** APERTO blocks; RISOLTO only when a new validation finds the anomaly resolved by the recorded clarification. */
  readonly state: "APERTO" | "RISOLTO";
  /** Why the validation reached its state, in words (e.g. «il chiarimento registrato non risolve l'anomalia»). */
  readonly resolutionNote?: string;
  /** The answers recorded for this finding, latest last. */
  readonly clarifications?: readonly CteClarification[];
}

export interface CteRegulatoryProfile {
  readonly vector: "EE" | "GAS";
  readonly audiences: readonly NormativeAudience[];
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly norms: readonly CteNormReference[];
}

export interface CteRegulatoryCheckResult {
  readonly checkVersion: typeof CTE_REGULATORY_CHECK_VERSION;
  readonly profile: CteRegulatoryProfile;
  readonly documents: readonly { readonly documentId: string; readonly role: CteSourceDocumentRole; readonly fileName: string; readonly sha256: string; readonly textStatus: CteSourceDocument["textStatus"] }[];
  readonly findings: readonly CteRegulatoryFinding[];
  /** Findings still blocking: DA_CHIARIRE without a RESOLVED answer. */
  readonly openFindings: readonly CteRegulatoryFinding[];
  readonly outcome: "VALIDATA" | "DA_CHIARIRE";
  /** VERIFICATA, DA_CHIARIRE or POTENZIALE_DIFFORMITA; SCADUTA is added by cteValidationStatus with the date. */
  readonly status: Exclude<CteValidationStatus, "SCADUTA">;
}

interface ReadingField { readonly path: string; readonly value?: unknown; readonly sourcePage?: number | null; readonly sourceText?: string | null }

export interface CteRegulatoryCheckInput {
  readonly vector: "EE" | "GAS" | "UNKNOWN";
  readonly fields: readonly ReadingField[];
  readonly extractionNotes?: readonly string[];
  readonly contract: CteContract | null;
  readonly documents?: readonly CteSourceDocument[];
  readonly clarifications?: readonly CteClarification[];
  /** Findings recorded by earlier validations: a «Da chiarire» stays open until answered, even if a later correction hides it. */
  readonly recordedFindings?: readonly CteRegulatoryFinding[];
}

interface Segment { readonly document: string; readonly role: CteClauseReference["role"]; readonly page: number | null; readonly text: string }

const norm = (rule: NormativeRule): CteNormReference => ({ ruleId: rule.id, source: rule.source, reference: rule.reference, text: rule.text });
const ruleById = (id: string): CteNormReference | null => { const rule = normativeRules("CTE").find((candidate) => candidate.id === id); return rule ? norm(rule) : null; };
const squash = (value: string): string => value.replace(/\s+/g, " ").trim();
const key = (code: string, clause: string): string => `${code}:${createHash("sha256").update(squash(clause).toLowerCase()).digest("hex").slice(0, 16)}`;

/** The rules of the normative archive that a CTE must respect, by vector, customers and validity. */
export function cteRegulatoryProfile(input: { readonly vector: "EE" | "GAS"; readonly customerTypes: readonly string[]; readonly periodStart: string | null; readonly periodEnd: string | null }): CteRegulatoryProfile {
  const audiences: NormativeAudience[] = [];
  if (input.customerTypes.includes("RESIDENTIAL")) audiences.push("DOMESTIC");
  if (input.customerTypes.includes("NON_RESIDENTIAL")) audiences.push("BUSINESS");
  const eeOnly = (id: string) => id.includes("_EE_") || ["LOSSES", "FIXED_PRICE_NOTICE", "FIXED_PRICE_NO_CHANGE", "RENEWAL_SCHEDA"].includes(id);
  const norms = normativeRules("CTE")
    .filter((rule) => audiences.length === 0 || rule.audiences.some((audience) => audiences.includes(audience)))
    .filter((rule) => input.vector === "GAS" ? !eeOnly(rule.id) : !rule.id.includes("_GAS_"))
    .filter((rule) => input.periodEnd === null || rule.validFrom <= input.periodEnd)
    .map(norm);
  return { vector: input.vector, audiences, periodStart: input.periodStart, periodEnd: input.periodEnd, norms };
}

/** Text of a CTE source document, page by page; the original stays in storage unchanged. */
export function cteSourceDocument(input: { readonly documentId: string; readonly role: CteSourceDocumentRole; readonly fileName: string; readonly contentType: string; readonly bytes: Uint8Array; readonly addedAt: string; readonly addedBy: string | null; readonly textLayer: ((bytes: Uint8Array) => { readonly status: string; readonly text: string; readonly reason?: string; readonly pageStarts?: readonly number[] }) | null }): CteSourceDocument {
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  let layer: { readonly status: string; readonly text: string; readonly reason?: string; readonly pageStarts?: readonly number[] } | null = null;
  if (input.contentType === "application/pdf" && input.textLayer) { try { layer = input.textLayer(input.bytes); } catch { layer = { status: "FAIL_CLOSED", text: "", reason: "PDF_TEXT_LAYER_ERROR" }; } }
  const available = layer?.status === "AVAILABLE" && layer.text.trim().length > 0;
  return {
    documentId: input.documentId, role: input.role, fileName: input.fileName, contentType: input.contentType, size: input.bytes.byteLength, sha256, addedAt: input.addedAt, addedBy: input.addedBy,
    textStatus: available ? "AVAILABLE" : "NOT_AVAILABLE",
    ...(available ? {} : { textReason: layer?.reason ?? (input.contentType === "application/pdf" ? "PDF_TEXT_LAYER_EMPTY" : "IMAGE_WITHOUT_TEXT_LAYER") }),
    text: available ? layer!.text.slice(0, CTE_SOURCE_DOCUMENT_TEXT_MAX) : "",
    pageStarts: available ? [...(layer!.pageStarts ?? [0])] : [],
  };
}

function documentSegments(document: CteSourceDocument): Segment[] {
  if (document.textStatus !== "AVAILABLE") return [];
  const starts = document.pageStarts.length ? document.pageStarts : [0];
  return starts.map((start, index) => ({ document: document.fileName, role: document.role, page: index + 1, text: document.text.slice(start, starts[index + 1] ?? document.text.length) })).filter((segment) => segment.text.trim());
}

function fieldSegments(fields: readonly ReadingField[], notes: readonly string[]): Segment[] {
  const out: Segment[] = fields.filter((field) => typeof field.sourceText === "string" && field.sourceText.trim()).map((field) => ({ document: `campo ${field.path}`, role: "CAMPO_LETTO" as const, page: field.sourcePage ?? null, text: field.sourceText as string }));
  for (const note of notes) if (note.trim()) out.push({ document: "note di lettura", role: "CAMPO_LETTO", page: null, text: note });
  return out;
}

/** The sentence around a match, as printed (spaces collapsed), at most ~320 characters. */
function clauseAt(segment: Segment, index: number, length: number): CteClauseReference {
  const text = segment.text;
  const before = text.slice(Math.max(0, index - 220), index);
  const cut = Math.max(before.lastIndexOf(". "), before.lastIndexOf(".\n"), before.lastIndexOf(";"));
  const start = cut >= 0 ? index - before.length + cut + 1 : Math.max(0, index - 160);
  const afterText = text.slice(index + length, index + length + 220);
  const stop = afterText.search(/\.\s|;|\.$/);
  const end = index + length + (stop >= 0 ? stop + 1 : Math.min(afterText.length, 160));
  return { document: segment.document, role: segment.role, page: segment.page, text: squash(text.slice(start, end)).slice(0, 320) };
}

function firstMatch(segments: readonly Segment[], expression: RegExp): { readonly segment: Segment; readonly index: number; readonly length: number } | null {
  for (const segment of segments) {
    const flags = expression.flags.replace("g", "");
    const match = new RegExp(expression.source, flags).exec(segment.text);
    if (match) return { segment, index: match.index, length: match[0].length };
  }
  return null;
}

const INDEX = String.raw`(?:PUN(?:\s*Index)?(?:\s*GME)?|PSV(?:\s*day[\s-]*ahead)?|PFOR|TTF|\bIndice\b)`;
const OPERATOR = String.raw`[+\-*×·x\/]`;
/** Operators next to which a symbol is looked for ("x" excluded: it is also a letter of ordinary words). */
const SYMBOL_OPERATOR = String.raw`[+\-*×·\/]`;
const GREEK = "λΛαβγδΔεθμσπωΩ";

/** Symbols that a price formula uses next to an operator: Greek letters and single capital letters (not F1/F2/F3 bands). */
function formulaSymbols(formula: string): string[] {
  const symbols = new Set<string>();
  const expression = new RegExp(String.raw`(?:${SYMBOL_OPERATOR}|\()\s*([${GREEK}]|lambda|[A-Z])(?![A-Za-zÀ-ÿ0-9])|(?<![A-Za-zÀ-ÿ0-9])([${GREEK}]|lambda|[A-Z])\s*(?=${SYMBOL_OPERATOR}|\))`, "g");
  for (const match of formula.matchAll(expression)) {
    const symbol = (match[1] ?? match[2] ?? "").replace(/^lambda$/i, "λ");
    if (symbol && !/^[FIEAO]$/.test(symbol)) symbols.add(symbol);
  }
  return [...symbols];
}

function symbolDefined(symbol: string, text: string): boolean {
  const name = symbol === "λ" ? String.raw`(?:λ|lambda)` : symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const after = new RegExp(String.raw`(?<![A-Za-zÀ-ÿ0-9])${name}\s*(?:=|:|è(?![A-Za-zÀ-ÿ])|e'|rappresenta|indica|corrisponde|vale\b|pari\s+a|definit|si\s+intende|esprime)`, "i");
  const before = new RegExp(String.raw`(?:dove|in\s+cui|ove|con)\s+(?:il\s+|la\s+|lo\s+)?(?:fattore\s+|coefficiente\s+|parametro\s+|termine\s+|costante\s+)?${name}(?![A-Za-zÀ-ÿ0-9])`, "i");
  return after.test(text) || before.test(text);
}

const feeLabels = (contract: CteContract): readonly CteFeeComponent[] => {
  const terms = contract.commercialTerms;
  return [...terms.fixedFees, ...terms.variableFees, ...terms.oneOffFees, ...(terms.imbalance.status === "DECLARED" ? [terms.imbalance.component] : [])];
};

/**
 * Runs the generic regulatory and economic checks on a CTE reading. Deterministic: the same documents, reading,
 * contract and answers always give the same findings and keys.
 */
export function cteRegulatoryCheck(input: CteRegulatoryCheckInput): CteRegulatoryCheckResult {
  const vector: "EE" | "GAS" = input.contract?.vector ?? (input.vector === "GAS" ? "GAS" : "EE");
  const contract = input.contract;
  const customerTypes = contract ? [...contract.eligibility.customerTypes] : [];
  const profile = cteRegulatoryProfile({ vector, customerTypes, periodStart: contract?.validity.periodStart ?? null, periodEnd: contract?.validity.periodEnd ?? null });
  const documents = input.documents ?? [];
  const fullText = documents.some((document) => document.textStatus === "AVAILABLE");
  // Recorded answers are evidence like the seller's documents: a term defined in a clarification is defined.
  const answerSegments: Segment[] = (input.clarifications ?? []).map((answer) => ({ document: `chiarimento registrato il ${answer.answeredAt.slice(0, 10)}`, role: "CHIARIMENTO", page: null, text: answer.answer }));
  const segments = [...documents.flatMap(documentSegments), ...fieldSegments(input.fields, input.extractionNotes ?? []), ...answerSegments];
  const allText = segments.map((segment) => segment.text).join("\n");
  const domestic = profile.audiences.includes("DOMESTIC");
  const from = (periodStart: string) => profile.periodEnd === null || profile.periodEnd >= periodStart;
  const findings: CteRegulatoryFinding[] = [];
  const add = (code: CteRegulatoryFindingCode, severity: CteRegulatoryFindingSeverity, label: string, clause: CteClauseReference | null, normRef: CteNormReference | null, question: string | null) => {
    const finding: CteRegulatoryFinding = { key: key(code, `${clause?.text ?? ""}|${label}`), code, severity, label, clause, norm: normRef, question, kind: DIFFORMITA_CODES.has(code) ? "DIFFORMITA" : "AMBIGUITA", state: "APERTO" };
    if (!findings.some((existing) => existing.key === finding.key)) findings.push(finding);
  };

  if (!fullText) add("DOCUMENT_TEXT_UNAVAILABLE", "INFO", documents.length ? "Testo integrale non estraibile dal documento (immagine o PDF senza testo): verifiche eseguite sulle clausole lette campo per campo" : "Testo integrale non conservato per questa lettura: rileggere la CTE per verificarla sul documento completo", null, null, null);
  if (profile.periodEnd !== null && profile.norms.length === 0) add("NORMATIVE_PERIOD_NOT_COVERED", "INFO", `L'archivio normativo non contiene regole in vigore nel periodo ${profile.periodStart ?? "?"} – ${profile.periodEnd}`, null, null, null);

  // 1. Index and economic formula: every symbol a formula uses must be defined in the documents (Tony 22/12: a formula
  // different from the usual ones is not non-compliant, an undefined term is incomplete).
  const structureRule = ruleById(domestic ? (vector === "GAS" ? "DOMESTIC_GAS_STRUCTURE" : "DOMESTIC_EE_SPREAD") : "BUSINESS_EE_STRUCTURE");
  const formulaExpression = new RegExp(String.raw`${INDEX}[^\n.;]{0,20}?(?:${OPERATOR}|\()(?:[^\n;.]|\.(?!\s)){0,120}`, "gi");
  for (const segment of segments) {
    for (const match of segment.text.matchAll(formulaExpression)) {
      const formula = match[0];
      for (const symbol of formulaSymbols(formula)) {
        if (symbolDefined(symbol, allText)) continue;
        const clause = clauseAt(segment, match.index ?? 0, formula.length);
        add("FORMULA_SYMBOL_UNDEFINED", "DA_CHIARIRE", `Formula di prezzo con il termine «${symbol}» non definito nei documenti`, clause, structureRule, `Come è definito il termine «${symbol}» nella formula «${squash(formula).slice(0, 80)}»: quale valore o quale fonte ufficiale, e quali componenti comprende?`);
      }
    }
  }

  // 2. Network losses (EE only): what the CTE states, checked against CCC art. 5.1.a, never presumed.
  if (vector === "EE") {
    const lossRule = ruleById("LOSSES");
    const gross = firstMatch(segments, /al\s+lordo\s+delle\s+perdite/i);
    const net = firstMatch(segments, /al\s+netto\s+delle\s+perdite/i);
    const factor = firstMatch(segments, new RegExp(String.raw`\(\s*1\s*\+\s*(?:[${GREEK}]|lambda|perdite|\d+(?:[.,]\d+)?\s*%)\s*\)|maggiorat\w*\s+(?:delle|per\s+le|del\s+(?:fattore|coefficiente)\s+(?:di\s+|delle\s+)?)perdite|fattore\s+(?:di\s+)?perdit|(?:compres|inclus|comprend\w*)[^.;]{0,40}perdite|perdite[^.;]{0,40}(?:compres|inclus)`, "i"));
    const terms = contract?.commercialTerms;
    const pricing = contract?.vector === "EE" ? contract.pricing : null;
    const priceLoss = pricing ? (pricing.mode === "INDEXED" ? pricing.spread.lossTreatment : pricing.fixedPrice.lossTreatment) : undefined;
    const declaredOnPrice = priceLoss !== undefined && priceLoss !== "NOT_DECLARED";
    if (!gross && !net && !factor && !terms?.lossSemantics && !terms?.lossReference && !declaredOnPrice) add("LOSS_TREATMENT_NOT_STATED", "DA_CHIARIRE", "La CTE non dice se il prezzo dell'energia è al lordo o al netto delle perdite di rete", null, lossRule, "Il prezzo dell'energia (indice e corrispettivo aggiuntivo) è espresso al lordo delle perdite di rete? Se è al netto, quale fattore di perdita si applica e a quali componenti?");
    if (terms?.lossSemantics?.appliesTo === "UNSPECIFIED") add("LOSS_TREATMENT_UNSPECIFIED", "DA_CHIARIRE", "Le perdite di rete sono citate ma non è indicato a quali componenti si applicano", { document: "campo commercialTerms.lossSemantics", role: "CAMPO_LETTO", page: null, text: squash(terms.lossSemantics.rawText).slice(0, 320) }, lossRule, "A quali componenti del prezzo si applicano le perdite di rete: solo all'indice, anche al corrispettivo aggiuntivo, o a nessuna perché già incluse?");
    const wholeSum = firstMatch(segments, new RegExp(String.raw`\(\s*${INDEX}[^()]{0,80}\+[^()]{1,80}\)\s*[*×·x]\s*\(\s*1\s*\+`, "i"));
    if (wholeSum && gross) add("LOSS_TREATMENT_CONTRADICTORY", "DA_CHIARIRE", "La formula applica le perdite all'intera somma ma la CTE dichiara anche corrispettivi al lordo delle perdite", clauseAt(wholeSum.segment, wholeSum.index, wholeSum.length), lossRule, `La clausola «${clauseAt(gross.segment, gross.index, gross.length).text.slice(0, 120)}» dichiara corrispettivi al lordo delle perdite: la maggiorazione per perdite della formula si applica anche a quei corrispettivi?`);
  }

  if (contract) {
    // 3. Household offers (386/2025 art. 1, from 1/4/2026): one annual charge and one per-consumption charge; supply
    // costs inside the spread; dispatching through the CDISPD.
    if (domestic && from("2026-04-01")) {
      const terms = contract.commercialTerms;
      const separate = [...terms.variableFees.filter((fee) => /commercializz|sbilanciam|approvvigion|gestion/i.test(fee.label)), ...(terms.imbalance.status === "DECLARED" ? [terms.imbalance.component] : [])];
      if (contract.pricing.mode === "INDEXED" && separate.length) add("DOMESTIC_SEPARATE_SUPPLY_CHARGES", "DA_CHIARIRE", `Offerta per clienti domestici con corrispettivi separati dallo spread: ${separate.map((fee) => fee.label).join(", ")}`, { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: separate.map((fee) => `${fee.label} ${fee.amount} ${fee.unit}`).join("; ") }, ruleById(vector === "GAS" ? "DOMESTIC_GAS_STRUCTURE" : "DOMESTIC_EE_SPREAD"), "Per i clienti domestici questi corrispettivi sono compresi nel corrispettivo aggiuntivo (spread) o si applicano in aggiunta? Se in aggiunta, la CTE è conforme all'art. 1 della delibera 386/2025?");
      if (terms.fixedFees.length > 1) add("DOMESTIC_MULTIPLE_FIXED_CHARGES", "DA_CHIARIRE", `Offerta per clienti domestici con ${terms.fixedFees.length} quote fisse distinte`, { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: terms.fixedFees.map((fee) => `${fee.label} ${fee.amount} ${fee.unit}`).join("; ") }, ruleById(vector === "GAS" ? "DOMESTIC_GAS_STRUCTURE" : "DOMESTIC_EE_STRUCTURE"), "Per i clienti domestici le quote fisse indicate formano un unico corrispettivo annuo? Quale è il valore unico in €/POD/anno (o €/PdR/anno)?");
      if (vector === "EE" && !/\bCDISPD\b|art(?:icolo|\.)?\s*48\s+(?:del\s+)?TIV/i.test(allText)) {
        const dispatching = firstMatch(segments, /dispacciament/i);
        if (dispatching) add("DOMESTIC_DISPATCHING_NOT_CDISPD", "DA_CHIARIRE", "Offerta per clienti domestici che cita il dispacciamento senza il CDISPD", clauseAt(dispatching.segment, dispatching.index, dispatching.length), ruleById("DOMESTIC_EE_CDISPD"), "Per i clienti domestici il dispacciamento è fatturato con il CDISPD dell'art. 48 TIV? Se no, l'offerta ha aggiornamento almeno orario che consente l'eccezione?");
      }
    }

    // 4. Possible duplications: a seller charge named like a regulated charge the engine already applies.
    const terms = contract.commercialTerms;
    const regulatedDispatching = Boolean(terms.dispatchingReference) || (terms.passThroughComponents ?? []).some((item) => item.kind === "DISPATCHING" && item.declarationState === "EXTERNAL_PASS_THROUGH") || (vector === "EE" && domestic);
    const regulatedCapacity = (terms.capacityMarketSchedule ?? []).some((entry) => entry.mode === "OFFICIAL_PASS_THROUGH") || (terms.passThroughComponents ?? []).some((item) => item.kind === "CAPACITY_MARKET" && item.declarationState === "EXTERNAL_PASS_THROUGH") || (vector === "EE" && domestic);
    for (const fee of feeLabels(contract)) {
      const label = fee.label;
      const network = /oneri\s+(?:generali|di\s+sistema)|trasporto|uso\s+(?:della\s+)?rete|distribuzion|accis|addizional/i.test(label);
      const dispatching = regulatedDispatching && /dispacciament|\bCDISPD\b/i.test(label);
      const capacity = regulatedCapacity && /capacit/i.test(label) && !/liber/i.test(label);
      if (network || dispatching || capacity) add("REGULATED_CHARGE_DUPLICATED", "DA_CHIARIRE", `Possibile doppio conteggio: il corrispettivo del venditore «${label}» porta il nome di una componente regolata che il motore applica già dai dati ufficiali`, { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: `${label} ${fee.amount} ${fee.unit}` }, ruleById(domestic ? (vector === "GAS" ? "DOMESTIC_GAS_STRUCTURE" : "DOMESTIC_EE_STRUCTURE") : "BUSINESS_EE_STRUCTURE"), `Il corrispettivo «${label}» è un corrispettivo commerciale del venditore o la componente regolata fatturata in modo trasparente? Si somma a quella regolata o la sostituisce?`);
    }

    // 5. Coherence between CTE, Scheda sintetica and attachments.
    const own = contract.offer.code.replace(/[\s_.-]/g, "").toUpperCase();
    // Any code printed after «codice» (with or without «offerta»), in capitals with at least one digit, e.g. «E CODICE "…"».
    const codeExpression = /(?:[Cc][Oo][Dd][Ii][Cc][Ee]|[Cc][Oo][Dd]\.)(?:\s+(?:[Dd][Ee][Ll]{1,2}['’]?\s*)?(?:[Oo][Ff]{2}[Ee][Rr][Tt][Aa]|[Pp][Rr][Oo][Dd][Oo][Tt]{2}[Oo]|CTE|[Cc][Oo][Nn][Dd][Ii][Zz][Ii][Oo][Nn][Ii]))?\s*(?:n\.?|n°|:)?\s*["«“]?\s*((?=[A-Z0-9_./-]*\d)[A-Z0-9][A-Z0-9_./-]{5,40})/g;
    for (const segment of segments) {
      if (segment.role === "CAMPO_LETTO" && segment.document !== "campo offer.code") continue;
      for (const match of segment.text.matchAll(codeExpression)) {
        const found = (match[1] ?? "").replace(/[.\-/]+$/, "");
        const normalized = found.replace(/[\s_.-]/g, "").toUpperCase();
        if (!normalized || normalized === own || own.includes(normalized) || normalized.includes(own)) continue;
        add("OFFER_CODE_INCONSISTENT", "DA_CHIARIRE", `Codice offerta «${found}» diverso da quello della CTE «${contract.offer.code}»`, clauseAt(segment, match.index ?? 0, match[0].length), ruleById(domestic ? "DOMESTIC_SCHEDA" : "BUSINESS_INDICATORS"), `Il documento con il codice «${found}» si riferisce alla stessa offerta «${contract.offer.code}»? Quale codice e quale versione sono validi?`);
      }
    }
    if (domestic && contract.pricing.mode === "INDEXED") {
      const spread = contract.pricing.spread.amount;
      const schede = segments.filter((segment) => segment.role === "SCHEDA_SINTETICA");
      const priceExpression = new RegExp(String.raw`${INDEX}[^\n]{0,30}?\+\s*(\d+(?:[.,]\d+)?)\s*(?:€|EUR|euro)\s*\/\s*(?:kWh|Smc)`, "gi");
      for (const segment of schede) for (const match of segment.text.matchAll(priceExpression)) {
        const value = Number((match[1] ?? "").replace(/\./g, "").replace(",", "."));
        if (Number.isFinite(value) && Math.abs(value - spread) > 1e-6) add("SCHEDA_SPREAD_INCONSISTENT", "DA_CHIARIRE", `La Scheda sintetica indica un corrispettivo aggiuntivo di ${match[1]} diverso dallo spread della CTE (${spread})`, clauseAt(segment, match.index ?? 0, match[0].length), ruleById("DOMESTIC_SCHEDA"), `Quale corrispettivo aggiuntivo è valido per l'offerta «${contract.offer.code}»: ${match[1]} (Scheda sintetica) o ${spread} (CTE)?`);
      }
    }

    // 6. Conditions that ARERA allows only in some contracts.
    if (vector === "EE" && contract.pricing.mode === "FIXED" && fullText && from("2026-07-31") && !/propensione\s+al\s+rischio/i.test(allText)) add("FIXED_PRICE_NOTICE_MISSING", "DA_CHIARIRE", "Offerta luce a prezzo fisso senza il messaggio obbligatorio sulla propensione al rischio", null, ruleById("FIXED_PRICE_NOTICE"), "La CTE o la Scheda sintetica riportano il messaggio sul prezzo fisso richiesto dalla delibera 189/2026? Se è in un altro documento, quale?");
    if (terms.exitFee && (vector === "GAS" || contract.pricing.mode !== "FIXED")) add("EXIT_FEE_NOT_ALLOWED", "DA_CHIARIRE", `Onere di recesso anticipato di ${terms.exitFee.amount} € in un contratto ${vector === "GAS" ? "gas" : "a prezzo variabile"}`, { document: "campo commercialTerms.exitFee", role: "CAMPO_LETTO", page: null, text: squash(terms.exitFee.sourceText).slice(0, 320) }, ruleById("EXIT_FEE"), "A quali clienti si applica l'onere di recesso? La CTE rientra nei casi ammessi dall'art. 6.5–6.6 dell'Allegato A 302/2016?");

    // 7. What the engine cannot calculate yet: not a non-compliance (Tony 22/12, punto 4), shown so nobody mistakes it for one.
    const unsupported = unsupportedPriceIndex(contract);
    if (unsupported) add("INDEX_NOT_CALCULABLE", "NON_CALCOLABILE", unsupported === "PUNOP_300_05" ? "Indice PUNop della delibera 300/05: non ancora calcolabile dal motore" : "PUN Index GME mensile: fonte non configurata, confronto non determinabile", null, null, null);
    if (contract.vector === "GAS" && contract.pricing.mode === "INDEXED") {
      const verification = verifyGasIndex(gasIndexDefinitionFromReading({ fields: input.fields, extractionNotes: input.extractionNotes ?? [] }) ?? undefined, contract.offer.code);
      if (verification.methodology !== "CORRESPONDING") add("INDEX_NOT_CALCULABLE", "NON_CALCOLABILE", "Definizione dell'indice PSV non verificata sul testo della CTE: confronto gas non determinabile", null, null, null);
    }
  }

  // Tony 22/12/2026 10:11Z: «La rivalidazione deve verificare se il chiarimento risolve effettivamente l'anomalia».
  // - An anomaly found again on the documents, the reading and the answers stays open, whatever the answer says, unless the
  //   answer for it (text or the seller's document attached to it) carries what the anomaly lacked (RESOLUTION_EVIDENCE).
  // - An anomaly raised by an earlier validation and no longer found is resolved only if an answer was recorded for it:
  //   a correction of the reading alone cannot close it («Non modificare autonomamente le condizioni contrattuali»).
  const answersFor = (findingKey: string) => (input.clarifications ?? []).filter((answer) => answer.findingKey === findingKey);
  const evidenceFor = (answers: readonly CteClarification[]) => answers.map((answer) => [answer.answer, documents.find((document) => document.documentId === answer.sourceDocumentId)?.text ?? ""].join("\n")).join("\n");
  const judged: CteRegulatoryFinding[] = findings.map((finding) => {
    const answers = answersFor(finding.key);
    if (finding.severity !== "DA_CHIARIRE" || !answers.length) return answers.length ? { ...finding, clarifications: answers } : finding;
    const resolver = RESOLUTION_EVIDENCE[finding.code];
    const evidence = evidenceFor(answers);
    if (resolver && resolver(evidence, finding, contract)) return { ...finding, clarifications: answers, state: "RISOLTO", resolutionNote: "Rivalidazione: il chiarimento registrato contiene l'elemento mancante" };
    return { ...finding, clarifications: answers, resolutionNote: "Rivalidazione: il chiarimento registrato non risolve l'anomalia" };
  });
  for (const recorded of input.recordedFindings ?? []) {
    if (recorded.severity !== "DA_CHIARIRE" || judged.some((finding) => finding.key === recorded.key)) continue;
    const answers = answersFor(recorded.key);
    const base: CteRegulatoryFinding = { ...recorded, kind: recorded.kind ?? (DIFFORMITA_CODES.has(recorded.code) ? "DIFFORMITA" : "AMBIGUITA"), clarifications: answers };
    judged.push(answers.length
      ? { ...base, state: "RISOLTO", resolutionNote: "Rivalidazione: dopo il chiarimento l'anomalia non si ripresenta sui documenti" }
      : { ...base, state: "APERTO", resolutionNote: "Segnalato da una validazione precedente: resta aperto finché non si registra un chiarimento" });
  }
  const openFindings = judged.filter((finding) => finding.severity === "DA_CHIARIRE" && finding.state === "APERTO");
  const answered = judged;
  return {
    checkVersion: CTE_REGULATORY_CHECK_VERSION,
    profile,
    documents: documents.map((document) => ({ documentId: document.documentId, role: document.role, fileName: document.fileName, sha256: document.sha256, textStatus: document.textStatus })),
    findings: answered,
    openFindings,
    outcome: openFindings.length ? "DA_CHIARIRE" : "VALIDATA",
    status: openFindings.some((finding) => finding.kind === "DIFFORMITA") ? "POTENZIALE_DIFFORMITA" : openFindings.length ? "DA_CHIARIRE" : "VERIFICATA",
  };
}

const normalized = (value: string) => value.replace(/[\s_.-]/g, "").toUpperCase();
const firstWord = (label: string) => label.split(/\s+/).find((word) => word.length >= 4) ?? label;
const italianAmount = (value: number) => [String(value), String(value).replace(".", ",")];
/**
 * What an answer must contain to resolve an anomaly computed from the contract (the others are re-checked on the documents
 * with the answers as evidence). A seller confirming the anomaly (e.g. charges «in aggiunta» to the spread) does not match.
 */
const RESOLUTION_EVIDENCE: Partial<Record<CteRegulatoryFindingCode, (evidence: string, finding: CteRegulatoryFinding, contract: CteContract | null) => boolean>> = {
  LOSS_TREATMENT_UNSPECIFIED: (evidence) => /(?:solo|soltanto|unicamente|esclusivamente)\s+(?:al|all['’]|sul|sull['’])\s*(?:PUN|PSV|indice|prezzo)|anche\s+(?:allo|sullo|al)\s+(?:spread|corrispettivo)|al\s+(?:lordo|netto)\s+delle\s+perdite/i.test(evidence),
  LOSS_TREATMENT_CONTRADICTORY: (evidence) => /(?:solo|soltanto|unicamente|esclusivamente)\s+(?:al|all['’]|sul|sull['’])\s*(?:PUN|PSV|indice)|non\s+si\s+applica\s+(?:ai|al|alle)\s|al\s+(?:lordo|netto)\s+delle\s+perdite/i.test(evidence),
  DOMESTIC_SEPARATE_SUPPLY_CHARGES: (evidence) => /(?:compres|inclus|ricompres)\w*\s+(?:nel(?:lo)?\s+|all['’]interno\s+del(?:lo)?\s+)?(?:corrispettivo\s+aggiuntivo|spread)/i.test(evidence) && !/in\s+aggiunta|oltre\s+(?:allo|al)\s+(?:spread|corrispettivo)/i.test(evidence),
  DOMESTIC_MULTIPLE_FIXED_CHARGES: (evidence) => /(?:unico|un\s+solo)\s+corrispettivo\s+(?:in\s+quota\s+)?(?:annu|fiss)|quota\s+(?:fissa\s+)?(?:annua\s+)?unica/i.test(evidence),
  REGULATED_CHARGE_DUPLICATED: (evidence, finding) => new RegExp(firstWord(finding.label.match(/«(.+?)»/)?.[1] ?? ""), "i").test(evidence) && /non\s+si\s+somm|sostitui|in\s+luogo\s+d|corrispettivo\s+commerciale|non\s+(?:è|e['’])\s+(?:la\s+)?componente\s+regolat|non\s+(?:viene\s+)?applicat\w*\s+(?:la\s+)?componente\s+regolat/i.test(evidence),
  OFFER_CODE_INCONSISTENT: (evidence, finding, contract) => { const other = finding.label.match(/«(.+?)»/)?.[1] ?? ""; const text = normalized(evidence); return Boolean(contract && other && text.includes(normalized(contract.offer.code)) && (text.includes(normalized(other)) || /stessa\s+offerta|refuso|errore\s+materiale|sostituisc/i.test(evidence))); },
  SCHEDA_SPREAD_INCONSISTENT: (evidence, _finding, contract) => contract?.pricing.mode === "INDEXED" && italianAmount(contract.pricing.spread.amount).some((value) => evidence.includes(value)) && /valid|corrett|applica|refuso|errore/i.test(evidence),
  EXIT_FEE_NOT_ALLOWED: (evidence) => /50\s+dipendenti|10\s+milioni|prezzo\s+fisso|non\s+si\s+applica|non\s+(?:è|e['’])\s+dovut/i.test(evidence),
};

/** «Stato validazione» shown to the operator: Verificata, Da chiarire, Potenziale difformità normativa, Scaduta. */
export function cteValidationStatus(result: Pick<CteRegulatoryCheckResult, "status">, expired: boolean): CteValidationStatus {
  return expired ? "SCADUTA" : result.status;
}

export const CTE_VALIDATION_STATUS_LABEL: Readonly<Record<CteValidationStatus, string>> = { VERIFICATA: "Verificata", DA_CHIARIRE: "Da chiarire", POTENZIALE_DIFFORMITA: "Potenziale difformità normativa", SCADUTA: "Scaduta" };

/** The label the approval gate shows for an open finding: problem, clause, rule and question in one line. */
export function cteFindingBlockerLabel(finding: CteRegulatoryFinding): string {
  const clause = finding.clause ? ` Clausola${finding.clause.page ? ` (p. ${finding.clause.page}${finding.clause.role !== "CTE" && finding.clause.role !== "CAMPO_LETTO" ? `, ${finding.clause.document}` : ""})` : ""}: «${finding.clause.text}».` : "";
  const rule = finding.norm ? ` Norma: ${finding.norm.source} ${finding.norm.reference}.` : " Norma: da individuare, non presente nell'archivio normativo.";
  const question = finding.question ? ` Domanda: ${finding.question}` : "";
  const note = finding.resolutionNote ? ` (${finding.resolutionNote}.)` : "";
  return `${finding.kind === "DIFFORMITA" ? "Potenziale difformità normativa" : "Da chiarire"}: ${finding.label}.${clause}${rule}${question}${note}`;
}

/** One verifiable record per validation run, kept per company in its own collection (never in the CTE archive records Production reads). */
export interface CteValidationRecord {
  readonly schemaVersion: 1;
  readonly validationId: string;
  readonly tenantId: string;
  readonly ingestionId: string;
  readonly archiveId: string | null;
  readonly archiveVersionId: string | null;
  readonly trigger: "UPLOAD" | "REREAD" | "DOCUMENT_ADDED" | "CLARIFICATION" | "REVALIDATION" | "APPROVAL";
  readonly actor: string;
  readonly at: string;
  readonly result: CteRegulatoryCheckResult;
  /** Fingerprint of the result: a later reader can check it was not altered. */
  readonly resultSha256: string;
  readonly decision: "ABILITABILE" | "SOSPESA" | "NON_ABILITABILE";
}

export function cteValidationRecord(input: Omit<CteValidationRecord, "schemaVersion" | "resultSha256" | "decision" | "validationId"> & { readonly validationId: string; readonly suspended?: boolean }): CteValidationRecord {
  const resultSha256 = createHash("sha256").update(JSON.stringify(input.result)).digest("hex");
  const decision = input.result.outcome === "VALIDATA" ? "ABILITABILE" : input.suspended ? "SOSPESA" : "NON_ABILITABILE";
  const { suspended: _suspended, ...rest } = input;
  void _suspended;
  return { schemaVersion: 1, ...rest, resultSha256, decision };
}
