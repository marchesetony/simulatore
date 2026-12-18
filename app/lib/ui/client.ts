export interface ApiErrorData {
  readonly code?: unknown;
  readonly message?: unknown;
  readonly correlationId?: unknown;
  readonly detail?: unknown;
}

export class UiApiError extends Error {
  readonly code: string;
  readonly correlationId: string | null;
  readonly detail: string | null;

  constructor(code: string, message: string, correlationId: string | null = null, detail: string | null = null) {
    super(message);
    this.name = "UiApiError";
    this.code = code;
    this.correlationId = correlationId;
    this.detail = detail;
  }
}

const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,80}$/;
const SAFE_CORRELATION = /^[A-Za-z0-9._:-]{1,80}$/;
const messages: Readonly<Record<string, string>> = {
  AUTH_CONFIGURATION_INVALID: "La configurazione non consente l'accesso operativo",
  AUTH_ADAPTER_UNAVAILABLE: "Autenticazione non disponibile",
  AUTH_AUDIT_UNAVAILABLE: "Autenticazione non disponibile",
  AUTHENTICATION_REQUIRED: "Autenticazione richiesta",
  AUTHENTICATION_EXPIRED: "Sessione non più valida",
  AUTHENTICATION_INVALID: "Sessione non valida",
  AUTHORIZATION_DENIED: "Operazione non autorizzata",
  TENANT_MISMATCH: "Contesto tenant non valido",
  ROLE_INSUFFICIENT: "Ruolo non abilitato per questa operazione",
  DOCUMENT_NOT_FOUND: "Documento non trovato",
  DETAIL_NOT_COHERENT: "La fattura di dettaglio non risulta della stessa fattura e dello stesso punto di fornitura: nessun collegamento eseguito.",
  DETAIL_ALREADY_LINKED: "Alla bolletta è già collegata un'altra fattura di dettaglio.",
  BILL_NOT_READ: "La bolletta non è stata letta: collega la fattura di dettaglio dopo la lettura.",
  BILL_NOT_ACTIVE: "La bolletta è in cancellazione: non si può collegare la fattura di dettaglio.",
  BILL_LIST_UNAVAILABLE: "Elenco bollette non disponibile",
  BILL_LIST_TOO_LARGE: "Elenco bollette temporaneamente non disponibile",
  BILL_OPERATION_INVALID: "Operazione bolletta non valida",
  BILL_APPROVED_DELETE_FORBIDDEN: "Le bollette approvate non possono essere cancellate.",
  BILL_DELETE_UNAVAILABLE: "La cancellazione della bolletta non è disponibile.",
  // Tony (20/11/2026, Fase 2): archivio bollette.
  BILL_ARCHIVE_UNAVAILABLE: "Archivio bollette non disponibile: riprova. Le bollette salvate non sono state modificate.",
  BILL_DELETE_CONFIRMATION_REQUIRED: "Conferma esplicita richiesta: nessuna bolletta è stata eliminata.",
  BILL_DELETE_SELECTION_INVALID: "Selezione non valida: nessuna bolletta è stata eliminata.",
  BILL_DELETE_SELECTION_TOO_LARGE: "Puoi eliminare al massimo 100 bollette per volta: nessuna bolletta è stata eliminata.",
  BILL_DELETE_ALL_DISABLED: "La cancellazione di tutte le bollette è disattivata: selezionale e cancellale una per una.",
  BILL_DELETE_FORBIDDEN: "La bolletta non appartiene al tuo ramo commerciale: non puoi cancellarla.",
  BILL_LINKED_TO_PROPOSALS: "Da questa bolletta è stata creata una proposta: non viene cancellata per non nascondere la proposta.",
  APPROVAL_REQUIRED_FIELDS_MISSING: "Mancano campi obbligatori per l'approvazione",
  APPROVAL_FIELDS_UNCONFIRMED: "Confermare i campi richiesti prima dell'approvazione",
  CORRECTION_INVALID: "Correzione non valida",
  DOCUMENT_VERSION_STALE: "La versione del documento non è più aggiornata",
  DOCUMENT_VERSION_NOT_CURRENT: "La versione selezionata non è corrente",
  DOCUMENT_VERSION_ALREADY_APPROVED: "La versione è già approvata",
  DOCUMENT_NO_CHANGES: "La correzione non contiene modifiche",
  METADATA_INVALID: "Metadati documento non validi",
  PDF_REQUIRED: "Selezionare un file PDF.",
  PDF_MIME_INVALID: "Il file selezionato non è un PDF valido.",
  PDF_SIGNATURE_INVALID: "La firma del PDF non è valida.",
  PDF_TOO_LARGE: "Il PDF supera il limite consentito.",
  PDF_EMPTY: "Il file caricato è vuoto.",
  PDF_FILENAME_INVALID: "Il nome del file non è valido: rinominalo in modo semplice (es. bolletta.pdf).",
  OVERRIDE_AUTHORIZATION_DENIED: "Non hai il permesso di autorizzare CTE: chiedilo al tuo responsabile o all'amministratore.",
  OVERRIDE_NOT_REQUESTABLE: "Questa CTE non si può autorizzare per la bolletta: il motivo dell'esclusione impedisce il calcolo.",
  OVERRIDE_REASON_REQUIRED: "Scrivi il motivo dell'autorizzazione.",
  OVERRIDE_REASON_TOO_LONG: "Il motivo supera i 256 caratteri: accorcialo. Non viene mai tagliato.",
  OVERRIDE_HIERARCHY_DENIED: "Puoi decidere solo sulle richieste delle persone del tuo ramo.",
  OVERRIDE_SCOPE_DENIED: "La bolletta di questa richiesta non è nel tuo ramo commerciale.",
  ORG_CTE_AUTHORIZATION_GRANT_DENIED: "Solo chi può delegare la forzatura CTE può dare il permesso di forzare.",
  ORG_CTE_DELEGATION_GRANT_DENIED: "Solo chi può delegare la forzatura CTE può dare il permesso di delegare.",
  ORG_CTE_DELEGATION_PARENT_MISSING: "Il responsabile di questa persona non può delegare la forzatura CTE: dai prima il permesso al responsabile.",
  ORG_CTE_DELEGATION_REQUIRES_FORCING: "Per poter delegare serve anche il permesso di forzare.",
  OVERRIDE_AUTHORIZATION_REVOKED: "L'autorizzazione a questa CTE è stata revocata: per usarla serve una nuova autorizzazione.",
  ORG_CTE_AUTHORIZATION_PARENT_MISSING: "Il responsabile di questa persona non può autorizzare CTE: dai prima il permesso al responsabile.",
  BILL_EXTRACTION_REQUIRED_FIELD_MISSING: "Mancano dati obbligatori nella bolletta.",
  BILL_EXTRACTION_VALUE_INVALID: "Un dato estratto dalla bolletta non è valido.",
  BILL_CONTRACT_VALIDATION_FAILED: "I dati estratti dalla bolletta non superano la validazione.",
  BILL_METADATA_INVALID: "I metadati della bolletta non sono validi.",
  BILL_MAPPING_FAILED: "I dati della bolletta non sono interpretabili.",
  BILL_RETRY_FAILED: "La rielaborazione della bolletta non è disponibile.",
  BILL_VECTOR_UNKNOWN: "Il vettore della bolletta non è stato riconosciuto.",
  EXTRACTION_REQUIRED_FIELD_MISSING: "La bolletta non contiene tutti i dati obbligatori.",
  EXTRACTION_VALUE_INVALID: "I dati della bolletta non sono validi.",
  INGESTION_FAILED: "Caricamento bolletta non disponibile.",
  BILL_OPERATION_FAILED: "Operazione bolletta non disponibile.",
  BILL_OCR_PROVIDER_NOT_CONFIGURED: "Servizio di lettura non configurato.",
  BILL_OCR_PROVIDER_CONFIGURATION_INVALID: "Servizio di lettura non configurato correttamente.",
  BILL_OCR_PROVIDER_AUTH_FAILED: "Servizio di lettura non disponibile per un problema di configurazione.",
  BILL_OCR_PROVIDER_RATE_LIMITED: "Servizio di lettura temporaneamente limitato. Riprova più tardi.",
  BILL_OCR_REQUEST_INVALID: "Il servizio di lettura ha rifiutato la richiesta.",
  BILL_OCR_BILLING_ERROR: "Il servizio di lettura non è disponibile per un problema di credito o fatturazione.",
  BILL_OCR_NOT_FOUND: "Il servizio di lettura configurato non è disponibile.",
  BILL_OCR_REQUEST_TOO_LARGE: "Il documento supera i limiti del servizio di lettura.",
  BILL_OCR_PROVIDER_UNAVAILABLE: "Il servizio di lettura è temporaneamente non disponibile.",
  BILL_OCR_NETWORK_ERROR: "Non è stato possibile raggiungere il servizio di lettura.",
  BILL_OCR_PROVIDER_TIMEOUT: "La lettura del documento ha impiegato troppo tempo. Riprova.",
  BILL_OCR_OUTPUT_TRUNCATED: "La lettura del documento non è stata completata. Riprova.",
  BILL_OCR_RESPONSE_INVALID: "La risposta del servizio di lettura non è valida.",
  BILL_OCR_PROVIDER_REFUSAL: "Il servizio di lettura ha rifiutato l'estrazione.",
  BILL_OCR_PROVIDER_FAILED: "Servizio di lettura temporaneamente non disponibile.",
  CTE_EXPIRY_DATE_INVALID: "Data di scadenza non valida: deve essere oggi o successiva e non prima dell'inizio di validità.",
  CTE_OCR_PROVIDER_NOT_CONFIGURED: "Provider Anthropic non configurato",
  ANTHROPIC_API_KEY_MISSING: "Configurazione Anthropic incompleta: chiave server mancante",
  ANTHROPIC_MODEL_MISSING: "Configurazione Anthropic incompleta: modello server mancante",
  ANTHROPIC_CTE_MAX_TOKENS_INVALID: "Configurazione server Anthropic non valida",
  ANTHROPIC_CTE_TIMEOUT_INVALID: "Configurazione timeout Anthropic non valida",
  CTE_OCR_PROVIDER_AUTH_FAILED: "Autenticazione del provider Anthropic non riuscita",
  CTE_OCR_PROVIDER_RATE_LIMITED: "Provider Anthropic temporaneamente limitato",
  CTE_OCR_PROVIDER_TIMEOUT: "Il provider Anthropic non ha risposto in tempo",
  CTE_OCR_PROVIDER_FAILED: "Elaborazione Anthropic non disponibile",
  CTE_OCR_RESPONSE_INVALID: "Risposta Anthropic non valida",
  CTE_OCR_TOOL_USE_MISSING: "Estrazione Anthropic mancante",
  CTE_INGESTION_FAILED: "Analisi del documento non riuscita",
  CTE_OCR_OUTPUT_TRUNCATED: "Risposta Anthropic troncata prima dell’estrazione completa",
  CTE_OCR_PROVIDER_REFUSAL: "Il provider Anthropic ha rifiutato l’estrazione",
  CTE_OCR_PROVIDER_RESPONSE_UNKNOWN: "Risposta Anthropic non riconosciuta",
  CTE_OCR_NO_USABLE_EVIDENCE: "Nessuna evidenza estraibile sufficiente",
  CTE_EXTRACTION_SCHEMA_INVALID: "Schema di estrazione non valido",
  CTE_EXTRACTION_CONTRACT_INVALID: "Contratto estratto non valido",
  CTE_VECTOR_FIELD_MIXED: "Campi EE/GAS incompatibili",
  CTE_CORRECTION_VALUE_INVALID: "Valore non valido: controlla il dato inserito (per le date usa gg/mm/aaaa).",
  CTE_CORRECTION_FIELD_UNSUPPORTED: "Questo dato non si può correggere da qui.",
  CTE_ARCHIVE_ALREADY_EXISTS: "Questa CTE è già presente in Archivio approvato.",
  CTE_APPROVED_VALIDITY_OVERLAP: "La stessa offerta è già in Archivio approvato per un periodo che si sovrappone: cancella il doppione oppure blocca o cancella quella già approvata.",
  SOURCE_BILL_VECTOR_UNKNOWN: "Dalla bolletta non si capisce se è luce o gas. Ricarica un PDF più leggibile.",
  SOURCE_BILL_SUPPLIER_MISSING: "Nella bolletta non abbiamo trovato il fornitore attuale. Correggilo nei dati e riprova.",
  SOURCE_BILL_PERIOD_MISSING: "Nella bolletta non abbiamo trovato il periodo fatturato. Ricarica un PDF completo.",
  SOURCE_BILL_CUSTOMER_TYPE_MISSING: "Dalla bolletta non si capisce se il cliente è Consumer o Business. Ricarica il PDF completo, con la pagina delle caratteristiche della fornitura.",
  SOURCE_BILL_POD_MISSING: "Nella bolletta non abbiamo trovato un POD valido (IT…). Ricarica il PDF completo.",
  SOURCE_BILL_PDR_MISSING: "Nella bolletta non abbiamo trovato un PDR valido (14 cifre). Ricarica il PDF completo.",
  SOURCE_BILL_VOLTAGE_MISSING: "Nella bolletta non abbiamo trovato la tensione di alimentazione (BT, MT). Ricarica il PDF completo.",
  SOURCE_BILL_CONSUMPTION_INCONSISTENT: "I consumi F1, F2 e F3 letti non tornano con il consumo totale della bolletta. Ricarica il PDF.",
  SOURCE_BILL_CONTEXT_UNAVAILABLE: "Non riusciamo a usare questa bolletta per il confronto: ricaricala come nuovo PDF.",
  CTE_INGESTION_NOT_FOUND: "Il documento non è più presente (già cancellato o approvato): ricarica l'elenco.",
  CTE_EXPIRED: "La CTE risulta già scaduta: aggiorna la scadenza prima di approvarla.",
  CTE_VERSION_STALE: "La CTE è stata modificata nel frattempo: ricarica la pagina e riprova.",
  CTE_INGESTION_APPROVED_IMMUTABLE: "Questa CTE è già approvata e non può essere modificata.",
  CTE_APPROVAL_BLOCKED: "Approvazione non disponibile: completare i campi obbligatori e la revisione",
  PROPOSAL_RESPONSE_INVALID: "Risposta proposta non valida",
  PROPOSAL_ID_REQUIRED: "La proposta archiviata non è disponibile",
  PROPOSAL_NOT_FOUND: "Proposta non trovata",
  PROPOSAL_RECORD_INVALID: "La proposta archiviata non è coerente",
  CALCULATION_RESPONSE_INVALID: "Risposta calcolo non valida",
  COMPARISON_RESPONSE_INVALID: "Risposta confronto non valida",
  EXPORT_CONTENT_TYPE_INVALID: "Tipo contenuto export non valido",
  EXPORT_FILENAME_INVALID: "Nome file export non valido",
  SOURCE_BILL_VOLTAGE_MISMATCH: "La tensione della bolletta (BT o MT) non coincide con quella usata per il calcolo: controlla la tensione in \"Dati letti\" e riprova, oppure scegli tu la CTE da usare.",
  SOURCE_BILL_CUSTOMER_CATEGORY_MISMATCH: "Il tipo di cliente (Consumer o Business) non coincide con quello letto in bolletta: controllalo in \"Dati letti\" e riprova.",
  SOURCE_BILL_RESIDENCY_MISMATCH: "Residente o non residente non coincide con quanto letto in bolletta: controllalo in \"Dati letti\" e riprova.",
  SOURCE_BILL_VECTOR_MISMATCH: "La bolletta è di un'altra fornitura (luce o gas) rispetto alla CTE scelta.",
  SOURCE_BILL_NOT_APPROVED: "La bolletta non è ancora confermata: torna a \"Dati letti\" e premi \"Cerca le CTE utilizzabili\".",
  SOURCE_BILL_FIELDS_UNVERIFIED: "Proposta definitiva non disponibile: nella bolletta mancano dati indispensabili, non sono validi o non sono stati verificati. Controlla i dati letti e, se serve, rileggi la bolletta.",
  SOURCE_BILL_TOO_OLD: "La bolletta si riferisce a un periodo di fornitura di oltre 5 mesi fa: si possono simulare solo bollette con tutto il periodo di fornitura negli ultimi 5 mesi. Carica una bolletta più recente.",
  PROPOSAL_RECONSTRUCTION_INCOMPLETE: "La proposta non è stata creata: non è stato possibile conservare la fotografia completa dei dati usati (bolletta, CTE o valori ufficiali). Ricalcola l'offerta e riprova.",
  SOURCE_BILL_PERIOD_INVALID: "Il periodo di fornitura della bolletta non è valido (data inesistente o fine prima dell'inizio): correggilo in \"Dati letti\" prima di simulare.",
  SOURCE_BILL_PERIOD_FUTURE: "Il periodo di fornitura della bolletta finisce dopo la data di oggi: controlla le date in \"Dati letti\" prima di simulare.",
  MARKET_OFFICIAL_DATA_READ_ONLY: "PUN e PSV sono dati ufficiali: arrivano in automatico da GME e ARERA e non si modificano a mano.",
  ACCESS_DENIED: "Non hai i permessi per questa operazione.",
  ACCESS_PARENT_REQUIRED: "Scegli sotto a chi lavora la persona.",
  ACCESS_PARENT_NOT_FOUND: "Il responsabile scelto non è nella catena.",
  ACCESS_PARENT_LEVEL_INVALID: "Il responsabile deve avere un ruolo più alto di quello che stai creando.",
  ACCESS_EMAIL_TAKEN: "Esiste già un accesso con questa email.",
  ACCESS_EMAIL_INVALID: "Email non valida.",
  ACCESS_PASSWORD_WEAK: "La password deve avere almeno 10 caratteri, con lettere e numeri.",
  ACCESS_PASSWORD_INCORRECT: "La password attuale non è corretta.",
  ACCESS_PASSWORD_UNCHANGED: "La nuova password deve essere diversa da quella attuale.",
  ACCESS_NAME_INVALID: "Inserisci nome e cognome.",
  ACCESS_COMPANY_NAME_INVALID: "Inserisci la ragione sociale.",
  ACCESS_COMPANY_EXISTS: "Esiste già un'azienda con questo nome.",
  ACCESS_SELF_EDIT_DENIED: "Non puoi modificare o sospendere il tuo stesso accesso.",
  ACCESS_SCOPE_DENIED: "Puoi gestire solo le persone del tuo ramo che stanno sotto di te.",
  ACCESS_LEVEL_NOT_ALLOWED: "Non puoi assegnare questo ruolo: puoi scegliere solo i ruoli sotto il tuo.",
  ACCESS_LEVEL_CHANGE_ADMIN: "Il ruolo di amministratore non si converte: crea un nuovo amministratore o sospendi quello attuale.",
  ACCESS_USER_SUSPENDED: "Riattiva l'accesso prima di cambiarne il ruolo.",
  ACCESS_CHILDREN_LEVEL_CONFLICT: "Sotto questa persona lavorano già persone di ruolo uguale o più alto: spostale prima.",
  ACCESS_USER_NOT_FOUND: "Accesso non trovato.",
  ACCESS_AGENT_LIMIT_REACHED: "Limite di agenti attivi del contratto raggiunto: per aggiungerne o riattivarne uno serve un limite più alto, che solo il proprietario della piattaforma può impostare.",
  ACCESS_SUB_AGENT_LIMIT_REACHED: "Limite di subagenti attivi del contratto raggiunto: per aggiungerne o riattivarne uno serve un limite più alto, che solo il proprietario della piattaforma può impostare.",
  ACCESS_SEAT_BUSY: "Altre richieste sullo stesso limite sono in corso. Riprova tra qualche secondo.",
  ACCESS_CONTRACT_INVALID: "Dati del contratto non validi.",
  ACCESS_CONTRACT_STATUS_INVALID: "Stato del pagamento non valido.",
  ACCESS_CONTRACT_DATE_INVALID: "Una delle date non è valida.",
  ACCESS_CONTRACT_DATES_INCOHERENT: "Scadenza e rinnovo non possono essere precedenti alla decorrenza.",
  ACCESS_CONTRACT_LIMIT_INVALID: "Il numero massimo deve essere un numero intero da 0 in su, oppure vuoto (non definito).",
  ACCESS_CONTRACT_NOTES_INVALID: "Le note amministrative possono avere al massimo 2000 caratteri.",
  ACCESS_CONTRACT_STORAGE_UNAVAILABLE: "Archivio dei contratti non disponibile. Riprova.",
  ACCESS_CONTRACT_ID_INVALID: "Identificativo del contratto non valido: lettere, numeri, spazi e . _ / - (massimo 60 caratteri).",
  ACCESS_CONTRACT_FEE_INVALID: "Canone non valido: indica un importo in euro da 0 in su, con al massimo due decimali, oppure lascia vuoto.",
  ACCESS_CONTRACT_PERIOD_INVALID: "Periodicità non valida: scegli mensile, trimestrale, semestrale o annuale, oppure lascia non disponibile.",
  ACCESS_PAYMENT_INVALID: "Dati del pagamento non validi.",
  ACCESS_PAYMENT_CONTRACT_REQUIRED: "Per registrare un periodo serve prima l'identificativo del contratto: salvalo nella sezione Contratto.",
  ACCESS_PAYMENT_PERIOD_INVALID: "Periodo di competenza non valido: la data finale non può precedere quella iniziale.",
  ACCESS_PAYMENT_PERIOD_EXISTS: "Questo periodo di competenza è già registrato per il contratto. Per cambiarlo usa la rettifica.",
  ACCESS_PAYMENT_PERIOD_FIXED: "Il periodo di competenza non si modifica con una rettifica: annulla il periodo e registrane uno nuovo.",
  ACCESS_PAYMENT_PERIOD_NOT_FOUND: "Periodo di competenza non trovato. Aggiorna la pagina.",
  ACCESS_PAYMENT_PERIOD_ANNULLED: "Il periodo è annullato: non si possono registrare o ripristinare incassi su di esso.",
  ACCESS_PAYMENT_PERIOD_HAS_RECEIPTS: "Il periodo ha incassi attivi: annulla prima gli incassi, poi il periodo.",
  ACCESS_PAYMENT_AMOUNT_INVALID: "Importo non valido: indica un importo in euro maggiore di zero, con al massimo due decimali.",
  ACCESS_PAYMENT_DATE_INVALID: "Una delle date non è valida.",
  ACCESS_PAYMENT_DATE_FUTURE: "La data dell'incasso non può essere futura.",
  ACCESS_PAYMENT_METHOD_INVALID: "Scegli la modalità di pagamento.",
  ACCESS_PAYMENT_REFERENCE_INVALID: "Il riferimento può avere al massimo 120 caratteri.",
  ACCESS_PAYMENT_NOTES_INVALID: "Le note possono avere al massimo 1000 caratteri.",
  ACCESS_PAYMENT_REQUEST_INVALID: "Richiesta non valida. Riapri il modulo e riprova.",
  ACCESS_PAYMENT_REQUEST_REUSED: "Questo modulo è già stato usato per un'altra registrazione. Riapri il modulo.",
  ACCESS_PAYMENT_DUPLICATE: "Esiste già un incasso con stesso importo, data e riferimento per questo periodo. Conferma solo se è davvero un secondo pagamento.",
  ACCESS_PAYMENT_CORRECTION_INVALID: "Scegli se correggere o annullare la registrazione.",
  ACCESS_PAYMENT_REASON_REQUIRED: "Indica il motivo della rettifica (da 3 a 500 caratteri).",
  ACCESS_PAYMENT_ENTRY_NOT_FOUND: "Registrazione non trovata. Aggiorna la pagina.",
  ACCESS_PAYMENT_NO_CHANGE: "La rettifica non cambia nessun valore.",
  ACCESS_PAYMENT_ALREADY_ANNULLED: "La registrazione è già annullata.",
  ACCESS_PAYMENT_BUSY: "Un'altra registrazione per questa azienda è in corso. Riprova tra qualche secondo.",
  ACCESS_COMPANY_NOT_FOUND: "Azienda non trovata.",
  ORG_LIMITS_EXCEED_PARENT: "I limiti commerciali di questa persona superano quelli del nuovo responsabile: adeguali prima da Catena e CTE.",
  ORG_VERSION_CONFLICT: "La catena è stata modificata nel frattempo. Ricarica la pagina.",
  ORG_CHILD_LEVEL_CONFLICT: "Sotto questa persona lavorano già persone di ruolo uguale o più alto: spostale prima.",
  ORG_CHAIN_CYCLE: "Una persona non può lavorare sotto qualcuno della propria squadra.",
  ACCESS_DIRECTORY_UNAVAILABLE: "Servizio accessi non disponibile. Riprova.",
  PERSISTENCE_VERSION_CONFLICT: "Qualcun altro ha modificato questo accesso. Ricarica la pagina.",
  UI_REQUEST_FAILED: "Operazione non disponibile. Codice UI_REQUEST_FAILED",
  UI_REQUEST_TIMEOUT: "Il server non ha risposto entro il tempo massimo. Nessun dato è stato salvato: riprova più tardi.",
  UI_NETWORK_ERROR: "Collegamento interrotto prima della risposta del server (rete assente, pagina sospesa o connessione chiusa). Nessun dato è stato salvato: tieni la pagina aperta e riprova.",
  OFFICIAL_SOURCES_CHECK_FAILED: "Il controllo delle fonti ufficiali non è riuscito per un errore interno. Nessun dato è stato salvato: riprova.",
};

