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
import type { CteVerifiedRule } from "./verified-rules";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { applicableVerifiedRule, verifiedRuleLabel } from "./verified-rules.ts";

// v2 (Tony 22/12/2026 14:43Z): three outcomes, per-component assessment, verified rules, one finding per issue.
export const CTE_REGULATORY_CHECK_VERSION = "cte-regulatory-check-v2" as const;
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
  | "EXIT_FEE_SCOPE_UNCLEAR"
  | "EXIT_FEE_OPTIONAL_SERVICE"
  | "CUSTOMER_SCOPE_CONTRADICTORY"
  | "COMMERCIAL_RESTRICTION_CONTRADICTORY"
  | "PRICE_FORMULA_CONTRADICTORY"
  | "COMMERCIAL_CHARGE_DUPLICATED"
  | "ELIGIBILITY_THRESHOLD_MISSING"
  | "FIXED_FEE_CONTRADICTORY"
  | "OFFER_VALIDITY_INCONSISTENT"
  | "OTHER_OFFER_DOCUMENT"
  | "VOLTAGE_SCOPE_INCONSISTENT"
  | "ECONOMIC_DURATION_INCONSISTENT"
  | "ELIGIBILITY_NOT_VERIFIABLE"
  | "INDEX_NOT_CALCULABLE"
  | "SCHEDA_TOTAL_COUNTED"
  | "NORMATIVE_PERIOD_NOT_COVERED"
  | "DOCUMENT_TEXT_UNAVAILABLE";

/** DA_CHIARIRE blocks approval and simulations; NON_CALCOLABILE is not a non-compliance (the engine blocks the calculation); INFO is evidence only. */
export type CteRegulatoryFindingSeverity = "DA_CHIARIRE" | "NON_CALCOLABILE" | "INFO";
/** AMBIGUITA: ambiguous or incomplete clause. DIFFORMITA: clause potentially incompatible with a mandatory rule. */
export type CteRegulatoryFindingKind = "AMBIGUITA" | "DIFFORMITA";
/**
 * Tony 22/12/2026 14:43Z, «Distingui tre esiti»: VERIFICATA (verificata automaticamente), DA_CHIARIRE (solo per dati
 * indispensabili), BLOCCATA (difformità sostanziale). POTENZIALE_DIFFORMITA is the v1 name of BLOCCATA, kept to read old records.
 */
export type CteValidationStatus = "VERIFICATA" | "APPROVATA_CON_RISERVA" | "DA_CHIARIRE" | "BLOCCATA" | "POTENZIALE_DIFFORMITA" | "SCADUTA";

/** Tony 22/12/2026 14:43Z, punto 2: how each economic component of the CTE was established. */
export type CteComponentAssessmentKind = "DOCUMENTO" | "FONTE_REGOLATORIA" | "FORMULA" | "NON_DETERMINABILE" | "CONTRADDIZIONE";
export const CTE_COMPONENT_ASSESSMENT_LABEL: Readonly<Record<CteComponentAssessmentKind, string>> = {
  DOCUMENTO: "Confermata dal documento",
  FONTE_REGOLATORIA: "Confermata da fonte regolatoria applicabile",
  FORMULA: "Calcolata tramite formula verificabile",
  NON_DETERMINABILE: "Non determinabile",
  CONTRADDIZIONE: "In contraddizione con altra clausola",
};
export interface CteComponentAssessment {
  readonly component: string;
  readonly value: string | null;
  readonly assessment: CteComponentAssessmentKind;
  readonly note: string;
  readonly sources: readonly CteClauseReference[];
  /** Verified rule used, as «ID vN». */
  readonly rule?: string;
}
// Tony 23/12/2026 11:39Z, punto 8 («presenta la questione dei 69 € come anomalia da valutare, senza presumere che sia
// automaticamente lecita o illecita»): an exit fee depends on facts the documents may not settle (customer category, the
// exceptions of 302/2016 art. 6.5–6.6), so EXIT_FEE_NOT_ALLOWED is an anomaly to evaluate, no longer an ascertained
// non-compliance. The structural household rules below stay ascertained violations.
const DIFFORMITA_CODES: ReadonlySet<string> = new Set(["DOMESTIC_SEPARATE_SUPPLY_CHARGES", "DOMESTIC_MULTIPLE_FIXED_CHARGES", "DOMESTIC_DISPATCHING_NOT_CDISPD", "FIXED_PRICE_NOTICE_MISSING"]);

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
  /** The issue itself (e.g. the symbol «λ», a charge, a pair of codes): one finding per code and subject (v2). */
  readonly subject?: string;
  /** Every clause and page where the same issue appears (v2); clause is the first of them. */
  readonly sources?: readonly CteClauseReference[];
  readonly severity: CteRegulatoryFindingSeverity;
  readonly label: string;
  readonly clause: CteClauseReference | null;
  readonly norm: CteNormReference | null;
  readonly question: string | null;
  readonly kind: CteRegulatoryFindingKind;
  /** APERTO blocks; RISOLTO only when a new validation finds the anomaly resolved by the recorded clarification;
   *  APPROVATO_CON_RISERVA when the owning company's administrator approved it with reserve (never an automatic outcome). */
  readonly state: "APERTO" | "RISOLTO" | "APPROVATO_CON_RISERVA";
  /** Tony 23/12/2026 11:39Z: whether «Approva con riserva» may be used on this finding, and the approval in force. */
  readonly reservedApproval?: CteReservedApprovalState;
  /** Why the validation reached its state, in words (e.g. «il chiarimento registrato non risolve l'anomalia»). */
  readonly resolutionNote?: string;
  /** The answers recorded for this finding, latest last. */
  readonly clarifications?: readonly CteClarification[];
}

/**
 * Tony 23/12/2026 11:39Z, «approvazione amministrativa per le anomalie contrattuali non risolte automaticamente»: one event of
 * «Approva con riserva» or of its revocation, appended to the CTE reading (never edited). It binds the approval to the exact
 * finding (fingerprint) and to the document version: a new version of the CTE, a new document or a changed reading needs a
 * new evaluation. It is kept apart from the automatic normative verification, which never produces it.
 */
export interface CteReservedApproval {
  readonly approvalId: string;
  readonly action: "APPROVE" | "REVOKE";
  /** For REVOKE: the approval revoked. */
  readonly revokes?: string;
  readonly findingKey: string;
  readonly findingCode: CteRegulatoryFindingCode;
  readonly findingLabel: string;
  readonly findingFingerprint: string;
  readonly clause: CteClauseReference | null;
  readonly documentVersion: string;
  readonly motivation: string;
  readonly actorId: string;
  readonly actorRole: string;
  readonly tenantId: string;
  readonly at: string;
}
export type CteReservedApprovalCategory = "INTERPRETATIVA" | "COMMERCIALE";
export interface CteReservedApprovalState {
  readonly eligible: boolean;
  readonly category?: CteReservedApprovalCategory;
  /** Why it cannot be approved with reserve (mathematical error, essential economic datum missing, ascertained violation). */
  readonly reason?: string;
  /** What approving it means for the simulations, shown before the confirmation. */
  readonly consequences?: string;
  /** The approval in force, when there is one. */
  readonly approvalId?: string;
  readonly approvedBy?: string;
  readonly approvedAt?: string;
  readonly motivation?: string;
}

/**
 * Tony 23/12/2026 11:39Z, punto 2: «Approva con riserva» only for interpretative or commercial questions, never for
 * mathematical errors, missing essential economic data or ascertained regulatory violations. Codes not listed are not
 * approvable: a new code is excluded until it is classified here.
 */
export const RESERVED_APPROVAL_CATEGORY: Partial<Record<CteRegulatoryFindingCode, CteReservedApprovalCategory>> = {
  COMMERCIAL_RESTRICTION_CONTRADICTORY: "COMMERCIALE",
  CUSTOMER_SCOPE_CONTRADICTORY: "COMMERCIALE",
  OFFER_CODE_INCONSISTENT: "INTERPRETATIVA",
  SCHEDA_SPREAD_INCONSISTENT: "INTERPRETATIVA",
  FIXED_FEE_CONTRADICTORY: "INTERPRETATIVA",
  OFFER_VALIDITY_INCONSISTENT: "INTERPRETATIVA",
  VOLTAGE_SCOPE_INCONSISTENT: "INTERPRETATIVA",
  ECONOMIC_DURATION_INCONSISTENT: "INTERPRETATIVA",
  OTHER_OFFER_DOCUMENT: "INTERPRETATIVA",
  EXIT_FEE_NOT_ALLOWED: "INTERPRETATIVA",
  EXIT_FEE_SCOPE_UNCLEAR: "INTERPRETATIVA",
};
const NOT_APPROVABLE_REASON: Partial<Record<CteRegulatoryFindingCode, string>> = {
  REGULATED_CHARGE_DUPLICATED: "possibile doppio conteggio di una componente regolata: è un errore di calcolo, va corretto",
  COMMERCIAL_CHARGE_DUPLICATED: "possibile doppio conteggio di un corrispettivo: è un errore di calcolo, va corretto",
  SCHEDA_TOTAL_COUNTED: "totale della Scheda sommato alle voci: è un errore di calcolo, va corretto",
  FORMULA_SYMBOL_UNDEFINED: "un termine della formula di prezzo non è definito: manca un dato economico essenziale",
  LOSS_TREATMENT_NOT_STATED: "non è indicato come si applicano le perdite: manca un dato economico essenziale",
  LOSS_TREATMENT_UNSPECIFIED: "non è indicato a quali componenti si applicano le perdite: manca un dato economico essenziale",
  LOSS_TREATMENT_CONTRADICTORY: "trattamento delle perdite contraddittorio: manca un dato economico essenziale",
  PRICE_FORMULA_CONTRADICTORY: "formula di prezzo contraddittoria: manca un dato economico essenziale",
  ELIGIBILITY_THRESHOLD_MISSING: "soglia di consumo senza valore: manca il dato che decide a quali clienti si applica l'offerta",
  DOMESTIC_SEPARATE_SUPPLY_CHARGES: "violazione accertata della struttura prevista per le offerte domestiche",
  DOMESTIC_MULTIPLE_FIXED_CHARGES: "violazione accertata della struttura prevista per le offerte domestiche",
  DOMESTIC_DISPATCHING_NOT_CDISPD: "violazione accertata della struttura prevista per le offerte domestiche",
  FIXED_PRICE_NOTICE_MISSING: "violazione accertata dell'obbligo di avviso per il prezzo fisso",
};
const RESERVED_APPROVAL_CONSEQUENCE: Partial<Record<CteRegulatoryFindingCode, string>> = {
  COMMERCIAL_RESTRICTION_CONTRADICTORY: "La CTE potrà essere usata nelle simulazioni senza la restrizione commerciale in dubbio: l'ammissibilità del cliente resta quella degli altri requisiti della CTE.",
  CUSTOMER_SCOPE_CONTRADICTORY: "La CTE potrà essere usata per i clienti indicati dalla CTE stessa; il documento in contraddizione resta agli atti.",
  EXIT_FEE_NOT_ALLOWED: "La CTE potrà essere usata nelle simulazioni con l'onere di recesso così come scritto nei documenti. L'approvazione non dichiara l'onere lecito né illecito: la responsabilità della valutazione resta all'azienda.",
  EXIT_FEE_SCOPE_UNCLEAR: "La CTE potrà essere usata nelle simulazioni con la penale così come scritta nei documenti; la valutazione resta all'azienda.",
};
const DEFAULT_RESERVED_CONSEQUENCE = "La CTE potrà essere usata nelle simulazioni con i corrispettivi della CTE; la discrepanza resta registrata come anomalia approvata con riserva.";

