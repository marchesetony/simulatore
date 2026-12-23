import { AuthenticationError } from "../auth/errors";

export const CTE_INGESTION_CORRELATION_ID = "cte-ocr-ingestion-v1";
export const CTE_INGESTION_HEADERS = { "cache-control": "no-store, private", "vary": "Cookie, Authorization", "x-content-type-options": "nosniff" };

const publicCodes = new Set([
  "AUTH_CONFIGURATION_INVALID", "AUTH_ADAPTER_UNAVAILABLE", "AUTH_AUDIT_UNAVAILABLE", "AUTHENTICATION_REQUIRED", "AUTHENTICATION_EXPIRED", "AUTHENTICATION_INVALID", "AUTHORIZATION_DENIED", "TENANT_MISMATCH", "ROLE_INSUFFICIENT",
  "CTE_FILE_REQUIRED", "CTE_FILE_TYPE_UNSUPPORTED", "CTE_FILE_TOO_LARGE", "CTE_FILE_SIGNATURE_INVALID", "CTE_FILE_NAME_INVALID", "CTE_OCR_PROVIDER_NOT_CONFIGURED", "ANTHROPIC_API_KEY_MISSING", "ANTHROPIC_MODEL_MISSING", "ANTHROPIC_CTE_MAX_TOKENS_INVALID", "ANTHROPIC_CTE_TIMEOUT_INVALID", "CTE_OCR_PROVIDER_AUTH_FAILED", "CTE_OCR_PROVIDER_RATE_LIMITED", "CTE_OCR_PROVIDER_TIMEOUT", "CTE_OCR_PROVIDER_FAILED", "CTE_OCR_RESPONSE_INVALID", "CTE_OCR_TOOL_USE_MISSING", "CTE_OCR_TOOL_NAME_MISMATCH", "CTE_OCR_TOOL_CALL_MULTIPLE", "CTE_OCR_TOOL_INPUT_MALFORMED", "CTE_OCR_OUTPUT_TRUNCATED", "CTE_OCR_PROVIDER_REFUSAL", "CTE_OCR_PROVIDER_RESPONSE_UNKNOWN", "CTE_OCR_NO_USABLE_EVIDENCE", "CTE_EXTRACTION_SCHEMA_INVALID", "CTE_EXTRACTION_CONTRACT_INVALID", "CTE_EXTRACTION_FINAL_DOMAIN_EARLY", "CTE_VECTOR_FIELD_MIXED", "CTE_VECTOR_MISMATCH", "CTE_APPROVAL_BLOCKED", "CTE_INGESTION_NOT_FOUND", "CTE_ORIGINAL_DOCUMENT_UNAVAILABLE", "CTE_OCR_RETRY_IN_PROGRESS", "CTE_RETRY_STATE_INVALID", "CTE_CORRECTION_FIELD_UNSUPPORTED", "CTE_CORRECTION_VALUE_INVALID", "CTE_REVIEW_CANDIDATE_UNAVAILABLE", "CTE_REVIEW_REQUIRED", "CTE_ARCHIVE_ALREADY_EXISTS", "CTE_VERSION_STALE", "PERSISTENCE_VERSION_CONFLICT", "PERSISTENCE_RECORD_NOT_FOUND", "CTE_INGESTION_APPROVED_IMMUTABLE", "CTE_EXPIRED", "CTE_APPROVED_VALIDITY_OVERLAP",
  "CTE_DOCUMENT_ROLE_INVALID", "CTE_APPROVAL_FORBIDDEN", "CTE_APPROVAL_PERMISSION_REVOKED", "CTE_APPROVAL_HISTORY_FORBIDDEN", "CTE_APPROVAL_HISTORY_FILTER_INVALID", "CTE_RESERVED_APPROVAL_FORBIDDEN", "CTE_RESERVED_APPROVAL_MOTIVATION_INVALID", "CTE_RESERVED_APPROVAL_VERSION_CHANGED", "CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN", "CTE_RESERVED_APPROVAL_NOT_ALLOWED", "CTE_RESERVED_APPROVAL_NOT_FOUND", "CTE_CLARIFICATION_ANSWER_INVALID", "CTE_CLARIFICATION_OUTCOME_INVALID", "CTE_CLARIFICATION_FINDING_NOT_FOUND", "CTE_CLARIFICATION_DOCUMENT_NOT_FOUND",
]);