function safeCode(value: unknown, fallback: string): string {
  // Any well-formed server code is shown, so an error is never reduced to a bare HTTP status.
  return typeof value === "string" && SAFE_CODE.test(value) ? value : fallback;
}

function safeCorrelation(value: unknown): string | null {
  return typeof value === "string" && SAFE_CORRELATION.test(value) && !/secret|token|cookie|password|bearer|path|stack|trace/i.test(value) ? value : null;
}

function messageFor(code: string): string {
  if (!messages[code] && code.startsWith("SOURCE_BILL_CONTRACT_")) return `Un dato letto dalla bolletta non è valido (${code.slice("SOURCE_BILL_CONTRACT_".length)}): controllalo in "Dati letti" e riprova.`;
  // Tony (31/10): "deve scrivere in italiano". An unknown code still gets an Italian sentence; the code stays for support.
  return messages[code] ?? `Operazione non riuscita (codice ${code}): riprova, e se si ripete scegli tu la CTE da usare o segnala il codice.`;
}

function errorFrom(value: unknown, fallback: string): UiApiError {
  if (typeof value !== "object" || value === null) return new UiApiError(fallback, messageFor(fallback));
  const item = value as ApiErrorData;
  const code = safeCode(item.code, fallback);
  const detail = typeof item.detail === "string" && item.detail.trim() ? item.detail.trim().slice(0, 240) : null;
  return new UiApiError(code, messageFor(code), safeCorrelation(item.correlationId), detail);
}