export function reservedApprovalEligibility(finding: Pick<CteRegulatoryFinding, "code" | "kind" | "severity">): CteReservedApprovalState {
  const category = RESERVED_APPROVAL_CATEGORY[finding.code];
  if (finding.severity !== "DA_CHIARIRE") return { eligible: false, reason: "non è un'anomalia bloccante" };
  if (!category || finding.kind === "DIFFORMITA") return { eligible: false, reason: NOT_APPROVABLE_REASON[finding.code] ?? (finding.kind === "DIFFORMITA" ? "violazione normativa accertata" : "anomalia non classificata come interpretativa o commerciale") };
  return { eligible: true, category, consequences: RESERVED_APPROVAL_CONSEQUENCE[finding.code] ?? DEFAULT_RESERVED_CONSEQUENCE };
}

/** The exact finding an approval refers to: code, subject, label and every clause with its page. */
export function cteFindingFingerprint(finding: Pick<CteRegulatoryFinding, "code" | "subject" | "label" | "sources" | "clause">): string {
  const sources = (finding.sources?.length ? finding.sources : finding.clause ? [finding.clause] : []).map((source) => `${source.role}|${source.page ?? ""}|${squash(source.text)}`).sort();
  return createHash("sha256").update(JSON.stringify([finding.code, finding.subject ?? "", squash(finding.label), sources])).digest("hex");
}

/** The document version an approval refers to: the originals kept (SHA-256) and the contract read from them. */
export function cteDocumentVersion(documents: readonly Pick<CteSourceDocument, "sha256">[] | undefined, contract: CteContract | null): string {
  // Tony 23/12/2026 12:49Z (collaudo dello storico): the version covers the documents and the terms read, not the approval
  // state of the contract. «Approva CTE» writes the approval metadata (reviewer, date, decision) into the contract: hashing it
  // reopened every anomaly approved with reserve right after the approval, and the post-approval validation then tried to
  // suspend the CTE and failed (CTE_NOT_APPROVED, 503) with the CTE already approved.
  const terms = contract ? (({ approval: _approval, ...rest }) => { void _approval; return rest; })(contract) : null;
  return createHash("sha256").update(JSON.stringify([(documents ?? []).map((document) => document.sha256).sort(), terms])).digest("hex");
}

/** Approvals in force: approved and not revoked, latest per finding. */
export function activeReservedApprovals(events: readonly CteReservedApproval[] | undefined): readonly CteReservedApproval[] {
  const revoked = new Set((events ?? []).filter((event) => event.action === "REVOKE" && event.revokes).map((event) => event.revokes as string));
  const latest = new Map<string, CteReservedApproval>();
  for (const event of events ?? []) if (event.action === "APPROVE" && !revoked.has(event.approvalId)) latest.set(event.findingKey, event);
  return [...latest.values()];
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
  /** VERIFICATA, DA_CHIARIRE or BLOCCATA (POTENZIALE_DIFFORMITA in v1 records); SCADUTA is added by cteValidationStatus with the date. */
  readonly status: Exclude<CteValidationStatus, "SCADUTA">;
  /** v2: how each component was established. */
  readonly components?: readonly CteComponentAssessment[];
  /** v2: checks run with no issue, in words. */
  readonly passedChecks?: readonly string[];
  /** v2: verified rules applied, as «ID vN». */
  readonly verifiedRules?: readonly string[];
  /** v2: one line saying why the CTE is not verified (empty when it is). */
  readonly reason?: string;
  /** Tony 23/12/2026 11:39Z: the version of the documents and contract this result refers to (approvals are bound to it). */
  readonly documentVersion?: string;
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
  /** Tony 23/12/2026 11:39Z: «Approva con riserva» events of the owning company's administrator (append-only). */
  readonly reservedApprovals?: readonly CteReservedApproval[];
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

/**
 * Some PDF text layers print every letter apart («I l   p r e z z o   0 . 0 3 3»: one space between letters, three between
 * words). Such a line is rebuilt as written («Il prezzo 0.033») so that the checks read the same words as on paper.
 */
export function despacedText(text: string): string {
  return text.split("\n").map((line) => {
    const tokens = line.trim().split(/ +/).filter(Boolean);
    if (tokens.length < 4 || tokens.filter((token) => token.length === 1).length / tokens.length < 0.85) return line;
    return line.trim().split(/ {2,}/).map((word) => word.replace(/ /g, "")).join(" ");
  }).join("\n");
}

const alnum = (value: string) => despacedText(value).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "");

/** Where a field's clause was found in the kept documents (Tony 22/12/2026 18:02Z, protocollo di affidabilità, regola 1):
 *  document, file version (SHA-256), page and the clause as printed. found false: the clause is not in the document. */
export interface CteFieldDocumentEvidence {
  readonly found: boolean;
  readonly documentId: string | null;
  readonly sha256: string | null;
  readonly page: number | null;
  readonly clause: string;
}
/** Fields whose value restricts the offer or enters the calculation: their clause must be printed in the document. */
export const CTE_DOCUMENT_VERIFIED_PATHS = /^(?:eligibility\.|pricing\.|commercialTerms\.|validity\.|expiry\.|offer\.code$)/;

/** The clause split into its quoted parts («…», «;», new lines, bullets): each part of at least 12 letters and digits must
 *  be printed in the document, spacing, case, accents and punctuation aside. Shorter parts are too generic to prove anything. */
function clauseParts(sourceText: string): readonly string[] {
  const parts = sourceText.split(/\.\.\.|…|;|\n|\u2022|\s\|\s/).map(alnum).filter((part) => part.length >= 12);
  const whole = alnum(sourceText);
  return parts.length ? parts : whole.length >= 4 ? [whole] : [];
}

/** Locates the clause of a field in the kept documents: the page where it is printed, or null when it is not there. */
export function locateFieldClause(sourceText: string, documents: readonly CteSourceDocument[] | undefined): CteFieldDocumentEvidence {
  const kept = (documents ?? []).filter((document) => document.textStatus === "AVAILABLE" && document.role !== "CHIARIMENTO");
  const parts = clauseParts(sourceText);
  const clause = sourceText.replace(/\s+/g, " ").trim().slice(0, 240);
  if (!parts.length) return { found: false, documentId: null, sha256: null, page: null, clause };
  for (const document of kept) {
    const whole = alnum(document.text);
    if (!parts.every((part) => whole.includes(part))) continue;
    const starts = document.pageStarts.length ? document.pageStarts : [0];
    let page: number | null = null;
    for (let index = 0; index < starts.length && page === null; index += 1) {
      const pageText = alnum(document.text.slice(starts[index], starts[index + 1] ?? document.text.length));
      if (pageText.includes(parts[0])) page = index + 1;
    }
    return { found: true, documentId: document.documentId, sha256: document.sha256, page, clause };
  }
  return { found: false, documentId: null, sha256: null, page: null, clause };
}

/**
 * Tony 22/12/2026 14:43Z, punto 1, and 18:02Z (protocollo di affidabilità, regole 1 e 3: «Ogni dato dichiarato verificato
 * deve essere confrontato con il documento originale integrale, conservando pagina, clausola e provenienza»): every field
 * that restricts the offer or enters the calculation is compared with the full text kept with the CTE, whatever status the
 * reader gave it. Found: the field is confirmed and carries document, SHA-256, page and clause. Not found: the field is
 * «non riscontrato» (UNCERTAIN), even when the reader called it confirmed, and the approval gate blocks the CTE until it is
 * confirmed on the PDF with Modifica. A director's correction (CORRECTED) is the authorised, audited answer and is kept.
 * The value is never changed; nothing is presumed when no text is kept.
 */
export function documentVerifiedFields<T extends { readonly path?: string; readonly status?: string; readonly sourceText?: string | null }>(fields: readonly T[], documents: readonly CteSourceDocument[] | undefined): T[] {
  const kept = (documents ?? []).filter((document) => document.textStatus === "AVAILABLE" && document.role !== "CHIARIMENTO");
  if (!kept.some((document) => document.text.trim())) return [...fields];
  return fields.map((field) => {
    if (field.status === "CORRECTED" || field.status === "NOT_FOUND" || typeof field.sourceText !== "string" || !field.sourceText.trim()) return field;
    if (typeof field.path === "string" && !CTE_DOCUMENT_VERIFIED_PATHS.test(field.path) && field.status !== "UNCERTAIN") return field;
    const evidence = locateFieldClause(field.sourceText, kept);
    return evidence.found ? { ...field, status: "CONFIRMED", documentEvidence: evidence } : { ...field, status: "UNCERTAIN", documentEvidence: evidence };
  });
}

/** Tony 22/12/2026 16:49Z: when the CTE admits low and medium voltage and the Scheda sintetica reserves the offer to low
 *  voltage, the offer is limited to low-voltage customers until the seller confirms medium voltage. Only who the offer is
 *  for changes; prices and terms are never touched. The reading itself is not changed: this is applied wherever the contract
 *  is built for approval (gate and approval), so the server enforces it. */
export const CTE_VOLTAGE_BOTH = /bassa\s+o\s+(?:in\s+)?media\s+tensione/i;
export const CTE_VOLTAGE_LOW_ONLY = /riservat[ao]\s+ai\s+clienti\s+altri\s+usi\s+in\s+BT\b/i;
export function documentVoltageScopedFields<T extends { readonly path?: string; readonly value?: unknown; readonly sourceText?: string | null }>(fields: readonly T[], documents: readonly CteSourceDocument[] | undefined): T[] {
  const text = (documents ?? []).filter((document) => document.textStatus === "AVAILABLE" && document.role !== "CHIARIMENTO").map((document) => despacedText(document.text)).join("\n");
  if (!CTE_VOLTAGE_BOTH.test(text) || !CTE_VOLTAGE_LOW_ONLY.test(text)) return [...fields];
  return fields.map((field) => {
    if (field.path !== "eligibility.voltageLevels" || typeof field.value !== "string" || !/\b(?:MT|MV|media)\b/i.test(field.value) || !/\b(?:BT|LV|bassa)\b/i.test(field.value)) return field;
    return { ...field, value: "BT", sourceText: `${field.sourceText ?? ""} [Limitata alla BT: la Scheda sintetica riserva l'offerta ai clienti altri usi in BT]`.trim() };
  });
}