export function boundedCteCode(error: unknown, fallback = "CTE_INGESTION_FAILED"): string {
  const candidate = error instanceof AuthenticationError ? error.code : error instanceof Error ? error.message : "";
  return publicCodes.has(candidate) ? candidate : fallback;
}

export function cteStatus(code: string): number {
  if (["AUTHENTICATION_REQUIRED", "AUTHENTICATION_EXPIRED", "AUTHENTICATION_INVALID"].includes(code)) return 401;
  if (["AUTHORIZATION_DENIED", "TENANT_MISMATCH", "ROLE_INSUFFICIENT", "CTE_RESERVED_APPROVAL_FORBIDDEN", "CTE_APPROVAL_FORBIDDEN", "CTE_APPROVAL_PERMISSION_REVOKED", "CTE_APPROVAL_HISTORY_FORBIDDEN"].includes(code)) return 403;
  if (code === "CTE_RESERVED_APPROVAL_NOT_FOUND") return 404;
  if (["CTE_RESERVED_APPROVAL_VERSION_CHANGED", "CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN", "CTE_RESERVED_APPROVAL_NOT_ALLOWED"].includes(code)) return 409;
  if (["AUTH_CONFIGURATION_INVALID", "AUTH_ADAPTER_UNAVAILABLE", "AUTH_AUDIT_UNAVAILABLE", "CTE_OCR_PROVIDER_AUTH_FAILED", "CTE_OCR_PROVIDER_RATE_LIMITED", "CTE_OCR_PROVIDER_TIMEOUT", "CTE_OCR_PROVIDER_FAILED", "CTE_OCR_OUTPUT_TRUNCATED", "CTE_INGESTION_FAILED"].includes(code)) return 503;
  if (["CTE_OCR_PROVIDER_NOT_CONFIGURED", "ANTHROPIC_API_KEY_MISSING", "ANTHROPIC_MODEL_MISSING", "ANTHROPIC_CTE_MAX_TOKENS_INVALID", "ANTHROPIC_CTE_TIMEOUT_INVALID"].includes(code)) return 422;
  if (code === "CTE_INGESTION_NOT_FOUND" || code === "PERSISTENCE_RECORD_NOT_FOUND" || code === "CTE_CLARIFICATION_FINDING_NOT_FOUND" || code === "CTE_CLARIFICATION_DOCUMENT_NOT_FOUND") return 404;
  if (code === "CTE_OCR_RETRY_IN_PROGRESS" || code === "CTE_INGESTION_APPROVED_IMMUTABLE" || code === "CTE_APPROVED_VALIDITY_OVERLAP" || code === "CTE_ARCHIVE_ALREADY_EXISTS") return 409;
  if (code === "CTE_REVIEW_REQUIRED" || code === "CTE_REVIEW_CANDIDATE_UNAVAILABLE" || code === "CTE_APPROVAL_BLOCKED") return 409;
  return 400;
}