export function toUiError(error: unknown, fallback = "UI_REQUEST_FAILED"): UiApiError {
  if (error instanceof UiApiError) return error;
  const code = error instanceof Error ? safeCode(error.message, fallback) : fallback;
  return new UiApiError(code, messageFor(code));
}

export async function requestJson<T>(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { ...init, signal, credentials: "same-origin", headers: { ...(init.body === undefined ? {} : { "content-type": "application/json" }), ...(init.headers ?? {}) } });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const errorBody = typeof body === "object" && body !== null && "error" in body ? (body as { readonly error?: unknown }).error : body;
    throw errorFrom(errorBody, `HTTP_${response.status}`);
  }
  return body as T;
}

/**
 * Tony (13/12/2026, «Controlla fonti ufficiali»): like requestJson, but with a time limit, and a request that gets no HTTP
 * answer is told apart from a server error: UI_REQUEST_TIMEOUT when the limit is reached, UI_NETWORK_ERROR when the browser
 * loses the connection. HTTP errors keep the server's code (or HTTP_<status>). A stop requested by the caller stays an AbortError.
 */
export async function requestJsonWithTimeout<T>(path: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const stop = () => controller.abort();
  if (signal?.aborted) controller.abort(); else signal?.addEventListener("abort", stop, { once: true });
  try {
    return await requestJson<T>(path, init, controller.signal);
  } catch (error) {
    if (error instanceof UiApiError) throw error;
    if (timedOut) throw new UiApiError("UI_REQUEST_TIMEOUT", messageFor("UI_REQUEST_TIMEOUT"));
    if (signal?.aborted) throw error;
    throw new UiApiError("UI_NETWORK_ERROR", messageFor("UI_NETWORK_ERROR"));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

export async function requestForm<T>(path: string, form: FormData, signal?: AbortSignal, headers: HeadersInit = {}): Promise<T> {
  const response = await fetch(path, { method: "POST", body: form, signal, credentials: "same-origin", headers });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const errorBody = typeof body === "object" && body !== null && "error" in body ? (body as { readonly error?: unknown }).error : body;
    throw errorFrom(errorBody, `HTTP_${response.status}`);
  }
  return body as T;
}

/** Tony (31/10): "IL LIMITE DI 10 MB BISOGNA ALZARLO". Files up to 20 MB; above 4 MB the browser sends them straight to storage, because the hosting refuses request bodies over about 4,5 MB. */
export const MAX_UPLOAD_BYTES = 20_000_000;
const DIRECT_UPLOAD_THRESHOLD_BYTES = 4_000_000;

/** Bytes the browser has really sent; `total` is null when the browser does not know it. */
export type UploadProgress = (sent: number, total: number | null) => void;

/** Tony (24/11/2026, "PROGRESSIONE DELLE OPERAZIONI", A): the same request fetch would send, through XMLHttpRequest, which is
 *  the only browser API that reports the bytes sent. Same method, body, headers, cookies (same origin) and stop. */
export function sendWithProgress(method: "POST" | "PUT", url: string, body: XMLHttpRequestBodyInit, headers: Record<string, string>, onProgress: UploadProgress, signal?: AbortSignal): Promise<{ readonly ok: boolean; readonly status: number; readonly body: unknown }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => onProgress(event.loaded, event.lengthComputable ? event.total : null);
    const stop = () => xhr.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const done = () => signal?.removeEventListener("abort", stop);
    xhr.onload = () => {
      done();
      let parsed: unknown = null;
      try { parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { parsed = null; }
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body: parsed });
    };
    xhr.onerror = () => { done(); reject(new TypeError("Failed to fetch")); };
    xhr.onabort = () => { done(); reject(new DOMException("Aborted", "AbortError")); };
    xhr.send(body);
  });
}

