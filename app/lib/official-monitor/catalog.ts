/**
 * Control Room produttore (Tony, 17/11/2026, "Control Room produttore e alert archivi"): i documenti ufficiali che la
 * piattaforma deve avere per tutte le aziende, quando controllarli, dove si trovano e come si caricano a mano quando
 * l'acquisizione automatica non riesce. Un'acquisizione automatica è dichiarata solo dove esiste già un lettore di una fonte
 * ufficiale con formato verificato (refresh notturni GME, ARERA, Terna); altrove l'alert chiede il caricamento o la verifica.
 */
export type OfficialSource = "GME" | "ARERA" | "TERNA" | "ADM";
export type OfficialDocumentCode = "GME_PUN_MONTH" | "GME_PUN_BANDS_DOCUMENT" | "ARERA_REGULATED_REFRESH" | "ARERA_QUARTERLY_TABLES" | "ARERA_TIME_TABLES" | "ARERA_TIT_TABLE5_REACTIVE" | "TERNA_DISPATCHING_CAPACITY" | "TERNA_CAPACITY_PDF" | "TERNA_TIDE_PDF" | "ADM_EXCISE_RATES";
export type Acquisition = "AUTOMATIC" | "MANUAL_UPLOAD" | "MANUAL_VERIFICATION";

export interface CatalogEntry {
  readonly code: OfficialDocumentCode;
  readonly source: OfficialSource;
  readonly document: string;
  readonly periodKind: "MONTH" | "YEAR" | "QUARTER" | "CHECK_DATE";
  /** Official page or file; `linkByPeriod` holds the exact file where it is known for that period. */
  readonly officialLink: string;
  readonly linkByPeriod?: Readonly<Record<string, string>>;
  readonly acquisition: Acquisition;
  /** Steps to get the official file, written for the producer. */
  readonly instructions: readonly string[];
  /** Exact path in the app where the file is uploaded (or the check confirmed). */
  readonly uploadPath: string;
}

/** Visible only to the ADMIN of tenant_piattaforma (checked on the server). */
export const CONTROL_ROOM_PATH = "Menu Stato sistema → Control Room Produttore → Archivi ufficiali";