export function cteMessage(code: string): string {
  if (code === "CTE_OCR_PROVIDER_NOT_CONFIGURED") return "Provider Anthropic non configurato: nessun dato è stato estratto.";
  if (code === "ANTHROPIC_API_KEY_MISSING") return "Configurazione Anthropic incompleta: chiave server mancante.";
  if (code === "ANTHROPIC_MODEL_MISSING") return "Configurazione Anthropic incompleta: modello server mancante.";
  if (code === "CTE_OCR_PROVIDER_AUTH_FAILED") return "Autenticazione del provider Anthropic non riuscita.";
  if (code === "CTE_OCR_PROVIDER_RATE_LIMITED") return "Provider Anthropic temporaneamente limitato; riprovare più tardi.";
  if (code === "CTE_OCR_PROVIDER_TIMEOUT") return "Il provider Anthropic non ha risposto in tempo.";
  if (code === "ANTHROPIC_CTE_TIMEOUT_INVALID") return "Configurazione timeout Anthropic non valida.";
  if (code === "CTE_OCR_RESPONSE_INVALID") return "Risposta del provider Anthropic non valida.";
  if (code === "CTE_OCR_TOOL_USE_MISSING") return "Il provider Anthropic non ha restituito l'estrazione richiesta.";
  if (code === "CTE_OCR_OUTPUT_TRUNCATED") return "La risposta Anthropic è stata troncata prima di completare l'estrazione.";
  if (code === "CTE_OCR_PROVIDER_REFUSAL") return "Il provider Anthropic ha rifiutato l'estrazione.";
  if (code === "CTE_OCR_NO_USABLE_EVIDENCE") return "Il documento non contiene evidenza estraibile sufficiente.";
  if (code === "CTE_APPROVAL_BLOCKED") return "Approvazione non disponibile: completare i campi obbligatori e la revisione, e chiarire i punti «Da chiarire».";
  if (code === "CTE_CLARIFICATION_FINDING_NOT_FOUND") return "Il punto da chiarire indicato non è aperto per questa CTE.";
  if (code === "CTE_APPROVAL_FORBIDDEN") return "Il tuo ruolo non può approvare CTE: possono farlo l'amministratore e il direttore dell'azienda proprietaria. Il tentativo è stato registrato.";
  if (code === "CTE_APPROVAL_PERMISSION_REVOKED") return "Il permesso di approvare CTE non è attivo per il tuo utente (mancante o revocato). Il tentativo è stato registrato.";
  if (code === "CTE_APPROVAL_HISTORY_FORBIDDEN") return "Lo storico delle approvazioni CTE è consultabile dall'amministratore della propria azienda e dal proprietario della piattaforma.";
  if (code === "CTE_APPROVAL_HISTORY_FILTER_INVALID") return "Filtri dello storico non validi: controlla azienda, CTE, date (dal ≤ al) ed esito.";
  if (code === "CTE_RESERVED_APPROVAL_FORBIDDEN") return "«Approva con riserva» è riservato all'amministratore dell'azienda proprietaria della CTE.";
  if (code === "CTE_RESERVED_APPROVAL_MOTIVATION_INVALID") return "Inserire la motivazione dell'approvazione con riserva (da 10 a 256 caratteri).";
  if (code === "CTE_RESERVED_APPROVAL_VERSION_CHANGED") return "I documenti o la lettura della CTE sono cambiati: ricarica lo stato di validazione e valuta di nuovo l'anomalia.";
  if (code === "CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN") return "L'anomalia non è più aperta: ricarica lo stato di validazione.";
  if (code === "CTE_RESERVED_APPROVAL_NOT_ALLOWED") return "Questa anomalia non può essere approvata con riserva: è un errore di calcolo, un dato economico essenziale mancante o una violazione normativa accertata.";
  if (code === "CTE_RESERVED_APPROVAL_NOT_FOUND") return "Approvazione con riserva non trovata o già revocata.";
  if (code === "CTE_CLARIFICATION_ANSWER_INVALID") return "Inserire la risposta al chiarimento (al massimo 2000 caratteri).";
  if (code === "CTE_DOCUMENT_ROLE_INVALID") return "Tipo di documento non valido: Scheda sintetica, allegato o chiarimento.";
  if (code === "CTE_ORIGINAL_DOCUMENT_UNAVAILABLE") return "Il documento originale non è più disponibile per l'analisi.";
  if (code === "CTE_OCR_RETRY_IN_PROGRESS") return "L'analisi del documento è già in corso.";
  if (code === "CTE_RETRY_STATE_INVALID") return "Il documento non è in uno stato riprovabile.";
  switch (code) {
    case "CTE_FILE_REQUIRED": return "Selezionare un documento CTE.";
    case "CTE_FILE_TYPE_UNSUPPORTED": return "Formato non supportato. Usare PDF, JPG, JPEG o PNG.";
    case "CTE_FILE_TOO_LARGE": return "Il documento supera la dimensione massima consentita.";
    case "CTE_FILE_SIGNATURE_INVALID": return "Il contenuto del documento non corrisponde al formato dichiarato.";
    case "CTE_OCR_PROVIDER_NOT_CONFIGURED": return "Provider OCR/AI non configurato: nessun dato è stato estratto.";
    case "CTE_EXTRACTION_SCHEMA_INVALID": return "Risposta di estrazione non valida.";
    case "CTE_OCR_TOOL_NAME_MISMATCH": return "Il provider Anthropic ha restituito uno strumento inatteso.";
    case "CTE_OCR_TOOL_CALL_MULTIPLE": return "Il provider Anthropic ha restituito più estrazioni concorrenti.";
    case "CTE_OCR_TOOL_INPUT_MALFORMED": return "L'input strutturato del provider Anthropic non è valido.";
    case "CTE_OCR_TOOL_USE_MISSING": return "Il provider Anthropic non ha restituito la tool call richiesta.";
    case "CTE_OCR_PROVIDER_RESPONSE_UNKNOWN": return "Il provider Anthropic ha restituito una risposta non riconosciuta.";
    case "ANTHROPIC_CTE_MAX_TOKENS_INVALID": return "Configurazione server Anthropic non valida.";
    case "CTE_EXTRACTION_FINAL_DOMAIN_EARLY": return "L'estrazione non può essere validata come contratto prima della revisione.";
    case "CTE_REVIEW_REQUIRED": return "Completare la revisione prima dell'approvazione.";
    case "CTE_REVIEW_CANDIDATE_UNAVAILABLE": return "La correzione non è disponibile senza un candidato estratto.";
    case "CTE_INGESTION_NOT_FOUND": return "Processo di ingestione non trovato.";
    case "CTE_INGESTION_APPROVED_IMMUTABLE": return "Una CTE approvata non può essere modificata o cancellata.";
    case "CTE_ARCHIVE_ALREADY_EXISTS": return "Il contratto è già presente nell'archivio.";
    case "CTE_APPROVED_VALIDITY_OVERLAP": return "La stessa offerta è già in Archivio approvato per un periodo che si sovrappone.";
    case "CTE_EXPIRED": return "La CTE risulta già scaduta: controlla validità e scadenza con Modifica prima di approvarla.";
    default: return "Ingestione CTE non disponibile.";
  }
}

export function cteError(error: unknown, fallback = "CTE_INGESTION_FAILED"): Response {
  const code = boundedCteCode(error, fallback);
  const detail = code === fallback ? unexpectedErrorDetail(error) : null;
  return Response.json({ error: { code, message: cteMessage(code), correlationId: CTE_INGESTION_CORRELATION_ID, ...(detail ? { detail } : {}) } }, { status: cteStatus(code), headers: CTE_INGESTION_HEADERS });
}

/** A short, credential-free description of an unexpected error, so a failure can be diagnosed from the screen. */
export function unexpectedErrorDetail(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const rawCode = (error as { code?: unknown }).code;
  const systemCode = typeof rawCode === "string" ? ` [${rawCode}]` : "";
  const text = `${error.name}${systemCode}: ${error.message}`
    .replace(/sk-ant-[\w-]+/gi, "[chiave]")
    .replace(/(?:bearer|apikey|api-key|authorization)\s*[:=]?\s*\S+/gi, "[credenziale]")
    .replace(/[A-Za-z0-9+/_=-]{40,}/g, "[…]")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, 240) : null;
}