function bodyOrError<T>(response: { readonly ok: boolean; readonly status: number; readonly body: unknown }): T {
  if (!response.ok) {
    const body = response.body;
    const errorBody = typeof body === "object" && body !== null && "error" in body ? (body as { readonly error?: unknown }).error : body;
    throw errorFrom(errorBody, `HTTP_${response.status}`);
  }
  return response.body as T;
}

export async function requestUpload<T>(path: string, file: File, headers: Record<string, string> = {}, signal?: AbortSignal, onProgress?: UploadProgress): Promise<T> {
  if (file.size <= DIRECT_UPLOAD_THRESHOLD_BYTES) {
    const form = new FormData(); form.append("file", file);
    if (!onProgress) return requestForm<T>(path, form, signal, headers);
    return bodyOrError<T>(await sendWithProgress("POST", path, form, headers, onProgress, signal));
  }
  const target = await requestJson<{ readonly uploadId: string; readonly signedUrl: string }>("/api/uploads/target", { method: "POST", body: "{}", signal });
  const putHeaders = { "content-type": file.type || "application/octet-stream", "x-upsert": "true" };
  const sent = onProgress
    ? await sendWithProgress("PUT", target.signedUrl, file, putHeaders, onProgress, signal).catch(() => null)
    : await fetch(target.signedUrl, { method: "PUT", body: file, signal, headers: putHeaders }).catch(() => null);
  if (signal?.aborted) throw new UiApiError("BILL_ANALYSIS_CANCELLED", "Analisi interrotta: la bolletta non è stata salvata.");
  if (!sent?.ok) throw new UiApiError("UPLOAD_TRANSFER_FAILED", "Invio del file non riuscito: riprova");
  return requestJson<T>(path, { method: "POST", body: JSON.stringify({ uploadId: target.uploadId, fileName: file.name, contentType: file.type }), headers, signal });
}