/** The same limit on a contract already built (a director's correction): low voltage only, nothing else changed. */
export function documentVoltageScopedContract<C extends { readonly vector: string; readonly eligibility: object }>(contract: C, documents: readonly CteSourceDocument[] | undefined): C {
  const levels = (contract.eligibility as { readonly voltageLevels?: readonly string[] }).voltageLevels;
  if (contract.vector !== "EE" || !levels || !levels.includes("MV") || !levels.includes("LV")) return contract;
  const text = (documents ?? []).filter((document) => document.textStatus === "AVAILABLE" && document.role !== "CHIARIMENTO").map((document) => despacedText(document.text)).join("\n");
  if (!CTE_VOLTAGE_BOTH.test(text) || !CTE_VOLTAGE_LOW_ONLY.test(text)) return contract;
  return { ...contract, eligibility: { ...contract.eligibility, voltageLevels: levels.filter((level) => level !== "MV") } };
}

/** Everything the kept documents settle on the reading before the contract is built: verified uncertain fields, voltage scope. */
export function documentReadFields<T extends { readonly path?: string; readonly value?: unknown; readonly status?: string; readonly sourceText?: string | null }>(fields: readonly T[], documents: readonly CteSourceDocument[] | undefined): T[] {
  return documentVoltageScopedFields(documentVerifiedFields(fields, documents), documents);
}

function documentSegments(document: CteSourceDocument): Segment[] {
  if (document.textStatus !== "AVAILABLE") return [];
  const starts = document.pageStarts.length ? document.pageStarts : [0];
  return starts.map((start, index) => ({ document: document.fileName, role: document.role, page: index + 1, text: despacedText(document.text.slice(start, starts[index + 1] ?? document.text.length)) })).filter((segment) => segment.text.trim());
}

function fieldSegments(fields: readonly ReadingField[], notes: readonly string[]): Segment[] {
  const out: Segment[] = fields.filter((field) => typeof field.sourceText === "string" && field.sourceText.trim()).map((field) => ({ document: `campo ${field.path}`, role: "CAMPO_LETTO" as const, page: field.sourcePage ?? null, text: despacedText(field.sourceText as string) }));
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

interface LossStatement { readonly component: string; readonly treatment: "NET" | "GROSS" | "INCLUDED"; readonly target: "PRICE" | "INDEX_VALUE" | "QUANTITY"; readonly clause: CteClauseReference }

/** «al netto / al lordo / comprensivo delle perdite» with what it refers to: a priced charge, an example index value or a quantity. */
function lossStatements(segments: readonly Segment[]): LossStatement[] {
  const out: LossStatement[] = [];
  const expression = /al\s+(netto|lordo)\s+delle\s+perdite|(comprensiv\w*|compres\w*|inclusiv\w*)\s+(?:anche\s+)?(?:delle|le)\s+perdite/gi;
  for (const segment of segments) {
    if (segment.role === "CAMPO_LETTO" && segment.document === "campo commercialTerms.lossSemantics") continue;
    for (const match of segment.text.matchAll(expression)) {
      const index = match.index ?? 0;
      const window = segment.text.slice(Math.max(0, index - 200), index);
      // A line that starts with a capital opens a new item («…0,01088\nCapacity Market\nlibero pari a …» keeps «Capacity Market libero»).
      const newItem = [...window.matchAll(/\n(?=[A-ZÀ-Ý])/g)].pop()?.index ?? -1;
      const cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf(".\n"), window.lastIndexOf(";"), window.lastIndexOf(":"), newItem);
      const before = squash(window.slice(cut + 1));
      const treatment = match[1] ? (match[1].toLowerCase() === "netto" ? "NET" : "GROSS") : "INCLUDED";
      const target = /importo\s+unitario|valore\s+(?:massimo|medio|del)|è\s+stato|negli\s+ultimi|mese\s+di/i.test(before) ? "INDEX_VALUE" : /(?:€|eur)\s*\/\s*(?:kwh|smc)|corrispettiv|prezz|spread|pari\s+a\s+\d/i.test(before) ? "PRICE" : /consum|energia\s+(?:prelevata|consumata)|quantit/i.test(before) ? "QUANTITY" : "PRICE";
      const name = before.replace(/\s+(?:pari\s+a|di|:|=)\s*[-+]?\d.*$/i, "").replace(/\s+(?:è|e['’]|sono)\s*$/i, "").replace(/^[-•*\d.)\s]+/, "").replace(/^(?:il|la|lo|i|gli|le|l['’])\s*/i, "").trim().slice(0, 60) || "prezzo dell'energia";
      out.push({ component: name, treatment, target, clause: clauseAt(segment, index, match[0].length) });
    }
  }
  return out;
}