export const OFFICIAL_CATALOG: readonly CatalogEntry[] = [
  {
    code: "GME_PUN_MONTH", source: "GME", periodKind: "MONTH", acquisition: "AUTOMATIC",
    // Tony (15/12/2026, punto 3): PUN Index GME mensile, prezzi medi F1/F2/F3 e parametro 300/05 sono tre serie distinte, ognuna
    // dal proprio documento; nessuna si ricava da un'altra. Il parametro 300/05 non entra mai nell'archivio PUN.
    document: "PUN Index GME del mese (€/MWh, Newsletter GME, Tabella 1) e prezzi medi per fasce F1, F2, F3 (€/MWh, PDF \"Prezzo medio per fasce\"): due documenti distinti",
    officialLink: "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce",
    instructions: [
      "Apri la pagina GME \"Prezzo medio per fasce\": il PDF del mese riporta solo F1, F2, F3. Il valore mensile del PUN Index GME si legge dalla Newsletter GME (Tabella 1), non dalle fasce.",
      "Verifica che il mese sia pubblicato in entrambi i documenti. Il \"Prezzo medio delibera 300/05\" è un parametro diverso e non sostituisce il PUN.",
      "Se è pubblicato, avvia l'aggiornamento da Stato sistema → Aggiorna dati ufficiali: il valore si legge solo dal GME, non si inserisce a mano.",
    ],
    uploadPath: "Menu Stato sistema → Aggiorna dati ufficiali → fonte PUN (nessun caricamento manuale: il PUN si legge solo dal GME)",
  },
  {
    // Tony (20/11/2026, "PUN maggio 2026 — approvazione delle sole fasce"): the GME PDF of one month is conserved with its SHA-256
    // and published, with the producer's explicit confirmation, as a new PUN version with F1, F2, F3 only (no monthly value).
    code: "GME_PUN_BANDS_DOCUMENT", source: "GME", periodKind: "MONTH", acquisition: "MANUAL_UPLOAD",
    document: "Prezzo medio per fasce GME del mese, PDF originale: solo F1, F2, F3 (€/MWh), senza valore mensile",
    officialLink: "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce",
    linkByPeriod: { "2026-05": "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/20260601PrezzomedioperfasceMaggio2026.pdf" },
    instructions: [
      "Apri la pagina GME \"Prezzo medio per fasce\" e scarica il PDF del mese (per maggio 2026: \"Prezzo medio per fasce - Maggio 2026\", pubblicato il 01/06/2026), senza aprirlo né salvarlo di nuovo.",
      "Trascinalo in Archivi ufficiali (\"Carica un nuovo documento\"): l'app riconosce documento e mese dal contenuto, legge F1, F2, F3 con le ore, controlla unità, mese e finestra operativa, conserva il file e la sua impronta SHA-256.",
      "Controlla il riepilogo e premi \"Pubblica per tutte le aziende\": si crea una nuova versione del PUN del mese con le sole fasce; il valore mensile non viene registrato.",
    ],
    uploadPath: `${CONTROL_ROOM_PATH} → \"Carica un nuovo documento\" → \"Completa aggiornamento\"`,
  },
  {
    code: "ARERA_REGULATED_REFRESH", source: "ARERA", periodKind: "CHECK_DATE", acquisition: "AUTOMATIC",
    document: "Tariffe di rete e oneri di sistema ARERA del periodo (TIT, TIME, ASOS, ARIM, UC), capacità TIV",
    officialLink: "https://www.arera.it/area-operatori/prezzi-e-tariffe/oneri-generali-di-sistema-e-ulteriori-componenti",
    instructions: [
      "Apri la pagina ARERA indicata e individua la delibera di aggiornamento del periodo.",
      "Confronta il motivo dell'errore con il documento: se ARERA ha cambiato formato, il lettore va aggiornato prima di caricare dati.",
      "Rilancia l'aggiornamento da Stato sistema → Aggiorna dati ufficiali → fonte ARERA.",
    ],
    uploadPath: "Menu Stato sistema → Aggiorna dati ufficiali → fonte ARERA",
  },
  {
    code: "ARERA_QUARTERLY_TABLES", source: "ARERA", periodKind: "QUARTER", acquisition: "MANUAL_UPLOAD",
    document: "Tabelle degli oneri ARERA del trimestre (Excel originale)",
    officialLink: "https://www.arera.it/area-operatori/prezzi-e-tariffe/oneri-generali-di-sistema-e-ulteriori-componenti",
    instructions: ["Scarica le tabelle Excel della delibera trimestrale ARERA e copia il collegamento esatto al file ufficiale.", "Carica il file in Control Room, controlla i valori estratti e approva l'aggiornamento."],
    uploadPath: `${CONTROL_ROOM_PATH} → Carica un nuovo documento → Tabelle ARERA del trimestre`,
  },
  {
    code: "ARERA_TIME_TABLES", source: "ARERA", periodKind: "YEAR", acquisition: "MANUAL_UPLOAD",
    document: "Tabelle TIME (misura MIS1 INS-RAV + MIS1 RES, BT altri usi)",
    // Verificato il 15/12/2026: la pagina "Tariffa per il servizio di misura" non pubblica l'Excel TIME 2024-2027; il file di
    // ogni anno è sulla pagina "Tariffe trasmissione, distribuzione e misura - clienti domestici" (2026: 575/2025/R/eel).
    officialLink: "https://www.arera.it/area-operatori/prezzi-e-tariffe/tariffe-trasmissione-distribuzione-e-misura-clienti-domestici",
    linkByPeriod: { "2026": "https://www.arera.it/fileadmin/allegati/docs/25/575-2025-R-eel-TABELLE_TIME.xlsx" },
    instructions: [
      "Apri la pagina ARERA \"Tariffe trasmissione, distribuzione e misura - clienti domestici\" e individua la riga dell'anno.",
      "Scarica il file Excel delle tabelle TIME della delibera di quell'anno (per il 2026: 575-2025-R-eel-TABELLE_TIME.xlsx), senza modificarlo.",
    ],
    uploadPath: "Menu Stato sistema → Azione richiesta: tabelle ARERA → Carica tabella",
  },
  {
    code: "ARERA_TIT_TABLE5_REACTIVE", source: "ARERA", periodKind: "YEAR", acquisition: "MANUAL_UPLOAD",
    document: "TIT 2024-2027, Tabella 5 \"Corrispettivi per energia reattiva\" (c€/kvarh, BT e MT)",
    officialLink: "https://www.arera.it/atti-e-provvedimenti",
    linkByPeriod: { "2026": "https://www.arera.it/fileadmin/allegati/docs/25/575-2025-R-eel-TABELLE_TIT.xlsx" },
    instructions: [
      "Apri la pagina ARERA della delibera di aggiornamento tariffario dell'anno (per il 2026: https://www.arera.it/atti-e-provvedimenti/dettaglio/25/575-25).",
      "Scarica l'allegato \"Tabelle TIT\" in formato Excel (per il 2026: 575-2025-R-eel-TABELLE_TIT.xlsx), senza aprirlo né salvarlo di nuovo.",
      "Trascinalo in Archivi ufficiali (\"Carica un nuovo documento\") o premi \"Carica il file\" sull'aggiornamento da completare: l'app riconosce documento e anno dal contenuto, cerca la Tabella 5 per testo, controlla unità, anno, tensioni e fasce, conserva il file e la sua impronta SHA-256.",
      "Controlla il riepilogo (fonte, periodo, provenienza, controlli) e premi \"Pubblica per tutte le aziende\", con la conferma esplicita se l'autenticità non è verificata: solo allora la tariffa è disponibile a tutte le aziende.",
    ],
    uploadPath: `${CONTROL_ROOM_PATH} → archivio ARERA, aggiornamento da completare → \"Carica il file\" (oppure trascina il file in \"Carica un nuovo documento\") → \"Completa aggiornamento\"`,
  },
  {
    code: "TERNA_DISPATCHING_CAPACITY", source: "TERNA", periodKind: "CHECK_DATE", acquisition: "AUTOMATIC",
    document: "Corrispettivi di dispacciamento Terna (TIDE) e capacità",
    officialLink: "https://dati.terna.it/corrispettivi",
    instructions: [
      "Apri la pagina Terna \"Corrispettivi\" e verifica la pubblicazione del periodo.",
      "Rilancia l'aggiornamento da Stato sistema → Aggiorna dati ufficiali → fonti Terna e dispacciamento.",
    ],
    uploadPath: "Menu Stato sistema → Aggiorna dati ufficiali → fonti terna, capacity, dispatching",
  },
  {
    code: "TERNA_CAPACITY_PDF", source: "TERNA", periodKind: "QUARTER", acquisition: "MANUAL_UPLOAD",
    document: "Mercato della capacità Terna del trimestre (PDF originale)",
    officialLink: "https://dati.terna.it/corrispettivi",
    instructions: ["Scarica il PDF del trimestre dalla pagina Corrispettivi Terna e copia il collegamento esatto al file.", "Carica il file in Control Room, controlla i valori estratti e approva l'aggiornamento."],
    uploadPath: `${CONTROL_ROOM_PATH} → Carica un nuovo documento → Capacità Terna del trimestre`,
  },
  {
    code: "TERNA_TIDE_PDF", source: "TERNA", periodKind: "QUARTER", acquisition: "MANUAL_UPLOAD",
    document: "Dispacciamento TIDE Terna del trimestre (PDF originale)",
    officialLink: "https://dati.terna.it/corrispettivi",
    instructions: ["Scarica il PDF del trimestre dalla pagina Corrispettivi Terna e copia il collegamento esatto al file.", "Carica il file in Control Room, controlla il valore estratto e approva l'aggiornamento."],
    uploadPath: `${CONTROL_ROOM_PATH} → Carica un nuovo documento → TIDE Terna del trimestre`,
  },
  {
    code: "ADM_EXCISE_RATES", source: "ADM", periodKind: "YEAR", acquisition: "MANUAL_VERIFICATION",
    document: "Aliquote di accisa sull'energia elettrica (D.Lgs. 504/1995, Allegato I): tabella ADM \"Aliquote di imposta vigenti nel settore delle accise\", sezione \"Accise sull'energia elettrica\"",
    // Tony (15/12/2026): fonte = PDF ADM "Aliquote nazionali", ultima versione verificata aggiornata al 07/06/2026 (sezione
    // energia elettrica identica a quella del calcolo). Del PDF si usano solo le sezioni energia elettrica e, col motore gas,
    // gas naturale. ADM aggiorna la tabella spesso per i carburanti: una nuova versione conta solo se cambia queste sezioni.
    officialLink: "https://www.adm.gov.it/portale/-/aliquote-accisa-nazionali",
    instructions: [
      "Apri la pagina ADM \"Aliquote accisa nazionali\" e scarica il PDF \"Aliquote nazionali aggiornamento al …\" più recente.",
      "Leggi solo la sezione \"Accise sull'energia elettrica\": abitazioni 0,0227 €/kWh; altri usi 0,0125 €/kWh sui primi 200.000 kWh del mese, 0,0075 €/kWh fino a 1.200.000 kWh, oltre 4.820,00 € mensili. Le variazioni sono evidenziate in giallo.",
      "Se la sezione è invariata conferma la verifica nella Control Room; se è cambiata, l'aggiornamento del calcolo va richiesto. Le variazioni sui carburanti non contano.",
    ],
    uploadPath: `${CONTROL_ROOM_PATH} → archivio ADM → alert \"Accise\" → Conferma verifica`,
  },
];