function safeFilename(value: string | null, extension: string): string {
  if (value === null || /[\\/\r\n]/.test(value) || !value.toLowerCase().endsWith(extension)) throw new UiApiError("EXPORT_FILENAME_INVALID", "Nome file export non valido");
  return value;
}

export async function downloadExport(path: string, payload: unknown, format: "JSON" | "CSV" | "HTML" | "PDF"): Promise<void> {
  const response = await fetch(path, { method: "POST", body: JSON.stringify(payload), credentials: "same-origin", headers: { "content-type": "application/json" } });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const errorBody = typeof body === "object" && body !== null && "error" in body ? (body as { readonly error?: unknown }).error : body;
    throw errorFrom(errorBody, `HTTP_${response.status}`);
  }
  const expected = format === "JSON" ? "application/json" : format === "CSV" ? "text/csv" : format === "HTML" ? "text/html" : "application/pdf";
  if (!(response.headers.get("content-type") ?? "").toLowerCase().startsWith(expected)) throw new UiApiError("EXPORT_CONTENT_TYPE_INVALID", "Tipo contenuto export non valido");
  const extension = format === "JSON" ? ".json" : format === "CSV" ? ".csv" : format === "HTML" ? ".html" : ".pdf";
  const contentDisposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(contentDisposition);
  const filename = safeFilename(match?.[1] ?? null, extension);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * Tony (1/11): "una per inviarla al cliente dalla email dell'agente o altra posizione". The proposal PDF goes through the
 * device's share sheet (mail, WhatsApp, ...) where the browser can share files; elsewhere it is downloaded and the agent's own
 * mail program opens with subject and text ready, to attach it. Nothing is sent by the app itself.
 */