/** Every amount printed next to € or Eur in a text, read in Italian (0,0075) or dotted (0.0075) form. */
function printedNumbers(text: string): number[] {
  return [...text.matchAll(/(?:€|\bEur(?:o)?\b)\s*(\d+(?:[.,]\d+)*)|(\d+(?:[.,]\d+)*)\s*(?:€|\bEur(?:o)?\b)/gi)].flatMap((match) => {
    const raw = match[1] ?? match[2] ?? "";
    const candidates = new Set<number>([Number(raw.replace(/\./g, "").replace(",", ".")), Number(raw.replace(/,/g, ""))]);
    return [...candidates].filter(Number.isFinite);
  });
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
  // Tony 22/12/2026 14:43Z, punto 6: one finding per actual issue (code + subject), carrying every clause and page where it appears.
  const add = (code: CteRegulatoryFindingCode, severity: CteRegulatoryFindingSeverity, label: string, clause: CteClauseReference | null, normRef: CteNormReference | null, question: string | null, subject: string = label) => {
    const findingKey = key(code, subject);
    const existing = findings.findIndex((candidate) => candidate.key === findingKey);
    if (existing >= 0) {
      const current = findings[existing];
      const sources = current.sources ?? [];
      if (clause && !sources.some((source) => source.text === clause.text && source.page === clause.page && source.document === clause.document)) findings[existing] = { ...current, sources: [...sources, clause], clause: current.clause ?? clause };
      return;
    }
    findings.push({ key: findingKey, code, subject, sources: clause ? [clause] : [], severity, label, clause, norm: normRef, question, kind: DIFFORMITA_CODES.has(code) ? "DIFFORMITA" : "AMBIGUITA", state: "APERTO" });
  };
  const components: CteComponentAssessment[] = [];
  const passedChecks: string[] = [];
  const rulesUsed = new Set<string>();
  /** Issues a verified rule settled in this run: an earlier record of the same issue is closed by it, with the rule named. */
  const settled = new Map<string, string>();
  const recordRule = (rule: CteVerifiedRule) => { rulesUsed.add(verifiedRuleLabel(rule)); return verifiedRuleLabel(rule); };
  const scope = { vector, customerTypes, voltageLevels: contract && "voltageLevels" in contract.eligibility ? [...contract.eligibility.voltageLevels] : [], periodStart: profile.periodStart, periodEnd: profile.periodEnd };
  const documentText = documents.flatMap(documentSegments).map((segment) => segment.text).join("\n");
  const lossFactorReferenced = /perdit/i.test(allText) && /tabella\s*4|\bTIS\b|stabilit\w*\s+dall['’]\s*autorit|fattore\s+(?:di\s+|per\s+(?:tenere\s+conto\s+delle\s+)?)?perdit/i.test(allText);
  const lossRule = vector === "EE" ? applicableVerifiedRule("LOSS_FACTOR_TIS_TABLE_4", scope) : null;

  if (!fullText) add("DOCUMENT_TEXT_UNAVAILABLE", "INFO", documents.length ? "Testo integrale non estraibile dal documento (immagine o PDF senza testo): verifiche eseguite sulle clausole lette campo per campo" : "Testo integrale non conservato per questa lettura: rileggere la CTE per verificarla sul documento completo", null, null, null);
  if (profile.periodEnd !== null && profile.norms.length === 0) add("NORMATIVE_PERIOD_NOT_COVERED", "INFO", `L'archivio normativo non contiene regole in vigore nel periodo ${profile.periodStart ?? "?"} – ${profile.periodEnd}`, null, null, null);

  // 0. Whole-document coherence (Tony 22/12/2026 15:31Z: no ignored applicability limits, durations or substantive
  // contradictions). Only what the documents state is compared; nothing is presumed or corrected.
  const documentOnly = segments.filter((segment) => segment.role !== "CAMPO_LETTO" && segment.role !== "CHIARIMENTO");
  const matchesOf = (expression: RegExp) => documentOnly.flatMap((segment) => [...segment.text.matchAll(expression)].map((match) => ({ segment, match })));
  const domesticOnly = matchesOf(/riservat[ao][^.]{0,160}?\bdi\s+tipo\s+domestic\w*|dedicat[ao]\s+alle\s+utenze\s+(?:residenziali|domestiche)|riservat[ao]\s+(?:ai|alle)\s+(?:clienti|utenze)\s+(?:finali\s+)?domestic\w*/gi);
  const businessOnly = matchesOf(/clienti\s+finali\s+non\s+domestici|riservat[ao]\s+ai\s+clienti\s+altri\s+usi|utenze\s+altri\s+usi/gi);
  // Tony 22/12/2026 16:06Z (Be Smile 11.26): when the CTE that defines the economic terms reserves the offer to one kind of
  // customer and the documents for that kind agree, a document for the other kind under the same code is another offer:
  // it is not applied (the contract stays reserved to the CTE's customers) and the seller is told to fix the code. It is a
  // question for the seller only when no document of the CTE's own kind exists or the CTE covers both kinds.
  const contractKind = profile.audiences.length === 1 ? profile.audiences[0] : null;
  const ownKind = contractKind === "DOMESTIC" ? domesticOnly : contractKind === "BUSINESS" ? businessOnly : [];
  const otherKind = contractKind === "DOMESTIC" ? businessOnly : contractKind === "BUSINESS" ? domesticOnly : [];
  if (contractKind && ownKind.length && otherKind.length) {
    const pages = [...new Set(otherKind.map(({ segment }) => segment.page).filter((page): page is number => page !== null))];
    for (const { segment, match } of otherKind) add("OTHER_OFFER_DOCUMENT", "INFO", `Il file contiene anche documenti per clienti ${contractKind === "BUSINESS" ? "domestici" : "non domestici"} con lo stesso codice offerta (p. ${pages.join(", ")}): non si applicano a questa offerta, che la CTE riserva ai clienti ${contractKind === "BUSINESS" ? "non domestici" : "domestici"}; il venditore deve assegnare all'altra offerta un codice proprio`, clauseAt(segment, match.index ?? 0, match[0].length), null, null, "altra offerta");
  } else if ((domesticOnly.length && businessOnly.length) || (contractKind && !ownKind.length && otherKind.length)) {
    for (const { segment, match } of [domesticOnly[0], businessOnly[0]].filter((item) => item !== undefined)) add("CUSTOMER_SCOPE_CONTRADICTORY", "DA_CHIARIRE", "I documenti della stessa offerta la riservano a clienti diversi da quelli della CTE", clauseAt(segment, match.index ?? 0, match[0].length), null, "A quali clienti si applica l'offerta e quali condizioni economiche valgono per loro?", "clienti");
  }
  const bothVoltages = matchesOf(new RegExp(CTE_VOLTAGE_BOTH.source, "gi"));
  const lowOnly = matchesOf(new RegExp(CTE_VOLTAGE_LOW_ONLY.source, "gi"));
  if (vector === "EE" && bothVoltages.length && lowOnly.length) {
    for (const { segment, match } of [bothVoltages[0], lowOnly[0]]) add("VOLTAGE_SCOPE_INCONSISTENT", "INFO", "Offerta limitata ai clienti in bassa tensione: la CTE ammette anche la media tensione, la Scheda sintetica solo la bassa. Per la media tensione serve dal venditore la conferma scritta, con i corrispettivi di capacità e la penale di recesso per la MT", clauseAt(segment, match.index ?? 0, match[0].length), null, null, "tensione");
  }
  const durations = matchesOf(/applicat\w*[^.]{0,120}?\bper\s+(\d{1,6})\s+mesi/gi);
  if (new Set(durations.map(({ match }) => match[1])).size > 1) {
    for (const { segment, match } of durations) add("ECONOMIC_DURATION_INCONSISTENT", "INFO", `Durata delle condizioni economiche indicata in modo diverso nei documenti (${[...new Set(durations.map(({ match: found }) => `${found[1]} mesi`))].join(", ")}): non incide sul calcolo`, clauseAt(segment, match.index ?? 0, match[0].length), null, null, "durata");
  }
  const existingCustomers = matchesOf(/riservat[ao]\s+ai\s+clienti\s+già\s+in\s+fornitura/gi);
  // Tony 22/12/2026 18:02Z (protocollo di affidabilità, regole 3 e 9; Be Family Fast 1126: CTE p. 1 «riservata ai clienti già
  // in fornitura con Bpower», Scheda sintetica «dedicata alle utenze residenziali del mercato libero»): a restriction one
  // document states and another document of the same offer leaves out is a contradiction. Neither document wins: the CTE is
  // «Da chiarire» until the seller says who the offer is for. When every audience statement carries the requirement, it is
  // the documents' own condition and stays a note to check before the proposal.
  const sentenceOf = (text: string, index: number) => { const from = Math.max(text.lastIndexOf(".", index - 1), text.lastIndexOf("\n\n", index - 1)) + 1; const to = text.indexOf(".", index); return text.slice(from, to < 0 ? text.length : to); };
  const unrestricted = existingCustomers.length ? [...domesticOnly, ...businessOnly].filter(({ segment, match }) => !/già\s+(?:in\s+fornitura|client)/i.test(sentenceOf(segment.text, match.index ?? 0))) : [];
  if (existingCustomers.length && unrestricted.length) {
    for (const { segment, match } of [existingCustomers[0], unrestricted[0]]) add("COMMERCIAL_RESTRICTION_CONTRADICTORY", "DA_CHIARIRE", "Restrizione commerciale in contraddizione tra i documenti: la CTE riserva l'offerta ai clienti già in fornitura con il venditore, un altro documento della stessa offerta la rivolge ai clienti senza questo requisito", clauseAt(segment, match.index ?? 0, match[0].length), null, "L'offerta è riservata ai clienti già in fornitura con il venditore o è aperta a tutti i clienti indicati nella Scheda sintetica?", "clienti già in fornitura");
  } else if (existingCustomers.length) add("ELIGIBILITY_NOT_VERIFIABLE", "INFO", "Offerta riservata ai clienti già in fornitura con il venditore: requisito da verificare prima della proposta", clauseAt(existingCustomers[0].segment, existingCustomers[0].match.index ?? 0, existingCustomers[0].match[0].length), null, null, "clienti già in fornitura");
  // Tony 22/12/2026 18:02Z (regola 5: «Vietato inventare unità di misura, coefficienti, componenti economiche o valori
  // mancanti»; Be Relax 2026 p. 1 «con un consumo annuo superiore a ⎵ kWh/A»): a consumption threshold printed without its
  // value restricts the offer to customers nobody can identify. No threshold is presumed (neither none nor another
  // document's): the CTE is «Da chiarire» until the seller states the value.
  for (const { segment, match } of matchesOf(/consumo\s+(?:medio\s+)?annuo\s+(?:non\s+)?(?:superiore|inferiore|maggiore|minore|pari|fino)\s+(?:a|al)\s*(?:kWh|MWh|Smc)\b/gi)) add("ELIGIBILITY_THRESHOLD_MISSING", "DA_CHIARIRE", "Soglia di consumo annuo citata senza valore: il documento non dice a quali consumi è riservata l'offerta", clauseAt(segment, match.index ?? 0, match[0].length), null, "Qual è la soglia di consumo annuo che delimita i clienti a cui è riservata l'offerta?", "soglia di consumo");
  // Tony 22/12/2026 18:02Z (regole 4 e 8: «Le contraddizioni tra CTE e Scheda sintetica devono essere evidenziate e bloccare
  // soltanto gli utilizzi effettivamente coinvolti»; «Controlla anche quote fisse»): the Scheda sintetica states the seller's
  // annual fixed cost («Costo fisso anno»); when it differs from the fixed fees of the contract by more than a cent the gap is
  // shown with both clauses. Tony 23/12/2026 09:56Z (punti 1 e 2: the CTE of the company is the economic reference, the
  // engine never replaces its charges with the Scheda's): the CTE's fee is the one calculated. Tony 23/12/2026 10:05Z: the gap with the Scheda is a reserved internal
  // anomaly (INFO, shown only to the roles allowed to see internal anomalies) and does not block the CTE by itself.
  // Nothing is summed or adjusted.
  if (contract) {
    const yearly = contract.commercialTerms.fixedFees.reduce<number | null>((total, fee) => total === null ? null : fee.unit === "EUR_PER_MONTH" || (fee.unit === "EUR_PER_POD" && fee.period === "MONTH") ? total + fee.amount * 12 : fee.unit === "EUR_PER_YEAR" || (fee.unit === "EUR_PER_POD" && fee.period === "YEAR") ? total + fee.amount : null, 0);
    const stated = matchesOf(/Costo\s+fisso\s+anno[\s\S]{0,120}?(\d{1,4}(?:[.,]\d{1,4})?)\s*€\s*\/\s*(?:POD\s*\/\s*)?anno/gi).map((found) => ({ ...found, amount: Number(found.match[1].replace(",", ".")) }));
    const different = yearly === null ? [] : stated.filter(({ amount }) => Math.abs(amount - yearly) > 0.01);
    if (different.length) {
      const fixedField = input.fields.find((field) => field.path === "commercialTerms.fixedFees");
      const cteClause: CteClauseReference = fixedField?.sourceText ? { document: "campo commercialTerms.fixedFees", role: "CAMPO_LETTO", page: fixedField.sourcePage ?? null, text: squash(despacedText(fixedField.sourceText)).slice(0, 320) } : { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: `quote fisse ${yearly} €/anno` };
      add("FIXED_FEE_CONTRADICTORY", "INFO", `Quota fissa del venditore diversa tra i documenti: ${String(yearly).replace(".", ",")} €/anno secondo la CTE, ${[...new Set(different.map(({ amount }) => String(amount).replace(".", ",")))].join(" e ")} €/anno nella Scheda sintetica. Nel calcolo vale la CTE. Anomalia interna riservata: non blocca da sola la CTE (Tony 23/12)`, cteClause, null, null, "quota fissa");
      for (const { segment, match } of different) add("FIXED_FEE_CONTRADICTORY", "INFO", "", clauseAt(segment, match.index ?? 0, match[0].length), null, null, "quota fissa");
    }
  }
  // Tony 22/12/2026 18:02Z (regola 4): documents of the same offer stating different validity periods are shown. The expiry
  // the engine applies is the CTE's own subscription deadline («adesioni entro»), read as printed: nothing is extended.
  const validityRanges = matchesOf(/VALID(?:ITÀ|ITA['’]|A)\s+(?:OFFERTA\s+)?(?:DAL\s+)?(\d{2}\/\d{2}\/\d{4})\s*(?:-|AL)\s*(\d{2}\/\d{2}\/\d{4})/g);
  if (new Set(validityRanges.map(({ match }) => `${match[1]}-${match[2]}`)).size > 1) {
    for (const { segment, match } of validityRanges) add("OFFER_VALIDITY_INCONSISTENT", "INFO", `Periodo di validità dell'offerta indicato in modo diverso nei documenti (${[...new Set(validityRanges.map(({ match: found }) => `${found[1]} – ${found[2]}`))].join("; ")}): si applica il termine di adesione della CTE`, clauseAt(segment, match.index ?? 0, match[0].length), null, null, "validità");
  }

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
        // Tony 22/12/2026 14:43Z, punto 3: the conventional loss factor is recognised only when (1+symbol) multiplies the
        // index, the CTE ties the losses to TIS Tabella 4 or to the factor set by the Authority, and the verified rule covers
        // vector, customers, voltage and period. Any other use of the same letter stays an undefined term.
        const lossShape = new RegExp(String.raw`${INDEX}[^\n;+]{0,20}?[*×·x]\s*\(\s*1\s*\+\s*${symbol === "λ" ? "(?:λ|lambda)" : symbol}\s*\)`, "i").test(formula);
        if (lossShape && lossFactorReferenced && lossRule) {
          const rule = recordRule(lossRule);
          settled.set(`FORMULA_SYMBOL_UNDEFINED:${symbol}`, rule);
          const existing = components.find((component) => component.component === `Fattore perdite «${symbol}»`);
          if (existing) { if (!existing.sources.some((source) => source.text === clause.text)) components[components.indexOf(existing)] = { ...existing, sources: [...existing.sources, clause] }; }
          else components.push({ component: `Fattore perdite «${symbol}»`, value: scope.voltageLevels.map((level) => `${level === "LV" ? "BT" : level === "MV" ? "MT" : level} ${({ LV: "10%", MV: "3,8%", HV: "1,8%", EHV: "0,7%" } as Record<string, string>)[level] ?? "?"}`).join(", ") || null, assessment: "FONTE_REGOLATORIA", note: `Fattore convenzionale delle perdite: la CTE moltiplica l'indice per (1+${symbol}) e riconduce le perdite alla Tabella 4 del TIS; si applica solo all'indice, come scritto nella formula.`, sources: [clause], rule });
          continue;
        }
        add("FORMULA_SYMBOL_UNDEFINED", "DA_CHIARIRE", `Formula di prezzo con il termine «${symbol}» non definito nei documenti`, clause, structureRule, `Come è definito il termine «${symbol}» nella formula «${squash(formula).slice(0, 80)}»: quale valore o quale fonte ufficiale, e quali componenti comprende?`, symbol);
      }
    }
  }

  // 2. Network losses (EE only): what the CTE states, checked against CCC art. 5.1.a, never presumed.
  if (vector === "EE") {
    const lossNorm = ruleById("LOSSES");
    const gross = firstMatch(segments, /al\s+lordo\s+delle\s+perdite/i);
    const net = firstMatch(segments, /al\s+netto\s+delle\s+perdite/i);
    const factor = firstMatch(segments, new RegExp(String.raw`\(\s*1\s*\+\s*(?:[${GREEK}]|lambda|perdite|\d+(?:[.,]\d+)?\s*%)\s*\)|maggiorat\w*\s+(?:delle|per\s+le|del\s+(?:fattore|coefficiente)\s+(?:di\s+|delle\s+)?)perdite|fattore\s+(?:di\s+)?perdit|(?:compres|inclus|comprend\w*)[^.;]{0,40}perdite|perdite[^.;]{0,40}(?:compres|inclus)`, "i"));
    const terms = contract?.commercialTerms;
    const pricing = contract?.vector === "EE" ? contract.pricing : null;
    const priceLoss = pricing ? (pricing.mode === "INDEXED" ? pricing.spread.lossTreatment : pricing.fixedPrice.lossTreatment) : undefined;
    const declaredOnPrice = priceLoss !== undefined && priceLoss !== "NOT_DECLARED";
    // Tony 22/12/2026 14:43Z, punto 4: every «al netto / al lordo / comprensivo delle perdite» is read for what it refers to.
    // A unit price (€/kWh of a named charge) carries a condition; an example value of the index («detto importo unitario,
    // al netto delle perdite, è stato pari a …») is not a condition; quantities are not prices.
    // The documents are the evidence when their text is kept; the reading's notes paraphrase them and are not read here.
    const statements = lossStatements(fullText ? segments.filter((segment) => segment.role !== "CAMPO_LETTO") : segments);
    const priceStatements = statements.filter((statement) => statement.target === "PRICE");
    const indexFormula = firstMatch(segments, new RegExp(String.raw`${INDEX}[^\n;+]{0,20}?[*×·x]\s*\(\s*1\s*\+\s*(?:[${GREEK}]|lambda|perdite|\d+(?:[.,]\d+)?\s*%)\s*\)`, "i"));
    const statementRule = applicableVerifiedRule("LOSS_STATEMENT_PER_COMPONENT", scope);
    const contradictory = new Map<string, LossStatement[]>();
    for (const statement of priceStatements) contradictory.set(statement.component, [...(contradictory.get(statement.component) ?? []), statement]);
    for (const [component, list] of contradictory) {
      const kinds = new Set(list.map((statement) => statement.treatment === "INCLUDED" ? "GROSS" : statement.treatment));
      if (kinds.size > 1) add("LOSS_TREATMENT_CONTRADICTORY", "DA_CHIARIRE", `Il corrispettivo «${component}» è dichiarato sia al netto sia al lordo delle perdite di rete`, list[0].clause, lossNorm, `Il corrispettivo «${component}» è al netto o al lordo delle perdite di rete?`, component);
      else components.push({ component: `Perdite su «${component}»`, value: list[0].treatment === "NET" ? "al netto delle perdite" : list[0].treatment === "GROSS" ? "al lordo delle perdite" : "comprensivo delle perdite", assessment: "DOCUMENTO", note: list[0].treatment === "NET" ? "Prezzo unitario dichiarato al netto: il fattore perdite si applica solo se la formula lo prevede." : "Prezzo unitario che già comprende le perdite: nessuna maggiorazione.", sources: list.map((statement) => statement.clause), ...(statementRule ? { rule: recordRule(statementRule) } : {}) });
    }
    const determined = Boolean(indexFormula) || priceStatements.length > 0 || declaredOnPrice || Boolean(gross || net);
    if (!determined && !factor && !terms?.lossSemantics && !terms?.lossReference) add("LOSS_TREATMENT_NOT_STATED", "DA_CHIARIRE", "La CTE non dice se il prezzo dell'energia è al lordo o al netto delle perdite di rete", null, lossNorm, "Il prezzo dell'energia (indice e corrispettivo aggiuntivo) è espresso al lordo delle perdite di rete? Se è al netto, quale fattore di perdita si applica e a quali componenti?", "energia");
    if (terms?.lossSemantics?.appliesTo === "UNSPECIFIED") {
      // The reading could not say where losses apply: the documents decide when a price formula or a price statement does.
      if (indexFormula || priceStatements.length) settled.set("LOSS_TREATMENT_UNSPECIFIED", statementRule ? recordRule(statementRule) : "documento");
      else add("LOSS_TREATMENT_UNSPECIFIED", "DA_CHIARIRE", "Le perdite di rete sono citate ma non è indicato a quali componenti si applicano", { document: "campo commercialTerms.lossSemantics", role: "CAMPO_LETTO", page: null, text: squash(terms.lossSemantics.rawText).slice(0, 320) }, lossNorm, "A quali componenti del prezzo si applicano le perdite di rete: solo all'indice, anche al corrispettivo aggiuntivo, o a nessuna perché già incluse?", "perdite");
    }
    const wholeSum = firstMatch(segments, new RegExp(String.raw`\(\s*${INDEX}[^()]{0,80}\+[^()]{1,80}\)\s*[*×·x]\s*\(\s*1\s*\+`, "i"));
    // Tony 22/12/2026 18:02Z (regola 9): the price formula written one way in a document and another way in another (losses on
    // the index only, «PUN×(1+λ)+K», against losses on the whole sum, «(PUN+K)×(1+λ)») is a contradiction named as such;
    // neither formula is applied.
    const indexOnlyFormula = firstMatch(documents.flatMap(documentSegments), new RegExp(String.raw`${INDEX}[^\n;+()]{0,20}?[*×·x]\s*\(\s*1\s*\+\s*(?:[${GREEK}]|lambda|perdite)\s*\)\s*\+`, "i"));
    const wholeSumFormula = firstMatch(documents.flatMap(documentSegments), new RegExp(String.raw`\(\s*${INDEX}[^()]{0,80}\+[^()]{1,80}\)\s*[*×·x]\s*\(\s*1\s*\+\s*(?:[${GREEK}]|lambda|perdite)\s*\)`, "i"));
    if (indexOnlyFormula && wholeSumFormula) for (const found of [indexOnlyFormula, wholeSumFormula]) add("PRICE_FORMULA_CONTRADICTORY", "DA_CHIARIRE", "Formula del prezzo scritta in modo diverso nei documenti: in uno le perdite si applicano al solo indice, nell'altro all'indice più lo spread", clauseAt(found.segment, found.index, found.length), lossNorm, "Il fattore perdite si applica al solo indice o anche allo spread?", "formula del prezzo");
    const grossPrice = priceStatements.find((statement) => statement.treatment === "GROSS");
    if (wholeSum && grossPrice) add("LOSS_TREATMENT_CONTRADICTORY", "DA_CHIARIRE", "La formula applica le perdite all'intera somma ma la CTE dichiara anche corrispettivi al lordo delle perdite", clauseAt(wholeSum.segment, wholeSum.index, wholeSum.length), lossNorm, `La clausola «${grossPrice.clause.text.slice(0, 120)}» dichiara corrispettivi al lordo delle perdite: la maggiorazione per perdite della formula si applica anche a quei corrispettivi?`, "formula-somma");
    if (!findings.some((finding) => finding.code.startsWith("LOSS_"))) passedChecks.push("Perdite di rete: trattamento determinato dai documenti");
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
        // Tony 22/12/2026 14:43Z, punto 7: a clause that sends dispatching to the values published by ARERA is answered by the
        // official source (for households, the CDISPD of art. 48 TIV): no question to the seller. Only a seller's own
        // dispatching charge for households is a possible non-compliance.
        // A clause that applies the business dispatching charges (art. 24 TIS, 111/06, Terna) to households stays a finding.
        const dispatchingClause = dispatching ? clauseAt(dispatching.segment, dispatching.index, dispatching.length).text : "";
        const official = dispatching ? /ARERA|Autorit/i.test(dispatchingClause) && !/111\s*\/\s*0?6|art(?:icolo|\.)?\s*24\s+(?:del\s+)?TIS|Terna/i.test(dispatchingClause) && !/dispacciament[^.;]{0,60}pari\s+a\s+\d/i.test(allText) : false;
        if (official && dispatching) components.push({ component: "Dispacciamento (clienti domestici)", value: "CDISPD", assessment: "FONTE_REGOLATORIA", note: "La CTE rinvia ai valori ARERA: per i clienti domestici si applica il CDISPD (art. 48 TIV, delibera 386/2025) del periodo.", sources: [clauseAt(dispatching.segment, dispatching.index, dispatching.length)], ...(applicableVerifiedRule("REGULATED_PASS_THROUGH_ARERA", scope) ? { rule: recordRule(applicableVerifiedRule("REGULATED_PASS_THROUGH_ARERA", scope)!) } : {}) });
        else if (dispatching) add("DOMESTIC_DISPATCHING_NOT_CDISPD", "DA_CHIARIRE", "Offerta per clienti domestici che cita il dispacciamento senza il CDISPD", clauseAt(dispatching.segment, dispatching.index, dispatching.length), ruleById("DOMESTIC_EE_CDISPD"), "Per i clienti domestici il dispacciamento è fatturato con il CDISPD dell'art. 48 TIV? Se no, l'offerta ha aggiornamento almeno orario che consente l'eccezione?");
      }
    }

    // 4. Possible duplications: a seller charge named like a regulated charge the engine already applies.
    const terms = contract.commercialTerms;
    const regulatedDispatching = Boolean(terms.dispatchingReference) || (terms.passThroughComponents ?? []).some((item) => item.kind === "DISPATCHING" && item.declarationState === "EXTERNAL_PASS_THROUGH") || (vector === "EE" && domestic);
    const regulatedCapacity = (terms.capacityMarketSchedule ?? []).some((entry) => entry.mode === "OFFICIAL_PASS_THROUGH") || (terms.passThroughComponents ?? []).some((item) => item.kind === "CAPACITY_MARKET" && item.declarationState === "EXTERNAL_PASS_THROUGH") || (vector === "EE" && domestic);
    for (const fee of feeLabels(contract)) {
      const label = fee.label;
      const network = /oneri\s+(?:generali|di\s+sistema)|trasporto|uso\s+(?:della\s+)?rete|distribuzion|accis|addizional/i.test(label);
      // Tony 22/12/2026 18:02Z (regola 4): the engine applies the official dispatching and the regulated capacity to every EE
      // supply (TIS art. 24 / CDISPD, TIV; regola del 30/10), so a seller charge with their name is a possible double count for
      // business offers too, not only when the CTE declares them as pass-through.
      const dispatching = (regulatedDispatching || vector === "EE") && /dispacciament|\bCDISPD\b/i.test(label);
      const capacity = (regulatedCapacity || vector === "EE") && /capacit/i.test(label) && !/liber|maggiorazion/i.test(label);
      if (network || dispatching || capacity) add("REGULATED_CHARGE_DUPLICATED", "DA_CHIARIRE", `Possibile doppio conteggio: il corrispettivo del venditore «${label}» porta il nome di una componente regolata che il motore applica già dai dati ufficiali`, { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: `${label} ${fee.amount} ${fee.unit}` }, ruleById(domestic ? (vector === "GAS" ? "DOMESTIC_GAS_STRUCTURE" : "DOMESTIC_EE_STRUCTURE") : "BUSINESS_EE_STRUCTURE"), `Il corrispettivo «${label}» è un corrispettivo commerciale del venditore o la componente regolata fatturata in modo trasparente? Si somma a quella regolata o la sostituisce?`);
    }
    // Tony 22/12/2026 18:02Z (protocollo di affidabilità, punto 8): the same seller charge counted twice in the contract (same
    // name, amount and unit, or the CTE's own capacity charge also read as a fee) is a duplication to clarify, never summed.
    const normalLabel = (label: string) => label.toLowerCase().normalize("NFD").replace(/[^a-z]+/g, " ").replace(/\b(?:corrispettivo|quota|di|del|della|per|il|la)\b/g, " ").replace(/\s+/g, " ").trim();
    const seen = new Map<string, CteFeeComponent>();
    for (const fee of feeLabels(contract)) {
      const feeKey = `${normalLabel(fee.label)}|${fee.amount}|${fee.unit}`;
      const twin = seen.get(feeKey);
      if (twin) add("COMMERCIAL_CHARGE_DUPLICATED", "DA_CHIARIRE", `Corrispettivo del venditore presente due volte nel contratto: «${fee.label}» ${fee.amount} ${fee.unit}`, { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: `${twin.label} ${twin.amount} ${twin.unit}; ${fee.label} ${fee.amount} ${fee.unit}` }, null, `Il corrispettivo «${fee.label}» si applica una sola volta?`, `doppio ${normalLabel(fee.label)}`);
      else seen.set(feeKey, fee);
    }
    for (const entry of (contract.commercialTerms.capacityMarketSchedule ?? []).filter((item) => item.mode === "FIXED_VALUE")) {
      const twin = contract.commercialTerms.variableFees.find((fee) => /capacit|maggiorazion/i.test(fee.label) && Math.abs(fee.amount - entry.value) < 1e-9);
      if (twin) add("COMMERCIAL_CHARGE_DUPLICATED", "DA_CHIARIRE", `Capacity del venditore letta due volte: come capacity della CTE e come corrispettivo «${twin.label}» (${entry.value} €/kWh)`, { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: `${twin.label} ${twin.amount} ${twin.unit}; capacity CTE ${entry.value} €/kWh` }, null, "La maggiorazione per il mercato della capacità si applica una sola volta?", "doppia capacity");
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

    // 5b. Tony 22/12/2026 14:43Z, punto 5: the Scheda sintetica summary lines («Totale …», «Costo fisso anno») restate the
    // analytic components; they are recognised as summaries and never added to them.
    const summaryRule = applicableVerifiedRule("SCHEDA_TOTAL_IS_SUMMARY", scope);
    const totals: { readonly value: string; readonly formula: boolean; readonly sources: CteClauseReference[] }[] = [];
    for (const segment of segments) {
      if (segment.role === "CAMPO_LETTO") continue;
      for (const match of segment.text.matchAll(/Totale\s*\n?\s*([^\n]{0,70}?\d+[.,]\d+\s*(?:€|Eur(?:o)?)\s*\/\s*(?:kWh|Smc))/gi)) {
        const value = squash(match[1] ?? "");
        const clause = clauseAt(segment, match.index ?? 0, match[0].length);
        const existing = totals.find((total) => total.value === value);
        if (existing) existing.sources.push(clause); else totals.push({ value, formula: new RegExp(INDEX, "i").test(value), sources: [clause] });
      }
    }
    const summaryAmounts = totals.flatMap((total) => { const amount = total.value.match(/(\d+[.,]\d+)\s*(?:€|Eur)/i)?.[1]; return amount ? [Number(amount.replace(",", "."))] : []; });
    const countedAsCharge = feeLabels(contract).filter((fee) => /^\s*totale\b|costo\s+fisso\s+anno|costo\s+per\s+potenza\s+impegnata/i.test(fee.label) || (fee.unit === "EUR_PER_KWH" && summaryAmounts.some((amount) => Math.abs(amount - fee.amount) < 1e-9)));
    for (const fee of countedAsCharge) add("SCHEDA_TOTAL_COUNTED", "DA_CHIARIRE", `La lettura conta come corrispettivo «${fee.label}» (${fee.amount}), che nella Scheda sintetica è un totale riepilogativo`, { document: "contratto letto", role: "CAMPO_LETTO", page: null, text: `${fee.label} ${fee.amount} ${fee.unit}` }, ruleById(domestic ? "DOMESTIC_SCHEDA" : "BUSINESS_INDICATORS"), null, fee.label);
    for (const total of totals) components.push({ component: total.formula ? "Formula riepilogativa della Scheda sintetica" : "Totale della Scheda sintetica", value: total.value, assessment: total.formula ? "FORMULA" : "DOCUMENTO", note: "Riepilogo delle componenti della CTE: non si somma alle componenti analitiche.", sources: total.sources, ...(summaryRule ? { rule: recordRule(summaryRule) } : {}) });
    if (totals.length && !countedAsCharge.length) passedChecks.push("Scheda sintetica: totali riconosciuti come riepilogo, nessun doppio conteggio");

    // 6. Conditions that ARERA allows only in some contracts.
    if (vector === "EE" && contract.pricing.mode === "FIXED" && fullText && from("2026-07-31") && !/propensione\s+al\s+rischio/i.test(allText)) add("FIXED_PRICE_NOTICE_MISSING", "DA_CHIARIRE", "Offerta luce a prezzo fisso senza il messaggio obbligatorio sulla propensione al rischio", null, ruleById("FIXED_PRICE_NOTICE"), "La CTE o la Scheda sintetica riportano il messaggio sul prezzo fisso richiesto dalla delibera 189/2026? Se è in un altro documento, quale?");
    // The stored contract keeps either the exit fee or the one-off fees (CTE_EXIT_FEE_DUPLICATE): the check reads the exit fee
    // from the reading too, so a penalty is never missed because the contract kept a one-off fee instead.
    const exitField = input.fields.find((field) => field.path === "commercialTerms.exitFee")?.value as { readonly amount?: unknown; readonly sourceText?: unknown } | null | undefined;
    const exitFee = terms.exitFee ?? (exitField && typeof exitField.amount === "number" && exitField.amount > 0 ? { amount: exitField.amount, sourceText: typeof exitField.sourceText === "string" ? exitField.sourceText : "" } : null);
    if (exitFee && (vector === "GAS" || contract.pricing.mode !== "FIXED")) {
      const clause = { document: "campo commercialTerms.exitFee", role: "CAMPO_LETTO" as const, page: input.fields.find((field) => field.path === "commercialTerms.exitFee")?.sourcePage ?? null, text: squash(despacedText(exitFee.sourceText)).slice(0, 320) };
      // A penalty the CTE ties to an optional service (a policy, an option) is not plainly an exit fee of the supply: the seller says which.
      // Every page of the documents that states the same penalty is a source of the same finding.
      const amount = String(exitFee.amount).replace(".", "[.,]");
      const printed = new RegExp(String.raw`recess[^.]{0,160}?${amount}(?:[.,]0+)?\s*(?:€|eur)|recess[^.]{0,160}?(?:€|eur)\s*${amount}(?![\d])`, "gi");
      const documentClauses = segments.filter((segment) => segment.role !== "CAMPO_LETTO").flatMap((segment) => [...segment.text.matchAll(printed)].map((match) => clauseAt(segment, match.index ?? 0, match[0].length)));
      // Tony 22/12/2026 15:31Z: never presume a penalty is optional. It is a charge of the supply when it is triggered by leaving
      // the supply early («recesso anticipato prima dei 12 mesi di fornitura») or when the service it refers to is included in the
      // offer («INCLUSA nell'offerta… polizza omaggio»); it is optional only when the documents say the service is chosen by the customer.
      const mentionsService = /opzion|polizz|assicura|servizi?\s+(?:aggiuntiv|accessori|opzional)/i.test(exitFee.sourceText);
      const evidence = [exitFee.sourceText, ...documentClauses.map((documentClause) => documentClause.text)].map((text) => despacedText(text)).join("\n");
      const supplyTied = /recess\w*\s+anticipat\w*[^.]{0,80}?\bmesi\s+di\s+fornitura|recess\w*\s+(?:anticipat\w*\s+)?dal(?:la)?\s+(?:fornitura|contratto\s+di\s+fornitura)/i.test(evidence);
      const included = /(?:inclus[ao]|compres[ao])\s+nell['’]\s*offerta[^.]{0,120}?(?:polizz|assicura|servizi)|polizz\w*\s+(?:in\s+)?omaggio|omaggio[^.]{0,60}?polizz/i.test(documentText);
      const chosen = /(?:polizz|servizi?\s+(?:aggiuntiv|accessori|opzional))[^.]{0,120}?(?:facoltativ|a\s+scelta\s+del\s+cliente|su\s+richiesta\s+del\s+cliente)|(?:facoltativ|a\s+scelta\s+del\s+cliente)[^.]{0,120}?(?:polizz|servizi)/i.test(documentText);
      const mandatory = supplyTied || included;
      if (mentionsService && !mandatory && chosen) {
        add("EXIT_FEE_OPTIONAL_SERVICE", "INFO", `Penale di ${exitFee.amount} € riferita soltanto al servizio facoltativo scelto dal cliente, non alla fornitura`, documentClauses[0] ?? clause, ruleById("EXIT_FEE"), null, "penale");
      }
      const optional = mentionsService && !mandatory && !chosen;
      if (!(mentionsService && !mandatory && chosen)) {
      for (const documentClause of documentClauses) add(optional ? "EXIT_FEE_SCOPE_UNCLEAR" : "EXIT_FEE_NOT_ALLOWED", "DA_CHIARIRE", optional ? `Penale di ${exitFee.amount} € per recesso anticipato legata a un servizio opzionale, in un contratto ${vector === "GAS" ? "gas" : "a prezzo variabile"}` : `Onere di recesso anticipato di ${exitFee.amount} € in un contratto ${vector === "GAS" ? "gas" : "a prezzo variabile"}${mentionsService ? (included ? " (servizio incluso nell'offerta, penale dovuta lasciando la fornitura)" : " (penale dovuta lasciando la fornitura)") : ""}: da valutare rispetto alla norma, ammissibilità non presunta`, documentClause, ruleById("EXIT_FEE"), optional ? "La penale si applica solo a chi ha scelto il servizio opzionale e solo per quel servizio, senza alcun onere sul recesso dalla fornitura di energia?" : "A quali clienti si applica l'onere di recesso? La CTE rientra nei casi ammessi dall'art. 6.5–6.6 dell'Allegato A 302/2016?", optional ? "penale" : "recesso");
      if (!documentClauses.length) {
        if (optional) add("EXIT_FEE_SCOPE_UNCLEAR", "DA_CHIARIRE", `Penale di ${exitFee.amount} € per recesso anticipato legata a un servizio opzionale, in un contratto ${vector === "GAS" ? "gas" : "a prezzo variabile"}`, clause, ruleById("EXIT_FEE"), "La penale si applica solo a chi ha scelto il servizio opzionale e solo per quel servizio, senza alcun onere sul recesso dalla fornitura di energia?", "penale");
        else add("EXIT_FEE_NOT_ALLOWED", "DA_CHIARIRE", `Onere di recesso anticipato di ${exitFee.amount} € in un contratto ${vector === "GAS" ? "gas" : "a prezzo variabile"}: da valutare rispetto alla norma, ammissibilità non presunta`, clause, ruleById("EXIT_FEE"), "A quali clienti si applica l'onere di recesso? La CTE rientra nei casi ammessi dall'art. 6.5–6.6 dell'Allegato A 302/2016?", "recesso");
      }
      }
    }

    // 7. What the engine cannot calculate yet: not a non-compliance (Tony 22/12, punto 4), shown so nobody mistakes it for one.
    const unsupported = unsupportedPriceIndex(contract);
    if (unsupported) add("INDEX_NOT_CALCULABLE", "NON_CALCOLABILE", unsupported === "PUNOP_300_05" ? "Indice PUNop della delibera 300/05: non ancora calcolabile dal motore" : "PUN Index GME mensile: fonte non configurata, confronto non determinabile", null, null, null);
    if (contract.vector === "GAS" && contract.pricing.mode === "INDEXED") {
      const verification = verifyGasIndex(gasIndexDefinitionFromReading({ fields: input.fields, extractionNotes: input.extractionNotes ?? [] }) ?? undefined, contract.offer.code);
      if (verification.methodology !== "CORRESPONDING") add("INDEX_NOT_CALCULABLE", "NON_CALCOLABILE", "Definizione dell'indice PSV non verificata sul testo della CTE: confronto gas non determinabile", null, null, null);
    }

    // 8. Tony 22/12/2026 14:43Z, punto 2: how each component of the contract is established.
    const numbers = documentText ? printedNumbers(documentText) : [];
    const inDocument = (amount: number) => numbers.some((value) => Math.abs(value - amount) < 1e-9);
    const sourceOf = (path: string): CteClauseReference[] => { const field = input.fields.find((candidate) => candidate.path === path); return field?.sourceText ? [{ document: `campo ${path}`, role: "CAMPO_LETTO", page: field.sourcePage ?? null, text: squash(despacedText(field.sourceText)).slice(0, 320) }] : []; };
    const priced = (component: string, amount: number, unit: string, path: string) => {
      const found = !documentText || inDocument(amount);
      components.push({ component, value: `${String(amount).replace(".", ",")} ${unit}`, assessment: found ? "DOCUMENTO" : "NON_DETERMINABILE", note: !documentText ? "Importo letto dalla clausola della CTE (testo integrale non conservato)." : found ? "Importo presente nel testo della CTE." : "Importo non ritrovato nel testo della CTE: la lettura va controllata.", sources: sourceOf(path) });
    };
    const unitLabel = (unit: string) => ({ EUR_PER_KWH: "€/kWh", EUR_PER_SMC: "€/Smc", EUR_PER_MONTH: "€/mese", EUR_PER_YEAR: "€/anno", EUR_PER_POD: "€/POD/anno", EUR_PER_CONTRACT: "€" } as Record<string, string>)[unit] ?? unit;
    const pricing = contract.pricing;
    components.push({ component: "Indice", value: pricing.mode === "INDEXED" ? String(pricing.reference ?? "indice") : "prezzo fisso", assessment: unsupported ? "NON_DETERMINABILE" : pricing.mode === "INDEXED" ? "FONTE_REGOLATORIA" : "DOCUMENTO", note: unsupported ? "Indice dichiarato dalla CTE ma non ancora disponibile da fonte ufficiale configurata: confronto non determinabile." : pricing.mode === "INDEXED" ? "Valore mensile dalla fonte ufficiale (GME/ARERA) del periodo." : "Prezzo fisso dichiarato dalla CTE.", sources: sourceOf("pricing.reference") });
    if (pricing.mode === "INDEXED") priced("Corrispettivo aggiuntivo (spread)", pricing.spread.amount, vector === "GAS" ? "€/Smc" : "€/kWh", "pricing.spread.amount");
    else priced("Prezzo fisso", pricing.fixedPrice.amount, vector === "GAS" ? "€/Smc" : "€/kWh", "pricing.fixedPrice.amount");
    for (const fee of terms.fixedFees) priced(fee.label, fee.amount, unitLabel(fee.unit), "commercialTerms.fixedFees");
    for (const fee of terms.variableFees) priced(fee.label, fee.amount, unitLabel(fee.unit), "commercialTerms.variableFees");
    // The CTE's own capacity charge (Capacity Market libero / Maggiorazione corrispettivo mercato capacità), Tony 22/12 16:49Z.
    for (const entry of terms.capacityMarketSchedule ?? []) if (entry.mode === "FIXED_VALUE") priced(`Capacity market libero (CTE${entry.lossTreatment === "GROSS_OF_LOSSES" ? ", al lordo delle perdite" : entry.lossTreatment === "NET_OF_LOSSES" ? ", al netto delle perdite" : ""})`, entry.value, "€/kWh", "commercialTerms.variableFees");
    if (terms.imbalance.status === "DECLARED") priced(terms.imbalance.component.label, terms.imbalance.component.amount, unitLabel(terms.imbalance.component.unit), "commercialTerms.imbalance");
    for (const fee of terms.oneOffFees) priced(fee.label, fee.amount, unitLabel(fee.unit), "commercialTerms.oneOffFees");
    const passRule = applicableVerifiedRule("REGULATED_PASS_THROUGH_ARERA", scope);
    const passKinds = new Set((terms.passThroughComponents ?? []).map((item) => item.kind));
    const passLabel: Record<string, string> = { DISPATCHING: "Dispacciamento (corrispettivi regolati)", CAPACITY_MARKET: "Mercato della capacità (corrispettivo regolato)", OTHER_CONTRACTUAL_PASS_THROUGH: "Oneri di sistema e componenti passanti" };
    for (const kind of passKinds) components.push({ component: passLabel[kind] ?? kind, value: null, assessment: "FONTE_REGOLATORIA", note: "Corrispettivo regolato: valore dalle delibere ARERA del periodo.", sources: sourceOf("commercialTerms.passThroughComponents"), ...(passRule ? { rule: recordRule(passRule) } : {}) });
  }

  // Tony 22/12/2026 10:11Z: «La rivalidazione deve verificare se il chiarimento risolve effettivamente l'anomalia».
  // - An anomaly found again on the documents, the reading and the answers stays open, whatever the answer says, unless the
  //   answer for it (text or the seller's document attached to it) carries what the anomaly lacked (RESOLUTION_EVIDENCE).
  // - An anomaly raised by an earlier validation and no longer found is resolved only if an answer was recorded for it:
  //   a correction of the reading alone cannot close it («Non modificare autonomamente le condizioni contrattuali»).
  // v1 records keyed an issue by its clause: their answers and records count for the v2 finding with the same code and subject.
  const recorded = input.recordedFindings ?? [];
  const currentKeyOf = (finding: CteRegulatoryFinding) => finding.subject !== undefined ? finding.key : key(finding.code, legacySubject(finding));
  const answersFor = (findingKey: string) => { const aliases = new Set([findingKey, ...recorded.filter((item) => currentKeyOf(item) === findingKey).map((item) => item.key)]); return (input.clarifications ?? []).filter((answer) => aliases.has(answer.findingKey)); };
  const evidenceFor = (answers: readonly CteClarification[]) => answers.map((answer) => [answer.answer, documents.find((document) => document.documentId === answer.sourceDocumentId)?.text ?? ""].join("\n")).join("\n");
  const judged: CteRegulatoryFinding[] = findings.map((finding) => {
    const answers = answersFor(finding.key);
    if (finding.severity !== "DA_CHIARIRE" || !answers.length) return answers.length ? { ...finding, clarifications: answers } : finding;
    const resolver = RESOLUTION_EVIDENCE[finding.code];
    const evidence = evidenceFor(answers);
    if (resolver && resolver(evidence, finding, contract)) return { ...finding, clarifications: answers, state: "RISOLTO", resolutionNote: "Rivalidazione: il chiarimento registrato contiene l'elemento mancante" };
    return { ...finding, clarifications: answers, resolutionNote: "Rivalidazione: il chiarimento registrato non risolve l'anomalia" };
  });
  const seen = new Set<string>();
  for (const item of recorded) {
    if (item.severity !== "DA_CHIARIRE") continue;
    const currentKey = currentKeyOf(item);
    if (judged.some((finding) => finding.key === item.key || finding.key === currentKey) || seen.has(currentKey)) continue;
    seen.add(currentKey);
    const subject = item.subject ?? legacySubject(item);
    const answers = answersFor(currentKey);
    const base: CteRegulatoryFinding = { ...item, key: currentKey, subject, sources: item.sources ?? (item.clause ? [item.clause] : []), kind: item.kind ?? (DIFFORMITA_CODES.has(item.code) ? "DIFFORMITA" : "AMBIGUITA"), clarifications: answers };
    // Tony 22/12/2026 14:43Z, punto 7: an issue that the documents and an applicable verified rule now settle needs no
    // answer from the seller. Only a rule or the documents close it, never a correction of the reading alone.
    const rule = settled.get(`${item.code}:${subject}`) ?? settled.get(item.code);
    judged.push(rule
      ? { ...base, state: "RISOLTO", resolutionNote: `Determinato dai documenti della CTE con la regola verificata ${rule}` }
      : answers.length
        ? { ...base, state: "RISOLTO", resolutionNote: "Rivalidazione: dopo il chiarimento l'anomalia non si ripresenta sui documenti" }
        : { ...base, state: "APERTO", resolutionNote: "Segnalato da una validazione precedente: resta aperto finché non si registra un chiarimento" });
  }
  // Tony 23/12/2026 11:39Z: an open finding the owning company's administrator approved with reserve, for this very finding
  // and this document version, stops blocking; every other open finding keeps blocking. Approvals never touch the automatic
  // checks above, and an approval of a finding that changed, or of another version of the documents, does not count.
  const documentVersion = cteDocumentVersion(documents, contract);
  const approvals = activeReservedApprovals(input.reservedApprovals);
  const withReserve = judged.map((finding): CteRegulatoryFinding => {
    if (finding.severity !== "DA_CHIARIRE" || finding.state !== "APERTO") return finding;
    const eligibility = reservedApprovalEligibility(finding);
    const approval = eligibility.eligible ? approvals.find((item) => item.findingKey === finding.key && item.findingFingerprint === cteFindingFingerprint(finding) && item.documentVersion === documentVersion) : undefined;
    return approval
      ? { ...finding, state: "APPROVATO_CON_RISERVA", reservedApproval: { ...eligibility, approvalId: approval.approvalId, approvedBy: approval.actorId, approvedAt: approval.at, motivation: approval.motivation }, resolutionNote: "Approvato con riserva dall'amministratore aziendale: non è una verifica automatica" }
      : { ...finding, reservedApproval: eligibility };
  });
  judged.splice(0, judged.length, ...withReserve);
  const openFindings = judged.filter((finding) => finding.severity === "DA_CHIARIRE" && finding.state === "APERTO");
  for (const finding of openFindings) if (["LOSS_TREATMENT_CONTRADICTORY", "OFFER_CODE_INCONSISTENT", "SCHEDA_SPREAD_INCONSISTENT", "CUSTOMER_SCOPE_CONTRADICTORY", "COMMERCIAL_RESTRICTION_CONTRADICTORY", "PRICE_FORMULA_CONTRADICTORY", "FIXED_FEE_CONTRADICTORY"].includes(finding.code)) components.push({ component: finding.subject ?? finding.label, value: null, assessment: "CONTRADDIZIONE", note: finding.label, sources: finding.sources ?? (finding.clause ? [finding.clause] : []) });
  if (contract && !judged.some((finding) => finding.code === "FORMULA_SYMBOL_UNDEFINED")) passedChecks.push("Formula di prezzo: ogni termine è definito o ricondotto a una fonte ufficiale");
  if (contract && !judged.some((finding) => finding.code === "OFFER_CODE_INCONSISTENT")) passedChecks.push("Codice offerta coerente tra CTE e Scheda sintetica");
  if (contract && !judged.some((finding) => finding.code === "REGULATED_CHARGE_DUPLICATED")) passedChecks.push("Nessun corrispettivo del venditore duplica una componente regolata");
  if (contract && !judged.some((finding) => finding.code.startsWith("DOMESTIC_") || finding.code.startsWith("EXIT_FEE_") || finding.code === "FIXED_PRICE_NOTICE_MISSING")) passedChecks.push("Condizioni ammesse dalle norme ARERA applicabili (struttura, recesso, avvisi)");
  const blocked = openFindings.some((finding) => finding.kind === "DIFFORMITA");
  const reserved = judged.some((finding) => finding.state === "APPROVATO_CON_RISERVA");
  const status: Exclude<CteValidationStatus, "SCADUTA"> = blocked ? "BLOCCATA" : openFindings.length ? "DA_CHIARIRE" : reserved ? "APPROVATA_CON_RISERVA" : "VERIFICATA";
  return {
    checkVersion: CTE_REGULATORY_CHECK_VERSION,
    profile,
    documents: documents.map((document) => ({ documentId: document.documentId, role: document.role, fileName: document.fileName, sha256: document.sha256, textStatus: document.textStatus })),
    findings: judged,
    openFindings,
    outcome: openFindings.length ? "DA_CHIARIRE" : "VALIDATA",
    status,
    components,
    passedChecks,
    verifiedRules: [...rulesUsed],
    reason: status === "VERIFICATA" ? "" : status === "APPROVATA_CON_RISERVA" ? `Approvata con riserva dall'amministratore aziendale: ${judged.filter((finding) => finding.state === "APPROVATO_CON_RISERVA").map((finding) => finding.label.replace(/\.$/, "")).join("; ")}.` : cteValidationReason(openFindings),
    documentVersion,
  };
}

/** The subject of a v1 finding (no subject recorded): the symbol or name in «…», or the code alone. */
function legacySubject(finding: Pick<CteRegulatoryFinding, "code" | "label">): string {
  if (finding.code === "LOSS_TREATMENT_UNSPECIFIED") return "perdite";
  if (finding.code === "LOSS_TREATMENT_NOT_STATED") return "energia";
  return finding.label.match(/«(.+?)»/)?.[1] ?? finding.label;
}

/** One sentence: why the CTE is not verified (Tony 22/12/2026 14:43Z, punto 10: motivazione sintetica del blocco). */
export function cteValidationReason(open: readonly CteRegulatoryFinding[]): string {
  if (!open.length) return "";
  const blocking = open.filter((finding) => finding.kind === "DIFFORMITA");
  const list = (items: readonly CteRegulatoryFinding[]) => items.map((finding) => finding.label.replace(/\.$/, "")).join("; ");
  return blocking.length
    ? `Bloccata per difformità sostanziale: ${list(blocking)}.`
    : `${open.length === 1 ? "Un dato indispensabile da chiarire" : `${open.length} dati indispensabili da chiarire`}: ${list(open)}.`;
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
  // The seller states which customers the offer is for (and so which of the documents applies).
  CUSTOMER_SCOPE_CONTRADICTORY: (evidence) => /(?:solo|soltanto|esclusivamente|unicamente)[^.]{0,80}(?:clienti|utenze|siti)[^.]{0,40}(?:non\s+domestic|domestic|altri\s+usi|business|residenziali)/i.test(evidence),
  EXIT_FEE_SCOPE_UNCLEAR: (evidence) => /(?:solo|soltanto|esclusivamente)[^.]{0,80}(?:polizz|opzion|servizio)/i.test(evidence) && /(?:nessun|non\s+(?:è|e['’]\s+)?previst\w*|non\s+si\s+applica)[^.]{0,80}(?:fornitura|energia)/i.test(evidence),
  // The seller states whether the offer is reserved to its current customers or open to all.
  COMMERCIAL_RESTRICTION_CONTRADICTORY: (evidence) => /(?:solo|soltanto|esclusivamente|riservat\w*)[^.]{0,80}già\s+(?:in\s+fornitura|client)|(?:anche|aperta|tutti)[^.]{0,60}(?:nuovi\s+clienti|tutti\s+i\s+clienti)/i.test(evidence),
  // The seller states which formula applies.
  PRICE_FORMULA_CONTRADICTORY: (evidence) => /(?:solo|soltanto|unicamente|esclusivamente)\s+(?:al|all['’]|sul|sull['’])\s*(?:PUN|PSV|indice)|anche\s+(?:allo|sullo|al)\s+spread/i.test(evidence),
  // The seller states the threshold value.
  ELIGIBILITY_THRESHOLD_MISSING: (evidence) => /consumo\s+(?:medio\s+)?annuo[^.]{0,40}\d[\d.,]*\s*(?:kWh|MWh|Smc)|nessuna\s+soglia/i.test(evidence),
  // The seller states which fixed fee applies.
  FIXED_FEE_CONTRADICTORY: (evidence) => /quota\s+fissa[^.]{0,80}\d[\d.,]*\s*€|costo\s+fisso[^.]{0,80}\d[\d.,]*\s*€/i.test(evidence),
  // The seller confirms the charge applies once.
  COMMERCIAL_CHARGE_DUPLICATED: (evidence) => /(?:una\s+sola\s+volta|non\s+si\s+somm|un\s+unico\s+corrispettivo)/i.test(evidence),
  EXIT_FEE_NOT_ALLOWED: (evidence) => /50\s+dipendenti|10\s+milioni|prezzo\s+fisso|non\s+si\s+applica|non\s+(?:è|e['’])\s+dovut/i.test(evidence),
};

/** «Stato validazione» shown to the operator: Verificata, Da chiarire, Potenziale difformità normativa, Scaduta. */
export function cteValidationStatus(result: Pick<CteRegulatoryCheckResult, "status">, expired: boolean): CteValidationStatus {
  return expired ? "SCADUTA" : result.status === "POTENZIALE_DIFFORMITA" ? "BLOCCATA" : result.status;
}

export const CTE_VALIDATION_STATUS_LABEL: Readonly<Record<CteValidationStatus, string>> = { VERIFICATA: "Verificata automaticamente", APPROVATA_CON_RISERVA: "Approvata con riserva dall'amministratore", DA_CHIARIRE: "Da chiarire", BLOCCATA: "Bloccata per difformità sostanziale", POTENZIALE_DIFFORMITA: "Bloccata per difformità sostanziale", SCADUTA: "Scaduta" };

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
  readonly trigger: "UPLOAD" | "REREAD" | "DOCUMENT_ADDED" | "CLARIFICATION" | "REVALIDATION" | "APPROVAL" | "RESERVED_APPROVAL" | "RESERVED_APPROVAL_REVOKED";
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