export const catalogEntry = (code: OfficialDocumentCode): CatalogEntry => {
  const entry = OFFICIAL_CATALOG.find((item) => item.code === code);
  if (!entry) throw new Error(`OFFICIAL_DOCUMENT_UNKNOWN:${code}`);
  return entry;
};

export const officialLinkFor = (entry: CatalogEntry, period: string): string => entry.linkByPeriod?.[period] ?? entry.officialLink;

export interface DueCheck { readonly code: OfficialDocumentCode; readonly period: string; readonly why: string }

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Checks due on a day (Europe/Rome calendar day of `now`):
 * - GME from the 5th to the 14th: the previous month's PUN, every day until it is in the archive;
 * - ARERA and Terna on the 8th of each month; other manual checks on the 1st and the 16th;
 * - deadlines: from 15 December the yearly ARERA tables of the next year (they apply from 1 January).
 */
export function dueChecks(now: string): readonly DueCheck[] {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) throw new Error("OFFICIAL_MONITOR_DATE_INVALID");
  // Calendar day in Italy (CET/CEST): the cron runs early in the morning UTC.
  const local = new Date(date.toLocaleString("en-US", { timeZone: "Europe/Rome" }));
  const year = local.getFullYear(); const month = local.getMonth() + 1; const day = local.getDate();
  const out: DueCheck[] = [];
  if (day >= 5 && day <= 14) {
    const previous = month === 1 ? `${year - 1}-12` : `${year}-${pad(month - 1)}`;
    out.push({ code: "GME_PUN_MONTH", period: previous, why: `controllo giornaliero dal 5 al 14: PUN di ${previous}` });
  }
  if (day === 8) {
    const today = `${year}-${pad(month)}-${pad(day)}`;
    out.push({ code: "ARERA_REGULATED_REFRESH", period: today, why: "controllo mensile programmato dell'8" });
    out.push({ code: "TERNA_DISPATCHING_CAPACITY", period: today, why: "controllo mensile programmato dell'8" });
  }
  if (day === 1 || day === 16) {
    out.push({ code: "ARERA_TIME_TABLES", period: String(year), why: `controllo programmato del ${day}` });
    out.push({ code: "ARERA_TIT_TABLE5_REACTIVE", period: String(year), why: `controllo programmato del ${day}` });
    out.push({ code: "ADM_EXCISE_RATES", period: String(year), why: `controllo programmato del ${day}` });
  }
  if (month === 12 && day >= 15) {
    for (const code of ["ARERA_TIME_TABLES", "ARERA_TIT_TABLE5_REACTIVE"] as const) out.push({ code, period: String(year + 1), why: `scadenza: tabelle ${year + 1} in vigore dal 1° gennaio` });
  }
  return out;
}