/** "proposta-BE FAMILY FAST 26" → "proposta-BE-FAMILY-FAST-26.pdf": letters, digits and dashes only, always ending in .pdf
 *  (Tony 1/11: "Invia al cliente" failed with EXPORT_FILENAME_INVALID because the name had no extension). */
export function proposalFileName(offer: string): string {
  const base = `proposta-${offer}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "proposta";
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

/**
 * Tony (1/11, "aggiungi tasto per whatsapp"): channel WHATSAPP opens WhatsApp. On a phone the share sheet carries the PDF
 * itself; where a browser cannot share files, the PDF is downloaded and WhatsApp opens with the text ready, to attach it.
 */
export async function shareProposalPdf(path: string, payload: unknown, message: { readonly subject: string; readonly body: string; readonly fileName: string }, channel: "MAIL" | "WHATSAPP" = "MAIL", whatsappWindow: Window | null = null): Promise<"SHARED" | "MAIL" | "WHATSAPP"> {
  const response = await fetch(path, { method: "POST", body: JSON.stringify(payload), credentials: "same-origin", headers: { "content-type": "application/json" } });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const errorBody = typeof body === "object" && body !== null && "error" in body ? (body as { readonly error?: unknown }).error : body;
    throw errorFrom(errorBody, `HTTP_${response.status}`);
  }
  if (!(response.headers.get("content-type") ?? "").toLowerCase().startsWith("application/pdf")) throw new UiApiError("EXPORT_CONTENT_TYPE_INVALID", "Tipo contenuto export non valido");
  const blob = await response.blob();
  const fileName = safeFilename(proposalFileName(message.fileName.replace(/\.pdf$/i, "").replace(/^proposta-/, "")), ".pdf");
  const file = new File([blob], fileName, { type: "application/pdf" });
  const share = typeof navigator !== "undefined" ? navigator as Navigator & { canShare?: (data: ShareData) => boolean } : null;
  // Tony (2/11, "e whatsapp non si attiva"): on a computer the system share sheet has no WhatsApp, so WhatsApp skips it there.
  const phone = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  if ((channel === "MAIL" || phone) && share?.canShare?.({ files: [file] }) && typeof share.share === "function") {
    try { await share.share({ files: [file], title: message.subject, text: message.body }); whatsappWindow?.close(); return "SHARED"; } catch (cause) { if (cause instanceof DOMException && cause.name === "AbortError") return "SHARED"; }
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = fileName; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (channel === "WHATSAPP") {
    const link = `https://wa.me/?text=${encodeURIComponent(`${message.subject}\n\n${message.body}`)}`;
    // The window was opened on the click (browsers block a popup opened after the download); a blocked one falls back here.
    const opened = whatsappWindow && !whatsappWindow.closed ? whatsappWindow : window.open(link, "_blank");
    if (opened) { opened.opener = null; opened.location.href = link; } else window.location.href = link;
    return "WHATSAPP";
  }
  window.location.href = `mailto:?subject=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.body)}`;
  return "MAIL";
}
