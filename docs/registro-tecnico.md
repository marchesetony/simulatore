# Registro tecnico del Simulatore EE

Versione registro: **60** · aggiornato il 23/12/2026 (storico approvazioni CTE e audit degli accessi negati, commit unico in Preview autorizzato da Tony alle 14:26Z, §7.55; approvazione con riserva delle anomalie CTE, commit unico in Preview autorizzato da Tony alle 11:57Z; PUN Index GME dalla Newsletter, conferma ARERA 343/2026; collaudo economico con quattro agenti; commit unico in Preview su feature/access-management-v1)

Questo è l'unico registro tecnico del progetto. Ogni modifica approvata aggiorna questo file nello stesso commit del codice.

## 0. Come si usa
- **Fonte autorevole.** In caso di contrasto vale questo registro. Fanno eccezione le regole di calcolo e di lettura, che restano nei documenti citati al §4.
- **Documenti superati.** I documenti `FOUNDATION_V1_*.md` e `OWNER_DECISIONS_FOUNDATION_V1.md` (luglio 2026) e `GRAPHICAL_VALIDATION_PACKAGE_AUTHORIZATION.md` sono **storici**. Descrivono il piano iniziale e non lo stato attuale. Non vanno aggiornati né cancellati, ma non orientano il lavoro. `README.md` è il modello standard di Next.js.
- **Regola di aggiornamento.** Ogni voce porta la data e l'origine (decisione di Tony, verifica sul codice, test). Un dato non verificato è scritto come tale.

**Regola permanente (decisione di Tony del 24/11/2026)**
- Prima di ogni attività si consulta questo registro.
- Non si ripetono le analisi ancora valide.
- Il registro si aggiorna con:
  - risultati verificati;
  - anomalie;
  - decisioni;
  - test;
  - commit.
- Ogni attività ha uno stato tra questi: **DA FARE**, **IN LAVORAZIONE**, **BLOCCATA**, **DA COLLAUDARE**, **COMPLETATA**.
- Una modifica non è conclusa solo perché i test automatici passano. Quando serve, deve superare anche il collaudo funzionale in Preview, eseguito da Tony.

## 1. Stato attuale (24/11/2026)
- **Ambienti.**
  - Production: commit `4949ba5` (branch `main`). È ferma, e qualsiasi rilascio richiede l'autorizzazione di Tony.
  - Preview: commit `e3201ff` (branch `feature/access-management-v1`, PR #23), 355 commit oltre Production. URL fisso del branch: https://simulatore-git-feature-access-management-v1-ai-manager.vercel.app
- **Funzioni presenti in Preview.**
  - accessi e permessi gerarchici, con ruoli e rami commerciali;
  - analisi della bolletta con fasi reali e interruzione;
  - revisione e approvazione dei dati letti;
  - ricerca delle CTE utilizzabili, confronto economico, scontrino e proposta PDF;
  - simulazione tecnica;
  - archivio bollette mensile;
  - anagrafica clienti e POD/PDR;
  - Control Room del produttore per i dati ufficiali GME/ARERA/Terna;
  - avanzamento visibile delle operazioni.
- **Fase.** Il simulatore è in fase di test e i dati di test sono cancellabili (decisione di Tony del 10/11).
- **Codice locale non pubblicato.** Restano 26 file esclusi, fuori da tutti i commit: il motore V3 completo e il «Passo 1» (formula prezzo CTE). Sono protetti da SHA in `/mnt/project-files/audit/archivi-ufficiali/preview-commit/sha256-esclusi.txt` e non vanno toccati senza autorizzazione.

## 2. Architettura verificata (sul codice di `e3201ff`)
| Livello | Dove | Note |
|---|---|---|
| Interfaccia | `app/components/*` (QuickQuoteFlow, BillAnalysisControl, Control Room…) | Next.js 16.2.4, React 19.2.4. La sequenza di una simulazione è oggi guidata dal client (`QuickQuoteFlow`). |
| API | `app/api/*` (bills, simulation, comparison, proposal, cte, eligibility, market, access, cron…) | Autorizzazione con `requestPrincipal` (ruolo e tenant) su ogni rotta. |
| Lettura bollette (AI) | `app/lib/reading/bill-reader*.ts` | Un solo lettore Claude con tool `leggi_bolletta`, temperatura 0 dove accettata, controlli deterministici in `bill-reader-checks.ts`, una sola rilettura se i controlli falliscono. Fasi in `bill-analysis.ts`. |
| Acquisizione | `app/lib/foundation/real-bill.ts`, `app/lib/ingestion/*` | Salvataggio, versioni, correzioni, approvazione e provenienza di ogni campo. |
| Lettura CTE (AI) | `app/lib/cte/anthropic.ts`, `cte/reading-review.ts` | Lettura e verifica dei valori non letti. Approvazione CTE separata. |
| Ammissibilità | `app/lib/eligibility/*` | Deterministica. Le forzature passano solo dai permessi «Può forzare» e «Può delegare». |
| Dati ufficiali | `app/lib/market/*` (PUN GME), `app/lib/foundation/regulatory-*`, `arera-*`, `terna-*`, `app/lib/official-monitor/*` | Archivi versionati con fonte e SHA. Il servizio di acquisizione automatica vive nel branch `servizio/dati-ufficiali` (progetto Vercel separato). |
| Calcolo (deterministico) | `app/lib/calculation/engine.ts` e moduli collegati, `app/lib/quote/*`, `app/lib/comparison/*` | Motore in uso. `app/lib/engine-v3/*` è committato solo in parte, non è collegato al flusso e ha il resto tra i file esclusi. |
| Persistenza | Supabase `mqjgxtpqrsqzqbwastts`, tabella unica `runtime_records` (collection, record_id, tenant_id, payload) | Multi-azienda per `tenant_id`. Nessuna migrazione senza autorizzazione; le migrazioni le esegue Tony. |
| Attività pianificate | `vercel.json`: regulatory-refresh, market-refresh, bill-retention, cte-expiry, official-monitor | Vercel le esegue solo in Production, quindi in Preview non sono mai partite. |

## 3. Problemi e analisi già identificati (aperti)
| # | Problema | Fonte verificata | Stato |
|---|---|---|---|
| P1 | La bolletta Elios (`747c064a-2982-4b27-8e2c-b93fa1f09809`) è letta con `supplyUseCategory` = «domestico non residente» ma con `domesticResidenceStatus` = `NOT_FOUND`. | DB `runtime_records`, letto il 24/11/2026 | Causa trovata il 25/11: la residenza era cercata solo nel fatto `DOMESTIC_RESIDENCE_STATUS_RAW`, che il lettore non produce; la frase stampata «Domestico non residente» arriva come tipologia d'uso. Corretto in locale (attività 01, `ingestion/bill-supply-profile.ts`): vale per le nuove letture; le bollette già salvate restano come sono finché non vengono rilette. |
| P2 | Il dato `readingReread` (seconda lettura) è salvato (`reading/bill-reader-map.ts`), ma `foundation/bill-reading-view.ts` non lo invia allo schermo. | codice `e3201ff` | Corretto in locale (attività 01): esposto come `fieldTrace.reread` nel documento della bolletta e mostrato nella tabella di provenienza. |
| P3 | 57 test falliscono già sulla baseline: ambiente non configurato, file locali `var/` o fixture mancanti. | suite del 24/11/2026, Appendice A | Non corretti. |
| P4 | `eligibility-override-security.smoke.mjs` fallisce già sulla baseline perché manca la fixture `tests/fixtures/cte-product-qa.ts`. Tony lo considera un'anomalia separata. | `/mnt/project-files/audit/archivi-ufficiali/fase1-forzature-cte/esito.md` | Le sue verifiche sono coperte da un test più recente. |
| P5 | I job dei dati ufficiali dipendono da 127 file, 70 dei quali assenti in Production: il rilascio isolato in Production non è possibile. | `/mnt/project-files/audit/archivi-ufficiali/automazione/rilascio-production-blocco.md` | In attesa di una decisione di Tony. |
| P6 | Mancano ASOS gennaio–giugno 2026. Il dispacciamento ARERA si ferma a ottobre. L'ultimo refresh ARERA è del 6/11. | `/mnt/project-files/audit/archivi-ufficiali/copertura-reale/esito.md`, `/mnt/project-files/audit/archivi-ufficiali/recupero-fonti/esito.md` | Dati realmente mancanti. |
| P7b | Verifica GME del 25/11/2026 (run `svcrun_gme_a24ba194…`, 05:20Z): esito OK in **modalità prova** (DRY_RUN). Maggio 2026: mensile 119,35 (newsletter 204), F1 107,17, F2 131,44, F3 120,81, PUNop 122,83, stato REPLACEMENT_READY. | DB `runtime_records`, collection `official-service-runs`, letto il 25/11/2026 | Registrata come verifica. Tony (26/11): il PUN archiviato non si modifica, nessuna sostituzione dei mesi maggio–ottobre, nessun aggiornamento ufficiale senza un'autorizzazione separata. |
| P7 | La sostituzione versionata dei PUN mensili derivati è pronta ma spenta: il flag `OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY` vive nel branch `servizio/dati-ufficiali` e non è attivo. | `services/dati-ufficiali/src/handler.ts` su `origin/servizio/dati-ufficiali` | In attesa di Tony. |
| P12 | **Potenzialmente critico per l'attendibilità economica.** Percorso verificato il 26/11/2026:
1. una quantità in kW di una riga fatturata a kW (dettaglio o scontrino, unità kW e non kWh) è letta in modo ambiguo, per esempio «1l,4» al posto di «13,4»;
2. `ingestion/supply-profile-completion.ts` ne estrae il primo numero con un'espressione larga (`/\d+(?:[.,]\d+)?/`) e la registra come potenza massima prelevata del mese («1 kW»), con base `MONTHLY_MAX_DRAWN`;
3. il motore la usa come base della quota potenza (`calculation/trusted-ee-supply-context.ts`, `regulatoryPowerBasis`; lettura del codice);
4. il controllo quantità × prezzo salta le righe in €/kW/mese, quindi nulla la segnalava.

La potenza scritta nei dati di fornitura (es. «3l5 kW») è invece già rifiutata dal motore, perché le sue espressioni accettano solo «numero kW». | codice `d725aa8`, prova con bolletta sintetica del 26/11/2026 | **MITIGATO, NON RISOLTO** (commit `6c7c94e`, 26/11, autorizzato da Tony). Rischio di proposta definitiva chiuso in validazione. `reading/bill-field-trace.ts` controlla le stesse righe lette dal completamento: una quantità non numerica blocca la proposta (`POWER_QUANTITY_AMBIGUOUS`, BLOCCANTE) e il testo originale è conservato. **Il motore e il completamento non sono corretti:** la simulazione può ancora mostrare importi calcolati su quel valore, segnalati come basati su dati incerti. La correzione alla radice resta nell'attività 06 e richiede autorizzazione. |
| P8 | La prova di ripristino completo del backup su un database isolato non è completata. È stata eseguita una prova con PostgreSQL 16.15, non con la 17.6. | `/mnt/project-files/audit/archivi-ufficiali/automazione/passo2/fase-a/post-verifica/post-verifica-fase-a-2026-11-21.md`, `.../backup/versione-1/backup-preventivo.md` | Limite registrato. |
| P9 | Le regole di calcolo e di lettura stanno in `/mnt/project-files/regole/`, fuori da git: non sono versionate. | verificato il 24/11/2026 | Da decidere. |
| P10 | La sequenza della simulazione (analisi → revisione → approvazione → CTE → confronto → proposta) è guidata dal client `QuickQuoteFlow.tsx`. Non esiste un esito di controllo qualità salvato con la simulazione. | codice `e3201ff` | Attività 02 e 07. |
| P11 | La barra di invio per i file oltre 4 MB (PUT con URL firmato) non è verificata nell'app. | rapporto `/mnt/project-files/audit/grafica/avanzamento/rapporto-progressione-operazioni.md` | Attività 04, collaudo. |

Diagnosi dettagliate: `/mnt/project-files/audit/` (un file per caso, con esito e diff).

## 4. Decisioni approvate da Tony (sintesi; il testo completo è nelle fonti)
Fonti complete:
- `/mnt/project-files/regole/regole-calcolo.md`
- `/mnt/project-files/regole/regole-lettura.md`
- `/mnt/project-files/regole/atlante-voci-bolletta.md`

L'Atlante del 2–3/11 prevale.

**Calcolo e dati ufficiali**
- **Rete e oneri (5/11):** si calcolano sempre dalle tariffe ARERA del periodo, mai copiati dalla bolletta.
- **PUN (6/11, 20–24/11):**
  - è un dato mensile, monorario o per fasce;
  - viene solo dai PDF ufficiali GME, conservati con SHA;
  - il mensile non si ricava mai da fasce, quartorari o formule;
  - il PUN stampato in fattura serve solo per confronto.
- **Agosto 2026:** vale 180,00, dal Grafico 1 della newsletter n. 207, previa validazione.
- **Perdite (15/11):** coefficiente TIS per periodo e tensione (BT 2026 = 10%). Nessun prezzo forzato per far quadrare il conto. Accise calcolate in autonomia.
- **IVA (18/11):** nella ricostruzione si usa l'aliquota esposta in bolletta. Nella simulazione si parte dalla stessa configurazione della bolletta. Mai 22% automatico, mai agevolazioni non documentate.
- **Consumo annuo (12/11):** si usa nell'ordine il valore dichiarato, poi lo storico, poi il periodo annualizzato. La stima è sempre etichettata come tale. Senza dati sufficienti non c'è stima.

**Simulazioni e archivi**
- **Finestre (17/11):**
  - l'archivio operativo PUN/PSV copre solo i 6 mesi precedenti;
  - si simulano solo bollette con periodo negli ultimi 5 mesi, con blocco lato server.
- **CDISPD e confronto (24/11):**
  - il CDISPD si applica ai domestici, anche con residenza non determinata (ARERA 386/2025), e mai ai business;
  - se manca una componente obbligatoria, il risparmio è provvisorio, «La più conveniente» non compare e il PDF è bloccato.
- **Visualizzazione (11/11):** kWh senza decimali sullo schermo, piena precisione nei calcoli.
- **Bollette con proposte (10/11):** non si cancellano (errore 409).
- **Cancellazioni:**
  - «Cancella tutte» e «Svuota archivio» sono disattivati (errore 410).
  - La cancellazione di bollette selezionate o di un mese è possibile, con conferma esplicita (decisione del 20/11).
  - Mai cancellare utenti, aziende o credenziali.

**Lettura**
- **Lettore unico (5/11):** un solo lettore Claude. Mai rileggere dal testo del PDF. Gli errori di lettura si correggono nel prompt, nello schema o nei controlli, con un test.
- **Lettori AI (1/11):**
  - temperatura 0 dove accettata;
  - mai inventare, si legge solo ciò che è stampato;
  - i valori regolati sono identici per ogni CTE.

- **Potenza massima prelevata (27/11, decisione definitiva, rettifica l'indicazione precedente):** non si elimina. Per le forniture BTA6 serve alla quota potenza secondo le regole tariffarie ed è il picco prelevato nel periodo. Schermata principale: solo la potenza impegnata; la massima resta conservata internamente. Impegnata, disponibile e massima non si confondono; un valore assente non si sostituisce in automatico con un'altra grandezza; se la potenza necessaria al calcolo BTA6 manca o è ambigua, niente proposta definitiva non verificata. Controlli P12 mantenuti; motore invariato senza autorizzazione. Interfaccia: poche informazioni essenziali, nessuna duplicazione. Verifica sul codice: §7.3.

**Processo di lavoro**
- **Rilasci:** nessun commit, push o deploy senza autorizzazione esplicita. Production solo con una nuova autorizzazione. Nessuna migrazione Supabase da parte di Claude.
- **Progressione operazioni (24/11):** percentuale solo per i byte inviati; tempi reali; il passo fallito resta visibile.

## 5. Baseline dei test (24/11/2026, commit `e3201ff`)
- **Suite:** `tests/*.smoke.mjs`, 287 file, **230 OK e 57 falliti**. I 57 sono preesistenti, con le cause in Appendice A.
- **Comando:**
  ```
  node --experimental-strip-types --experimental-loader ./tests/node-ts-extension-loader.mjs --no-warnings tests/<file>.smoke.mjs
  ```
  Variabili d'ambiente: `FOUNDATION_LOCAL_DEV=true APP_RUNTIME_MODE=local FOUNDATION_LOCAL_TENANT_ID=tenant_local-demo`.
- **Regola di non regressione:** una modifica non deve aumentare i falliti né cambiarne la causa. Le cause si confrontano a parità di dati locali (`var/`).
- **Altri controlli:**
  - `tsc --noEmit` pulito;
  - lint con 3 errori preesistenti in `QuickQuoteFlow.tsx` (apostrofi) e 1 avviso preesistente in `engine.ts`;
  - `next build` riuscita, con 1 avviso preesistente su `next.config.ts`.

## 6. Commit e versioni di riferimento
| Commit | Contenuto |
|---|---|
| `4949ba5` | `main`, Production |
| Clienti automatici e Azienda | Acquisizione automatica dei clienti e voce «Azienda» (§7.21; un commit e un solo push su `feature/access-management-v1` sopra `da1d063`) |
| `da1d063` | Schermata Clienti e riquadro «Cliente» in «Dati letti» (§7.20; un commit e un solo push su `feature/access-management-v1` sopra `de1657a`) |
| `de1657a` | Indicatore di elaborazione e diciture PUN GME (§7.19; un commit e un solo push su `feature/access-management-v1` sopra `99c7e33`) |
| `99c7e33` | Quattro riquadri Fornitura, Consumi e potenza, Contratto attuale, Costi della bolletta (§7.18; un commit e un solo push su `feature/access-management-v1` sopra `fbac340`) |
| `3e5a54a`, `fbac340` | Schermata «Dati letti» e esito del confronto economico (§7.17; due commit pubblicati con un solo push su `feature/access-management-v1` sopra `9fcea0f`) |
| `8976dd1` | Correzioni del collaudo di `cbbdd72`: periodi a mesi interi, P12 sui formati reali, data finale mostrata come stampata (§7.16; pubblicato su `feature/access-management-v1` insieme a questa riga del registro) |
| `66fd2e4` | Versace Elios: potenze equivalenti una volta con le fonti, unità non ripetute (Preview attuale, deploy Vercel riuscito il 27/11/2026) |
| `ae67ae5` | Registro: pubblicazione Preview `7a05bdc` (Preview) |
| `7a05bdc` | P12: importi simulati su dati non verificati indicati «NON VERIFICATI» (Preview) |
| `7e710a9` | Registro: commit P12, P12 MITIGATO NON RISOLTO (Preview) |
| `6c7c94e` | P12: quantità in kW ambigue bloccano la proposta definitiva (Preview) |
| `011cb08` | Registro: attività 01 DA COLLAUDARE (Preview) |
| `d725aa8` | Attività 01: affidabilità della lettura bollette (Preview) |
| `cc6e75f` | Registro tecnico unico (Preview) |
| `e3201ff` | Progressione operazioni (Preview precedente) |
| `008a2fe` | CDISPD domestici senza residenza, risparmio solo se completo, scontrino a tre colonne |
| `dc355fc` | Nuova simulazione: grafica |
| `dd6bf4b` / `e7644bc` | Permessi gerarchici, analisi interrompibile, gestione delegata per ramo |
| `2fb5a38` / `1c856ab` | Anagrafica clienti e POD/PDR, modulo Clienti e Forniture |
| `5336cdf` / `d0c0f18` | Control Room PUN; servizio dati ufficiali escluso dal branch commerciale |
| `cd0700e` | Correzione doppio conteggio oneri (Nora Elios) |
| `9a80bda` | Permessi «Può forzare»/«Può delegare», archivio bollette per mese |
| `eb36c98` | Lettore bollette unico (5/11) |
| `98e70e2` | Servizio dati ufficiali V5 (branch `servizio/dati-ufficiali`) |

## 7. Backlog ordinato (ordine operativo deciso da Tony il 24/11/2026)
Ogni attività richiede l'autorizzazione di Tony prima delle modifiche applicative. La colonna «Problemi» rimanda al §3.

| # | Attività | Stato | Problemi |
|---|---|---|---|
| 01 | Affidabilità della lettura bollette | DA COLLAUDARE | P1, P2 |
| 02 | Validazione e controllo qualità | DA FARE | P10 |
| 03 | Restyling grafico completo | DA FARE | — |
| 04 | Progressione delle operazioni | DA COLLAUDARE | P11 |
| 05 | Eliminazione delle bollette | DA FARE | — |
| 06 | Affidabilità CTE e simulazioni | IN CORSO (quota potenza BTA6 e radice P12 nel commit locale `17fd1a9`, non pubblicato; parametri tariffari verificati in parte, §7.6–7.8) | P6, P7, P12, BTA6 limitatore (§7.3–7.6) |
| 07 | Coordinamento operativo | DA FARE | P10 |
| 08 | Collaudo finale | DA FARE | P3, P4, P5, P8 |

**01. Affidabilità della lettura bollette**
- Verificare e correggere le incongruenze di lettura ("OCR").
- Separare i dati realmente letti da quelli calcolati e da quelli stimati.
- Controllare consumi, potenze, POD, intestatario e condizioni contrattuali.
- Impedire che un valore mancante venga interpretato come zero.
- Usare i componenti esistenti dell'Agente 1 (§8.2).
- Vincolo: la lettura avviene con il solo lettore Claude, mai dal testo del PDF (§4).
- Avanzamento: vedi §7.1.

**02. Validazione e controllo qualità**
- Centralizzare i controlli già presenti.
- Verificare la riconciliazione economica della fattura.
- Distinguere errori bloccanti e segnalazioni informative.
- Impedire proposte definitive con dati obbligatori non verificati.
- Attivare l'Agente 3 senza duplicare i calcoli.

**03. Restyling grafico completo**
- Progettare un'interfaccia SaaS moderna e professionale.
- Definire un design system coerente.
- Migliorare dashboard, caricamento, lettura, simulazioni, CTE, archivio e proposte.
- Garantire leggibilità e comportamento responsive.
- Evitare correzioni estetiche isolate.
- Anomalie da collaudo 01 (27/11/2026, caso Versace Elios, §7.2), da trattare nel restyling e non prima: unità ripetute («0,012 €/kWh EUR/KWH»); potenze equivalenti mostrate due volte («3 kW, 3,0 kW»); stati di affidabilità poco distinguibili (testo semplice nell'ultima colonna, «Assente» e «non stampato» affiancati); tabella di provenienza a 4 colonne senza adattamento agli schermi stretti.

**04. Progressione delle operazioni**
- Fasi effettive visibili.
- Tempi, stati, completamenti ed errori mostrati.
- Nessuna percentuale artificiale.
- Si riutilizzano i componenti di `e3201ff`.
- Stato: pubblicato in Preview il 24/11/2026, collaudo funzionale di Tony in attesa.

**05. Eliminazione delle bollette**
- Rimozione dalla simulazione.
- Eliminazione dall'archivio con conferma.
- Verifica delle autorizzazioni e dell'isolamento multi-tenant.
- Gestione di PDF, dati estratti e documenti collegati.
- Rispetto degli obblighi di conservazione applicabili.
- Vincolo in vigore (decisione del 10/11): le bollette con proposte collegate non si cancellano (errore 409).

**06. Affidabilità CTE e simulazioni**
- Verificare prezzi fissi e variabili.
- Verificare eleggibilità e condizioni contrattuali.
- Applicare correttamente i parametri ufficiali.
- Verificare le singole componenti economiche.
- Bloccare confronti e risparmi non determinabili.
- Riutilizzare il motore deterministico e l'Agente 2.
- **P12 (potenzialmente critico per l'attendibilità economica, aperto nel motore):** `supply-profile-completion.ts` può ancora ricavare la potenza massima prelevata da una quantità in kW ambigua (vedi §3). Dal 26/11 la proposta definitiva è bloccata in validazione; la correzione del completamento va fatta in questa attività, con autorizzazione, e fino ad allora P12 non è risolto.

**07. Coordinamento operativo**
- Implementare progressivamente il coordinatore lato server.
- Gestire stati, attività, errori e riprese.
- Attivare solo gli agenti necessari.
- Conservare evidenze e tracciabilità.
- Nessun servizio AI aggiuntivo senza autorizzazione preventiva.

**08. Collaudo finale**
- Bollette domestiche e business.
- Offerte fisse e variabili.
- Risultati confrontati con i documenti originali.
- Ruoli Direttore, Agente e Sub-agente.
- Isolamento multi-azienda, archivi ed eliminazioni.
- Assenza di regressioni prima della Production.

### 7.1 Attività 01: avanzamento (25–26/11/2026, autorizzazioni di Tony del 25/11 07:29Z e del 26/11 07:50Z)
**Stato: DA COLLAUDARE.**
- Commit locale `d725aa8` sul branch `controlroom/dati-ufficiali`, sopra `cc6e75f`.
- 17 file, diff con SHA-256 `34260950077b70f5dfcf11f3fef306484f3d1a776019d10ca5f1044579e9d429`.
- Nessun push, merge o deploy.
- Il collaudo funzionale in Preview si potrà fare dopo un push autorizzato.

Modifiche: Formule economiche, dati ufficiali, CTE e servizi esterni non toccati.

**Modifiche**
- Nuovo modulo `app/lib/reading/bill-field-trace.ts` (Agente 1, deterministico). Per ogni campo registra:
  - provenienza: LETTO, CALCOLATO, STIMATO, ASSENTE;
  - presenza: documentato, zero documentato, assente, non applicabile, stampato ma non interpretabile;
  - affidabilità, separata dalla provenienza: verificato dall'operatore, coerente, da verificare, incoerente;
  - metodo, pagina, motivo dell'assenza e controlli collegati.
  Lavora sulla versione salvata della bolletta, quindi anche sulle bollette storiche. Per quelle senza lettura strutturata traccia solo i campi confermati e lo dichiara.
- Controlli con gravità BLOCCANTE, DA_CONFERMARE, AVVISO, INFO:
  - intestatario;
  - POD (forma e lettere ambigue) o PDR (14 cifre);
  - tipo cliente e tipologia d'uso (letto, ricavato dalla tipologia stampata o stimato dal solo codice fiscale);
  - residenza dei domestici;
  - periodo;
  - consumi F1/F2/F3 e totale;
  - consumo annuo letto o stimato;
  - potenza impegnata, disponibile e massima;
  - tensione;
  - prezzi, PCV e scadenza se stampati (mai errore se assenti);
  - totale e riconciliazione con lo scontrino.
- Lettore (`reading/bill-reader-map.ts`, `bill-reader-checks.ts`):
  - un consumo stampato pari a zero resta zero documentato e non fa più scattare «non letto». Se non ci sono i consumi per fascia a confermarlo, la bolletta viene riletta una volta (`CONSUMPTION_ZERO_CHECK`) e poi lo zero va confermato dall'operatore;
  - un consumo assente resta vuoto;
  - un consumo ricavato da F1+F2+F3 o dalla quota dello scontrino è marcato come calcolato (`readingDerived`);
  - un numero con lettere tra le cifre (es. «1O0») non diventa più un numero più piccolo: il campo resta vuoto e il testo è conservato come non interpretabile (`readingUninterpretable`).
- Residenza dalla frase stampata «Domestico (non) residente» (P1).
- Potenza impegnata (correzione del 26/11/2026, dopo la verifica chiesta da Tony):
  - se il campo del lettore è vuoto, vale la potenza impegnata stampata nei dati di fornitura (`POWER_COMMITTED`, la stessa fonte letta dal calcolo), con la nota di provenienza;
  - un testo ambiguo non vale mai;
  - la potenza disponibile da sola non la sostituisce, come nel calcolo;
  - così le bollette lette prima del 5/11 con la potenza solo nei dati di fornitura non sono bloccate a torto.
- Documento della bolletta: nuovo campo `fieldTrace`. Le pagine di provenienza sono visibili solo con «Dettaglio tecnico».
- Proposte (`proposal/server.ts`): una proposta definitiva è rifiutata con `SOURCE_BILL_FIELDS_UNVERIFIED` (409) se restano problemi bloccanti o da confermare non confermati.
- Schermo (`components/BillFieldTrace.tsx`, `QuickQuoteFlow.tsx`):
  - in revisione, i problemi bloccanti, quelli da confrontare con la bolletta e gli avvisi;
  - la tabella di provenienza e affidabilità;
  - nel confronto, l'avviso «Simulazione basata su dati incerti»;
  - il pulsante della proposta disattivato, con il motivo.

**Correzione P12 (26/11/2026, commit `6c7c94e`, autorizzata da Tony): P12 MITIGATO, NON RISOLTO**
- `reading/bill-field-trace.ts`:
  - nuovo campo «Potenza fatturata nelle righe in kW», distinto da potenza impegnata, disponibile e massima;
  - controllo `POWER_QUANTITY_AMBIGUOUS` (BLOCCANTE) sulle quantità che non sono un numero semplice;
  - il testo originale è conservato;
  - zero e quantità assenti non bloccano.
- Test: gruppo `P12_KW_QUANTITIES` in `tests/bill-field-trace.smoke.mjs`:
  - quantità valide e ambigue («1l,4», «3l5», «l3,4», «13,4 x 2», «1O»);
  - quantità assenti e zero;
  - righe in kWh escluse;
  - bollette business e domestiche;
  - il percorso P12 bloccato.

**Dicitura NON VERIFICATI (26/11/2026, commit `7a05bdc`, diff SHA-256 `38996963…c774`, autorizzato da Tony)**
- `components/BillFieldTrace.tsx`: quando la proposta definitiva non è ammessa, l'avviso sotto la bolletta dice «Importi NON VERIFICATI: la simulazione usa dati della bolletta non verificati o non interpretabili (…). Proposta definitiva non disponibile.»
- Test sul sorgente: dicitura, posizione dopo il riepilogo della bolletta, pulsante della proposta disattivato.

**Pubblicazione in Preview (26/11/2026, autorizzata da Tony)**
- Push lineare `e3201ff..7a05bdc` su `feature/access-management-v1` (6 commit: `cc6e75f`, `d725aa8`, `011cb08`, `6c7c94e`, `7e710a9`, `7a05bdc`). Nessun merge su `main`; Production invariata a `4949ba5`.
- Deploy Vercel Preview riuscito (stato GitHub «Deployment has completed»).
- Verificato con i test: 231 OK, 57 fallimenti preesistenti con le stesse cause, nessuna regressione; lint come baseline (34 problemi, 5 errori preesistenti); `next build` riuscita; 26 file esclusi intatti.
- Verificato sul codice: le proposte nascono solo da `api/proposal` e `api/proposal/comparison`, entrambe con il controllo `assertProposalSourceAdmitted`; gli export leggono solo proposte salvate.
- **Limiti:** collaudo funzionale nell'app NON eseguito (Preview non raggiungibile dall'ambiente, nessun accesso); la dicitura e il pulsante sono verificati sul sorgente. Attività 01 resta DA COLLAUDARE; P12 resta MITIGATO, NON RISOLTO, con la correzione alla radice del parsing delle potenze nell'attività 06.

**Test (25/11/2026)**
- Nuovo `tests/bill-field-trace.smoke.mjs`, 11 gruppi:
  - campi mancanti;
  - zeri reali;
  - dati incoerenti;
  - POD errato o ambiguo e PDR;
  - consumi non riconciliati con lo scontrino;
  - potenza assente o non plausibile;
  - letture OCR ambigue;
  - bollette domestiche e business;
  - consumo annuo letto o stimato;
  - bollette storiche e documento salvato.
- Suite completa: **231 OK, 57 falliti**. Sono gli stessi 57 della baseline, con le stesse cause; il test in più è quello nuovo.
- Due test aggiornati perché verificavano il comportamento che l'attività corregge:
  - `bill-reader.smoke.mjs`: uno zero stampato non è più «non letto»;
  - `domestic-cdispd-unknown-residence.smoke.mjs`: la condizione del pulsante della proposta ora include il blocco per dati non verificati.
- Altri controlli:
  - `tsc` pulito;
  - lint: solo gli errori preesistenti (apostrofi in `QuickQuoteFlow.tsx` e `OperationalShell.tsx`);
  - `next build` riuscita, con l'avviso preesistente su `next.config.ts`.
- 26 file esclusi intatti.

**Regola di blocco della proposta definitiva**
- Blocca:
  - ogni problema BLOCCANTE;
  - ogni DA_CONFERMARE il cui campo non è confermato dall'operatore.
- Per i DA_CONFERMARE senza un campo confermabile (es. tipo cliente stimato o in contrasto con l'uso stampato) serve una nuova lettura.
- Le simulazioni restano possibili e sono dichiarate incerte.

**Rischi e limiti aperti**
- La conferma dei campi avviene con «Cerca le CTE utilizzabili», che conferma anche i campi non modificati: i problemi da confrontare sono mostrati sopra il pulsante, ma la conferma resta un'azione sola.
- Tipo cliente e potenza non hanno un campo di correzione a schermo: un valore mancante o stimato richiede una nuova lettura.
- La correzione di P1 vale solo per le nuove letture o riletture.
- Il collaudo funzionale in Preview non è stato fatto: le modifiche non sono pubblicate.
- P12 (§3): il completamento del profilo può ancora ricavare la potenza massima prelevata da una quantità in kW ambigua. Dal 26/11 i controlli di lettura bloccano la proposta definitiva (`POWER_QUANTITY_AMBIGUOUS`), ma la simulazione resta calcolata su quel valore, segnalata come incerta. Correzione alla radice nell'attività 06.

### 7.2 Attività 01: collaudo sul caso Versace Maria Pia, Elios settembre 2026 (27/11/2026)
Fonte: screenshot di Tony della Preview `7a05bdc`. Bolletta `EE21738_2026_VERSACE_MARIA_PIA.pdf` (record `a3b925f3…`, azienda Energia Priva). PDF originale e lettura salvata NON consultati: il PDF non è nei file del progetto e la lettura del record su Supabase è stata negata dai permessi. Nulla di questa sezione è verificato sul documento reale.

**Problemi confermati (sul codice di `ae67ae5`)**
- C1. Potenze equivalenti duplicate. `reading/bill-field-trace.ts` (campo «Potenza fatturata nelle righe in kW») deduplica i testi, non i numeri: «3» e «3,0» restano due valori. Le righe in kW arrivano sia dallo scontrino (`scontrinoLines`, quota potenza con quantità e unità kW) sia dal dettaglio (unità «€/kW/mese»): `reading/bill-reader-map.ts:233` le unisce in `economicChargeLines`. Solo presentazione: il completamento del profilo prende il massimo numerico (`ingestion/supply-profile-completion.ts`), quindi 3 e 3,0 danno lo stesso valore.
- C2. Unità ripetuta. `factRaw` in `bill-field-trace.ts` aggiunge `fact.unit` anche quando il valore stampato contiene già l'unità; l'unità è nella forma normalizzata «EUR/KWH» (`ingestion/bill-two-stage.ts`, `normalizeAnalystUnit`). Riguarda Spread, PCV e prezzi energia nella tabella di provenienza. Solo presentazione.
- C3. La tabella di provenienza non mostra se lo scontrino e le voci di dettaglio sono riconciliati: il confronto esiste solo nel calcolo (`quote/receipt.ts`, `summaryDetailComparison`).

**Già coperto dal codice (non è un problema nuovo)**
- Lettura di tutte le pagine: il lettore riceve il PDF intero (`reading/bill-reader.ts`) e lo schema chiede pagina e testo per ogni riga (`scontrino`, `dettaglio`, `componentiStampate`, `fonti`).
- Doppio conteggio riepilogo/dettaglio: regola del 19/11 in `summaryDetailComparison`. Le righe «di cui» della sintetica sono escluse dal confronto; il dettaglio prevale per la ripartizione solo se vendita, trasporto e oneri sommano come la sintetica (tolleranza 0,02 €); il totale resta quello della sintetica; altrimenti INCOHERENT con nota.
- Distinzione delle potenze: impegnata, disponibile, massima prelevata e fatturata sono campi separati nel tracciato.

**Ipotesi da verificare (servono il PDF o la lettura salvata)**
- I1. «3» viene dalla quota potenza dello scontrino e «3,0» da una riga di dettaglio della stessa quota.
- I2. Le pagine finali della bolletta Elios sono lette come `dettaglio` e la riconciliazione risulta DETAIL_PREVAILS, non INCOHERENT.
- I3. Il valore con l'unità ripetuta è lo spread (fatto SPREAD) o un prezzo energia.

**Correzioni proposte (non applicate, in attesa di autorizzazione)**
- Perimetro: solo `reading/bill-field-trace.ts` e `tests/bill-field-trace.smoke.mjs`. Lettore, motore, CTE, dati ARERA/GME invariati.
- P-C1: raggruppare le quantità in kW per valore numerico; mostrare «3 kW» una volta, con i riferimenti delle righe originali (testo stampato, pagina, scontrino o dettaglio). Valori numericamente diversi: elencati con la loro riga e un AVVISO non bloccante (può essere legittimo, es. bolletta plurimensile). Le quantità ambigue restano BLOCCANTI (P12).
- P-C2: non aggiungere l'unità quando il testo stampato ne contiene già una; altrimenti mostrarla in forma leggibile («€/kWh»).
- P-C3 (rinviata all'attività 02): mostrare nel tracciato l'esito della riconciliazione sintetica/dettaglio, che oggi si calcola solo nel motore.

**Correzione (27/11/2026, autorizzazioni di Tony delle 12:49Z e 13:23Z; commit, push e Preview autorizzati alle 13:38Z)**
- Commit `66fd2e4` (diff SHA-256 `1adf5ec2…be2df`, 4 file), push lineare `7a05bdc..66fd2e4` su `feature/access-management-v1` insieme al registro `ae67ae5`. Deploy Vercel Preview riuscito («Deployment has completed», ambiente Preview). Nessun merge su `main`; Production invariata a `4949ba5`.
- Stato: attività 01 DA COLLAUDARE; P12 MITIGATO, NON RISOLTO.
- Perimetro: `reading/bill-field-trace.ts`, `components/BillFieldTrace.tsx` (dalle 13:23Z), `tests/bill-field-trace.smoke.mjs`, questo registro. Lettore, estrazione, completamento del profilo, motore, CTE, API e dati ARERA/GME invariati.
- C1 risolto in presentazione:
  - le quantità in kW uguali come numero e riferite allo stesso periodo sono un solo valore («3 kW»);
  - una riga senza periodo si unisce allo stesso numero; righe con periodi diversi restano distinte;
  - ogni riga stampata resta come fonte (`sources`: testo, riga, scontrino o dettaglio, pagina, periodo) e nella nota;
  - valori diversi restano distinti con l'avviso `POWER_QUANTITIES_DIFFER` (AVVISO, non blocca);
  - le quantità ambigue restano BLOCCANTI (P12 invariato); le righe salvate non sono toccate.
- C2 risolto in presentazione: l'unità non si aggiunge se il valore stampato ne ha già una; altrimenti è mostrata leggibile («€/kWh»). Il valore e il numero letto non cambiano.
- Fonti a schermo (completato, 13:23Z): nella tabella di provenienza, sotto il valore della potenza fatturata, «Righe della bolletta (n)» ripiegato; per ogni riga testo originale, scontrino o dettaglio, periodo se c'è, pagina solo se registrata dalla lettura, descrizione della riga.
- C3 non toccato: resta proposto per l'attività 02.

**Test effettuati (27/11/2026)**
- Nuovo gruppo `VERSACE_KW_UNITS` in `tests/bill-field-trace.smoke.mjs`:
  - valori equivalenti (3/3,0, 3/3.0, 3 kW/3,00, 13,4/13,40);
  - valori diversi (3 e 4,5: avviso, nessun blocco);
  - periodi diversi (stesso valore per due mesi: due voci, nessun avviso; valori diversi: avviso, nessun blocco);
  - righe da scontrino e dettaglio con le fonti conservate e le righe salvate non unite;
  - valori OCR ambigui («1l,4», «3l5», scontrino «3l»): blocco P12 invariato;
  - completamento del profilo con lo stesso risultato;
  - unità: «0,012 €/kWh» non ripetuta, «0,012» → «0,012 €/kWh», nessun «EUR/KWH» nel tracciato.
- Gruppo `SOURCES_SHOWN`: visualizzazione delle fonti verificata sul sorgente di `BillFieldTrace.tsx` (il runner non carica `.tsx`): elenco nella cella del valore, ripiegato, testo e provenienza, periodo e pagina solo quando presenti.
- Riusati senza duplicarli: riconciliazione sintetica/dettaglio e lettura di tutte le pagine sono già coperte dai test esistenti del 19/11 e del lettore.
- Suite completa: 231 OK, 57 falliti, gli stessi della baseline con le stesse cause; `tsc` pulito; `next build` riuscita; 26 file esclusi intatti.
- Lint: nessun problema nei file toccati. Chiarito il 34 contro 59 (stesso ambiente, stessa configurazione, `e3201ff` in una copia temporanea): `eslint app` = 34 (5 errori, 29 avvisi) sia su `e3201ff` sia ora; `eslint .` = 59 sia su `e3201ff` sia ora, file per file identici. La differenza sono 25 avvisi preesistenti in `tests/` (variabili non usate), contati solo lanciando il lint su tutto il progetto. Nessuna regressione; nulla corretto perché estraneo all'attività.

**Limiti residui**
- Nessuna verifica sul PDF reale né sulla lettura salvata della bolletta Versace.
- Le righe di dettaglio non portano la pagina (`reading/bill-reader-map.ts` non la passa): per esse la fonte ha pagina vuota. Correggerlo richiede una modifica del lettore, non autorizzata.
- Il resto dello stile della tabella (stati di affidabilità, schermi stretti) resta all'attività 03.
- Collaudo sul PDF originale Versace NON eseguito; collaudo funzionale nell'app NON eseguito (Preview non raggiungibile dall'ambiente, nessun accesso).
- La visualizzazione è verificata sul sorgente, non nell'app.
- P12: MITIGATO, NON RISOLTO.
- Il calcolo della quota potenza e P12 nel completamento del profilo restano come prima (attività 06).

### 7.3 Potenza massima prelevata e forniture BTA6: verifica sul codice (27/11/2026, codice `66fd2e4`)
Decisione di Tony del 27/11 al §4. Solo verifica: nessun file applicativo modificato.

**Conforme**
- La potenza massima non è stata eliminata: è conservata nel profilo di fornitura (`ingestion/bill-supply-profile.ts`, `powerMaximumDrawn`) e arriva al motore (`calculation/trusted-ee-supply-context.ts`).
- Schermata principale: il riepilogo della bolletta (`QuickQuoteFlow.tsx`, `BillSummary`) mostra solo tensione e potenza impegnata.
- Tre grandezze distinte nel motore: impegnata (`parseContractedPowerKw`), disponibile (`parseAvailablePowerKw`), massima (`parseMaximumDrawnPowerKw`); la disponibile non sostituisce la massima.
- BTA6 con potenza massima letta: la quota potenza usa la massima (`regulatoryPowerBasis`, regola di Tony dell'1/11).
- BTA6 oltre 30 kW senza potenza massima: il motore si ferma (`BTA6_MAXIMUM_DRAWN_POWER_REQUIRED`), nessuna simulazione né proposta.
- Potenza massima stampata ambigua (es. «3l5 kW»): rifiutata dal motore (`BTA6_MAXIMUM_DRAWN_POWER_INVALID`).
- Potenza massima ricavata da righe in kW ambigue (P12): proposta definitiva bloccata (`POWER_QUANTITY_AMBIGUOUS`); il completamento resta da correggere (attività 06).

**Difformità rispetto alla decisione del 27/11 (non corrette: motore, serve autorizzazione)**
- D1. BTA6 fino a 30 kW senza potenza massima letta: il motore usa la potenza impegnata (`regulatoryPowerBasis`: base «CONTRACTUAL_COMMITTED» quando la bolletta non dice la base). È la regola dell'1/11 («solo una bolletta che non la stampa mantiene la potenza impegnata») e corrisponde al caso con limitatore (TIT art. 1), ma la presenza del limitatore non è verificata: in contrasto con la regola 5 (nessuna sostituzione automatica).
- D2. ~~BTA6 fino a 30 kW su più mesi con potenza massima letta: il motore usa la potenza impegnata al posto della massima (`regulated-ee.ts`, «months > 1»)~~ **[Rettifica 27/11, §7.5 E1: descrizione errata.]** Su più mesi fino a 30 kW con potenza massima letta il motore applica l'unica massima letta a tutti i mesi: la variabile `powerBasisKw` di `regulated-ee.ts:226` (impegnata su più mesi) non è mai usata, `powerComponent` usa sempre `regulatoryPowerBasisKw`. Oltre 30 kW si ferma (`BTA6_MONTHLY_MAX_POWER_PROFILE_REQUIRED`). Un solo picco esteso a più mesi.
- D3. Nel tracciato di lettura la potenza massima non è «indispensabile» per le BTA6: nei casi D1 e D2 la proposta definitiva resta possibile, in contrasto con la regola 6.

**Correzioni proposte (in attesa di autorizzazione)**
- Per D3, solo validazione (`reading/bill-field-trace.ts`): per le forniture BTA6 (altri usi BT oltre 16,5 kW) la potenza massima diventa indispensabile; se manca, è ambigua o la bolletta copre più mesi con un solo picco, la proposta definitiva è bloccata e gli importi restano «NON VERIFICATI». Motore invariato.
- Per D1 e D2 (motore, attività 06): decidere se il caso con limitatore fino a 30 kW resta ammesso come base contrattuale o va bloccato.
- Interfaccia (attività 03): in «Dati letti» e nella tabella di provenienza mostrare la potenza massima solo dove serve (BTA6), lasciando visibile di base solo l'impegnata.

**Mitigazione temporanea (27/11/2026, decisione A di Tony delle 14:08Z, in locale, NON committata)**
- Solo validazione: `reading/bill-field-trace.ts` (`bta6PowerChecks`) e `tests/bill-field-trace.smoke.mjs`. Motore, parametri ufficiali e formule BTA6 invariati.
- Fornitura BTA6 riconosciuta come fa il calcolo: cliente non domestico, uso altri usi (o non stampato), BT, potenza di classe oltre 16,5 kW (disponibile; se manca, impegnata oltre 30 kW o impegnata + 10%). MT e altre classi non sono toccate.
- Potenza massima valutata come la userebbe il calcolo: stampata, oppure completata dalle righe in kW (`supply-profile-completion.ts`, solo letto).
- Proposta definitiva bloccata (BLOCCANTE), importi «NON VERIFICATI», pulsante disattivato:
  - `BTA6_MAX_POWER_MISSING`: potenza massima assente (il calcolo userebbe l'impegnata fino a 30 kW o si fermerebbe oltre);
  - `BTA6_MAX_POWER_UNVERIFIED`: potenza massima ambigua (es. «1l8»), righe in kW ambigue (P12) o righe in kW con valori diversi;
  - `BTA6_MONTHLY_MAX_REQUIRED`: bolletta di più mesi (o periodo non determinato) con una sola potenza massima.
- Il limitatore non è mai presunto. P12 invariato.
- Test (gruppo `BTA6_POWER`): fino a 30 kW e oltre, con e senza potenza massima, massima dalle righe in kW, plurimensili, valori ambigui, blocco lato server (`assertDefinitiveBillFields` → `SOURCE_BILL_FIELDS_UNVERIFIED`), stesso indicatore del pulsante e della dicitura «NON VERIFICATI»; nessun blocco per business fino a 16,5 kW, domestici (anche su due mesi) e MT.
- Tre verifiche P12 del 26/11 riscritte: la fornitura di prova (22 kW impegnati, 24,2 disponibili) è BTA6, quindi senza potenza massima ora è bloccata da questa misura; le verifiche controllano che P12 non segnali ambiguità, come prima.
- Suite: 231 OK, 57 falliti preesistenti con le stesse cause; `tsc` pulito; lint invariato (34 su `app`, 59 su tutto il progetto; nessun problema nei file toccati); `next build` riuscita; 26 file esclusi intatti.

**Correzione regolatoria futura (attività 06, da studiare, NON implementata)**
- Eccezione del limitatore per BTA6 fino a 30 kW: secondo il TIT (art. 1, definizione di potenza impegnata; riferimenti già citati nel codice: FAQ TIT 348/07, e-distribuzione BTA6) la potenza impegnata è quella contrattuale dove è installato un limitatore, altrimenti la massima prelevata nel mese. Da verificare sul testo ufficiale ARERA vigente: soglia dei 30 kW, come si documenta la presenza del limitatore, trattamento delle bollette plurimensili. Il riferimento nel codice non è stato riletto sul testo ufficiale.
- Da decidere poi nel motore: D1 (impegnata senza massima fino a 30 kW) e D2 (unica massima estesa a più mesi, rettifica §7.5 E1), più la correzione alla radice di P12 nel completamento.

**Limiti:** verifica sul codice e con bollette sintetiche, senza bollette BTA6 reali né collaudo nell'app. La misura blocca anche BTA6 con limitatore realmente installato, finché l'eccezione non è studiata e approvata.

### 7.4 Attività 06: verifica regolatoria BTA6, limitatore e potenza impegnata (27/11/2026)
Commit locale della misura cautelativa: `ad7c37d` (non pubblicato). Nessuna modifica al codice in questa verifica. Le citazioni sono brevi estratti dai testi ufficiali letti il 27/11/2026.

**Fonti ufficiali lette**
- TIT 2024-2027, Allegato A alla delibera 616/2023/R/eel, testo in vigore dal 1° luglio 2025 (modificato da 585/2024, 22/2025, 130/2025/R/COM, 259/2025): https://www.arera.it/fileadmin/allegati/docs/23/TIT_Alla_aggiornato.pdf — letto integralmente tranne la parte finale (art. 41–44, Scheda 1, solo in sintesi).
- TIC, Allegato C alla delibera 616/2023/R/eel, «in vigore dall'1 gennaio 2024» (modificato fino a 575/2025/R/eel): https://www.arera.it/fileadmin/allegati/docs/23/TIC_in_vigore_dall_1_gennaio_2026.pdf — letti gli art. 1–26; dall'art. 27 in poi solo in sintesi.
- TIME 2024-2027, Allegato B alla delibera 616/2023/R/eel (modificato da 325/2024/R/eel), letto il 27/11 fino all'art. 33.3: https://www.arera.it/fileadmin/allegati/docs/23/616-23allb_ti.pdf
- Non letti: tabelle tariffarie (Tabella 3 TIT), FAQ TIT 348/07, delibera 87/2016 (contatori 2G), TIS.

**Cosa prevede la normativa**
- N1 (TIT art. 1.1): potenza impegnata = «la potenza contrattualmente impegnata ove consentito» (dove ci sono dispositivi che limitano il prelievo); negli altri casi «il valore massimo della potenza prelevata nel mese». Il distributore «può derogare dall'installazione del limitatore» per sicurezza o continuità.
- N2 (TIT art. 25.2–25.3): i livelli di potenza contrattuale con limitatore arrivano fino a 30 kW (oltre 10 kW a passi di 5 kW); il limitatore è tarato sulla potenza contrattualmente impegnata aumentata di almeno il 10%.
- N3 (TIC art. 8.7–8.8): fino a 30 kW richiesti il distributore «può installare» il limitatore e la disponibile è la richiesta + 10%; oltre 30 kW la disponibile è pari alla richiesta. Art. 8.6: facoltà di limitatori a qualsiasi potenza.
- N4 (TIT art. 25.4–25.5): la quota potenza (€/kW impegnato/anno) si addebita in quote mensili (1/12), con il rateo a giorni nel mese di attivazione, cessazione, voltura o cambio fornitore.
- N5: il TIT non contiene regole sulla fatturazione plurimensile né stime della potenza prelevata non misurata (rimanda al TIME, non letto). Deduzione, non testo: con quote mensili, senza limitatore serve la massima di ciascun mese.
- La soglia di 16,5 kW nel TIT letto compare per l'energia reattiva (art. 32.1); la classe BTA6 (>16,5 kW) viene dalle tabelle tariffarie, non rilette.
- N6 (TIME art. 14.3–14.4, 24, 26): per i punti BT trattati per fasce la potenza attiva massima mensile si raccoglie «ove consentito dal misuratore»; per i monorari oltre 16,5 kW la lettura va tentata ogni mese; il TIME non obbliga a trasmettere la potenza massima al venditore e non cita limitatore né potenza impegnata; i dati mancanti si stimano (art. 26) e vanno marcati come stimati (art. 24.10). Quindi la potenza massima può mancare in bolletta anche senza limitatore: la sua assenza non prova il limitatore.

**Classificazione delle informazioni (decisione di Tony del 27/11, 16:15: disponibile = impegnata + 10% NON prova il limitatore)**
- Presenza documentata del limitatore: nessuna regola ARERA letta impone di stamparla in bolletta; oggi il lettore non la estrae.
- Base di fatturazione documentata: righe di quota potenza in €/kW con la quantità in kW, un valore per ciascun mese fatturato.
- Semplice indizio (mai sufficiente): disponibile = impegnata + 10%; impegnata a un livello dell'art. 25.2; assenza della potenza massima.
- Dato assente o ambiguo: nessuna riga in kW, righe senza data su più mesi, quantità illeggibili (P12), valori diversi nello stesso mese.

**Differenze con il motore attuale (`trusted-ee-supply-context.ts`, `regulated-ee.ts`)**
- M1: fino a 30 kW senza massima letta il motore usa l'impegnata, cioè presume il limitatore. Per N1–N3 il limitatore è facoltativo e derogabile: la presunzione non è garantita dalla norma.
- M2: oltre 30 kW il motore usa sempre la massima. Coerente con N2 (livelli con limitatore fino a 30 kW); N3 art. 8.6 ammette limitatori anche oltre, caso raro non gestito.
- M3: ~~su più mesi fino a 30 kW il motore usa l'impegnata anche quando la massima è letta~~ **[Rettifica 27/11, §7.5 E1]** su più mesi fino a 30 kW il motore applica la massima letta a tutti i mesi (variabile dell'impegnata a `regulated-ee.ts:226` mai usata). Corretto solo se le righe di ogni mese sono sulla stessa potenza; altrimenti servono le massime mensili (N4–N5).
- M4: la massima ricavata dalle righe in €/kW con meno kW dell'impegnata indica assenza di limitatore (regola del 30/10): coerente con N1.
- Non verificato: che il motore applichi la quota potenza mese per mese con il rateo a giorni (N4).

**Informazioni necessarie per applicare la regola**
- Con limitatore: potenza impegnata (contrattuale) e prova della presenza del limitatore.
- Senza limitatore: la potenza massima prelevata di ogni mese fatturato.
- Prova del limitatore in bolletta (nessuna è certa da sola): righe di quota potenza fatturate sui kW dell'impegnata per ogni mese (il distributore applica l'impegnata); impegnata a un livello dell'art. 25.2 fino a 30 kW con disponibile stampata pari all'impegnata + 10% (indizio, N2–N3); indicazione stampata del limitatore o della base «potenza impegnata».

**Correzione locale dei controlli (27/11/2026, autorizzazione delle 15:15Z; commit locale `311169c` autorizzato alle 16:55Z, diff SHA-256 `e4cdf0a4…60b4`, NON pubblicato; motore invariato)**
- `reading/bill-field-trace.ts`: per le BTA6 fino a 30 kW la base documentata è la quantità delle righe in €/kW, un solo valore per ciascun mese fatturato (bolletta di un mese: tutte le righe; più mesi: solo righe datate su quel mese). Se esiste ed è uguale alla potenza che userebbe il calcolo (massima letta su bolletta di un mese, altrimenti impegnata), nessun blocco; se è diversa, `BTA6_POWER_BASIS_MISMATCH` (BLOCCANTE). Senza base documentata restano i blocchi del 27/11 (`BTA6_MAX_POWER_MISSING`, `BTA6_MONTHLY_MAX_REQUIRED`, `BTA6_MAX_POWER_UNVERIFIED`). Oltre 30 kW e P12: invariati.
- Sbloccati: bolletta di un mese fatturata sui kW impegnati; bolletta di più mesi con righe datate sui kW impegnati per ogni mese.
- Restano bloccati: nessuna riga in kW (anche con disponibile = impegnata + 10%); righe non datate su più mesi; mesi non coperti; quantità ambigue; massima stampata diversa dai kW fatturati; massime mensili diverse dall'impegnata su più mesi; oltre 30 kW senza massima.
- Test: gruppo `BTA6_DOCUMENTED_BASIS` (sblocchi, blocchi, discordanze, P12, oltre 30 kW) più i gruppi esistenti. Suite 231 OK / 57 falliti preesistenti con le stesse cause; `tsc` pulito; lint invariato (34 su `app`, 59 su tutto); build riuscita; 26 file esclusi intatti.
- Interventi sul motore necessari per sbloccare anche i casi discordanti (attività 06, non autorizzati): usare la base documentata mese per mese quando la bolletta la stampa (oggi su più mesi fino a 30 kW usa sempre l'impegnata, oltre 30 kW si ferma); quando la bolletta fattura l'impegnata ma stampa anche una massima, oggi il motore usa la massima. Da verificare anche l'addebito mensile della quota potenza con rateo a giorni (TIT art. 25.4–25.5).

**Attività 06: questioni residue BTA6 (registrate il 27/11/2026 su indicazione di Tony; formule invariate)**
- Usare la base tariffaria corretta per ciascun mese (base documentata mese per mese; senza limitatore, la massima del mese).
- Risolvere le discordanze tra potenza massima stampata e potenza fatturata (`BTA6_POWER_BASIS_MISMATCH`).
- Verificare arrotondamenti e applicazione delle quote mensili (1/12 dell'importo annuo, TIT art. 25.4).
- Distinguere l'addebito mensile ordinario dai casi di cessazione, voltura, cambio fornitore o nuova connessione (rateo a giorni, TIT art. 25.5); subentro da verificare sul testo.
- Verificare le tabelle tariffarie effettivamente applicabili (Tabella 3 TIT e tabelle ARIM/ASOS del periodo), non rilette.
- Eccezione del limitatore: solo se documentato; mai dedotto dal rapporto tra impegnata e disponibile.

**Proposta minima per eliminare i blocchi impropri (superata dalla correzione sopra)**
- Non bloccare una BTA6 fino a 30 kW senza massima, o plurimensile, quando la bolletta documenta che la quota potenza è fatturata sull'impegnata: righe in €/kW con quantità uguale all'impegnata (per ogni mese, se datate) e nessuna riga con meno kW. In quel caso il motore usa già l'impegnata: il risultato coincide con quanto fatturato dal distributore.
- Il solo indizio «disponibile = impegnata + 10%» resta, per ora, non sufficiente: da decidere (Tony).
- Oltre 30 kW, senza massima o plurimensile: il blocco resta.
- Correzioni del motore (M1, M3, verifica di N4): attività 06, con autorizzazione.

### 7.5 Attività 06: piano di correzione definitiva della quota potenza BTA6 (27/11/2026, solo analisi, codice `311169c`)
Autorizzazione di Tony delle 17:03Z: analisi e piano, nessuna modifica alle formule. Norme già verificate al §7.4 (TIT art. 1.1, 25.2–25.5; TIC art. 8.6–8.8; TIME art. 14, 24, 26): non ripetute.

**Evidenze nuove sul codice**
- E1 (difetto del motore). `calculation/regulated-ee.ts:226` calcola `powerBasisKw` (impegnata al posto della massima su più mesi fino a 30 kW) ma la variabile non è mai usata: `powerComponent` (riga 123) usa sempre `context.regulatoryPowerBasisKw`. Su più mesi fino a 30 kW il motore applica quindi l'unica massima letta a tutti i mesi, non l'impegnata come dice il commento. Conferma: il lint segnala proprio questa variabile non usata (`no-unused-vars`, riga 226). Corregge le voci M3/D2 dei §7.3–7.4.
- E2 (difetto della validazione in `311169c`, locale, non pubblicato). `bta6PowerChecks` presume per più mesi che il motore usi l'impegnata: con una massima stampata M e righe datate sull'impegnata C ≠ M per ogni mese, la proposta viene sbloccata mentre il motore usa M. Correzione minima (solo validazione): considerare come potenza del calcolo la massima letta, quando c'è, anche su più mesi. Da autorizzare.
- E3. Il periodo di simulazione è sempre a mesi interi (`calculation/input.ts`, `assertPeriod`: inizio e fine al giorno 1): il rateo a giorni del TIT art. 25.5 (attivazione, cessazione, voltura, cambio fornitore) non è gestito.
- E4. La quota potenza è calcolata per segmento tariffario come tariffa annua × kW × mesi/12, arrotondata al centesimo una sola volta per componente (`powerComponent`, `roundCents`): coerente con la regola «nessun arrotondamento intermedio»; il distributore può arrotondare mese per mese, con differenze di centesimi.
- E5. Il motore ha già un meccanismo per le componenti non determinabili (`engine.ts`, elenco `missing`: totale provvisorio, niente risparmio, proposta bloccata; regola di Tony del 24/11), oggi usato per dispacciamento e capacità, non per le componenti regolate.

**Modifiche proposte (da autorizzare; nessuna eseguita)**
1. `calculation/trusted-ee-supply-context.ts`: sostituire l'unica `regulatoryPowerBasisKw` con una base per mese (`{ mese: { kw, origine } }`), determinata in quest'ordine:
   a) kW fatturati nelle righe in €/kW di quel mese (un solo valore; bolletta di un mese: tutte le righe) — origine «fatturata in bolletta»;
   b) potenza massima stampata, solo per una bolletta di un mese — origine «massima prelevata»;
   c) limitatore documentato (base «potenza impegnata» stampata esplicitamente, non contraddetta dalle righe) — origine «impegnata contrattuale»;
   d) altrimenti mese non determinabile. Mai l'impegnata per difetto, mai il rapporto impegnata/disponibile, mai un picco esteso a più mesi.
   In caso di discordanza tra a) e b) vale a), cioè ciò che il distributore ha fatturato per quel mese; la massima resta conservata e segnalata.
2. `calculation/regulated-ee.ts`: rete, ARIM e ASOS quota potenza calcolate mese per mese sulla base del mese (tariffa annua/12 × kW del mese), somma per segmento e arrotondamento finale invariato; eliminare la variabile morta (E1) e il blocco «oltre 30 kW su più mesi» quando le basi mensili sono documentate. Mesi senza base: nessun importo inventato, voce «quota potenza BTA6 non determinabile» nel meccanismo E5.
3. `calculation/engine.ts` (e lettura del risultato in `quote/receipt.ts`): portare la voce non determinabile delle componenti regolate nello stesso percorso di dispacciamento e capacità (totale provvisorio, niente risparmio, proposta bloccata).
4. `ingestion/supply-profile-completion.ts` (radice P12): ricavare la massima solo da quantità che sono numeri semplici; con una riga ambigua nessuna massima ricavata e campo marcato da verificare; nessuna base «massima» da valori diversi tra loro. La base mensile passa al punto 1.
5. `reading/bill-field-trace.ts`: sostituire la ricostruzione della potenza del calcolo con la stessa funzione del punto 1 (una sola regola per lettura e calcolo); restano i controlli P12.
6. Rinviati (lettore, da autorizzare a parte): pagina delle righe di dettaglio, tabella delle massime mensili, dicitura del limitatore.

**Casi che diventerebbero calcolabili**: BTA6 di più mesi con righe datate per ogni mese (oltre 30 kW compreso); BTA6 senza limitatore con massime mensili diverse fatturate mese per mese; bollette in cui la massima stampata differisce dai kW fatturati (vale il fatturato); BTA6 oltre 30 kW con righe sui kW impegnati.
**Restano non determinabili**: nessuna riga in kW e nessuna massima; più mesi senza righe datate e con una sola massima; quantità ambigue; righe con valori diversi nello stesso mese.

**Test necessari**: per ciascuna origine a)–d) e per ogni classe di potenza (≤30, >30); più mesi con basi uguali e diverse; discordanza fatturato/massima; P12 alla radice (completamento con «1l,4», «3l5», valori misti); importi: tariffa × kW/12 per mese, somma e arrotondamento confrontati con un calcolo a mano; segmenti tariffari a cavallo di trimestre (ARIM/ASOS); non regressione delle classi BTA1–5, domestici, MT; voce non determinabile senza risparmio né proposta.

**Verifiche normative e tariffarie ancora aperte**: valori della Tabella 3 TIT e delle tabelle ARIM/ASOS del periodo confrontati con l'archivio (non riletti); rateo a giorni (E3) e subentro; FAQ TIT 348/07 e delibera 87/2016 non lette.

**Rischi residui**: bollette che non stampano né righe in kW né massima restano non determinabili (più bollette con totale provvisorio); differenze di centesimi per l'arrotondamento mensile del distributore; nessuna bolletta BTA6 reale disponibile per il collaudo.

**Correzione del difetto E2 (27/11/2026, autorizzazione di Tony delle 17:07Z; commit locale `003c19f` autorizzato alle 17:34Z, diff SHA-256 `d4a0ffbb…12d878`, non pubblicato)**
- File: `app/lib/reading/bill-field-trace.ts` (una riga di codice e il commento) e `tests/bill-field-trace.smoke.mjs`. Motore invariato: `regulated-ee.ts`, `trusted-ee-supply-context.ts`, `engine.ts`, `receipt.ts`, `supply-profile-completion.ts`, formule, tariffe, ARERA/GME, CTE non toccati (`git diff 311169c -- app/lib/calculation app/lib/proposal` vuoto).
- Regola applicata: la potenza usata dal calcolo è ricostruita come la usa davvero il codice attuale (`regulatoryPowerBasis` + `powerComponent`): massima letta (stampata o ricavata dalle righe) quando c'è, altrimenti impegnata; un solo valore per tutti i mesi. Se in qualunque mese i kW fatturati in bolletta differiscono da quel valore: `BTA6_POWER_BASIS_MISMATCH` (BLOCCANTE), proposta definitiva bloccata anche lato server (409 `SOURCE_BILL_FIELDS_UNVERIFIED`), importi eventualmente simulati mostrati come «NON VERIFICATI». Nessuno sblocco per plausibilità del numero.
- Test: un mese con potenze coincidenti ammesso; più mesi coincidenti ammesso; più mesi con massima 18 e righe 22/22 bloccato (messaggio «il calcolo userebbe 18 kW»); più mesi con massime mensili diverse 13,4/15 bloccato; dati assenti o ambigui bloccati come prima (P12 invariato); blocco lato server invariato; oltre 30 kW invariato. Suite: 231 OK, 57 fallimenti preesistenti identici per elenco e cause; tsc pulito; lint 34/59 invariato; build riuscita; 26 file esclusi intatti.
- Resta da fare nel motore (attività 06, da autorizzare): modifiche 1–6 sopra; finché non c'è la base per mese le bollette con massime mensili diverse restano bloccate.

### 7.6 Attività 06: correzione del motore BTA6 e radice P12 (27/11/2026, autorizzazione di Tony delle 17:36Z; commit locale `17fd1a9` del 28/11/2026, non pubblicato)
Base: `003c19f`. Nessun commit, push o deploy. Stato: DA COLLAUDARE (collaudo in app non eseguito: Preview non raggiungibile dall'ambiente).

**Regola unica** (`app/lib/ingestion/bta6-power-basis.ts`, usata dal calcolo e dal controllo di lettura): per ogni mese del periodo
a) kW su cui la bolletta fattura la quota potenza di quel mese (righe in €/kW: bolletta di un mese tutte le righe, più mesi solo le righe datate sul mese; un solo valore per mese) — «fatturata in bolletta»;
b) potenza massima prelevata stampata, solo per una bolletta di un mese — «massima prelevata stampata»;
c) potenza impegnata solo con limitatore documentato: base «potenza contrattualmente impegnata» dichiarata, fornitura fino a 30 kW, nessuna riga in kW né massima stampata superiore che la contraddica — «impegnata, limitatore documentato»;
d) altrimenti mese NON DETERMINABILE. Mai un picco esteso a più mesi, mai l'impegnata per difetto, mai il rapporto impegnata/disponibile.
Quantità in kW non interpretabili (P12, es. «1l,4», «13,4 x 2») o massima stampata non interpretabile: nessun mese determinato. Una quantità «13,4 kW per 1 mese» è un numero semplice.

**Formula** (TIT 2024-2027, Allegato A 616/2023/R/eel, art. 1.1 e 25.4): per ogni segmento tariffario, quota potenza = tariffa annua × Σ kW dei mesi del segmento / 12, arrotondata al centesimo una volta per componente (rete, ARIM, ASOS). A potenza costante coincide con la formula precedente (tariffa × kW × mesi/12): nessuna variazione sugli importi di un mese. Ratei giornalieri non applicati: il periodo simulato resta a mesi interi.

**Modifiche**
- `calculation/trusted-ee-supply-context.ts`: niente più base unica (`regulatoryPowerBasisKind/Kw` eliminati, con l'impegnata presunta senza massima e gli arresti `BTA6_MAXIMUM_DRAWN_POWER_REQUIRED`/`BTA6_POWER_BILLING_BASIS_REQUIRED`); il contesto conserva le evidenze della bolletta (`bta6PowerEvidence`: righe, massima e base come stampate, impegnata).
- `calculation/regulated-ee.ts`: quota potenza mese per mese; eliminate la variabile morta (E1) e l'arresto «oltre 30 kW su più mesi»; con un mese non determinabile tutte le altre voci sono calcolate e la quota potenza è esclusa (`bta6PowerQuotaMissing`), senza importi inventati. `formulaInputs`: `powerBasisByMonth`, `kwMonths`, `powerBasisKind` (origine o `PER_MONTH`).
- `calculation/engine.ts`: avviso `OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:<motivo>`, stesso percorso di dispacciamento e capacità (decisione B del 24/11): totale provvisorio, costo «parziale».
- `quote/receipt.ts`: riga «Quota potenza BTA6 (rete, ARIM, ASOS)» NON DETERMINABILE sotto la rete, senza importi; confronto rete/oneri con la bolletta non eseguito; quindi niente risparmio né proposta (`missingComponents`).
- `proposal/service.ts`: proposta rifiutata lato server (`PROPOSAL_BTA6_POWER_QUOTA_NOT_DETERMINABLE`).
- `calculation/source-bill-context.ts`, `calculation/bill-driven.ts`: passano le evidenze lette prima del completamento; scontrino con un solo kW solo se uguale in tutti i mesi (`powerQuotaKw`, `QuickQuoteFlow.tsx`).
- `ingestion/supply-profile-completion.ts` (radice P12): quantità non interpretabili mai convertite in numero (prima «1l,4» diventava 1 kW); nessuna massima ricavata, base marcata `NEEDS_REVIEW` con il testo originale; valori diversi non diventano più una massima unica (non si prende il più alto); BT dedotta solo se anche l'impegnata letta è fino a 30 kW (caso 400 kW emerso nei test).
- `reading/bill-field-trace.ts`: il controllo usa la stessa regola del calcolo; `BTA6_POWER_BASIS_MISMATCH` non serve più; `BTA6_PRINTED_MAXIMUM_DIFFERS` (introdotto il 27/11) sostituito il 28/11 dai controlli del §7.6.1. Codici bloccanti invariati: `BTA6_MAX_POWER_MISSING`, `BTA6_MONTHLY_MAX_REQUIRED`, `BTA6_MAX_POWER_UNVERIFIED`, `POWER_QUANTITY_AMBIGUOUS`.

**Ricostruzione della bolletta e simulazione**: la colonna bolletta resta quella stampata (mai ricalcolata); gli importi ARERA ricalcolati servono al controllo della bolletta e all'offerta. La base di potenza è un dato della fornitura (distributore), non del venditore: la stessa per bolletta e offerta alternativa nello stesso periodo.

**Esempi numerici (test, tariffe di prova)**: due mesi 13,4 e 15 kW, rete 10 €/kW/anno: 10 × 28,4 / 12 = 23,67 € (prima 25,00 € con 15 kW su entrambi i mesi); ARIM 3,4524 → 8,17 €; ASOS 14,8164 → 35,07 €. Cambio tariffa a ottobre: settembre 15 kW × 10/12 = 12,50 €, ottobre 18 kW × 12/12 = 18,00 €. Oltre 30 kW, 38 e 41,5 kW: 66,25 € (prima arresto). Limitatore documentato 20 kW su due mesi: 33,33 €. Un mese, massima 24 kW, ASOS: 29,63 € (invariato).

**Test**: nuovo `tests/bta6-power-monthly.smoke.mjs` (regola, importi, non determinabile, motore, scontrino, proposta); aggiornati per le nuove regole `bill-field-trace` (gruppo 17), `bta6-power-basis`, `bta6-max-drawn-from-billed-kw`, `trusted-ee-supply-context`, `source-bill-trust`, `bta6-asos-classes-official`, `bta6-net-of-tax-complete`, `cte-pass-through-bill-quote`, `bta6-contractual-pass-through`. Suite: 232 OK, 57 fallimenti preesistenti identici per elenco e cause; tsc pulito; build riuscita; lint 33 su `app`, 58 sul progetto (−1: variabile morta eliminata); 26 file esclusi intatti.

**Limiti aperti**
- Il lettore del 5/11 non legge la base dichiarata della quota potenza né le massime mensili in tabella: il limitatore documentato (c) oggi si applica solo a letture che la riportano; modifiche al lettore da autorizzare a parte.
- Righe di dettaglio senza periodo su bollette di più mesi: quota potenza non determinabile.
- Tabella 3 TIT e tabelle ARIM/ASOS del periodo non riconfrontate con i file ARERA in questo intervento (accesso agli archivi non disponibile dall'ambiente); FAQ TIT 348/07 e delibera 87/2016 non lette.
- Ratei giornalieri (attivazione, cessazione, voltura, cambio fornitore, TIT art. 25.5) non gestiti: il periodo resta a mesi interi.
- Le simulazioni BTA6 salvate prima vanno rifatte per generare la proposta (il ricalcolo lato server cambia l'impronta: `PROPOSAL_CALCULATION_STALE`); lo storico salvato resta immutato.
- Collaudo su bollette BTA6 reali non eseguito.

#### 7.6.1 Decisione A: le due difformità corrette (28/11/2026, autorizzazione di Tony delle 08:01Z; commit locale `17fd1a9`)
Il 27/11 alle 18:09Z la richiesta di commit di `attivita06-bta6-p12.diff` (SHA-256 `e1d753b5…c1f557`) è stata fermata per due regole non rispettate. Tony ha scelto di correggere prima del commit. Il diff del 27/11 è sostituito dal nuovo diff completo.

**Difformità 1**: la differenza fra la massima stampata e i kW fatturati era segnalata solo per le bollette di un mese (`months.length === 1`). Le bollette di più mesi non avevano nessuna segnalazione.
**Difformità 2**: i kW fatturati non erano confrontati con la potenza disponibile, né con la massima quando sono superiori.

**Fonti normative verificate** (PDF ARERA letti, la parte iniziale verbatim):
- TIT 2024-2027, Allegato A 616/2023/R/eel, art. 1.1:
  - potenza disponibile = «la massima potenza prelevabile in un punto di prelievo senza che il cliente finale sia disalimentato»;
  - potenza impegnata = quella contrattuale dove c'è il limitatore, altrimenti il massimo prelevato nel mese;
  - potenza prelevata = media del quarto d'ora di massimo, oppure il 70% della potenza istantanea massima.
- TIC (Allegato C 616/2023):
  - art. 8.1: «Non è consentito alcun prelievo di potenza oltre il limite della potenza disponibile»;
  - art. 8.2: se il superamento è sistematico (di norma in almeno due mesi distinti dell'anno solare), il gestore può addebitare d'ufficio i contributi per l'adeguamento;
  - artt. 8.6–8.8: il limitatore è facoltativo; fino a 30 kW la disponibile è la richiesta più il 10%.
- Nelle parti lette non risulta nessuna tolleranza, penale o tetto della potenza impegnata fatturata alla disponibile. La regola di blocco automatico per i kW sopra la disponibile quindi **non è compatibile** con il quadro regolatorio e non è stata introdotta.
- TIT art. 25.3, verificato da Tony sul testo ufficiale il 28/11/2026 (09:24Z): nei casi previsti dall'art. 25.2 il limitatore è tarato alla potenza contrattualmente impegnata incrementata di almeno il 10%. Regola di Tony: la presenza effettiva del limitatore non si deduce mai dal solo rapporto numerico fra impegnata e disponibile. Il codice la riconosce solo dalla base dichiarata in bolletta («potenza contrattualmente impegnata»), mai da disponibile = impegnata + 10%. La parte finale del TIC resta letta solo in sintesi.

**Correzioni**: tutto nella regola unica `ingestion/bta6-power-basis.ts`, che restituisce `checks`. Lettura, motore, scontrino e proposta leggono quei controlli e non ne hanno di propri.
- Riferimento temporale della massima stampata (`printedMaximumOf`, `printedMaximumMonths`):
  - un valore senza periodo vale come massima del mese solo su una bolletta di un mese;
  - un valore seguito dal periodo («18 kW dal 01/08/2026 al 31/08/2026», «18 kW agosto 2026») si riferisce a quei mesi;
  - con «ultimi 12 mesi», «anno» o un mese diverso il periodo non è identificato;
  - un testo diverso resta non interpretabile (P12).
  - La massima continua a fare da potenza del mese solo per la bolletta di un mese e solo se riferita a quel mese (regola b invariata).
  - Una massima di un altro mese o di un periodo non identificato non viene mai attribuita a nessun mese. Resta conservata come stampata.
- Controlli rispetto alla massima, solo se riferita al mese (la massima di un periodo che comprende il mese vale come limite per ognuno dei suoi mesi):
  - kW fatturati **superiori**, senza un limitatore documentato che fatturi l'impegnata → **BLOCCANTE** `BILLED_ABOVE_PRINTED_MAXIMUM`. Il mese diventa NON DETERMINABILE (TIT art. 1.1: senza limitatore l'impegnata è la massima prelevata, quindi la base tariffaria non è affidabile).
  - kW fatturati **inferiori**, bolletta o massima di un solo mese → AVVISO `BILLED_BELOW_PRINTED_MAXIMUM`. Il calcolo usa i kW fatturati: la prelevata può essere misurata come 70% della istantanea.
- Bolletta di più mesi:
  - massima senza periodo identificato e diversa dai kW fatturati → AVVISO `PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED`, con i valori di ogni mese;
  - massima del periodo che nessun mese raggiunge → AVVISO `PERIOD_MAXIMUM_NOT_BILLED`.
- Potenza disponibile stampata in bolletta (mai ricavata). La si considera valida per il periodo fatturato: è un'inferenza, perché è un dato della fornitura stampato sulla stessa bolletta.
  - kW di un mese superiori → AVVISO `BILLED_ABOVE_AVAILABLE`, con il TIC art. 8.1. Se il superamento c'è in almeno due mesi dello stesso anno, l'avviso cita anche l'art. 8.2.
  - Il valore resta la base del calcolo e non diventa NON DETERMINABILE.
  - Massima stampata superiore → AVVISO `MAXIMUM_ABOVE_AVAILABLE`.
- Lettura (`reading/bill-field-trace.ts`): avvisi `BTA6_<codice>` (non bloccanti) e bloccante `BTA6_BILLED_ABOVE_MAXIMUM` («Proposta definitiva non disponibile»).
- Motore (`calculation/engine.ts`):
  - gli avvisi viaggiano come `BTA6_POWER_CHECK:<codice>:<mese|PERIODO>` e non cambiano nessun importo;
  - il bloccante segue il percorso già esistente `OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:BILLED_ABOVE_PRINTED_MAXIMUM`.
- Proposta (`proposal/integrity.ts`): gli avvisi sono ammessi fra gli warning attesi con un formato chiuso; il bloccante rifiuta la proposta (`PROPOSAL_BTA6_POWER_QUOTA_NOT_DETERMINABLE`).
- Scontrino (`quote/receipt.ts`):
  - riga «Avviso quota potenza BTA6» sotto la rete, senza importi e non contata fra le componenti mancanti;
  - il bloccante resta la riga NON DETERMINABILE con il motivo.
- Contesto (`calculation/trusted-ee-supply-context.ts`): le evidenze BTA6 includono la potenza disponibile stampata (`availableKw`).

**Cambiamento di comportamento da notare**: su una bolletta di un mese senza limitatore documentato, con massima stampata 18 kW e righe a 22 kW:
- il 27/11 era consentita con un avviso;
- ora è bloccata (quota potenza NON DETERMINABILE).
Con un limitatore documentato che fattura l'impegnata (fino a 30 kW) resta consentita. Le altre regole di calcolo già verificate non sono cambiate: formule, origini a/b/c/d e importi dei test del 27/11 sono invariati.

**Test**:
- `tests/bta6-power-monthly.smoke.mjs`:
  - nuovo gruppo `BTA6_POWER_CHECKS`: un mese coerente o discordante, sopra e sotto la massima, limitatore; massima del mese indicato, di un altro mese o degli ultimi 12 mesi; più mesi con massime diverse, massima del periodo superata, non raggiunta o solo di settembre; sopra la disponibile una volta o due volte nell'anno; massima sopra la disponibile; disponibile assente; dati ambigui;
  - nuovo gruppo `BTA6_POWER_CHECKS_ENGINE_RECEIPT_PROPOSAL`: sopra la disponibile 44,17 € calcolati con avviso e proposta ammessa; sopra la massima del periodo NON DETERMINABILE e proposta rifiutata; scontrino coerente.
- `tests/bill-field-trace.smoke.mjs`: nuovo gruppo 18 `BTA6_DECISIONE_A`; il gruppo 17 è aggiornato per il cambiamento sopra.
- `tests/bta6-max-drawn-from-billed-kw.smoke.mjs` e `tests/trusted-ee-supply-context.smoke.mjs`: aggiornati.
- Suite completa: 232 OK, 57 fallimenti preesistenti identici per elenco e cause (BTA1–5, domestici e MT senza regressioni); tsc pulito; build riuscita; lint invariato (33 su `app`, 58 sul progetto); 26 file esclusi intatti.

**Limiti e domande aperte**
- Il lettore del 5/11 non legge la massima mensile né il periodo a cui si riferisce. Il periodo è riconosciuto solo se compare nel testo stampato del valore.
- Blocco «kW fatturati sopra la massima del mese», confermato da Tony il 28/11/2026 (09:24Z, decisione 1). È una **regola cautelativa del Simulatore EE, non una prescrizione esplicita ARERA**: si ricava dal TIT art. 1.1. Per una BTA6 senza limitatore documentato, quando i kW fatturati superano la massima misurata e riferita allo stesso mese:
  - la quota potenza resta NON DETERMINABILE;
  - la proposta definitiva è bloccata lato server;
  - la discordanza resta visibile;
  - entrambi i valori originali sono conservati;
  - nessun dato sostituisce automaticamente l'altro.
- La potenza disponibile si considera valida per tutto il periodo fatturato. Una variazione contrattuale a metà periodo non è rilevata.
- Parte finale del TIC (artt. 27–34 e tabelle) letta solo in sintesi.
- Tabelle TIT, ARIM e ASOS del periodo ancora da confrontare con i file ARERA.
- Ratei dei casi contrattuali particolari (attivazione, cessazione, voltura, cambio fornitore) da completare.
- Nessun collaudo funzionale in Preview e nessun collaudo BTA6 su bollette reali.
- Valgono anche qui i limiti del §7.6: ricalcolo delle simulazioni BTA6 salvate, collaudo su bollette reali non eseguito, stato DA COLLAUDARE.

**Commit** (aggiunto il 28/11/2026, 18:04Z, su indicazione di Tony): l'attività 06 è nel commit locale `17fd1a913ddaa2632d1285efc96d16bce2683b93` (`17fd1a9`) su `controlroom/dati-ufficiali`, sopra `003c19f`. Il commit contiene il diff `attivita06-bta6-p12-decisioneA-v2.diff`, SHA-256 `d91799c9eb9dba2aa5337390c7e9e1fed8afd7d2a16cfe7b89becbddc55f145e`, autorizzato da Tony alle 17:46Z. Non è stato pubblicato: nessun push, merge o deploy.

### 7.7 Attività 06: verifica dei parametri tariffari BTA6 (28/11/2026, richiesta di Tony delle 18:04Z, solo verifica)
Base: commit `17fd1a9`. Archivi e motore non modificati. Tabella completa: `/mnt/project-files/audit/lettura/verifica-parametri-bta6.md`.

**Come è stata fatta**
- Valori archiviati: lettura in sola lettura dell'archivio regolatorio di Supabase (raccolta `regulatory-values`, ambito `NON_DOMESTIC_BT_BTA6`). Lettura eseguita il 28/11; i valori sono uguali per `tenant_piattaforma` e `tenant_energia-priva`.
- Fonti ufficiali: le tabelle numeriche ARERA (TIT 575/2025, 588/2025, 98/2026, 227/2026) esistono solo in xlsx, che da questo ambiente non si scaricano: il proxy rifiuta arera.it e il lettore web restituisce il file vuoto. Il PDF 98/2026 risponde «File non disponibile». Sono stati letti i testi PDF di 575/2025, 588/2025, 227/2026 e la relazione tecnica 227/2026: articoli e decorrenze sono verificati, i numeri no.
- Riscontro secondario: bolletta Repower reale di settembre 2026 (BT altri usi 85 kW, inviata da Tony il 27/10, `tests/repower-bill-summary-dedupe.smoke.mjs`). Stampa 2,744142 €/kW/mese per la quota potenza di rete, 1,234700 per ASOS e 0,287700 per ARIM: coincidono al sesto decimale con archivio/12 (32,9297, 14,8164 e 3,4524 €/kW/anno). È un'applicazione del distributore, non una fonte ARERA.

**Esito**
- Quota potenza di rete BTA6 2026 (TIT Tabella 3, 575/2025): 3.292,97 c€/kW/anno, convertiti in 32,9297 €/kW/anno, validi dall'1/1/2026 all'1/1/2027. Unità e decorrenza sono coerenti e il valore coincide con la bolletta di settembre. **Non verificato sulla tabella ufficiale.** Nel 2027 il calcolo si ferma (fail-closed) finché non arriva la tabella nuova.
- ARIM BTA6 (588/2025, «Tabella B»): 302,76 c€/POD/anno, 345,24 c€/kW/anno e 0,1614 c€/kWh, dall'1/1/2026 senza scadenza («OPEN_UNTIL_SUPERSEDED»).
  - Terzo trimestre: la delibera 227/2026 art. 1.3 conferma l'ARIM in vigore dall'1/1/2026. **Verificato** che il valore resta lo stesso (testo verbatim), ma non il numero.
  - Secondo trimestre (98/2026): testo non leggibile da qui. **Non verificabile.**
  - Quarto trimestre (343/2026): non letta in questo intervento. **Non verificabile.**
  - Il numero coincide con la bolletta di settembre.
- ASOS BTA6, classi 0–3 (227/2026), dall'1/7/2026 senza scadenza. Classe 0: 1.299,24 c€/POD/anno, 1.481,64 c€/kW/anno e 3,1875 c€/kWh.
  - Terzo trimestre: decorrenza **verificata** sul testo (art. 1.1 e relazione §4.1, «primo aumento» dall'1/7/2026); numeri non verificati sulla tabella. La quota potenza coincide con la bolletta di settembre.
  - Primo e secondo trimestre (588/2025 e 98/2026): **assenti in archivio** (P6, già registrato). Il motore non inventa nulla: la mancanza della serie (`REGULATORY_TIMELINE_GAP`) lascia gli oneri del periodo non determinabili.
  - Quarto trimestre: non verificato.
- Differenziazioni: per BTA6 la quota potenza di rete è unica, senza fasce né sottoclassi. ASOS dipende dalla classe di agevolazione; senza classe in bolletta si usa la classe 0 (regola di Tony del 30/10). La regola della quota potenza mese per mese (§7.6) applica a ogni mese la tariffa del segmento in cui cade, con un segmento per ogni cambio di decorrenza (test sul cambio tariffa di ottobre).

**Anomalie documentate, nessuna correzione automatica**
- A1. ARIM e ASOS sono archiviati senza scadenza. Se una delibera successiva cambiasse i valori e il refresh non la leggesse, il motore continuerebbe a usare i valori vecchi senza avviso. La rete invece scade l'1/1/2027.
- A2. Il nome nell'archivio per l'ARIM è «588/2025/R/com:Tabella B», mentre la delibera 588/2025 art. 1.3 la chiama «Tabella 6»; «Tabella B» è il nome nelle relazioni tecniche. Riguarda solo il riferimento documentale, non il valore.
- A3. Alcuni valori normalizzati portano un residuo di virgola mobile (es. 14.816399999999998 per 14,8164). Negli importi dei test non ha effetti, ma il dato conservato non è esatto.
- A4. L'ultimo refresh ARERA è del 6/11/2026: le conferme del quarto trimestre non sono state lette in questo intervento.

**Per chiudere la verifica**: confrontare cella per cella le tabelle xlsx ufficiali (TIT 2026 Tabella 3 riga BTA6; 588/2025 Tabella 6 riga BTA6; 98/2026 e 227/2026 Tabella A riga BT altri usi >16,5 kW per le classi 0–3) e il testo di 98/2026 e di 343/2026. Il refresh le legge automaticamente con i parser esistenti, oppure il produttore le carica senza modifiche da Control Room.

### 7.8 Attività 06: verifica dei parametri BTA6 con il servizio ARERA esistente (28/11/2026, soluzione 1 autorizzata da Tony alle 18:33Z)
Base: commit `17fd1a9`. Il §7.7 resta valido. Servizio, archivi e motore non sono stati modificati. Tabella finale: `/mnt/project-files/audit/lettura/verifica-parametri-bta6.md` (sezione «Verifica con il servizio ARERA»).

**Stato del servizio** (letture in sola lettura su Supabase, raccolte `official-service-runs` e `regulatory-refresh-runs`)
- Servizio dati ufficiali (branch `servizio/dati-ufficiali`, job `regulatory`), in modalità DRY_RUN. Esecuzione notturna riuscita oggi alle 03:40Z (esito OK, nessun errore, nessun download fallito); esito uguale dal 24/11.
- File ARERA scaricati oggi da arera.it, con SHA-256 uguali a quelli dei valori archiviati:
  - `575-2025-R-eel-TABELLE_TIT.xlsx`, 36.932 byte, SHA `22cd84f9163bd0a788921f8a26c9fd5ddedd7a0ea77edbbf06d714d57413de5d`;
  - `588-2025-R-com-TABELLE.xlsx`, 69.494 byte, SHA `13e3663b901afc081ee9bef61d7c4cdc653e4a9264e818e522b88364a2172b2a`;
  - `227-2026-R-com-TABELLE.xlsx`, 50.308 byte, SHA `53f937cd18b74fdda0d666537db13bb5b15b37dfcbdc157b28d243e0418eec2f`;
  - `343-26-rcom-tab1.xlsx`, 52.066 byte, SHA `d4619ea1…`;
  - `343-2026-R-com.pdf`, SHA `685691…`.
- Ultima esecuzione reale (non di prova) dell'aggiornamento ARERA: 23/11/2026, 13:27Z, comando manuale.
  - Tutti i 16 domini BTA6 di rete (quota potenza), ARIM e ASOS classi 0–3 risultano PASS sugli stessi SHA.
  - I record BTA6 sono rimasti alla versione 1 del 6/11: riletti dagli stessi file, i valori non sono cambiati.
- Parser: gli stessi dell'app (`foundation/arera-electricity-regulatory.ts`, versione del branch del servizio `84081d5`).
- Limiti del servizio che impediscono il confronto chiesto:
  - in DRY_RUN la parte ARERA legge e valida i domini, ma non riporta i valori letti né il confronto con l'archivio; il campo `acquired` contiene solo capacità e Terna;
  - in nessuna modalità registra foglio e celle (l'archivio conserva solo tabella e riga, ad es. «Tabella ASOS ufficiale 1, ASOS_CLASS_0; riga Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW»);
  - in DRY_RUN non conserva i file originali.
- Non è possibile avviare da qui un'esecuzione di prova: il comando parte solo dalla Control Room. Anche avviata, non darebbe i valori.

**Fonti normative lette in questo intervento**: delibera 343/2026/R/com del 29/09/2026, in vigore dall'1/10/2026.
- Art. 1.1: i valori ASOS «in vigore a decorrere dal 1° luglio 2026», Tabella 1 della 227/2026, «sono confermati».
- Art. 1.3: i valori ARIM «in vigore a decorrere dal 1° gennaio 2026», Tabella 6 della 588/2025, «sono confermati».
- Nessuna nuova tabella elettrica.

**Esito, in tre gruppi separati**
1. Verificato ufficialmente (testo ARERA letto):
   - decorrenze e conferme trimestrali dell'ARIM BTA6: invariata nel 3° trimestre (227/2026 art. 1.3) e nel 4° (343/2026 art. 1.3);
   - ASOS BTA6, classi 0–3: nuovi valori dall'1/7/2026 (227/2026 art. 1.1), confermati nel 4° trimestre (343/2026 art. 1.1);
   - rete 2026: tabelle TIT sostituite per il 2026 (575/2025);
   - integrità della provenienza: i valori archiviati vengono da file con lo stesso SHA-256 di quelli scaricati oggi da arera.it.
2. Riscontrato soltanto in bolletta: la quota potenza di rete 32,9297, ASOS classe 0 14,8164 e ARIM 3,4524 €/kW/anno coincidono con la bolletta Repower di settembre 2026 (§7.7). Per la regola di Tony non valgono come verifica.
3. Non verificato:
   - tutti i **numeri** di rete, ARIM e ASOS BTA6 non sono stati controllati cella per cella sul file ufficiale. Sono stati letti dal file ufficiale dal lettore automatico e riletti identici il 23/11, ma è lo stesso lettore che li ha archiviati: non è un controllo indipendente, e foglio e celle non sono registrati;
   - l'ARIM del 2° trimestre: la conferma della 98/2026 è citata nell'archivio, ma il testo da qui non si legge («File non disponibile»);
   - l'ASOS di gennaio–giugno 2026: assente in archivio (P6). Il servizio non scarica le tabelle 588/2025 (ASOS) del 1° trimestre né la 98/2026, perché il lettore archivia solo la delibera in vigore.

**Caricamento manuale da Control Room**: oggi **non è possibile** per queste tabelle. Il caricamento accetta solo la TIT Tabella 5 (energia reattiva) e i PDF GME delle fasce (`official-monitor/documents.ts`, `UPLOADABLE_DOCUMENTS`); «Dati di mercato > Carica tabella» accetta solo ARERA_TIME (`regulatory-refresh/required-tables.ts`).
Per chiudere il controllo cella per cella ci sono due strade:
- a) Tony scarica i quattro xlsx da arera.it (URL sopra e `98-2026-R-com-TABELLE.xlsx`) e li allega nel thread. Li leggo qui in sola lettura, verifico che lo SHA coincida con quello scaricato dal servizio e riporto foglio e celle;
- b) con autorizzazione, il servizio in DRY_RUN registra per ogni valore ARERA letto delibera, file, SHA, foglio, cella, valore e differenza dall'archivio.

**Rischio valori obsoleti (ARIM e ASOS senza scadenza): controllo proposto, non introdotto**
- Il refresh registra, per ogni dominio, la «copertura confermata fino a»: la fine dell'ultimo trimestre per cui ha letto una delibera che fissa o conferma il valore. Ogni conferma viene conservata con delibera, articolo e SHA del PDF (oggi: 343/2026, quindi 31/12/2026). Le date di validità dei record non cambiano.
- Nel calcolo, un mese oltre la copertura confermata non usa il valore in silenzio:
  - la voce diventa «NON VERIFICATO PER IL PERIODO» (`OFFICIAL_VALUE_MISSING:<componente>:COVERAGE_NOT_CONFIRMED`);
  - il totale resta provvisorio e la proposta definitiva è bloccata, come per la quota potenza BTA6.
- In Control Room compare un avviso quando inizia un trimestre e nessuna delibera per quel trimestre è stata letta.
- Va autorizzato a parte. Riguarda motore, refresh e Control Room.

### 7.9 Attività 06: tracciabilità di foglio e cella nel servizio ARERA (29/11/2026, soluzione 2 autorizzata da Tony alle 10:34Z, solo in locale)
Base: §7.7 e §7.8, che restano validi. Qui sono registrati solo i nuovi controlli. Modifica locale sul branch `servizio/dati-ufficiali` (base `84081d5`), non committata, non pubblicata. Rapporto completo: `/mnt/project-files/audit/lettura/tracciabilita-celle-arera.md`.

**Cosa cambia nel servizio (solo modalità DRY_RUN)**
- I parser esistenti (TIT Tabella 3, ASOS BTA6 per classe, ARIM 588 BTA6) annotano foglio, cella e testo della cella da cui prendono ogni valore. L'annotazione è un canale laterale (`withAreraCellTrace`): non cambia i valori restituiti e fuori dal DRY_RUN non registra nulla.
- Il controllo di conferma delle delibere successive (343/2026 per la 227/2026) annota PDF, SHA, esito e citazioni di 227/2026 e 588/2025.
- Il job `regulatory` in DRY_RUN aggiunge al riepilogo `areraTrace`: per ognuno dei 16 valori BTA6 (quota potenza di rete, ARIM ×3, ASOS classi 0–3 ×3) delibera, URL, file, SHA, foglio, cella, valore originale e normalizzato, unità, periodo, valore archiviato, differenza, esito. Esiti possibili: CONFORME, DIFFERENZA, NON_IN_ARCHIVIO, NON_VERIFICATO. L'archivio è solo letto.
- Nessuna modifica ad archivi tariffari, parametri, motore, CTE, formule BTA6 o versioni ufficiali archiviate.

**Controlli eseguiti in locale**
- TIT 2026 (file reale, SHA `22cd84f9…3de5d`, uguale all'archivio e al download del servizio): foglio «Tab 3», riga 15 (B15 «Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW», O15 «BTA6»), colonna dell'anno da I6 «Anno 2026».
  - Quota potenza: **I15 = 3292.97** c€/kW/anno (32,9297 €/kW/anno), archivio 3292,97, differenza 0, **CONFORME**.
  - Quota fissa E15 = 534.71 e quota energia M15 = 0.066 (testo cella «6.6000000000000003E-2»): uguali all'archivio.
  - L'unità non è letta dal parser: è assegnata dal codice. Nel file l'intestazione G5 riporta «centesimi di euro/kW per anno» (osservazione manuale, fuori dal parser).
- ARIM 588/2025, ASOS 227/2026, 98/2026 e la conferma 343/2026: **NON VERIFICATI cella per cella**. I file non sono disponibili qui: arera.it è bloccato dal proxy di questo ambiente e non sono allegati al progetto. Il servizio li legge solo online.

**Proposta di validità temporale (non introdotta)**: il rapporto riporta per ogni valore decorrenza normativa, scadenza effettiva se scritta nella fonte, ultima conferma letta, «copertura confermata fino a» (fine del trimestre dell'ultima conferma) e «periodo successivo non verificato dal». È solo un'informazione del DRY_RUN. Il motore non la legge.

**Test e controlli**: nuovo `tests/official-data-service-arera-trace.smoke.mjs` (3 gruppi PASS); suite con gli stessi 57 fallimenti della base `84081d5`; tsc 0 errori; ESLint invariato; build del servizio e build Next.js OK.
- La build Next.js ha fatto emergere un errore nella prima versione: il modulo dei parser è usato anche nelle schermate del browser e non può importare il contesto asincrono di Node. Ora lo prende solo a runtime su Node; nel browser l'annotazione è spenta. Se manca, il rapporto segna `ARERA_TRACE_UNAVAILABLE` e i valori risultano NON VERIFICATO.

#### 7.9.1 Esito della verifica prima del rilascio e decisione A (29/11/2026, 16:07Z e 16:19Z)
- Nessun Preview isolato del servizio:
  - ogni push su `servizio/dati-ufficiali` è un deployment in Production del progetto Vercel del servizio;
  - il database Supabase è condiviso;
  - anche in DRY_RUN l'handler scrive in `runtime_records` il blocco (`withJobLease`) e il rapporto di esecuzione (`recordRun`).
- Diff conservati e non applicati:
  - `soluzione2-tracciabilita-celle.diff`, SHA `0bb758a6a5195ef725bc0640fca555dcef98026dfe6f35b33164e7ddc40365aa`;
  - `registro-7.7-7.9.diff`, SHA `8fdd9f21db41ce345c744fa67c7aecb695a631ecced716b3ad8a4394e2711d20`.
- Decisione A di Tony: verifica cella per cella sui file ufficiali allegati, letti in sola lettura con i parser esistenti. Il servizio resta invariato. La TIT 2026 non si ripete (CONFORME).
- In attesa dei file: 588/2025 TABELLE, tabelle e PDF della 98/2026, 227/2026 TABELLE e PDF, 343/2026 PDF.
- Fino al loro esito restano NON VERIFICATI: ARIM, ASOS classi 0–3 e i periodi Q1–Q2. L'Attività 06 resta DA COLLAUDARE.

### 7.10 Requisito: lettura automatica di XLSX e PDF ufficiali (29/11/2026, Tony 16:28Z, solo proposta)
Documento: `/mnt/project-files/audit/lettura/proposta-lettura-xlsx-pdf-ufficiali.md`. Integra il §8 (agenti), il §7.8 (valori obsoleti) e il §7.9 (celle). Nessuna modifica al codice.

**Requisito**
- XLSX: foglio, celle, valori, unità, classificazioni, periodi, formule.
- PDF: numero e data della delibera, articoli e commi, tabelle, valori, decorrenze, modifiche, condizioni e rinvii, con pagina e testo originale.
- Verifica incrociata: un valore XLSX senza la disposizione che lo rende applicabile non è verificato; se PDF e XLSX discordano si segnala, senza scegliere una fonte.
- L'AI solo per la lettura quando serve (OCR). Aritmetica, periodi, conversioni e confronti sono deterministici. Nessun dato inventato.

**Riuso**: `official-fetch.ts` (fonti e SHA), `documents.ts` (versioni), helper XLSX e annotazione §7.9, `officialPdfPages`/`pdfTextLayer`, `decisionConfirms`, lettori AI dell'app, coordinatore §8.

**Modifiche minime proposte**, nell'ordine di autorizzazione:
1. DRY RUN senza scritture sul database, handler compreso.
2. Formule e intestazioni di unità nelle celle XLSX.
3. Lettore deterministico dei PDF regolatori (`decision-text.ts`) e verifica incrociata (`cross-check.ts`).
4. Uscita unica `OfficialDocumentReading` e pratica `DOCUMENTO_UFFICIALE` nel coordinatore, con avviso in Control Room.
5. OCR tramite AI (sempre `INCERTO`), solo con la chiave AI nel servizio, da decidere.

**Test previsti**: PDF testuali, con tabelle, digitalizzati; XLSX a più fogli e con formule; PDF+XLSX collegati; rettifiche e sostituzioni; documenti illeggibili, incompleti e discordanti; zero scritture in DRY RUN.

**Stato**: proposta da approvare. Fatti confermati e controlli aperti restano quelli dei §7.7–7.9.1.

### 7.11 Fase 1: DRY RUN senza scritture (29/11/2026, autorizzazione di Tony delle 16:34Z, solo in locale)
Modifica locale sul branch `servizio/dati-ufficiali` (base `84081d5`, sopra la soluzione 2 del §7.9), non committata, non pubblicata. Diff: `/mnt/project-files/audit/lettura/fase1-dryrun-senza-scritture.diff` (solo fase 1, SHA `99254834a4cfd503ee6a8cbdff095e87bf9a710996caffee1c705ea6911d48c4`) e `fase1-cumulativo-da-84081d5.diff` (soluzione 2 + fase 1, SHA `2731bc2a0866374fb4061eb95013cfec001b0950cc5c2c4f9898e13c72b48a8b`).

**Percorso del DRY RUN**
- `store.ts`, nuovo `dryRunBackend`: riceve dal database solo le funzioni di lettura (`get`, `list`). La funzione di scrittura non gli arriva, quindi non è raggiungibile.
- Ogni scrittura dell'esecuzione va in una copia in memoria, con le stesse regole di versione e sola aggiunta: blocco (`withJobLease`), rapporto (`recordRun`), versioni d'archivio, documenti, controlli, avvisi. Le letture vedono l'archivio reale più ciò che l'esecuzione ha scritto in memoria.
- `handler.ts`: il DRY RUN si attiva quando `OFFICIAL_DATA_SERVICE_MODE` non è esattamente `publish`, come prima, e non dipende da parametri della richiesta. Autenticazione e controlli della richiesta restano prima di qualunque accesso.
- Concorrenza: il blocco reale è letto. Se un'esecuzione reale è in corso, il DRY RUN risponde ALREADY_RUNNING senza scaricare nulla. Il blocco del DRY RUN esiste solo in memoria.
- Risposta: rapporto completo (`runId`, inizio, fine, esiti, download, errori) e `dryRun: { persisted: false, divertedWrites }`, anche in caso di errore.
- PUBLISH invariato. Invariata anche la sostituzione dei mensili autorizzata a parte (24/11, `OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY`, oggi non attiva): è un'esecuzione autorizzata che scrive, e resta com'è.

**Test**
- Nuovo `tests/official-data-service-dry-run.smoke.mjs`, 8 gruppi PASS. Usa un database simulato la cui scrittura fallisce e viene contata. Zero scritture per tutti i job, anche con download 404, fonte 503, rete interrotta, esecuzione interrotta, errore del database a metà job ed errore sul blocco. Copre anche il blocco reale rispettato, l'autenticazione invariata, il fatto che solo `publish` scrive, PUBLISH invariato, le regole della copia in memoria e gli stessi risultati dei lettori. Il test fallisce se si toglie la deviazione (prova eseguita).
- `official-data-service.postgres.mjs` su PostgreSQL 16 locale usa e getta, con la migrazione `servizio_dati` e il ruolo `svc_dati_ufficiali` (percorso reale di `database.ts`): 14 PASS. Il DRY RUN di gme, regulatory e audit-pun lascia il registro vuoto e l'archivio identico; PUBLISH pubblica come prima.
- `official-data-service.smoke.mjs`: le tre verifiche «solo blocco e rapporto» diventano «nessuna scrittura».
- Suite di 285 file: gli stessi 57 fallimenti della base. tsc 0 errori, ESLint invariato (5 errori e 47 avvisi preesistenti), build del servizio e build Next.js OK, 26 file esclusi intatti. Nessun parser XLSX/PDF modificato.

**Limiti di isolamento (restano)**
- Il DRY RUN online legge comunque il database condiviso di produzione (sola lettura) ed è eseguito dal deployment Production del servizio: un push su `servizio/dati-ufficiali` resta un rilascio in Production.
- Non esiste un Preview del servizio né un database separato. Un DRY RUN senza scritture non è isolamento.
- I DRY RUN non compaiono più nella Control Room (`service-overview.ts` legge `official-service-runs`). Il rapporto è solo nella risposta.
- Due DRY RUN contemporanei non si bloccano a vicenda (non scrivono nulla). Un'esecuzione reale avviata durante un DRY RUN non lo vede.
- Log della piattaforma Vercel: fuori dal database, invariati.

**Decisione di Tony (29/11/2026, 17:19Z)**
- La sostituzione dei mensili PUN (`OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY`) resta **spenta**: non va riattivata e non si scrive negli archivi ufficiali.
- Le due funzioni restano distinte: il DRY RUN diagnostico non scrive mai; l'aggiornamento operativo mantiene le sue regole di autorizzazione e versionamento e ora non si modifica.
- I limiti sopra impediscono di considerare completamente isolato un DRY RUN online.

**Stato**: pronto in locale, risultati delle prove invariati. Fase 2 non avviata.

### 7.12 Preview isolato del servizio dati ufficiali (29/11/2026, Tony 17:41Z, analisi e preparazione locale)
Modifica locale sopra la fase 1 (§7.11), non committata, non pubblicata. Nessuna risorsa cloud creata. Diff: `/mnt/project-files/audit/lettura/preview-isolato.diff` (solo questa parte, SHA `94629190c08def496fbe342b955cf05d450d373252fa19cbfcc9d00299454bea`) e `preview-cumulativo-da-84081d5.diff` (soluzione 2 + fase 1 + Preview, SHA `06bd96dfe8fa013757faee2afac550814c35ff4bf25264ea60fcd43dd15b628e`). SHA della fase 1 verificati e invariati.

**Architettura proposta: Preview senza database, nello stesso progetto Vercel**
- Stesso progetto `servizio-dati-ufficiali`, nuovo branch `servizio/dati-ufficiali-preview`. Vercel costruisce i branch diversi da quello di produzione come Preview: il commit `d0c0f18` è nato proprio perché il progetto costruiva Preview dal branch commerciale. Il README («solo il branch di produzione») va quindi verificato nelle impostazioni.
- Nessun database: con `VERCEL_ENV=preview` l'handler usa un archivio vuoto in memoria e non apre alcuna connessione. Il confronto con l'archivio lo faccio a parte, in sola lettura.
- Solo DRY RUN: in Preview `publish` e gli interruttori di sostituzione PUN sono rifiutati.
- Rifiuto prima di ogni download se la Preview ha variabili di database (`SERVIZIO_DATI_DB_*`, `SUPABASE_*`, `POSTGRES_*`, `PG*`, `DATABASE_URL`), `publish` o un interruttore di sostituzione. Così un errore di configurazione si vede.
- Cron: Vercel li esegue solo in Production. In più la build Preview non dichiara cron (`build.mjs`).
- Accesso: `CRON_SECRET` propria della Preview, più la protezione dei deployment Preview di Vercel (Vercel Authentication), con il token di bypass per la chiamata da terminale.
- Documenti: la Preview gira sulla stessa infrastruttura e regione (`fra1`) della produzione, che già scarica da ARERA, GME e Terna.

**Alternativa valutata e scartata ora**: un database di prova separato (nuovo progetto o branch Supabase). Richiede una nuova risorsa, migrazioni e dati copiati, e può avere costi. Non serve per le verifiche documentali.

**Configurazioni da modificare (Tony, dopo autorizzazione)**
1. Vercel, progetto `servizio-dati-ufficiali`: controllare che il branch di produzione sia `servizio/dati-ufficiali` e che non ci sia un «Ignored Build Step» che blocchi il nuovo branch.
2. Variabili `SERVIZIO_DATI_DB_URL`, `SERVIZIO_DATI_DB_PASSWORD`, `SERVIZIO_DATI_DB_CA`, `OFFICIAL_DATA_SERVICE_MODE` e quelle di sostituzione PUN solo in **Production**, togliendo Preview se presente.
3. Solo in Preview: `CRON_SECRET` nuovo e diverso, `OFFICIAL_DATA_TENANT_IDS` (facoltativo).
4. Deployment Protection attiva per le Preview; token «Protection Bypass for Automation».
5. Push del branch `servizio/dati-ufficiali-preview` (da autorizzare). Il branch di produzione non si tocca.

**Test di isolamento**
- Locali (fatti): `tests/official-data-service-dry-run.smoke.mjs`, ora 10 gruppi PASS. Si aggiungono la Preview senza database per tutti i job, il rifiuto di 13 configurazioni errate senza download né accessi, l'autenticazione prima di tutto, la Production invariata e la build Preview senza cron. Passano anche `official-data-service.smoke.mjs`, tsc 0 e la build del servizio. I 26 esclusi sono intatti.
- Online (dopo il push):
  - il deployment risulta «Preview» e quello di Production è invariato;
  - senza segreto la risposta è 401, senza bypass c'è la pagina di accesso Vercel;
  - la risposta riporta `environment: PREVIEW`, `database: NONE`, `dryRun.persisted: false`;
  - download da arera.it con SHA;
  - nessun cron nella scheda Cron della Preview;
  - con una lettura in sola lettura di `servizio_dati.registro` e delle raccolte `official-service-*`, nessuna riga nuova durante la prova.

**Costi**: nessuna risorsa nuova. Deployment Preview e poche esecuzioni manuali rientrano nel piano Vercel attuale. Nessuna API AI.

**Rischi residui**
- Configurazione Vercel fatta a mano. Se le variabili di database restano anche in Preview, la Preview si rifiuta di partire: è un blocco, non una scrittura.
- La Preview non confronta con l'archivio da sola: il confronto è un passo separato in sola lettura.
- Un futuro merge del branch Preview su quello di produzione è un rilascio in Production e va autorizzato a parte.
- La protezione Vercel e il token di bypass dipendono dalle impostazioni del piano: da verificare nel progetto.

**Stato**: preparato in locale, in attesa di autorizzazione. Fase 2 non avviata. Sostituzione PUN spenta.

**Commit locali (29/11/2026, autorizzazione di Tony delle 17:59Z, nessun push)**
- Servizio: `90a3a308b9f667fbf309a70b817aa56b6b69c160` sul nuovo branch locale `servizio/dati-ufficiali-preview`, sopra `84081d5`. Il diff del commit coincide con `preview-cumulativo-da-84081d5.diff` (SHA `06bd96df…b628e`). `servizio/dati-ufficiali` resta a `84081d5`.
- Registro: `6839599e5c8f023d872e0f24c3fffcb2958c415a` su `controlroom/dati-ufficiali` (locale), con diff uguale a `registro-7.7-7.12.diff` (SHA `e31a2f46…6ffec`).
- **Integrazione da autorizzare** (`preview-integrazione.diff`, SHA `450eff60b4f7906aa4ba46667164e1da9be1d8891fd5b394eefe7ac0c8355a61`, non committata):
  - `vercel.json` alla radice: aggiunge `servizio/dati-ufficiali-preview: false`. Senza questa riga, un push del nuovo branch creerebbe anche un Preview dell'**app commerciale**, con le sue variabili Preview e quindi l'accesso al database condiviso;
  - un test che legge TIT e PDF 343 attraverso l'handler in Preview senza database (cella I15, SHA, conferma 343) e controlla che il segreto non compaia nel rapporto: PASS.

**Integrazione di sicurezza committata (29/11/2026, autorizzazione di Tony delle 18:04Z, nessun push)**
- Rischio individuato: il progetto Vercel dell'app commerciale legge il `vercel.json` alla radice, che escludeva solo `servizio/dati-ufficiali`. Un push di `servizio/dati-ufficiali-preview` avrebbe creato anche un Preview dell'app commerciale, con le sue variabili Preview e l'accesso al database condiviso.
- Correzione: `"servizio/dati-ufficiali-preview": false` in `git.deploymentEnabled` del `vercel.json` alla radice. Commit locale `59f11283455f7b9273633463c1d1e668d7840030` sopra `90a3a308`, diff uguale a `preview-integrazione.diff` (SHA `450eff60…55a61`). `feature/access-management-v1` ha il proprio `vercel.json` e non cambia.
- Il meccanismo è applicato davvero dal progetto commerciale. Stati dei commit su GitHub:
  - commit di `servizio/dati-ufficiali` (`84081d5`, `9aba49c`): solo «Vercel – servizio-dati-ufficiali», nessun «Vercel – simulatore»;
  - commit di `feature/access-management-v1` dopo `d0c0f18` (es. `66fd2e4`): solo «Vercel – simulatore».
  La nuova esclusione usa la stessa chiave. La conferma per il nuovo branch arriverà al primo push: il commit non dovrà avere lo stato «Vercel – simulatore».
- Test: `official-data-service-arera-trace` (4 gruppi), `official-data-service-dry-run` (10 gruppi), `official-data-service`, `market-refresh` e `regulatory-refresh` (che leggono il `vercel.json`) PASS; tsc 0; build del servizio OK; 26 file esclusi intatti.
- Impostazioni Vercel ancora da verificare prima del push (elenco completo in `/mnt/project-files/audit/lettura/preview-commit-e-vercel.md`):
  - variabili del database solo su Production;
  - nessun `SUPABASE_*` residuo;
  - branch di produzione `servizio/dati-ufficiali`;
  - nessun Ignored Build Step che blocchi il nuovo branch;
  - protezione dei Preview attiva;
  - `CRON_SECRET` di Preview e token di bypass da creare.

### 7.13 Comando di collaudo della sola Preview (30/11/2026, Tony 16:23Z, solo modifiche locali e test)
**Stato**: implementato in locale, **non instradato** e non committato. Nessun push e nessun deploy. Production invariata (`servizio/dati-ufficiali` a `84081d5`, `main` a `4949ba5`). Sostituzione PUN spenta.

**Blocco sull'identità del chiamante (segnalato prima di esporre la rotta)**
- Vercel Authentication limita l'accesso ai membri del team, ma non passa alla funzione un'identità verificabile. La documentazione Vercel descrive come identità verificabile per funzione solo Vercel Passport (JWT firmato in `x-vercel-oidc-passport-token`), disponibile sul piano Enterprise e con un provider d'identità: sarebbe un meccanismo nuovo.
- Il solo controllo applicativo disponibile senza segreti nuovi è il `CRON_SECRET` della Preview, verificato lato server. Il browser però non può presentarlo senza esporlo.
- Per questo `build.mjs` e `vercel-entry.ts` **non** sono modificati: il comando non è raggiungibile online. La rotta va decisa da Tony.

**Implementazione** (`services/dati-ufficiali/src/collaudo.ts`, nuovo; `handler.ts` invariato)
- `handleCollaudo`, `POST` soltanto. Esegue nell'ordine ARERA (`regulatory&scope=arera`), GME (`gme`) e Terna (`regulatory&scope=terna`) richiamando `handle()` esistente con il segreto dell'ambiente, solo lato server. Stessi parser e stesso DRY RUN, nessuna duplicazione.
- Controlli in ordine:
  1. ambiente a runtime: fuori da `VERCEL_ENV=preview` risponde 404;
  2. metodo: risponde 405 se non è POST;
  3. chiamante: risponde 401 se manca il `CRON_SECRET` o è diverso;
  4. coerenza: risponde 500 se il branch è `servizio/dati-ufficiali`, se `VERCEL_TARGET_ENV` è diverso da `preview`, se ci sono variabili di database, publish o interruttori PUN (`previewConfigurationError`);
  5. concorrenza: un solo collaudo per istanza, altrimenti 409.
- Limiti: 270 s in tutto e 120 s per verifica (la funzione ha 300 s). Una verifica non conclusa diventa `TIMEOUT`, le successive `NON_ESEGUITO`.
- Rapporto unico con `esito`:
  - `PRONTO` se tutte le verifiche sono OK;
  - `ANOMALIE` se ci sono download falliti, errori, valori NON_VERIFICATO, timeout o verifiche non eseguite;
  - `BLOCCATO` se manca un'invariante: PREVIEW, database NONE, DRY_RUN, nulla persistito, sostituzione PUN spenta. Le verifiche successive non vengono eseguite.
  Per ogni verifica riporta HTTP, durata, invarianti, documenti, download falliti, errori, conteggi `areraTrace` e risposta completa del servizio.
- Se il rapporto contenesse il segreto, il comando risponde 500 `COLLAUDO_REPORT_CONTAINS_SECRET`, senza rapporto. Il test lo dimostra: un errore di rete con il segreto nel messaggio arriverebbe altrimenti nel rapporto.

**Test locali (30/11/2026)**
- `tests/official-data-service-collaudo.smoke.mjs`, nuovo, 10 gruppi PASS: solo Preview; coerenza a runtime; solo POST; autorizzazione; tre verifiche senza scritture; errori; timeout e risultati parziali; nessuna esecuzione contemporanea; invarianti; rotta non instradata.
- Prova a rovescio: tolto a turno ciascun controllo (ambiente, branch, POST, concorrenza, scansione del segreto), un test fallisce ogni volta.
- `official-data-service-dry-run` (10), `official-data-service-arera-trace` (4) e `official-data-service`: PASS.
- tsc 0, ESLint 0 sui file nuovi, build del servizio OK (rotte invariate), 26 file esclusi intatti.
- Diff: `collaudo-preview-comando.diff`, SHA `b38f63f2329597d5c5543eef97f08fdefc83a70e8c520f82c37fc8a6bbe6c25f`.

**Verifiche online**: nessuna. Il comando non è pubblicato, e il primo DRY RUN online della Preview (§7.12, intervento 3) non è stato ancora eseguito.

### 7.14 Chiusura della fase dati ufficiali (3/12/2026, Tony 12:45Z e 12:52Z)
**Stato**: CHIUSA lato codice e SOSPESA (Tony 12:52Z: nessuna nuova attività sui dati ufficiali, si torna all'applicazione principale). Correzioni nel commit `2f63542` sul branch `servizio/dati-ufficiali-preview`, pushato il 3/12/2026 (`15232ff..2f63542`, push riuscito). Production invariata e verificata sul remoto dopo il push: `servizio/dati-ufficiali` a `84081d5`, `main` a `4949ba5`. Logica commerciale e sostituzione PUN invariate (sostituzione spenta).

**Autorizzazione di Tony (3/12/2026 12:52Z)**: solo commit e push delle correzioni su `servizio/dati-ufficiali-preview`, dopo la verifica che il diff contenga solo le modifiche dichiarate. **Non autorizzati**: merge su `servizio/dati-ufficiali`, modifiche alla Production, `OFFICIAL_DATA_SERVICE_MODE=publish`. Vincolo: **lo storico della Control Room non va interrotto**.

**Allineamento ai commit di Tony dell'1/12/2026.** Al momento del commit il branch remoto era a `15232ff` (8 commit di Tony sopra `59f1128`), tra cui `92a0289`, che sostituisce `NON_IN_ARCHIVIO` con `FONTE_VERIFICATA` e non confronta l'archivio nella Preview (`compareArchive`). Le correzioni sono state riapplicate sopra `15232ff` adottando il modello di Tony:
- `FONTE_VERIFICATA` con archivio confrontato e nessun valore archiviato dà `aggiornamento: NUOVO`;
- quando il confronto non è previsto (Preview) o l'archivio non è leggibile, il valore resta `FONTE_VERIFICATA` con `aggiornamento: null`: la fonte è verificata, ma nulla si dice sull'archivio;
- il gruppo 5 del test ARERA è stato adeguato di conseguenza.

**Diff del commit `2f63542`** (verificato prima del commit): 4 file, +210/−14, solo quelli dichiarati sotto; `git diff --check` pulito. Le righe di `gme/job.ts` coincidono con quelle del diff locale `3ac06bdd…`. Restano fuori dal commit, solo locali: `src/collaudo.ts` e il suo test (§7.13, non autorizzati).

**Decisioni definitive di Tony (3/12/2026)**
- **ARERA**: il documento ufficiale è la fonte autorevole. Il confronto con l'archivio serve solo a dire se un dato è nuovo, invariato o da aggiornare. `NON_IN_ARCHIVIO` non è un errore normativo.
- **GME**: dal giorno 10 si cercano i documenti del mese precedente. Se non sono pubblicati, la ricerca si ripete ogni giorno, distinguendo attesa di pubblicazione, errore tecnico e documento disponibile.
- **Terna**: invariata.
- Acquisizione, verifica, archiviazione e pubblicazione restano separate. Nessuna pubblicazione di valori non letti correttamente o non applicabili. Tracciabilità delle fonti con SHA-256, validità e storico.

**Modifiche**
- `services/dati-ufficiali/src/regulatory/arera-trace.ts`:
  - nuovo campo `aggiornamento` per ogni valore: `NUOVO` (da `FONTE_VERIFICATA` senza valore archiviato), `INVARIATO`, `DA_AGGIORNARE`, `NON_PUBBLICABILE` (da `NON_VERIFICATO`); `null` se il confronto non è eseguito;
  - verifica della conversione: c€ → € divide per 100, unità attesa. Altrimenti `CONVERSIONE_NON_COERENTE` e il valore non è pubblicabile.
  - Lettura della cella, categoria BTA6, decorrenza e delibere successive di conferma erano già verificate (§7.9) e restano invariate.
- `services/dati-ufficiali/src/gme/job.ts`:
  - prima del giorno 10, ora italiana, il mese precedente non viene cercato: `INCOMPLETE` con `GME_RICERCA_DAL_GIORNO_10`;
  - ogni mese riporta `publication` con lo stato di fasce e mensile: `DOCUMENTO_DISPONIBILE`, `ATTESA_PUBBLICAZIONE`, `ERRORE_TECNICO`, `DOCUMENTO_NON_CONFORME`;
  - corretti due casi in cui un errore tecnico veniva scambiato per «non ancora pubblicato»:
    - pagina GME delle fasce irraggiungibile, ora `GME_BANDS_PAGE_UNREACHABLE`;
    - errore di rete o del server nella ricerca della newsletter, ora `GME_NEWSLETTER_DOWNLOAD`.
  - La ripetizione automatica è il cron giornaliero già esistente: nessun nuovo servizio.
- Nessuna modifica a Terna, al motore, alle CTE, all'app commerciale, al database o alla sostituzione PUN.
- Diff locale su base `59f1128` (superato dal commit): `chiusura-dati-ufficiali.diff`, SHA `3ac06bdd34b4ff9d5d342bf70992b0626bcefb5596f069d5371aa2f17a9bd0ef`.

**Test locali (3/12/2026)**
- Nuovo `official-data-service-gme-pubblicazione.smoke.mjs`, 6 gruppi PASS:
  - ricerca solo dal giorno 10;
  - attesa di pubblicazione;
  - errore tecnico distinto;
  - documento non conforme;
  - ripetizione fino a documento disponibile, con SHA;
  - classificazione.
- Prova a rovescio: tolte a turno la regola del 10, la correzione della newsletter e quella della pagina fasce, il test fallisce ogni volta.
- `official-data-service-arera-trace`: 5 gruppi PASS, compreso il nuovo «aggiornamento e conversione».
- `official-data-service`, `-dry-run`, `-collaudo`, `-newsletter-pdf`, `-punop`, `-regulatory-values`: PASS.
- tsc 0, ESLint 0 sui file toccati, build del servizio OK con rotte invariate, 26 file esclusi intatti.
- `official-data-service.postgres.mjs` non ripetuto: richiede un PostgreSQL locale e lo strato database non è stato toccato. L'ultimo esito era 14 PASS.
- **Ripetuti dopo l'allineamento a `15232ff`** (il codice è cambiato): `-arera-trace` 5 gruppi, `-gme-pubblicazione` 6 gruppi, `official-data-service`, `-dry-run`, `-newsletter-pdf`, `-punop`, `-regulatory-values`: PASS. tsc 0 (app e servizio), ESLint 0 sui file toccati, build del servizio OK (rotta solo `^/api/run$`, cron regolatorio `40 3 8 * *` di Tony), 26 file esclusi intatti. `-collaudo` non ripetuto: riguarda un file non committato e non toccato.

**Verifiche online**: collaudo browser della Preview dichiarato superato da Tony il 3/12/2026. I file JSON non sono stati allegati al thread, quindi il confronto in sola lettura con l'archivio non è stato eseguito qui.

**Esito del push**: riuscito. Vercel ha creato due deployment Preview del commit, entrambi completati: `servizio-dati-ufficiali` e `simulatore`. Il secondo esiste perché il commit di Tony `2aa6070` ha riattivato in `vercel.json` la Preview dell'app commerciale per questo branch; non è un effetto delle correzioni.

**Limitazioni aperte (fase sospesa)**
1. **Rilascio in Production del servizio non autorizzato e bloccato**. Il merge su `servizio/dati-ufficiali` porterebbe la fase 1, con cui i cron in prova non scrivono più lo storico delle esecuzioni: interromperebbe lo storico della Control Room, che Tony ha vietato. Prerequisito: la modalità CONTROLLO (intervento 2, solo progettata). Fino ad allora la Production del servizio resta a `84081d5`, con le regole GME e ARERA precedenti.
2. **Archiviazione automatica non attiva**: richiede `OFFICIAL_DATA_SERVICE_MODE=publish` in Production, non autorizzato. Il servizio è in prova e non archivia nulla.
3. **Collaudo browser**: dichiarato superato da Tony; i JSON non sono stati allegati, quindi il confronto con l'archivio non è stato eseguito.
4. **Comando di collaudo** (§7.13): solo locale, non committato, non instradato.
5. **Test PostgreSQL** non ripetuto (strato database non toccato).
6. Questo registro è aggiornato solo in locale su `controlroom/dati-ufficiali`: il commit del registro non rientra nell'autorizzazione del 3/12.

### 7.15 Consolidamento del codice in un unico ramo Preview (3/12/2026, autorizzazione di Tony delle 13:08Z, passi 1–5)
**Ramo di destinazione**: `feature/access-management-v1` (Preview dell'app, PR #23), da `66fd2e4`. Lavoro nel worktree della linea locale, mai nel checkout principale (fermo a `454f8e1` con i 26 file esclusi, verificati intatti con gli SHA prima e dopo). Proposta: `/mnt/project-files/audit/consolidamento/proposta-consolidamento-2026-12-03.md`.

**Commit integrati, storico conservato (nessun commit riscritto)**
1. Linea locale sopra `66fd2e4`, in avanzamento lineare: `cb205f6`, `ad7c37d`, `311169c`, `003c19f`, `17fd1a9` (quota potenza BTA6 mese per mese e correzione alla radice di P12), `6839599`.
2. `56b9e47`: registro v14–v16.
3. `1202236`: merge di `servizio/dati-ufficiali-preview` a `2f63542` (servizio dati ufficiali e 8 commit di Tony dell'1/12). Unico conflitto `services/dati-ufficiali/vercel.json`: tenuta la build del servizio, con `git.deploymentEnabled` a `false` per `feature/access-management-v1` e `main`. Il branch di Production del servizio (`servizio/dati-ufficiali`, `84081d5`) non cambia.
4. `d84332e`: correzione «PUN solo dall'archivio ufficiale GME» approvata il 20/11 e mai committata (3 file più il test `bill-pun-gme-display`). Solo visualizzazione; sostituzione PUN invariata (spenta).

**Verifiche prima del push**
- tsc: 0 errori.
- ESLint su `app`: 5 errori e 28 avvisi, identici alla linea locale. Progetto intero: un avviso in più (`no-unused-vars` in `tests/official-data-service.postgres.mjs`), già presente nel branch del servizio.
- Suite completa: 239 PASS e 61 FAIL. Rispetto alla prova di unione (238 PASS / 61 FAIL) c'è un PASS in più, il test PUN; i 61 falliti sono gli stessi, con le stesse cause (ambiente, `var/`, fixture mancanti). Nessuna regressione.
- `next build`: riuscita, con l'avviso preesistente su `next.config.ts`.
- Vercel: il progetto dell'app distribuisce questo branch solo in Preview (Production è `main`; le cron valgono solo in Production). Il progetto del servizio è escluso da `services/dati-ufficiali/vercel.json`. Il `vercel.json` di root arriva da Tony (`1c28aa4`: controllo regolatorio il giorno 8, solo Production; `2aa6070`: Preview dell'app anche per `servizio/dati-ufficiali-preview`).

**Esito del primo push (3/12/2026 13:14Z)**: `66fd2e4..1cae53a` su `feature/access-management-v1`, un solo push. Preview dell'app `simulatore` **Ready** (stato GitHub success). `main` (`4949ba5`), `servizio/dati-ufficiali` (`84081d5`) e `servizio/dati-ufficiali-preview` (`2f63542`) invariati sul remoto. **Problema residuo**: il progetto `servizio-dati-ufficiali` ha comunque tentato un deployment di questo branch, finito in **Error**; nessuna versione del servizio è stata pubblicata e la sua Production non è coinvolta. La forma per branch di `git.deploymentEnabled` non ha avuto l'effetto della forma `false` usata prima su questo branch (`d0c0f18`), che il servizio ignorava. **Correzione (autorizzazione di Tony delle 13:18Z, secondo push)**: `services/dati-ufficiali/vercel.json` su questo branch torna a `"git": {"deploymentEnabled": false}`, con la build del servizio invariata. Prova prima del push, dagli stati GitHub dei commit:
- su `feature/access-management-v1`, prima di `d0c0f18` (senza il blocco: `5336cdf`, `5da29d2`) il servizio veniva distribuito; da `d0c0f18` a `66fd2e4`, con `false`, solo `Vercel – simulatore`;
- i branch del servizio usano il proprio `vercel.json`, senza blocco: `84081d5`, `9aba49c`, `59f1128`, `15232ff`, `2f63542` hanno tutti `Vercel – servizio-dati-ufficiali` riuscito. Vercel legge la configurazione dal commit distribuito, quindi questo file non tocca i branch del servizio.

**Restano fuori**: i 26 file esclusi (motore V3, Passo 1), `services/dati-ufficiali/src/collaudo.ts` e le bozze superate del checkout principale. P12 resta **MITIGATO NON RISOLTO** finché la correzione alla radice non è collaudata in Preview. Da riconciliare all'integrazione del Passo 1: `tests/official-monitor.smoke.mjs`, uno dei 26 esclusi, cambiato dal servizio dopo la base.

### 7.16 Correzioni del collaudo di `cbbdd72`: periodi, BTA6 e P12 (3/12/2026, autorizzazioni di Tony delle 13:53Z e 14:04Z)
**Origine**: collaudo del percorso commerciale sulla Preview `cbbdd72` (`/mnt/project-files/audit/collaudi/2026-12-03/collaudo-percorso-cbbdd72.md`), problemi 1 e 2, più il difetto grafico della data finale. Rapporto della correzione locale: `/mnt/project-files/audit/collaudi/2026-12-03/correzione-periodi-p12.md`.

**Semantica dei periodi (invariata)**: il periodo salvato ha due forme. Le date stampate tengono l'ultimo giorno fatturato, incluso («01/08/2026 - 31/08/2026» → `2026-08-31`). I nomi di mese finiscono il primo giorno del mese dopo, escluso («Agosto 2026» → `2026-08-01`, `2026-09-01`). Il motore (`simulationPeriodOf`) leggeva già bene entrambe le forme e non cambia.

**1. Periodi di fatturazione e BTA6.** `lastBilledDay` e `billedMonths` in `bta6-power-basis.ts`: una fine al giorno 1, dopo un inizio precedente, è la forma esclusiva, e l'ultimo giorno fatturato è il giorno prima. È la stessa lettura del motore, verificata da un test su tutte le forme. La usano:
- la quota potenza BTA6 nella lettura (`bill-field-trace.ts`) e nel contesto della simulazione (`bill-driven.ts`);
- l'archivio bollette, cioè mese di archivio e mesi di competenza (`bill-archive-month.ts`, `bill-archive.ts`).

Prima una bolletta «Agosto 2026» contava anche settembre: per francesco (`f47d8208`, 22 kW) settembre risultava non determinabile e la bolletta era archiviata a settembre. Periodi parziali e plurimensili restano invariati, e le bollette salvate sono corrette senza rilettura.

**2. P12.** `lineKw` in `bta6-power-basis.ts` è usata dalla regola BTA6, dal completamento del profilo e dal controllo della lettura. Oltre al numero semplice legge due forme:
- «N kW x/per M mese/mesi» solo con M = 1;
- «N / 1» solo se l'unità della riga è €/kW/mese e la riga conferma un mese, con un periodo stampato di un solo mese oppure, senza periodo, con kW × prezzo = importo. Un periodo di più mesi la contraddice.

Restano bloccati «per 0 mesi» (`3aafa4a1`), «x 2», «/ 2» e le letture illeggibili («1l,4», «3l5»), e una sola riga ambigua blocca tutta la bolletta. Mercuri (`3475a6bf`) e Pappalardo (`5f6b29bb`) passano da bloccati a 14,5 kW e 9,26 kW. Smile 070789E è invariato.

**3. Data finale mostrata.** `billDisplayEnd` e `formatBillDisplayPeriod` in `ui/format.ts`: si toglie un giorno solo dalla forma esclusiva. Prima la schermata della bolletta e il pannello di simulazione (`BillDrivenSimulationPanel.tsx`) mostravano «31/08» come «30/08». Il flusso di simulazione rapida (`QuickQuoteFlow`), che rende prima esclusiva ogni fine, e la proposta, che usa il periodo di simulazione, erano già corretti e non cambiano.

**Test**: nuovi `tests/bta6-real-formats-periods.smoke.mjs` (periodi, francesco, Mercuri, Pappalardo, formati ambigui) e `tests/bill-period-end-display.smoke.mjs` (data finale mostrata).
- tsc: 0 errori.
- ESLint su `app`: 5 errori e 28 avvisi, identici.
- Suite: 241 PASS e 61 FAIL, cioè gli stessi 61 di `cbbdd72` con gli stessi messaggi; i 2 PASS in più sono i test nuovi.
- `next build`: riuscita.
- Prima e dopo sulle 30 bollette archiviate, con righe e periodi letti con sole SELECT: 9 cambiano come descritto, 21 restano identiche.

Nessuna modifica a motore, CTE, PUN, servizio dati ufficiali, database o Vercel. I 26 file esclusi sono intatti.

**Commit**: `8976dd1` (codice, test e registro), più il commit di questa riga; un solo push su `feature/access-management-v1` da `cbbdd72`.

**Stato**: P12 resta **MITIGATO NON RISOLTO** finché la correzione non è collaudata in Preview.

### 7.17 Schermata «Dati letti» ed esito del confronto economico (3/12/2026, autorizzazione di Tony delle 14:53Z)

**A. Passo 2 — Dati letti** (richiesta delle 14:36Z):
- tutti i valori letti sono visibili subito nei quattro riquadri; il blocco «Altri dettagli» non è più ripiegato;
- tolte dalla schermata le sezioni «Correggi i dati letti», «Rileggi le voci della bolletta» e «Collega la fattura di dettaglio»;
- restano visibili l'avviso di una nuova lettura da verificare, la fattura di dettaglio collegata, gli avvisi di affidabilità e il riquadro «Completa i dati mancanti», che compare solo quando manca un dato necessario a «Cerca le CTE utilizzabili».

**B. Interfaccia e confronto economico** (richiesta delle 14:41Z):
- il campo della motivazione accanto a «Mostra»/«Autorizza» e «Annulla» è un'area di testo che va a capo e non è mai coperta dai pulsanti, anche su telefono;
- `app/lib/quote/economic-outcome.ts` è l'unica regola dell'esito: «Risparmio», «Maggior costo», «Nessuna differenza» (sotto mezzo centesimo) e «Confronto non determinabile»;
- la regola vale per la tabella dei costi, le schede, le percentuali, il badge «La più conveniente» (solo con un risparmio reale), le offerte nascoste e la proposta PDF;
- con esiti diversi nelle righe l'intestazione è «Differenza economica» e ogni riga dice il proprio esito; importi sempre positivi; tolti i € doppi;
- le formule non cambiano: risparmio = attuale − offerta.

Caso reale ELIOS EE20365/2026: maggior costo di 4,14 € sul periodo, 2,49 € sul ricorrente, 0,97 € sulla media mensile e 13,34 € sull'annuale, mai indicato come risparmio. Test nuovo: `tests/economic-outcome-labels.smoke.mjs`.

Suite: 242 OK / 61 FAIL, con gli stessi 61 di prima; tsc senza errori; ESLint invariato (33 problemi); build riuscita. Nessuna modifica a lettura AI/OCR, motore, CTE, PUN, database, servizio dati ufficiali, Vercel o Production. I 26 file esclusi sono intatti.

**Commit**: uno per la schermata «Dati letti» e uno per interfaccia, confronto e registro; un solo push su `feature/access-management-v1` da `9fcea0f`.

### 7.18 Restyling della schermata «Dati letti» (3/12/2026, richiesta di Tony delle 15:12Z, autorizzazione delle 15:35Z)

- Non sono più mostrati:
  - «Altri avvisi della lettura» (avvisi non bloccanti);
  - «Provenienza e affidabilità dei dati letti»;
  - la legenda «calcolato dal simulatore · gli altri valori sono quelli stampati in fattura» con l'asterisco.

  Fonti, pagine, affidabilità e avvisi restano nella traccia della bolletta (`fieldTrace`); il componente `BillFieldTable` resta nel codice ma non è usato in questa schermata.
- Restano visibili:
  - i dati indispensabili mancanti o non validi e «Da confrontare con la bolletta», nel riquadro subito sopra i dati;
  - «da verificare» accanto al valore interessato;
  - l'etichetta discreta «calcolato» accanto al dato calcolato;
  - l'avviso di nuova lettura, la fattura di dettaglio collegata e «Completa i dati mancanti».
- I quattro riquadri si chiamano Fornitura, Consumi e potenza, Contratto attuale e Costi della bolletta. Cambia solo il nome mostrato: le sezioni di `lib/ui/bill-read-details.ts` restano invariate.
- Tutti i dati restano in vista, senza pannelli espandibili; la classificazione del simulatore segue nella stessa griglia, con il suo nome.
- Grafica:
  - fondo bianco, bordo sottile, angoli di 10 px;
  - titoli in blu istituzionale, etichette discrete, valori a 14,5 px;
  - ambra solo per «da verificare».
- Disposizione: griglia 2×2 su computer, un riquadro per riga sotto 860 px, un dato per riga sotto 640 px.
- «Cerca le CTE utilizzabili» è invariato.
- Rimosse le regole duplicate `.quote-flow .bill-read-*`, che sovrascrivevano lo stile.

Controlli:
- suite 242 OK / 61 FAIL, con gli stessi 61 di prima;
- tsc senza errori;
- ESLint invariato (33 problemi);
- build riuscita;
- 26 file esclusi intatti.

Nessuna modifica a lettura AI/OCR, motore, CTE, database, dati ufficiali, Vercel o Production.

Limite noto: gli errori bloccanti non sono collegati al singolo campo, perché la traccia e i riquadri usano nomi di campo diversi.

### 7.19 Indicatore di elaborazione e diciture PUN GME (3/12/2026, richiesta di Tony delle 16:18Z, autorizzazione delle 16:24Z)

**Indicatore di elaborazione.** Riusa `ActivityIndicator`, `OperationSteps` e l'orologio condiviso `useNow`, senza nuovi timer.
- «Apertura della bolletta in corso» e «Calcolo del confronto economico per questa bolletta» sostituiscono i puntini fissi con l'indicatore animato e il tempo trascorso.
- Il tempo compare dal primo secondo.
- Caricamento, estrazione e controlli: invariati, perché già con fasi, spunte, tempi, errori e «non risponde».
- Senza risposta oltre `LONG_WAIT_MS` (90 s, la stessa soglia dell'analisi bolletta), `slowWaitText` mostra in ambra che la richiesta è ancora in attesa e si può riprovare. Il tempo da solo non è mai un errore (Tony 24/11, vincolo 4); gli errori veri restano dalla risposta.
- Nessuna percentuale e nessun avanzamento simulato. I processi sottostanti sono invariati.

**Diciture PUN GME** («Contratto attuale»).
- «PUN GME mensile (monorario)» e «PUN GME per fasce» riportano solo «Dati da fonti ufficiali GME», e solo quando ogni mese della bolletta ha il dato ufficiale verificato (`currentSpread.referenceSources`).
- Un mese assente dice «Non presente nell'archivio ufficiale GME». La riga di riserva «PUN GME del mese di riferimento» è invariata.
- Restano valori, unità, mesi ed etichetta «calcolato». Fonti, versioni e PUN dichiarato restano nei dati della bolletta.
- Tolto dalla nota il confronto con il PUN del venditore (`declaredPunComparison`); il PUN del venditore resta sulla sua riga.

Controlli: suite 242 OK / 61 FAIL, con gli stessi 61 di prima; tsc senza errori; ESLint invariato; build riuscita; 26 file esclusi intatti.

Nessuna modifica a OCR/AI, motore, CTE, logica PUN, database, servizio dati ufficiali, Vercel o Production.

Limite noto: le richieste non hanno un tempo massimo lato client; l'avviso segnala il ritardo ma non interrompe la richiesta.

### 7.20 Modulo Clienti, passi 1 e 2 (3/12/2026, richiesta di Tony delle 16:57Z, autorizzazione delle 17:06Z)

**Schermata Clienti** (`CustomerRegistryPanel.tsx`, voce «Clienti» del menu per vendita, amministratore e responsabile aziendale).
- Ricerca per nome, ragione sociale, codice fiscale, partita IVA o POD; schede «Clienti» e «Bollette da collegare»; pulsante «Nuovo cliente».
- Scheda cliente con quattro riquadri: Anagrafica, Punti di fornitura (POD/PDR, aggiunta e cambio intestatario), Bollette collegate con «Apri per simulare», Simulazioni e proposte; storico delle modifiche.
- «Apri per simulare» porta alla sezione Simulazione e riapre la bolletta (`openRequest` di `QuickQuoteFlow`).

**Riquadro «Cliente» in «Dati letti»** (`CustomerBillLink.tsx`).
- Propone solo ciò che il server trova (POD letto, codice fiscale o partita IVA, `suggestedCustomerIds`); collegamento («Collega») o creazione («Crea cliente dai dati letti») solo dopo «Conferma collegamento» / «Conferma creazione».
- Se il cliente con lo stesso identificativo non ha il POD della bolletta, chiede di aggiungerlo prima dalla scheda cliente. Doppioni rifiutati dal server (`CUSTOMER_ALREADY_REGISTERED`, `SUPPLY_ALREADY_REGISTERED`, `BILL_SUPPLY_MISMATCH`).
- Facoltativo: la simulazione prosegue senza cliente collegato e anche se l'anagrafica non si legge.

Lato server invariato: `/api/customers`, `registry.ts`, permessi e separazione tra aziende già esistenti; in sola lettura il riquadro e la schermata non mostrano i pulsanti di modifica.

**Limite di scalabilità da correggere prima del rilascio commerciale:** `/api/customers` carica tutte le bollette visibili e oltre `MAX_BILLS` = 500 (`app/api/customers/route.ts`) risponde 503 `CUSTOMER_REGISTRY_TOO_LARGE`; serve paginazione o ricerca lato server. Non affrontato in questo intervento per decisione di Tony.

Da fare: passo 3 (storico con offerta, esito e PDF) e passo 4 (eliminazione della bolletta dalla scheda cliente e rimozione del collegamento orfano, oggi `deleteArchivedBill` non lo toglie). Collaudo in Preview su dati reali.

Controlli: suite 243 OK / 61 FAIL, con gli stessi 61 di prima; tsc senza errori; ESLint invariato (33 segnalazioni); build riuscita; 26 file esclusi intatti.

Nessuna modifica a OCR/AI, motore, CTE, PUN, database, servizio dati ufficiali, Vercel o Production.

### 7.21 Acquisizione automatica dei clienti e voce «Azienda» (3/12/2026, richiesta di Tony delle 17:25Z, autorizzazione delle 17:51Z)

**Garanzie verificate prima dell'automazione.**
- Il collegamento bolletta/cliente era già sicuro: un record per bolletta, inserito solo se libero.
- Creazione cliente e aggiunta POD controllavano i doppioni leggendo e poi scrivendo, quindi due richieste contemporanee potevano creare due record.
- Correzione senza migrazione: cliente con codice fiscale o partita IVA e ogni POD/PDR ricevono un id derivato da azienda e identificativo. `runtime_put_record` e la chiave primaria esistente accettano un solo inserimento per id.
- I record già esistenti mantengono il loro id.

**Acquisizione automatica** (`app/lib/customers/acquisition.ts`, `autoAcquireBill` in `registry.ts`, azione `AUTO_ACQUIRE`).
- Parte dopo la conferma dei dati («Cerca le CTE utilizzabili»), cioè sulla versione approvata, con i permessi e il perimetro dell'utente.
- Collega, aggiunge il POD o crea il cliente solo con corrispondenza certa. Codice fiscale e partita IVA devono avere il carattere di controllo corretto.
- Va in verifica manuale, senza scrivere nulla:
  - intestatario, POD o identificativo non letti o non validi;
  - POD di un altro intestatario;
  - stesso POD letto con identificativi diversi;
  - stesso identificativo con nome diverso;
  - possibile omonimia;
  - più clienti con lo stesso identificativo;
  - cliente fuori perimetro o non modificabile.
- Non sposta mai una bolletta già collegata. Ripetere non cambia nulla; con richieste concorrenti ricalcola sul dato aggiornato.
- Audit e storico sono marcati «automatico».
- «Bollette da collegare» diventa «Bollette da verificare» (solo eccezioni, con motivo).
- Le bollette confermate prima di oggi compaiono in «Pronte per il collegamento automatico» e si collegano una alla volta: nessuna associazione massiva.
- Stato in database (sola lettura): 34 bollette di Energia Priva, 17 confermate, nessun cliente né collegamento.

**Voce «Azienda».**
- I dati e il logo del 31/10 (`0d9cc5f`, record `company-profiles`) passano dalla testa di «Proposte» a una voce propria per l'amministratore aziendale.
- Salvataggio con controllo di versione (409 se un altro amministratore ha salvato) e audit `COMPANY_PROFILE_UPDATED` prima della scrittura.
- Il PDF usa il profilo per la testata. Il «Fornitore» dell'offerta resta il venditore indicato nella CTE.

**Attività aperte** (non implementate per decisione di Tony):
- Congelare logo e dati aziendali al momento della creazione della proposta. Oggi il PDF riscaricato usa l'anagrafica attuale, quindi una modifica successiva altera i PDF storici.
- Campi aziendali mancanti: PEC, codice fiscale distinto dalla partita IVA, sede legale, REA, capitale sociale.

Controlli: suite 245 OK / 61 FAIL, con gli stessi 61 di prima (nuovi test `customer-acquisition` e `company-profile-area` superati); tsc senza errori; ESLint invariato (33 segnalazioni); build riuscita; 26 file esclusi intatti.

Nessuna modifica a OCR/AI, formule economiche, CTE, PUN, servizio dati ufficiali, database (nessuna migrazione), Vercel o Production.

### 7.22 Control Room: abbonamento e stato delle aziende, sola lettura (4/12/2026, richieste di Tony delle 10:22Z e 10:34Z)

**Vista implementata** (non pubblicata).
- In Accessi, scheda di ogni azienda, visibile solo al proprietario della piattaforma (ADMIN di `tenant_piattaforma`), c'è il riquadro «Abbonamento e stato».
- Contenuto: stato abbonamento (pagato, non pagato, scaduto, da verificare), decorrenza, rinnovo, scadenza, agenti e subagenti attivi rispetto al limite, amministratori, stato operativo.
- Oggi abbonamento, date e limiti non sono registrati: compaiono come «Non disponibile» o «non definito». Lo stato operativo è «Attiva (nessuno stato registrato)».
- I dati vengono da `GET /api/access/companies`, che calcola il riepilogo dopo il controllo del proprietario (`listCompanies`), in sola lettura. Modello in `app/lib/access/company-subscription.ts`.
- «Sospendi azienda» e «Riattiva azienda» sono disattivati. Non esiste alcuna operazione server per sospendere o riattivare un'azienda: la route espone solo elenco e creazione.
- La sospensione automatica è definita ma spenta (`AUTOMATIC_SUSPENSION_ENABLED = false`), in attesa di regole contrattuali e accertamento dei pagamenti.

**Rischio: database condiviso tra Preview e Production.**
- Preview (`feature/access-management-v1`) e Production (`main` a `4949ba5`) usano lo stesso database Supabase (`simulatore-ee-recovery`).
- Un blocco basato solo su un nuovo campo «stato azienda» fermerebbe la Preview ma non Production, che non lo conosce. Per lo stesso motivo, qualunque scrittura fatta dalla Preview (account, iscrizioni, sessioni, record) vale subito anche per Production.
- La sospensione effettiva va quindi fatta su ciò che entrambe le versioni già controllano:
  - iscrizioni `runtime_memberships` a `SUSPENDED` (valore già ammesso dal vincolo della tabella);
  - revoca delle sessioni aperte;
  - stato precedente di ogni account salvato per la riattivazione.
- Va collaudata su un'azienda di prova e autorizzata a parte. Piano in `audit/collaudi/2026-12-04/control-room-sospensione-aziende.md`.

Controlli: vedi il rapporto del 4/12. Nessuna sospensione, riattivazione, automatismo o scrittura sul database; nessuna modifica a OCR/AI, motore, CTE, PUN, servizio dati ufficiali, Vercel o Production.

### 7.23 Control Room: gestione degli abbonamenti delle aziende (8/12/2026, richiesta di Tony delle 18:32Z; verifica e commit 9/12/2026)

**Committato** sulla base `fec20d4` con un solo push su `feature/access-management-v1` (autorizzazione di Tony del 9/12, 09:31Z), solo Preview. Production invariata a `4949ba5`.
- Nel riquadro «Abbonamento e stato» il proprietario della piattaforma registra e modifica: stato del pagamento, decorrenza, scadenza, rinnovo, numero massimo di agenti e di subagenti, note amministrative. Ogni campo può restare vuoto: resta «Non disponibile». Nessun valore predefinito, mai «Pagato» automatico.
- Agenti e subagenti mostrati come registrati, con attivi e sospesi distinti; solo gli attivi occupano un posto del limite.
- Servizio: `app/lib/access/company-contract.ts`; route `GET/PUT /api/access/companies/subscription`, solo proprietario (ADMIN di `tenant_piattaforma`), versione attesa obbligatoria per le modifiche (nessuna sovrascrittura di modifiche concorrenti).
- Storico: raccolta append-only `company-subscription-history`, una voce per versione del contratto con data, operatore, campi cambiati, valori precedenti e successivi, catena SHA-256; la verifica segnala voci alterate, mancanti o un contratto cambiato fuori dallo storico. Anche evento di audit `COMPANY_SUBSCRIPTION_CHANGED`.
- Limiti lato server in `createAccount`, `setAccountStatus` (solo riattivazione) e `changeAccountLevel` (passaggio ad agente o subagente): prenotazione del posto in `company-seat-ledger` con versione ottimistica prima di scrivere l'account; di due richieste concorrenti sull'ultimo posto una sola passa; prenotazioni non rilasciate scadono dopo 5 minuti. Limite vuoto = nessun blocco. Chi è già attivo oltre un limite abbassato resta attivo.
- Nessuna integrazione di pagamento, sospensione aziendale, blocco per mancato pagamento o rinnovo automatico. Lo stato del pagamento non tocca lo stato operativo.

**Database condiviso.** Nessuna migrazione: tre nuove raccolte (`company-subscriptions`, `company-subscription-history`, `company-seat-ledger`) nella tabella esistente `runtime_records`, scritte con `runtime_put_record` già esistente. Production (`main` a `4949ba5`) non ha la gestione accessi né queste raccolte: non le legge e non può creare agenti aggirando i limiti.

**Verifica mirata del 9/12.**
- Correzioni: un limite alterato fuori dall'app (non intero) blocca la creazione con `ACCESS_CONTRACT_LIMIT_INVALID` invece di essere letto in modo permissivo; nel codice lo storico espone solo lettura e aggiunta.
- Integrità verificabile, non immutabilità: chi amministra il database (postgres, service_role) può modificare le righe e ricalcolare la catena SHA-256, che non usa chiavi segrete. Rafforzamenti possibili, solo proposti e da autorizzare (migrazione): trigger che vieti UPDATE/DELETE sulla raccolta, HMAC con chiave solo su Vercel, ancoraggio esterno periodico dell'ultima impronta.
- Limite ridotto sotto gli attivi: nessuno viene sospeso; «oltre il limite» visibile; creazioni e riattivazioni rifiutate finché gli attivi non scendono sotto il limite. Collaudata la concorrenza mista (riattivazioni, creazione e cambio ruolo sull'ultimo posto: uno solo passa).
- Ambiente dei test: senza `npm ci` in `services/dati-ufficiali` falliscono 4 test `official-data-service*` (242/65 invece di 246/61).

Controlli: nuovo `tests/company-subscription-contract.smoke.mjs` (12 gruppi PASS); aggiornato `tests/company-management.smoke.mjs`; suite 247 PASS / 61 FAIL contro 246/61 di `fec20d4`, stessi 61 per file e causa; tsc 0 errori; ESLint invariato (59 su tutto il progetto); build riuscita.

### 7.24 Control Room: scheda azienda riorganizzata (9/12/2026, richieste di Tony delle 10:05Z e 12:53Z, commit autorizzato alle 13:36Z)

**Solo interfaccia** (`AccessPanel.tsx`, `globals.css`, test). API, dati, permessi, limiti e logica degli abbonamenti invariati.
- Intestazione con «Azienda selezionata», nome, tenant, amministratore, stato operativo e «Chiudi scheda»; su computer resta fissa durante lo scorrimento.
- Su telefono (≤560 px) l'intestazione completa non è fissa: durante lo scorrimento la sostituisce una barra di una riga (40 px) con nome e stato, che non occupa spazio nella pagina; i campi messi a fuoco si fermano sotto la barra.
- Quattro sezioni: Azienda; Contratto e pagamenti (stato del pagamento, date, note, «Registra/Aggiorna contratto»); Servizi e licenze (attivi, sospesi, massimo, stato del limite); Stato operativo (Sospendi e Riattiva disattivati, storico).
- Piano, importo e servizi aggiuntivi non mostrati: non gestiti dal sistema.
- Azienda sempre esplicita: modulo, pulsante di salvataggio, conferma («Contratto di … salvato (versione N)») e storico la nominano.

Controlli: `tests/company-management.smoke.mjs` con i gruppi della scheda e della barra compatta; tsc 0 errori; ESLint invariato (59); build riuscita; suite 247 PASS / 61 FAIL, stessi 61 di `359e485`. Layout verificato con browser a 1440×900 e 390×844 su dati locali di prova.

Residui: Partita IVA e indirizzo dell'azienda (profilo dell'amministratore aziendale) non leggibili dal proprietario senza una nuova API; operatore dello storico come codice utente; barra principale dell'app alta circa 180 px su telefono, fuori dalla scheda.

### 7.25 Control Room: contratto e pagamenti (9–10/12/2026, richieste di Tony del 9/12 14:01Z e del 10/12 12:46Z, commit autorizzato il 10/12 alle 13:03Z)

**Contratto** (`company-contract.ts`, `company-subscription.ts`): nuovi campi facoltativi `contractId` (max 60 caratteri), `feeCents` (canone in centesimi interi), `billingPeriod` (mensile, trimestrale, semestrale, annuale); note rinominate «Note e condizioni commerciali». Vuoto = «Non disponibile»; nessun importo, piano o data proposti dal sistema; un canone non crea periodi né pagamenti. Le voci di storico precedenti, senza i nuovi campi, si verificano ancora (campi mancanti letti come assenti).

**Pagamenti** (`company-payments.ts`, rotta `GET/POST /api/access/companies/payments`, solo proprietario della piattaforma, azienda verificata a ogni richiesta):
- PERIODO (competenza, importo dovuto, scadenza facoltativa, note) legato all'identificativo del contratto; un periodo per contratto e date.
- INCASSO (importo, data non futura, modalità, riferimento, note), sempre `REGISTRAZIONE_MANUALE` con `bankVerified: false`; doppio invio dello stesso modulo registrato una volta; incasso identico (importo, data, riferimento) solo con conferma esplicita.
- RETTIFICA (correzione o annullamento) con motivo obbligatorio, valori prima/dopo, operatore e data; revisione attesa contro modifiche concorrenti; le date di competenza non cambiano; un periodo con incassi validi non si annulla. Nessuna cancellazione.
- Saldo e stato per periodo (pagato, scaduto, parzialmente pagato, non pagato) e **stato unico dell'azienda** calcolato dai periodi validi; senza periodi «Da verificare». Lo stato scelto a mano sui contratti precedenti resta nel record e nello storico, non è più mostrato né modificabile e viene rimandato invariato al salvataggio.
- Integrità: voci numerate 1..N per azienda, ciascuna con l'hash della precedente; record di testa (`company-payments-head`) con numero e hash dell'ultima voce, usato anche come blocco di scrittura per azienda (scadenza 30 s). Rilevati: importo alterato, voce mancante in mezzo, **ultima voce o ultima rettifica rimossa**, testa mancante. È un controllo di integrità, non immutabilità: chi scrive direttamente nel database può riscrivere voci e testa insieme.
- Audit: `COMPANY_PAYMENT_PERIOD_REGISTERED`, `COMPANY_PAYMENT_RECEIPT_REGISTERED` (con `bankVerified: false`), `COMPANY_PAYMENT_ENTRY_CORRECTED`.

**Licenze**: colonna «Posti disponibili»; i controlli dei limiti lato server sono invariati. Correzione: su Supabase i conflitti di scrittura arrivano come `P0001`/`23505`; ora sono riconosciuti (`isWriteCollision`), quindi la riserva dei posti riprova correttamente e il salvataggio concorrente del contratto risponde «modificato da altri» invece di un errore generico.

**Database**: nessuna migrazione; collezioni nuove `company-payments` e `company-payments-head` nella tabella esistente `runtime_records`, sconosciute a main (`4949ba5`). Nessuna sospensione, rinnovo, incasso o addebito automatico.

Controlli: `tests/company-payments.smoke.mjs` (nuovo), `company-subscription-contract` e `company-management` estesi; tsc 0 errori; ESLint invariato (59); build riuscita; suite 248 PASS / 61 FAIL, stessi 61 di `05d7ecb`.

Residui: periodi solo manuali (non generati dal canone); importi senza IVA né fatturazione; immutabilità reale solo con protezione nel database o ancoraggio esterno (non autorizzati).

### 7.26 Identità visiva «NEX Simulatore EE - Gas» (12/12/2026, richieste di Tony delle 16:50Z e 17:24Z, commit autorizzato alle 17:24Z)

**Nome ufficiale**: «NEX Simulatore EE - Gas»; area del proprietario: «Control Room». Costanti in `app/lib/ui/product.ts` (`PRODUCT_NAME`, `PRODUCT_MARK` «NEX», `OWNER_AREA_NAME`).

**Dove compare**: titolo della pagina e nome applicazione (`app/layout.tsx`); schermata di accesso, marchio «NEX» al posto di «EO» e «PIATTAFORMA / NEX Simulatore EE - Gas» al posto di «ENERGIA OPERATIVA / Console operativa» (`app/login/page.tsx`); intestazione senza azienda (prima «Energia Operativa»); dashboard «CONTROL ROOM» (prima «CONTROL ROOM OPERATIVA»); pannelli Dati ufficiali e Archivi ufficiali «Control Room» (prima «Control Room Produttore»). Con un'azienda l'intestazione mostra nome e logo dell'azienda invariati e, sotto, una riga piccola «NEX Simulatore EE - Gas». Stili in `app/globals.css`: il nome va a capo senza tagli su telefono.

**Invariati**: ragioni sociali, nomi e loghi delle aziende, CTE, proposte PDF, autenticazione, ruoli, permessi, database, API, lettura AI, simulazioni, PUN, abbonamenti, dati ufficiali. Il testo di percorso degli alert (`CONTROL_ROOM_PATH` in `app/lib/official-monitor/catalog.ts`, «Menu Stato sistema → Control Room Produttore → Archivi ufficiali») resta invariato perché appartiene al codice dei dati ufficiali condiviso con il servizio.

Controlli: tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi, tutti preesistenti); build riuscita; suite 248 PASS / 61 FAIL, stessi 61 di `b554d92`; leggibilità su app locale a 1440×900 e 390×844 senza testi tagliati o sovrapposti, anche con nome aziendale lungo. Schermate e patch in `audit/collaudi/2026-12-12/identita-nex/` (cartella del progetto).

### 7.27 Control Room, passo 1: login con più contesti e controllo di sospensione (12/12/2026, piano approvato e passo 1 autorizzato da Tony alle 18:10Z in locale, commit e un push autorizzati alle 18:37Z)

**Contesto verificato**: `main` (`4949ba5`, Production) non contiene il codice Supabase né registra un adattatore di sessione, quindi non legge né scrive `runtime_*`; nel database condiviso scrivono solo questa Preview e il servizio dati ufficiali (Production `84081d5`, che importa da qui solo il tipo `Company`). Piano completo: `audit/control-room/piano-completamento-control-room-2026-12-12.md` (cartella del progetto).

**Login con più contesti** (`resolveProductionIdentity`, `app/lib/production/supabase.ts`): se tra le iscrizioni attive c'è `tenant_piattaforma`, si entra nella Control Room con il ruolo di quella iscrizione (mai quello di un altro contesto); chi appartiene a più aziende e non alla piattaforma resta su «selezione richiesta», come prima: nessun tenant viene scelto al suo posto e nessuna sessione viene creata. Un'iscrizione alla piattaforma sospesa non dà la Control Room.

**Stato operativo dell'azienda** (`app/lib/access/company-status.ts`, raccolte `company-status` e `company-status-history` in `runtime_records`, nessuna migrazione): decisione unica letta a ogni richiesta (`SupabaseServerSessionAdapter.resolve`, anche sulle sessioni già aperte), a ogni nuova sessione (`createProductionSession`) e in modalità locale (`resolvePrincipal`). Nessun record = attiva (tutte le aziende attuali); SOSPESA = chiusa; record non valido o non leggibile = chiusa; `tenant_piattaforma` sempre aperto e mai letto. L'audit registra il motivo reale (`COMPANY_SUSPENDED`, `COMPANY_STATUS_UNAVAILABLE`); le API rispondono con i codici di sempre (401). Al login, con credenziali corrette e azienda sospesa: 403 e «L'accesso della tua azienda è sospeso. Contatta il fornitore del servizio.» Il deployment non invalida sessioni: nessuna sessione, iscrizione o account viene modificato.

**Sospendi / Riattiva** (`changeCompanyStatus`, `companyStatusView`, `verifyCompanyStatusHistory`, `revokeProductionTenantSessions`): preparate e provate, **non collegate a nessuna API né schermata**. Solo proprietario; mai `tenant_piattaforma`; conferma con il nome dell'azienda, motivo 5–500 caratteri, versione vista; audit prima della scrittura; storico a catena SHA-256; concorrenza: una sola modifica passa; alla sospensione revoca delle sessioni aperte di quell'azienda; account, iscrizioni e dati mai toccati.

**Recupero credenziali (decisione di Tony 18:10Z, solo ricognizione)**: nell'app non c'è servizio email (lo SMTP predefinito di Supabase consegna solo agli indirizzi del team: per i clienti serve uno SMTP personalizzato), manca la pagina «Imposta nuova password», gli account sono creati con `email_confirm: true` (indirizzi non verificati dal titolare), manca la revoca di tutte le sessioni di un utente. Non implementato.

Controlli: nuovo `tests/company-suspension-login.smoke.mjs` (63 controlli PASS; fallisce se si toglie la correzione del login o il controllo di sospensione); suite 249 PASS / 61 FAIL, stessi 61 di `92abb6a`; tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi); build riuscita. Rapporto e diff in `audit/collaudi/2026-12-12/passo1-login-sospensione/` (cartella del progetto).

### 7.28 «Controlla fonti ufficiali»: tempi limitati e verifica parziale (13/12/2026, diagnosi e correzione locale chieste da Tony alle 09:47Z e 10:05Z, commit e un push autorizzati alle 11:38Z)

**Sintomo (Preview `181ae0c`)**: in Control Room → Stato sistema il pulsante mostrava «Operazione non disponibile. Codice UI_REQUEST_FAILED». Verificato sul codice: quel codice nasce solo quando il browser non riceve alcuna risposta HTTP (un 403 darebbe `AUTHORIZATION_DENIED`, un 500/504 `HTTP_500`/`HTTP_504`); il controllo di sospensione del §7.27 non può produrlo.

**Causa: ipotesi, non confermata dai log Vercel.** `POST /api/system/official-sources-check` eseguiva quattro letture in sequenza (Terna con la scoperta di circa 80 script, PSV ARERA, CDISPD, lettore tariffe ARERA con circa 35 documenti) senza alcun limite di tempo per download e con `maxDuration` 300 s. Le stesse letture del servizio dati durano 24–28 s (esiti 11–13/12), ma un sito ufficiale lento teneva la richiesta aperta senza limite.

**Correzione** (`app/lib/regulatory-refresh/official-sources-check.ts`, `OFFICIAL_SOURCES_CHECK_LIMITS`): al massimo 2 letture contemporanee (la più pesante per prima); 25 s per ogni documento, risposta e contenuto compresi; 75 s per tutto il controllo, poi le letture rimaste sono fermate e indicate TIMEOUT. Ogni lettura ha lo stato OK, ERROR o TIMEOUT (anche quando il lettore ARERA antepone la fonte al codice); le letture completate restano nel risultato. `outcome` vale COMPLETE solo con tutte e 4 le letture OK e nessuna fonte illeggibile, altrimenti PARTIAL o FAILED, con `summary` e `durationMs`. Fonti, indirizzi, lettura e regole di acquisizione, pubblicazione e sincronizzazione invariati; nulla viene salvato. Route: `maxDuration` 90 s; un errore imprevisto risponde in JSON con `OFFICIAL_SOURCES_CHECK_FAILED`. Client: `requestJsonWithTimeout` (solo per questo pulsante, limite 100 s) con `UI_REQUEST_TIMEOUT` e `UI_NETWORK_ERROR`; `requestJson` invariata. Pannello: «Verifica completa» oppure «Verifica parziale: N controlli su 4 completati. Non è una verifica complessiva riuscita» con i controlli non verificati, righe «Tempo scaduto … Non verificato», messaggi per 502/503/504.

**Dati ufficiali (lettura del DB del 13/12, nessuna correzione)**: capacità Terna fuori picco Q3 2026 (3,197 €/MWh) e Q4 2026 (3,423 €/MWh) pubblicate e lette dal servizio; Q3 manca in entrambe le copie; Q4 c'è solo nella copia di Energia Priva (importato il 28/10) e manca nell'archivio produttore: mancata importazione e sincronizzazione. Mancano anche ASOS gen–giu, dispacciamento ARERA nov–dic e Terna gen–mar 2026 (pubblicazione non verificata: sito ARERA non raggiungibile dalla sessione). `official-checks` e `official-alerts` vuoti: il cron del monitor gira solo su Production, che non ha l'adattatore del DB. Rapporti: `audit/collaudi/2026-12-13/` (cartella del progetto).

Controlli: nuovo `tests/official-sources-check-limits.smoke.mjs` (download e contenuto che non rispondono, scadenza complessiva, concorrenza limitata, errori HTTP, risultati parziali, client: rete interrotta, timeout, 504, 403, 500, annullamento); test pertinenti PASS; tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi); build riuscita. DA COLLAUDARE in Preview; causa da confermare con il log Vercel.

### 7.29 Fotografie delle proposte e «Bonifica archivi» (13/12/2026, piano di conservazione v3 approvato da Tony alle 16:22Z, elenco dei 46 record approvato alle 17:08Z, implementazione locale autorizzata alle 18:09Z, commit e un push autorizzati alle 18:39Z)

**Stato: DA COLLAUDARE in Preview.** Nessuna cancellazione, nessuna revoca, nessuna migrazione, nessun dato esistente modificato.

**1. Fotografie autonome delle proposte (decisione D5).**
- Ogni nuova proposta conserva, prima di essere salvata, una fotografia completa e versionata: dati della bolletta, CTE, componenti economiche, valori ufficiali con fonti e versioni, versione del motore, dati e logo dell'azienda; con identificativo, data, versione e impronta di integrità (`app/lib/proposal/reconstruction.ts`, `reconstruction-server.ts`).
- Collezione nuova `proposal-snapshots` in `runtime_records`, solo aggiunte, nessuna migrazione. Se la fotografia non è completa la proposta non viene creata (`PROPOSAL_RECONSTRUCTION_INCOMPLETE`).
- Il PDF usa i dati aziendali e il logo fotografati con la proposta; quanto mostrato al cliente si aggiunge alla fotografia, senza sovrascriverla. Lettura: `GET /api/proposal/[id]/snapshot`.
- Le 5 proposte storiche: risultano «Ricostruzione incompleta» (bollette eliminate, profilo aziendale cambiato il 01/11); il recupero storico è solo una prova a vuoto, nulla è stato scritto o inventato. Restano protette dalla cancellazione.
- Aperti: la cancellazione manuale di una proposta esiste ancora (decisione da prendere); il ricalcolo dal motore storico non è implementato.

**2. Control Room → Stato sistema → «Bonifica archivi».**
- Elenco approvato nel codice (`app/lib/archive-cleanup/approved-manifest.ts`, impronta `946c6c36…`, prova a vuoto approvata `ce52800c…`): 26 record eliminabili senza revoca e 20 dopo la revoca controllata dell'approvazione scaduta, con identificativo, motivazione, dipendenze, esito della prova a vuoto e storico. Esclusi: 10 PUN GME (versionamento separato), 6 valori Terna (integrazione separata), 2 valori di misura, 5 bollette «Periodo non determinabile», proposte, CTE attive e record collegati.
- `/api/system/archive-cleanup`: solo il proprietario della piattaforma (ADMIN di `tenant_piattaforma`, verificato sul server), gli altri ricevono 403. GET e «Prova a vuoto» (POST `dry-run`) sono in sola lettura.
- «Bonifica effettiva» e ripristino: **spenti lato server**. Rispondono 409 finché la variabile `ARCHIVE_CLEANUP_EXECUTION` non vale esattamente `enabled`; la variabile non è impostata in nessun ambiente e la sua attivazione richiede un'autorizzazione separata di Tony. Anche attiva richiederebbe: elenco con impronta invariata, prova a vuoto di meno di 30 minuti senza conflitti né record spariti, frase `ESEGUI_BONIFICA_AUTORIZZATA`, riferimento dell'autorizzazione, al massimo 5 record per richiesta.
- Procedura (`execute.ts`, `runtime.ts`): controllo dell'intero elenco prima di iniziare e di ogni record subito prima dell'operazione (versione attesa, nuovi collegamenti); revoca tramite il servizio di approvazione esistente; copia completa nel registro `archive-cleanup-register` e audit prima di ogni eliminazione; PDF copiati in quarantena; arresto alla prima incongruenza; ripristino entro 30 giorni, riapprovazione compresa. Il servizio apre solo 20 collezioni in elenco.
- Nessuna cancellazione automatica, nessuna operazione pianificata, nessuno svuotamento della quarantena: cosa fare dopo i 30 giorni resta da decidere.

Controlli: `tests/proposal-reconstruction.smoke.mjs`, `tests/archive-cleanup.smoke.mjs`, `tests/archive-cleanup-runtime.smoke.mjs` (archivio locale isolato con il vero servizio di approvazione e il vero audit) PASS; suite 255 PASS / 62 FAIL, stessi 62 della baseline per identificativo; tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi); build riuscita. App locale: proprietario vede 46 (26 + 20), esecuzione e ripristino 409, amministratore aziendale e ruolo analista 403. Formule economiche, OCR/AI, CTE e fonti ufficiali invariati. Rapporti: `audit/collaudi/2026-12-13/snapshot-proposte/` e `audit/collaudi/2026-12-13/bonifica-archivi/` (cartella del progetto).

### 7.30 Control Room semplificata (14/12/2026, richiesta di Tony delle 08:38Z in sola locale, commit e un push autorizzati alle 09:10Z)

**Stato: DA COLLAUDARE in Preview.** Solo interfaccia e test: nessuna modifica a permessi, API, database, aziende, contratti, motore economico, OCR/AI, CTE, PUN o servizio dati ufficiali.

- **Menu del proprietario** (`OperationalShell.tsx`, `PLATFORM_SECTIONS`): Riepilogo, Aziende, Dati ufficiali, Manutenzione. L'Area di prova non compare finché non sarà operativa. «Dati ufficiali» non compare mai tra le funzioni di un'azienda.
- **Riepilogo** (`ControlRoom.tsx`): aziende, stato operativo, problemi da risolvere con «Apri», tabella delle aziende con posti usati e limiti. Phase 6, runtime, readiness e identificativi interni solo in «Dettagli tecnici».
- **Dati ufficiali**: stato per fonte (GME, ARERA, Terna, ADM) con Letto / Approvato / Utilizzabile; avvisi raggruppati in schede per problema reale (`app/lib/ui/control-room.ts`, `groupOfficialIssues`), ognuna con fonte, periodo, problema e azione e con i messaggi originali parola per parola nei dettagli. Un valore scaduto resta valido per il suo periodo: la scheda dice che manca il periodo successivo. Sui dati locali di prova: 17 avvisi di copertura e 22 anomalie del servizio diventano 11 schede; 23 messaggi restano testuali nei dettagli, 1 avviso è in «Aggiornamenti da completare», 15 «PUN non approvato» di mesi già nella scheda di copertura PUN sono lo stesso problema. Nessun avviso perso.
- **Manutenzione**: stato dell'applicazione e dell'archivio, «Bonifica archivi» invariata (le liste restano chiuse fino alla prova a vuoto).
- **Pulsanti rinominati** (nessuno eliminato): «Aggiorna GME/ARERA/Terna» → «Leggi ora GME/ARERA/Terna» (avviano il servizio, che in modalità prova legge, verifica e non salva; se l'ultima esecuzione registrata non è in modalità prova il nome diventa «Leggi e pubblica ora …»); «Aggiorna ora per tutte le aziende» → «Scarica e salva ora per tutte le aziende» (scrive negli archivi, come prima); «Gestisci» → «Apri scheda»; «Mostra archivio» → «Mostra i valori salvati»; «Riconosci dal contenuto» → «Rileva documento e periodo dal file»; «Esegui i controlli di oggi» → «Esegui ora i controlli programmati»; «Rileggi i rapporti» → «Ricarica»; «Aggiorna stato» → «Ricontrolla» nella sola Control Room. Sospendi azienda, Riattiva azienda e Bonifica effettiva restano disattivati.
- **Aziende**: l'Area Manager non è proposto nei moduli del proprietario (`OWNER_AUTHORITY`); il livello resta nel codice per compatibilità.
- Aperto: i testi in `app/lib/official-monitor` (codice condiviso con il servizio) dicono ancora «Stato sistema»; l'interfaccia li traduce nei percorsi nuovi (`currentMenuPath`).

Controlli: `tests/control-room-simplified.smoke.mjs` PASS; aggiornate le attese del menu in `tests/customer-module.smoke.mjs` e `tests/cte-archive-menu-analyst.smoke.mjs`; suite 254 PASS / 61 FAIL, stessi 61 della base `c4d7545` (253 / 61) per file; tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi); build riuscita. Schermate su computer e telefono e rapporto: `audit/collaudi/2026-12-14/control-room-semplificata/` (cartella del progetto).

### 7.31 Area di Prova permanente (14/12/2026, richiesta di Tony delle 09:52Z in sola locale, commit e un push autorizzati alle 10:59Z)

**Stato: DA COLLAUDARE in Preview. Area NON ancora attivata** (attivazione, scritture sul database condiviso e importazione dei dati ufficiali nel tenant di prova non autorizzate).

- **Tenant riservato** `tenant_area-prova` (`app/lib/access/test-area.ts`), record azienda con `kind: "PROVA"` (`Company.kind`). Nessuna azienda commerciale può ottenerlo (`companyTenantId`), non compare tra le aziende clienti (`listCompanies`), non si può sospendere (`company-status.ts`).
- **Menu Control Room**: voce «Area di Prova» (`TestAreaPanel`), solo sul tenant della piattaforma. Mostra lo stato (`GET /api/access/test-area`); «Attiva l'Area di Prova» (`POST`, solo proprietario, conferma esplicita, audit `TEST_AREA_PROVISIONING`, idempotente, si ferma con `TEST_AREA_TENANT_CONFLICT` su un record non PROVA) crea solo record del tenant di prova più il record azienda e la membership ADMIN dello stesso utente del proprietario. Nessuna attivazione automatica: il codice la esegue solo su richiesta del proprietario.
- **Cambio di contesto** (`POST /api/access/context`, `app/lib/production/context-switch.ts`): due destinazioni fisse, mai un tenant indicato dal browser; Control Room → Area di Prova solo per l'ADMIN di `tenant_piattaforma` e solo se il record PROVA esiste; ritorno solo dall'Area di Prova; nuova sessione con `createProductionSession` (membership ACTIVE con lo stesso ruolo e stato azienda aperto), sessione precedente revocata, audit in entrambi i contesti. Stesse credenziali. In modalità locale non disponibile.
- **Isolamento lato server**: valgono i controlli esistenti per tenant (`authorizePrincipal`, TENANT_MISMATCH); la sessione di prova non è proprietario della piattaforma; un amministratore aziendale non entra; un futuro collaudatore con sola membership di prova non raggiunge la Control Room.
- **Stesso Simulatore**: nell'Area di Prova il menu è quello dell'amministratore aziendale, con gli stessi componenti, API e motore.
- **Dicitura**: banda rossa fissa «AREA DI PROVA» in ogni schermata del tenant di prova; nei PDF (`renderReceiptProposal`, opzione `testAreaNotice` passata da `proposal/api.ts` solo per il tenant di prova) «AREA DI PROVA» in alto e «AREA DI PROVA · documento di collaudo, non valido come offerta commerciale» a piè di ogni pagina. Senza l'opzione il PDF è identico.
- **Dati ufficiali**: il tenant di prova legge le copie archiviate dalle procedure normali; l'acquisizione su richiesta degli indici durante la simulazione (`ensureOfficialIndexes`) è spenta per il tenant di prova. Formule, OCR/AI, CTE, PUN e servizio dati ufficiali invariati.
- **Per l'uso servono, da autorizzare separatamente**: (1) clic su «Attiva l'Area di Prova» in Preview (scrive `companies` PROVA, upsert `runtime_memberships` del proprietario sul tenant di prova, `foundation-memberships`, `access-accounts`, `org-chain`, `company-profiles`); (2) primo allineamento dei dati ufficiali per il solo `tenant_area-prova` con le procedure normali. Nessuna migrazione.

Controlli: nuovo `tests/test-area.smoke.mjs` PASS; 15 test di flusso (bolletta → CTE → simulazione → proposta) eseguiti con il tenant sostituito da `tenant_area-prova`, 15/15 PASS; aggiornate le attese del menu in `control-room-simplified`, `customer-module`, `cte-archive-menu-analyst`; suite 255 PASS / 61 FAIL, stessi 61 della base `ae0e22b` (254 / 61) per file; tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi); build riuscita. Rapporto, diff, schermate e PDF di esempio: `audit/collaudi/2026-12-14/area-di-prova/` (cartella del progetto).

### 7.32 «Aggiorna dati ufficiali dell'Area di Prova» (14/12/2026, richiesta di Tony delle 13:31Z in sola locale, commit e un push autorizzati alle 13:51Z)

**Stato: DA COLLAUDARE in Preview. Aggiornamento NON eseguito** (l'esecuzione richiede un'autorizzazione separata).

- **Attivazione del 14/12** (eseguita da Tony col pulsante alle 12:46Z, verificata in sola lettura): record `companies` di tipo PROVA, membership ADMIN di `user_tony-marchese` su `tenant_area-prova`, `access-accounts`, `foundation-memberships`, radice `org-chain`, `company-profiles`, audit `TEST_AREA_PROVISIONING`; nessun altro tenant modificato. Il tenant PROVA non ha ancora dati ufficiali: il motore legge solo le copie del tenant della sessione, senza ripiego sull'archivio della piattaforma.
- **Pulsante** in Control Room → Area di Prova (`TestAreaPanel`), solo ad Area attiva e solo sul tenant della piattaforma; nessun aggiornamento parte al caricamento della pagina. Conferma esplicita con tenant (`tenant_area-prova`) e le sei fonti: PUN GME, PSV, tariffe ARERA, capacity Terna, capacity regolata ARERA, dispacciamento Terna. Una richiesta per fonte, con stato reale: In attesa, In corso, Riuscita, Parziale, Non riuscita, con gli errori restituiti; uno stato diverso da SUCCESS non è mai mostrato come riuscito.
- **Server** (`POST /api/access/test-area/official-refresh`, `app/lib/access/test-area-refresh.ts`): solo ADMIN di `tenant_piattaforma`, stessa origine, Area di Prova di tipo PROVA esistente; il corpo ammesso è solo `{ source }`, qualunque `tenantId` o altro campo è rifiutato (`TEST_AREA_REFRESH_REQUEST_INVALID`); destinatario sempre `tenant_area-prova`. Audit `TEST_AREA_OFFICIAL_REFRESH_STARTED` prima (se non si scrive, la fonte non parte) e `…_COMPLETED` dopo, con esito.
- **Stessa procedura ordinaria**: l'esecuzione di una fonte per un'azienda è stata spostata senza modifiche da `/api/system/official-refresh` in `app/lib/automation/official-refresh-sources.ts` (`runOfficialRefreshSource`), usata da entrambi i pulsanti. L'aggiornamento per tutte le aziende non è usato. Motore, OCR/AI, CTE, formule, regole regolatorie e permessi commerciali invariati.
- Limite noto: i documenti ARERA caricati a mano raggiungono le aziende solo al momento della pubblicazione; dopo il primo aggiornamento dell'Area di Prova va verificato se manca qualche valore arrivato alle altre aziende in quel modo.

Controlli: `tests/test-area.smoke.mjs` (sezione 6: rifiuti per Area non attiva o non PROVA, per amministratore aziendale, sessione dell'Area di Prova, ANALYST e VIEWER della piattaforma; 9 corpi non validi rifiutati; sei fonti solo su `tenant_area-prova`; esiti riuscita/parziale/fallita; audit prima e dopo; niente esecuzione senza audit; stessa procedura; lo schermo invia solo la fonte) PASS; test degli aggiornamenti ufficiali (market, PUN, PSV, ARERA, capacity, Terna, CDISPD) PASS come prima; suite 255 PASS / 61 FAIL, stessi 61 della base; tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi); build riuscita. Rapporto e diff: `audit/collaudi/2026-12-14/area-di-prova-dati-ufficiali/` (cartella del progetto).

### 7.33 Menu semplificato delle aziende e dell'Area di Prova (14/12/2026, richiesta di Tony delle 14:23Z in sola locale; menu, accorpamenti, commit e un push approvati alle 15:07Z)

**Stato: DA COLLAUDARE in Preview.** Solo interfaccia e test: nessuna modifica a motore, OCR/AI, CTE, dati ufficiali, API, database o permessi.

- **Un solo menu** per le aziende clienti e per l'Area di Prova (`CompanyNav` in `OperationalShell.tsx`). Voci principali: Nuova simulazione, Clienti, Bollette (la pagina «Archivio bollette»), Proposte.
- **«Gestione e configurazione»**: sottomenu che si apre e si chiude (pulsante con `aria-expanded`/`aria-controls`, anche da tastiera e su telefono). Si apre da solo quando la pagina aperta vi appartiene; da chiuso resta evidenziato se la contiene. Contiene:
  - «CTE» → pagine «Archivio CTE» e «Catena e CTE»;
  - «Dati di mercato»;
  - «Azienda e squadra» → pagine «Azienda» e «Accessi»;
  - «Altre funzioni» (solo amministratore aziendale), con le voci tecniche; la voce tecnica «Bollette» è chiamata «Bollette (dettaglio tecnico)» per non confonderla con la principale.
- **Pagine separate, nessun duplicato**: le pagine accorpate restano distinte e si passa dall'una all'altra con schede in alto (`CompanyPageTabs`), mostrate solo per le pagine che il ruolo già vedeva.
- **Permessi invariati**: le liste per ruolo (`COMPANY_ADMIN_SECTIONS`, `COMPANY_MANAGER_SECTIONS`, `SALES_SECTIONS`) e la regola `visibleSection` non cambiano. Amministratore: tutte le voci. Direttore/Area Manager: sottomenu con la sola «CTE» (Archivio CTE, senza la scheda Catena e CTE). Agente e Sub-agente: nessun sottomenu, salvo «Azienda e squadra» → Accessi per chi gestisce un ramo, come prima.
- **Banda «AREA DI PROVA»** più compatta (circa metà altezza); su telefono restano l'etichetta e «Torna alla Control Room».
- **Nuova simulazione**: «confrontiamo le offerte che puoi proporgli e ti mostriamo l'esito economico, che può essere un risparmio o un maggior costo» (prima: «quanto risparmia»).
- **Control Room** del proprietario invariata (Riepilogo, Area di Prova, Aziende, Dati ufficiali, Manutenzione).

Controlli: nuovo `tests/company-menu-groups.smoke.mjs` PASS; prove nel browser in locale per proprietario, Area di Prova, amministratore, direttore e agente (Sub-agente ha lo stesso ruolo dell'agente), su computer e telefono: voci, sottomenu, schede, pagina corrente evidenziata, tastiera, nessuno scorrimento orizzontale, tutte PASS; suite 256 PASS / 61 FAIL, stessi 61 della base; tsc 0 errori; ESLint invariato (59: 5 errori, 54 avvisi); build riuscita. Schermate: `audit/collaudi/2026-12-14/menu-area-di-prova/` (cartella del progetto).

### 7.34 Fonti ufficiali: collegamenti, dati futuri e AUDIT_REDACTION_REQUIRED (15/12/2026, verifica e correzione locale chieste da Tony alle 08:01Z, commit e un push autorizzati alle 08:30Z)

**Stato: DA COLLAUDARE in Preview.** Nessun dato ufficiale aggiornato, nessuna scrittura sul database, nessuna migrazione, formule economiche invariate. Rapporto completo: `audit/collaudi/2026-12-15/fonti-ufficiali/rapporto.md` (cartella del progetto).

- **AUDIT_REDACTION_REQUIRED (Area di Prova).** Causa: la route `POST /api/access/test-area/official-refresh` mandava all'audit la chiave `errorCount` (anche a null nell'evento iniziale). `safeMetadata` in `lib/persistence/audit.ts` rifiuta le chiavi che contengono «error», quindi l'evento STARTED falliva e, per la regola «niente audit, niente aggiornamento», nessuna fonte partiva. Correzione: i metadati si costruiscono con `testAreaAuditMetadata` (`lib/access/test-area-refresh.ts`), con la chiave `failureCount` e senza chiavi nulle. **La protezione dell'audit è invariata**: il test verifica che `errorCount` viene ancora rifiutato.
- **Catalogo (`lib/official-monitor/catalog.ts`).**
  - PUN: due documenti distinti, il PUN Index GME mensile (Newsletter GME, Tabella 1) e i prezzi medi F1/F2/F3 (PDF «Prezzo medio per fasce»). Il parametro 300/05 resta una serie propria (`ARERA_300_05_ART_5_2`) e non sostituisce il PUN.
  - TIME: la pagina «Tariffa per il servizio di misura» non pubblica l'Excel TIME 2024-2027 (verificato il 15/12). Il link ora va a «Tariffe trasmissione, distribuzione e misura - clienti domestici», con il file 2026 della 575/2025/R/eel. Se la ricerca automatica non trova il file, resta il caricamento manuale.
  - ADM: il link va alla pagina «Aliquote accisa nazionali» (prima la home). Le istruzioni chiedono di leggere solo la sezione energia elettrica. I valori del calcolo coincidono con il PDF ADM del 07/06/2026. Le versioni successive (fino al 24/11/2026) non sono importate automaticamente finché la loro sezione elettrica non è verificata. La verifica ADM resta manuale.
- **Dati futuri (Tony, punto 8).** `runOfficialMonitor` registra l'esito `NOT_YET_DUE`, senza avviso, per un anno o un mese non ancora in vigore. Dal 1° gennaio il dato in vigore mancante ha l'avviso unico di sempre. `computeCoverage` (YEAR) e `requiredTableAlerts` non attendono più l'anno successivo dal 15 dicembre. I periodi storici non diventano errori. `OfficialArchivesPanel` mostra `NOT_YET_DUE` in grigio.
- **Collegamento ARERA «Tariffe di distribuzione, misura e oneri generali»**: riguarda solo il gas (RTDG). Resta per il futuro motore gas; per l'energia elettrica valgono `/distr`, «clienti domestici» e «trasmissione».
- **Componenti non archiviate** (dalla mappa ARERA «corrispettivi_dispacciamento_applicati_ai_BRP.xlsx», usata solo come mappa):
  - corrispettivo punti di dispacciamento BT, art. 25 TIS (131,83 c€/POD/anno);
  - reintegrazione oneri di salvaguardia, art. 25-bis (0,0520 c€/kWh);
  - reintegrazione tutele graduali piccole imprese, art. 25-ter (0);
  - aggregazione delle misure, art. 15.2 TIS (0,7 c€/POD/mese).

  Non sono state aggiunte né stimate: da decidere quando servono alla simulazione. Il parametro 300/05 non ha ancora una voce nel monitor della Control Room.

Controlli: test aggiornati `test-area`, `official-monitor`, `official-coverage` e `required-official-tables`, tutti PASS. Suite 256 PASS / 61 FAIL, gli stessi 61 file della base. tsc 0 errori; ESLint pulito sui file modificati; build riuscita.

### 7.35 PUN Index GME mensile nell'Area di Prova dal servizio dati ufficiali (15/12/2026, modifica locale autorizzata da Tony alle 10:38Z, commit e un push autorizzati alle 11:53Z)

**Stato: codice pronto, NON pubblicato.** Ramo di produzione del servizio (`servizio/dati-ufficiali`) invariato, nessun deployment del servizio, interruttore spento, nessuna scrittura sul database condiviso, nessun archivio delle aziende clienti modificato. Rapporto: `audit/collaudi/2026-12-15/pun-servizio-area-di-prova/rapporto.md` (cartella del progetto).

- **Causa (diagnosi del 15/12).** L'aggiornamento PUN dell'app legge solo il PDF delle fasce e, per la regola del 24/11, non ricava mai il mensile. Per questo l'Area di Prova riceveva `PUN_MONTHLY_NOT_DOCUMENTED`. Il PUN Index mensile documentato si legge solo dalla Newsletter GME (Tabella 1, Grafico 1 per agosto 2026), già letta dal servizio dati ufficiali.
- **Comando `GET /api/run?job=gme-area-prova`** (`services/dati-ufficiali/src/handler.ts`):
  - non è in `SCHEDULE` né in `schedule.json`: nessun cron lo chiama;
  - destinazione fissa `tenant_area-prova`; il comando verifica che esista in `companies` di `tenant_piattaforma` con tipo `PROVA` (altrimenti `TEST_AREA_NOT_READY`);
  - rifiuta qualsiasi parametro oltre a `job`, con 400 `TEST_AREA_REQUEST_INVALID`;
  - `testAreaPunBackend` rifiuta, con `TEST_AREA_WRITE_FORBIDDEN`, ogni scrittura che non sia:
    - `market-archives` di `tenant_area-prova`;
    - `official-service-documents`, `-runs` o `-locks` di `tenant_piattaforma`;
  - scrive solo con `OFFICIAL_DATA_TEST_AREA_PUN=publish`; altrimenti fa una prova, anche se `OFFICIAL_DATA_SERVICE_MODE` è `publish`. In Preview la variabile è vietata (`PREVIEW_TEST_AREA_PUBLISH_FORBIDDEN`);
  - condivide il blocco del lavoro `gme`.
- **`runGmeJob({ testAreaOnly })`** (`src/gme/job.ts`):
  - tenant esattamente `[tenant_area-prova]` e nessuna sostituzione dei mensili calcolati, altrimenti `TEST_AREA_RUN_SCOPE_INVALID`;
  - nessun controllo o avviso scritto nella Control Room;
  - il 300/05 viene letto ma non conservato.

  PUN Index mensile, F1/F2/F3 e 300/05 restano serie distinte. Il mensile derivato dalle fasce non sostituisce mai il PUN Index documentato. Per un mese senza Newsletter (novembre 2026 al 15/12) si pubblicano solo le fasce: nessun valore provvisorio.
- **Database:** `servizio_dati.scrivi` / `_ammesso` (letti il 15/12) accettano già il tenant PROVA, perché presente in `companies`. Nessuna migrazione.
- **Pubblicazione:** procedura unica in `audit/collaudi/2026-12-15/pun-servizio-area-di-prova/procedura-pubblicazione.md`, da autorizzare: rilascio del servizio in Production, attivazione, prova a vuoto, pubblicazione, disattivazione, verifica in sola lettura.

Controlli: nuovo test `official-data-service-test-area-pun`, PASS. Pertinenti tutti PASS: `official-data-service`, `-gme-pubblicazione`, `-newsletter-pdf`, `-punop`, `-dry-run`, `test-area`, `market-refresh`, `gme-pun-bands-document`. Suite 257 PASS / 61 FAIL, gli stessi 61 della base; il test in più è quello nuovo. tsc 0 errori; ESLint 59 (5/54), invariato; build dell'app e del servizio riuscite.

### 7.36 Pulsante «Prova a vuoto PUN» nell'Area di Prova (15/12/2026, scelta di Tony delle 14:55Z, commit e un push autorizzati alle 15:13Z)

**Stato: DA COLLAUDARE in Preview; prova NON eseguita.** Nessuna variabile Vercel modificata, nessuna scrittura sul database, servizio dati invariato (`servizio/dati-ufficiali` a `d60c04d`, §7.35). Rapporto: `audit/collaudi/2026-12-15/prova-a-vuoto-pun/rapporto.md`.

- **Collegamento riusato.** `lib/official-monitor/service-trigger.ts` e `POST /api/system/official-data/run`, riservati al proprietario (`isPlatformOwner`). Il segreto (`OFFICIAL_DATA_SERVICE_SECRET`, il CRON_SECRET del servizio) resta sul server. Nessuna nuova credenziale.
- **Comando `pun-area-prova`.**
  - Chiama `GET /api/run?job=gme-area-prova` senza altri parametri: il destinatario `tenant_area-prova` lo fissa e lo verifica il servizio.
  - Usa il turno del lavoro GME (`commandLease`).
  - Dalla risposta prende solo modalità, destinatario e mesi (`punMonthReadings`): PUN Index con numero e link della Newsletter, F1/F2/F3 con link del PDF fasce, esito, anomalie.
  - Una risposta in modalità PUBLISH non viene mai descritta come prova.
- **Interfaccia.** `TestAreaPanel`, riquadro «Prova a vuoto PUN» con la tabella dei mesi. Il browser invia solo `{ command }`.
- **Limite.** La prova è a vuoto perché `OFFICIAL_DATA_TEST_AREA_PUN` è assente sul servizio (verificato da Tony alle 14:50Z). Il pulsante non può forzare la modalità.
- **Prerequisito non verificabile dalla sessione.** `OFFICIAL_DATA_SERVICE_URL` e `OFFICIAL_DATA_SERVICE_SECRET` nella Preview: impostate dal kit del 23/11. Se mancano, il riquadro mostra l'errore «Comandi non attivi».

Controlli: `official-data-commands` (nuove verifiche), `test-area`, `control-room-simplified`, `official-control-room-flow` e `official-data-service-test-area-pun`, tutti PASS. Suite 257 PASS / 61 FAIL, gli stessi 61. tsc 0 errori; ESLint 59 (5/54), invariato; build riuscita.

### 7.37 Prova a vuoto PUN: blocco SERVIZIO_COLLEZIONE_NEGATA (15–16/12/2026, diagnosi chiesta da Tony il 15/12 alle 15:33Z, due commit e due push autorizzati il 16/12 alle 09:59Z)

**Stato: DA COLLAUDARE** (nuova pressione di «Prova a vuoto PUN»). Pubblicazione PUN non attivata, interruttori spenti, nessuna scrittura PUN.

- **Causa.** Il 15/12 alle 15:26Z il servizio ha eseguito due volte `gme-area-prova` in DRY_RUN, fermandosi in circa 0,3 s, prima di qualunque download GME.
  - Il controllo dell'Area di Prova in `services/dati-ufficiali/src/handler.ts` (`runJob`) leggeva il record `companies` con `servizio_dati.leggi`.
  - `servizio_dati._ammesso` rifiuta con `SERVIZIO_COLLEZIONE_NEGATA` ogni collezione assente da `servizio_dati.permessi`, e `companies` non c'è: il servizio vede solo gli identificativi delle aziende, tramite `aziende_clienti()`.
  - I test usavano un archivio in memoria senza questa restrizione.
- **Correzione.**
  - **Servizio** (`servizio/dati-ufficiali`, `3caaa87`): verifica che `tenant_area-prova` sia tra le aziende registrate (`list("companies")`, cioè `aziende_clienti()`), altrimenti `TEST_AREA_NOT_READY`.
  - **App:** `testAreaReadyForPun` (`lib/official-monitor/service-trigger.ts`), chiamata da `POST /api/system/official-data/run` prima del servizio, verifica sul record dell'azienda il tipo PROVA; altrimenti risponde 409 `TEST_AREA_NOT_READY`.
  - Destinazione fissa e protezioni invariate: blocco delle scritture, parametri rifiutati, permessi e funzioni del database, audit.
- **Test.**
  - Un archivio che riproduce i permessi reali (lettura di `companies` negata, solo identificativi):
    - la prova a vuoto legge i documenti GME senza letture vietate e senza scritture PUN;
    - la pubblicazione, solo con interruttore, scrive solo nell'Area di Prova;
    - un elenco con sole aziende commerciali viene rifiutato prima di qualsiasi download.
  - Nell'app: un tenant commerciale, mancante o con identificativo diverso viene rifiutato, e il controllo avviene prima della chiamata al servizio.
  - Restano validi i test sui parametri (400) e sul blocco delle scritture.

Controlli:
- **Servizio:** `official-data-service-test-area-pun`, `official-data-service`, `-punop`, `-newsletter-pdf` e `-regulatory-values` PASS; tsc 0; build OK, con i cron invariati.
- **App:** suite 257 PASS / 61 FAIL, gli stessi 61; tsc 0; ESLint 59, invariato; build OK.

### 7.38 PUNop delibera 300/05: prova a vuoto e CTE non supportate (17/12/2026, richiesta di Tony delle 07:18Z, correzioni, commit e un push autorizzati alle 07:32Z)

**Stato: DA COLLAUDARE in Preview.** Nessuna scrittura PUN, interruttori spenti, ramo di produzione del servizio invariato (`3b1d75b`). Rapporto: `audit/collaudi/2026-12-17/punop-300-05/rapporto.md`.

- **Tre serie distinte.** PUN Index GME (Newsletter), F1/F2/F3 (PDF fasce) e PUNop della 300/05 (`ARERA_300_05_ART_5_2`).
  - Il servizio acquisiva già il PUNop dal 22/11.
  - «Prova a vuoto PUN» ora lo mostra in una colonna a parte, con valore, PDF ed etichetta GME (`punMonthReadings.punop`, `TestAreaPanel`).
  - Il PUNop non entra mai nell'archivio PUN.
  - Nella copia del servizio su questo ramo (non pubblicata da qui) il PUNop dell'Area di Prova segue la modalità del comando, ed è allineata la regola «solo mesi con PUN Index e F1/F2/F3» di `3b1d75b`. Per pubblicarla sul ramo di produzione del servizio serve un'autorizzazione separata.
- **CTE sul PUNop.** `lib/cte/price-index-support.ts`, `unsupportedPriceIndex`, cerca nel contratto approvato i riferimenti a PUNop o alla delibera 300/05.
  - Il blocco è lato server in due punti:
    - `calculatePreparedOffer` (motore, tutti i percorsi di calcolo) fallisce con `PRICE_INDEX_UNSUPPORTED`;
    - le offerte della bolletta (`bill-driven`) risultano BLOCKED, non pronte, senza deroga.
  - L'interfaccia mostra «Confronto non determinabile: … indice non ancora supportato dal motore (il PUN Index non viene usato al suo posto)».
  - Nel confronto l'offerta è esclusa con il suo codice: nessun risultato, risparmio o maggior costo.
  - Al 17/12 nessuna CTE archiviata cita 300/05 o PUNop (verifica in sola lettura).
- **Test.** Nuovo `cte-price-index-punop`:
  - la CTE sul PUN Index dà lo stesso calcolo e lo stesso totale;
  - la CTE PUNop viene rifiutata ed esclusa dal confronto senza importi;
  - il riconoscimento non scatta su «PUN Index», «PUN monorario» o «delibera 386/2025».

  Aggiornati `official-data-commands` e `official-data-service-test-area-pun`.

Controlli: suite 258 PASS / 61 FAIL, gli stessi 61 (il test in più è quello nuovo); tsc 0 errori; ESLint 59, invariato; build riuscita.

### 7.39 Procedura ufficiale di aggiornamento dei prezzi GME: controlli nei giorni 1, 3, 5 e 10 (17/12/2026, richiesta di Tony delle 09:08Z)

**Stato: PUBBLICATA, DA COLLAUDARE.** Tony ha approvato due commit e due push il 17/12 alle 09:23Z: servizio `3cbdfc2` su `servizio/dati-ufficiali` (deploy di Production del servizio) e questo commit su `feature/access-management-v1`. Variabili Vercel invariate, nessuna pubblicazione PUN, modalità globale ancora prova a vuoto: il nuovo cron scrive solo lock e rapporto del servizio in `tenant_piattaforma`. Il deploy non avvia controlli (i cron partono solo alle date previste); il primo controllo sarà l'1/1/2027 alle 06:20 ora italiana. Rapporto: `audit/collaudi/2026-12-17/calendario-gme/rapporto.md`.

- **Fonti, sempre distinte.**
  - F1/F2/F3: pagina GME «Prezzo medio per fasce» (PDF del mese).
  - PUNop: pagina GME «Prezzo medio delibera 300/05» (serie `ARERA_300_05_ART_5_2`).
  - PUN Index GME: Newsletter GME, Tabella 1 (fonte già in uso).
  - Nessun indice viene ricavato da un altro.
- **Esistente, riusato senza un secondo sistema.** Il job `gme` del servizio dati ufficiali legge le tre fonti in modo indipendente:
  - un esito del PUNop non blocca il PUN;
  - un documento non ancora pubblicato è «in attesa», non un errore, e si riprova al controllo successivo;
  - conserva documento, URL, SHA-256, periodo, unità e data di acquisizione;
  - pubblica con versioni, senza sovrascritture silenziose, e un mese PUN solo con PUN Index e F1/F2/F3 documentati;
  - le CTE su PUNop o 300/05 sono bloccate (§7.38).
- **Calendario.**
  - Cron del servizio da `20 5 * * *` (ogni giorno) a `20 5 1,3,5,10 * *`, in `schedule.json` e in `SCHEDULE`.
  - 05:20 UTC cade sempre nello stesso giorno a Roma: 06:20 d'inverno, 07:20 d'estate.
  - Il prossimo controllo (`nextCheckAt`) si calcola con `nextRunOnDays` sui giorni `GME_CHECK_DAYS`; dopo il 10 si passa al giorno 1 del mese seguente.
  - Gli altri job (`regulatory`, `audit-pun`) e il comando manuale dell'Area di Prova sono invariati; quest'ultimo non è pianificato.
  - Rimossa da questa copia la regola `GME_SEARCH_FROM_DAY = 10`, che saltava il mese precedente prima del 10 ed era in conflitto con i controlli dell'1, del 3 e del 5. Sul ramo di produzione del servizio non c'era.
- **Control Room.** Il calendario GME si legge «giorni 1, 3, 5 e 10 di ogni mese alle 05:20 UTC (06:20 o 07:20 ora italiana)». Lo stato «In ritardo» scatta dopo 23 giorni senza esecuzioni (l'intervallo più lungo è dal 10 al 1°, 22 giorni). Le soglie oltre 48 ore si leggono in giorni.
- **Cron dell'app non toccati.** `market-refresh` (11 e 26) e `official-monitor` restano solo in Production commerciale, che non ha l'adattatore del database, quindi sono inerti. Nessuna doppia esecuzione con il servizio.
- **Limite noto.** Le aziende clienti ricevono pubblicazioni solo con la modalità globale `publish` del servizio, non autorizzata: fino ad allora i controlli sono prove a vuoto che segnalano. L'Area di Prova resta separata (comando manuale `gme-area-prova`).
- **Test.**
  - Nuovo `official-data-service-gme-calendar`: un solo cron GME, stesso calendario in codice e in `schedule.json`, giorno di Roma in inverno e in estate, prossimi controlli anche a cavallo d'anno, PUNop acquisito il 3 con fasce e Newsletter assenti e nessuna scrittura in prova a vuoto, testo della Control Room.
  - Aggiornato `official-data-service-gme-pubblicazione`: i documenti si cercano a ogni controllo.

### 7.40 «Prova a vuoto PUN» sempre senza scritture e comando separato «Pubblica PUN nell'Area di Prova» (17/12/2026, approvazione di Tony delle 09:47Z, due commit e due push)

**Stato: PUBBLICATA, DA COLLAUDARE.** La pubblicazione effettiva dei PUN e le variabili Vercel restano non autorizzate.

- **Servizio.**
  - `gme-area-prova` («Prova a vuoto PUN») è sempre in modalità prova a vuoto, anche con `OFFICIAL_DATA_TEST_AREA_PUN=publish`. Sul ramo del servizio il filtro del database gli consente di scrivere solo il lock e il rapporto di esecuzione in `tenant_piattaforma`: niente archivi PUN né documenti.
  - Nuovo comando `gme-area-prova-pubblica`. Senza l'interruttore impostato esattamente a `publish` risponde 409 `TEST_AREA_PUBLISH_SWITCH_OFF`, prima di qualsiasi lettura, download o scrittura. Con l'interruttore attivo pubblica solo in `tenant_area-prova`:
    - destinatario fissato dal server e qualsiasi parametro rifiutato;
    - filtro delle scritture invariato;
    - solo i mesi con PUN Index e F1/F2/F3 documentati;
    - PUNop conservato solo come documento del servizio.
  - Una seconda esecuzione, anche con un valore diverso, lascia invariata la versione approvata: niente duplicati.
  - Novembre senza Newsletter: vengono conservati il PDF delle fasce e il PDF PUNop, senza scrivere alcun PUN Index.
  - Nessuno dei due comandi è pianificato.
- **Control Room** (Area di Prova):
  - dopo una prova a vuoto compare «Pubblica PUN nell'Area di Prova», con destinatario, mesi pubblicabili e mesi esclusi con il motivo;
  - la pubblicazione richiede di scrivere PUBBLICA, e la route `official-data/run` verifica di nuovo la conferma sul server, dopo il controllo del proprietario e prima del controllo PROVA e della chiamata al servizio;
  - un rifiuto per interruttore spento viene spiegato come tale.
- **Invariati:** permessi (solo proprietario), audit, logica economica delle CTE, aziende clienti, Production commerciale.
- **Test** aggiornati:
  - `official-data-service-test-area-pun`: la prova non pubblica mai, la pubblicazione richiede l'interruttore, i dati approvati restano invariati, i documenti di novembre sono conservati, chiamate dirette rifiutate per entrambi i comandi;
  - `official-data-commands`.

### 7.41 PUN Index GME mensile: «Fonte non configurata», nessuna fonte alternativa (17/12/2026, regola definitiva di Tony delle 12:52Z)

**Stato: COMMITTATA il 17/12/2026 su `feature/access-management-v1`** (un commit e un push autorizzati da Tony alle 13:59Z, insieme al §7.42). Solo Preview dell'app. **Servizio dati allineato il 17/12/2026** con `ebfdecd` su `servizio/dati-ufficiali` (commit e push separati autorizzati da Tony alle 14:08Z): lettore della Newsletter eliminato, job e audit GME solo su PrezzoMedioFasce e PrezzoMedioDel300, cron 1/3/5/10, guardie e separazione dei tenant invariati. Nessuna pubblicazione PUN, nessuna variabile Vercel, nessuna scrittura sul database.

- **Regola.** Uniche fonti GME autorizzate: «Prezzo medio per fasce» (F1/F2/F3) e «Prezzo medio delibera 300/05» (PUNop). Nessuna eccezione, nemmeno agosto 2026. Nessuna delle due serie sostituisce il PUN Index mensile. Documenti e audit storici conservati.
- **Servizio dati.** Eliminati il lettore della Newsletter (Tabella 1 e Grafico 1) e la pagina «PUN Index GME» dai controlli; il job GME e l'audit settimanale leggono solo fasce e PUNop; il mensile risulta `PUN_INDEX_SOURCE_NOT_CONFIGURED`; nessuna sostituzione dei mensili derivati senza fonte autorizzata (i mesi storici restano all'audit); una lettura delle stesse fasce non crea nuove versioni sopra quelle approvate. Cron invariato «20 5 1,3,5,10 * *».
- **Simulatore.** Archivio: `createMarketArchive` rifiuta qualsiasi PUN Index mensile (`app/lib/market/pun-index-source.ts`, elenco fonti autorizzate vuoto). Eliminati il ripiego sull'archivio annuale MGP (`gme-historical-archive.ts`), l'adattatore ARERA PLACET (`arera-pun-source.ts`), la media pesata delle fasce come F0 in `bill-spread.ts`; l'API `POST /api/market/archive` rifiuta i record PUN (`MARKET_PUN_MANUAL_ENTRY_DISABLED`). Il vecchio aggiornamento PUN dell'app rifiuta ogni mensile.
- **Motore e CTE.** CTE indicizzata al PUN senza definizione per fascia → `PUN_INDEX_SOURCE_NOT_CONFIGURED`, «Confronto non determinabile», mai calcolata sulle fasce; CTE che definisce il PUN per fascia oraria → F1/F2/F3; CTE PUNop/300/05 → `PRICE_INDEX_UNSUPPORTED`; bollette monorarie e orarie: nessun PUN di riferimento. Prezzo fisso e PSV invariati.
- **Test.** Nuovo `pun-index-fonte-non-configurata`; aggiornati i test del servizio, della pubblicazione GME, del confronto, delle bollette e dell'aggiornamento PUN; eliminati i test dei moduli rimossi. Suite 258 PASS / 60 FAIL, tutti già falliti prima; tsc 0; ESLint 58 (5 errori, 53 avvisi), nessun nuovo; build app e servizio OK.

### 7.42 CTE scadute: esclusione dalle nuove simulazioni, segnalazione delle scadenze non verificabili (17/12/2026, regola di Tony delle 13:47Z)

**Stato: COMMITTATA il 17/12/2026 su `feature/access-management-v1`** (approvate da Tony alle 13:59Z le tre correzioni: ultimo giorno incluso, giorno Europe/Rome, «Scadenza da verificare» esclusa dalle nuove simulazioni). Rimozione solo logica; nessuna cancellazione fisica di documenti, versioni, proposte o audit. Verifica sulle 14 CTE attive di Energia Priva: selezionabili fino al 31/12/2026 compreso (anche alle 23:59 italiane), escluse dall'1/1/2027. Nessuna scrittura sul database (ultime modifiche CTE 12/11/2026).

- **Regola.** Le CTE scadute escono dall'archivio operativo e dalle offerte selezionabili; restano le versioni storiche che documentano simulazioni, proposte e audit; le CTE con scadenza incerta si segnalano e non si eliminano; nessuna CTE attiva eliminata; separazione per azienda.
- **Comportamento esistente (verificato).** `expireCteArchives` fa una rimozione solo logica (stato commerciale DELETED, versione EXPIRED, storico conservato), per azienda, dal cron `/api/cron/cte-expiry` e a ogni lettura `GET /api/cte/archive` dell'azienda dell'utente. Nessuna cancellazione fisica. La durata delle condizioni economiche (`commercialTerms.economicDuration`, es. 12 mesi dall'inizio fornitura) non è mai usata come scadenza.
- **Difetti corretti.** Motore, idoneità, simulazione da bolletta, forzature e revisione escludevano la CTE già nel suo ultimo giorno («adesioni entro il 31/12» esclusa il 31/12); la rimozione usava il giorno UTC. Nuovo `app/lib/cte/sale-window.ts`: ultimo giorno incluso, giorno italiano (Europe/Rome).
- **Scadenza non verificabile.** CTE senza data di scadenza dichiarata: oltre la fine della validità è esclusa dalle nuove simulazioni (prudenza) ma non rimossa; `expireCteArchives` la restituisce in `expiryUnverifiable`; l'elenco CTE mostra «Scadenza da verificare».
- **Dati 17/12 (sola lettura).** Energia Priva 17 CTE: 14 attive valide fino al 31/12/2026 (11 EE, 3 gas), 3 già rimosse a mano, 0 scadute, 0 non verificabili. Piattaforma e Area di Prova: 0 CTE.
- **Test.** `cte-expiry` esteso (ultimo giorno, fuso orario, rimozione logica, segnalazione, separazione aziende), aggiornati `cte-competitor-bill-validity` e `cte-approved-archive-human-readable`. Suite 258 PASS / 60 FAIL, gli stessi di prima; tsc 0; ESLint 58, nessun nuovo; build OK.
- **Limite noto.** Motore e simulazione da bolletta ricevono la data di calcolo come giorno UTC: tra le 00:00 e le 01:00 italiane dell'1/1 il motore accetterebbe ancora la CTE, ma la rimozione logica (giorno italiano) la toglie già dalle offerte selezionabili.
- **Test di sicurezza.** Nessun test di sicurezza rimosso. I tre test eliminati nel §7.41 coprivano solo i moduli rimossi (archivio MGP con le sue protezioni ZIP/XML, lettore Newsletter).

### 7.43 Scadenza CTE controllata lato server, giorno Europe/Rome (17/12/2026, Tony 14:08Z)

**Stato: COMMITTATA il 17/12/2026 su `feature/access-management-v1`** (un commit e un push autorizzati). Nessuna scrittura sul database.

- **Anomalia corretta.** La selezione delle CTE nella simulazione da bolletta usava la data di calcolo inviata dal client (`calculationDate`, in UTC): una richiesta API diretta con una data precedente rendeva di nuovo utilizzabile una CTE scaduta; tra le 00:00 e le 01:00 italiane dell'1/1 il server usava ancora il 31/12.
- **Regola.** Una CTE è utilizzabile per tutto il suo ultimo giorno secondo Europe/Rome e non lo è più dalle 00:00 italiane del giorno dopo, qualunque data porti la richiesta. Vale anche per le CTE rimosse (`CTE_NOT_ACTIVE`) e per quelle con scadenza non verificabile oltre la fine della validità (`CTE_EXPIRED`).
- **Codice.**
  - `assertCteUsableToday` (`app/lib/calculation/bill-driven.ts`) è il controllo sul giorno italiano del server (`romeToday`).
  - `evaluateCte` controlla anche il giorno del server, oltre alla data della richiesta.
  - `resolveBillDrivenExecution` (calcolo, esecuzione, confronto) e `rebuildAuthoritativeCalculation` (nuova proposta) rifiutano la CTE scaduta.
  - Le rotte `calculation`, `comparison` e `simulation/technical` e le bozze dell'interfaccia usano il giorno italiano invece del giorno UTC.
  - Le proposte già prodotte restano invariate.
- **Test.** Nuovo `cte-expiry-server-gate`:
  - 31/12 alle 23:59:59 italiane utilizzabile;
  - 1/1 alle 00:00, 00:30, 00:59 e 01:00 italiane scaduta;
  - richiesta con data 15/12 respinta il 1/1;
  - CTE rimossa e senza scadenza dichiarata;
  - separazione tra aziende.
- **Esiti.** Suite 259 PASS / 60 FAIL, gli stessi di prima; tsc 0; ESLint 58, nessun nuovo; build OK.

### 7.44 Area di Prova: pubblicazione delle fasce F1/F2/F3 senza PUN Index (17/12/2026, Tony 14:47Z)

**Stato: COMMITTATA il 17/12/2026.**
- Servizio: `8888d87` su `servizio/dati-ufficiali`.
- Simulatore: commit su `feature/access-management-v1`.
- Due commit e due push autorizzati.
- Non eseguiti: nessuna variabile Vercel, nessuna pubblicazione reale.

**Anomalia (verifica in sola lettura delle 14:34Z).** Il servizio pubblicava un mese dell'Area di Prova solo con PUN Index **e** fasce (regola del 16/12). Il pannello considerava pronti solo quei mesi. Con il PUN Index «Fonte non configurata» non si poteva quindi pubblicare nulla.

**Correzione nel servizio (`job.ts`).** Nell'Area di Prova un mese si pubblica con le fasce ufficiali documentate.
- Archivio solo fasce: sorgente `GME_PREZZO_MEDIO_FASCE`, componente `bands` con SHA-256, nessun valore mensile né sostituto.
- Il PUNop 300/05 resta una serie separata. Il suo PDF è conservato tra i documenti del servizio e non entra nell'archivio PUN.
- La prova a vuoto resta sempre senza scritture.
- La protezione del database ammette solo l'Area di Prova.
- Le versioni approvate non cambiano; una nuova lettura degli stessi documenti risulta UNCHANGED (nessun duplicato).

**Correzione nel simulatore (`TestAreaPanel.tsx`).**
- I mesi pubblicabili sono quelli con F1/F2/F3 documentati.
- La colonna PUN Index mostra «Fonte non configurata».
- I testi non citano più la Newsletter né il «PUN Index non documentato».
- Sorgente «PUN per fasce F1/F2/F3 (GME)».
- Pulsanti e conferma «PUBBLICA» invariati.

**Test.** `official-data-service-test-area-pun` aggiornato, sia nel servizio sia nella copia del ramo feature. Verifica:
- novembre 2026 pubblicato con le sole fasce;
- nessun valore mensile;
- PUNop conservato a parte;
- nessun duplicato alla seconda esecuzione;
- nessuna scrittura in altri tenant;
- prova a vuoto `READY_DRY_RUN` senza scritture.

**Esiti dei controlli.**
- Suite: 259 PASS / 60 FAIL, gli stessi di prima.
- tsc 0.
- ESLint 58.
- Build app e servizio OK.

**Per pubblicare davvero (non autorizzato).**
1. Tony attiva `OFFICIAL_DATA_TEST_AREA_PUN=publish` sul servizio Production e rifà il deploy.
2. Esegue la prova a vuoto, poi «Pubblica» digitando PUBBLICA.
3. Rimuove l'interruttore e rifà il deploy.

### 7.45 Tabella GME della prova a vuoto PUN, solo presentazione (17/12/2026, Tony 15:32Z e 15:39Z)

**Stato: COMMITTATA il 17/12/2026 su `feature/access-management-v1`** (un commit e un push autorizzati, solo per la Preview).

**Cosa non cambia.** Valori, fonti GME, formule, archivio, servizio dati, permessi, audit e logica di pubblicazione.

**Tabella.** `app/lib/ui/gme-dry-run-table.ts` e `PunTable` in `TestAreaPanel.tsx`, stili `.gme-*` in `globals.css`.
- Colonne: Mese | F1 | F2 | F3 | PUNop 300/05 | Stato.
- «Prezzi in €/MWh» una sola volta, nell'intestazione.
- Bordi su ogni cella, intestazione grigio chiaro, righe alternate.
- Numeri a destra senza ritorni a capo, con virgola decimale e almeno due decimali.
- Mesi come «Nov 2026».
- Stato: Pronto (fasce e PUNop letti), Parziale (solo una delle due serie) o Non disponibile (nessuna delle due).
- Nella tabella non compaiono codici tecnici.

**Sotto la tabella.**
- Una sola nota: «PUN Index GME: fonte non configurata».
- Un riquadro chiuso «Documenti ufficiali e provenienza», con i PDF fasce e 300/05 e l'esito tecnico del servizio.
- Su schermi stretti la tabella scorre in orizzontale (larghezza minima 560 px).

**Riquadro «Pubblica».** Mesi scritti per nome («Novembre 2026»). I mesi non pronti sono descritti senza codici di stato.

**Verifiche.**
- Screenshot reali del pannello: app locale in modalità sintetica, API servite con i valori della prova a vuoto delle 10:14Z.
- Controlli sul rendering: bordi su tutte le 43 celle, nessuna cella che trabocca, nessuna sovrapposizione, numeri allineati a destra.

**Test.** Nuovo `gme-dry-run-table`. Suite 260 PASS / 60 FAIL, gli stessi di prima; tsc 0; ESLint 58; build OK.

**Campo di conferma (Tony 16:10Z, commit separato).** Lo stile di base dell'app (preflight di Tailwind) toglieva bordo e sfondo ai campi: il campo di conferma c'era, ma era invisibile.
- Ora ha l'etichetta «Scrivi PUBBLICA per confermare», bordo di 2 px, sfondo bianco e altezza di 44 px; segue una riga di aiuto.
- Il pulsante resta disabilitato finché non è scritta la parola esatta.
- La verifica lato server della conferma non cambia.

### 7.46 Motore GAS e CTE in vigore (18/12/2026, Tony 07:47Z e 08:02Z)
- **Regole di Tony (07:47Z).** Il gas parte dal prezzo di mercato ufficiale e segue la formula della CTE. Il CMEM ARERA in €/Smc si usa con il PCS di riferimento quando la CTE lo prevede. Un indice diverso (es. PSV ICIS-Heren) si verifica e non si sostituisce in automatico. Il risparmio si mostra solo con un confronto completo e documentabile, altrimenti «Confronto non determinabile» con i dati mancanti. Le simulazioni elettriche non cambiano.
- **Indice** (`app/lib/cte/gas-index.ts`). La definizione del PSV e il PCS sono letti dalla lettura archiviata della CTE, alla lettura dell'archivio, senza scritture (`gas-repair.ts` agganciato a `withOneOffRepair`). Il CMEM ARERA è la media mensile ICIS Heren ESGM «PSV Price Assessment», Day-Ahead nei giorni lavorativi e Weekend nei festivi (TIVG art. 6, delibera 374/2022/R/gas). Si calcola solo con definizione corrispondente; altrimenti `GAS_INDEX_NOT_VERIFIED`. Conferme di Tony in `CONFIRMED_GAS_INDEX_OFFERS` (vuoto).
- **PCS.** PCS della CTE diverso da 0,038520 → €/Smc = €/MWh × PCS ÷ 3,6; altrimenti il €/Smc pubblicato da ARERA.
- **Tracciabilità.** Per ogni mese: fonte, URL, SHA-256, periodo, €/MWh, €/Smc pubblicato e usato, PCS e origine, formula CTE, esito della verifica dell'indice.
- **CTE reali Energia Priva (BPower).** GAS TOP 26: indice corrispondente. GAS FAMILY 26: definizione senza regola Weekend (da confermare), quota fissa archiviata 168 €/mese invece di 168 €/anno, spread 0,18 ripetuto come «Quote variabili». Gas CONDOMINI: indice non definito. Una tantum 60 € solo per voltura/subentro.
- **Correzioni.** Quota fissa: con «X €/anno» e «X/12 €/mese» nella lettura vale X €/anno (alla lettura dell'archivio e in `review.ts`, solo gas). Spread: «Quote variabili» in €/Smc uguale allo spread della CTE non si addebita due volte (solo gas). Una tantum per voltura, subentro o costo pratica esclusa dal cambio fornitore e segnalata (`GAS_ONE_OFF_CONDITIONAL_EXCLUDED`). Scontrino gas: `officialMissing` (tariffe ARERA gas dell'ambito, accise e addizionale regionale) → confronto non determinabile, proposta bloccata.
- **CTE in vigore (Tony 08:02Z).** Regola già in codice con §7.42–§7.43; le CTE gas seguono la stessa finestra (ultimo giorno incluso, Europe/Rome), verificato nel test. Conteggio 18/12 in sola lettura: Energia Priva 14 valide (11 EE, 3 gas, tutte fino al 31/12/2026), 0 scadute, 0 con scadenza incerta, 3 già rimosse a mano; Piattaforma e Area di Prova 0 CTE. Nessuna scrittura.
- **Test.** Nuovo `tests/gas-engine-cte-reali.smoke.mjs` sulle CTE reali, CMEM settembre e novembre e consumi della bolletta gas reale. Suite 261 PASS / 60 FAIL (gli stessi 60).
- **Aperto.** Conferma di Tony sull'indice di GAS FAMILY 26; definizione dell'indice di Gas CONDOMINI; tariffe ARERA gas, accise e addizionale regionale per il confronto completo.

### 7.47 PDF di comparazione e norme ARERA; prospetto tecnico parziale e BTA6 (19/12/2026, Tony 14:41Z e 15:02Z)
- **Norme verificate (18/12, sola lettura).** 315/2024/R/com: Allegato A valido dall'1/7/2025, con 12/2025, 64/2025 e 46/2026/R/gas, che cambia solo l'art. 8.19 a, riquadro Imposte del gas. 204/2025: glossario. Codice di condotta commerciale 366/2018: testo valido dall'1/11/2026, modificato fino alla 255/2026. 386/2025: in vigore dall'1/4/2026. Procedimento 188/2026 aperto. Rapporto in `/mnt/project-files/normativa/pdf-comparazione-arera-2026-12-18.md`.
- **Regola di Tony (14:41Z).** Il cliente distingue tre cose: componenti verificate, componenti non determinabili, partite escluse con il motivo. Il PDF commerciale con risparmio è bloccato quando il confronto complessivo non è documentabile. È ammesso un «Prospetto tecnico parziale», ben identificato, senza risparmi complessivi né convenienza. Questa regola supera il «semplificare» dell'1/11 per le partite escluse.
- **Generatore.** Resta lo stesso (`app/lib/export/receipt-pdf.ts`); le funzioni pure sono nel nuovo `app/lib/export/comparison-facts.ts`.
  - Sotto il titolo e a piè di ogni pagina compare la dicitura: non è fattura fiscale né Scheda sintetica.
  - Le voci di spesa rimandano alla 315/2024, separate dal Codice di condotta e dalla 386/2025; il richiamo errato «voci di spesa della 386/2025» è tolto. Le sezioni «Scontrino dell'energia» si chiamano ora «Ricostruzione della bolletta attuale» e «Simulazione con la nuova offerta».
  - L'indice è quello applicato dal motore, preso dai componenti della proposta: PUN GME per fascia o mensile, oppure PSV con PCS. Fonte, data di acquisizione e riferimento del record vengono dall'archivio, in sola lettura.
  - Il PDF riporta anche: numero e data della bolletta, totale, categoria del cliente, versione, validità e formula della CTE, condizioni applicate (perdite, sconti, una tantum, IVA), data e impronta del calcolo, valori «indicativi» per le offerte indicizzate, partite escluse con il motivo.
- **Controlli lato server.** Valgono per ogni chiamata, comprese quelle API dirette (`assertExportAllowed` in `api.ts`).
  - Il PDF commerciale con confronto non determinabile risponde 409 `PROPOSAL_SAVING_NOT_DETERMINABLE`. Il controllo avviene prima di salvare la presentazione.
  - `documentKind: TECHNICAL_PARTIAL` produce il prospetto parziale.
  - Con la quota BTA6 non determinabile, gli export JSON, CSV e HTML sono rifiutati.
- **BTA6 (Tony 15:02Z).** La quota potenza non determinabile blocca ancora la proposta commerciale (`PROPOSAL_BTA6_POWER_QUOTA_NOT_DETERMINABLE`).
  - Con `requestedDocument: TECHNICAL_PARTIAL` si può preparare solo il prospetto parziale.
  - Nella bolletta, i problemi BTA6 (`BTA6_*`) non bloccano il prospetto parziale; ogni altro problema aperto lo blocca (`assertPartialProspectBillFields`).
  - Il prospetto dice in chiaro che la quota potenza non è determinabile. La riga che la contiene non mostra l'importo dell'offerta, che sarebbe parziale. Non compaiono totale dell'offerta, risparmio, maggior costo né convenienza.
  - Il calcolo della quota potenza non è cambiato.
- **Schermo.** Il pulsante diventa «Scarica il prospetto tecnico parziale» quando il risparmio non è determinabile.
- **Test.** Nuovo `tests/comparison-pdf-arera.smoke.mjs`. Estesi `bta6-power-monthly`, `proposal-export`, `bill-field-trace`, `domestic-cdispd-unknown-residence` ed `excluded-admin-only`, adeguati alle regole del 19/12. Suite completa: 256 PASS / 66 FAIL, contro 255 PASS / 66 FAIL sulla base `2d6e1c0` (stessi 66, eseguiti nello stesso ambiente). `tsc` pulito, `next build` riuscito; `eslint` con 3 errori già presenti in `QuickQuoteFlow.tsx`.
- **Stato.** DA COLLAUDARE in Preview. Un commit e un push autorizzati da Tony solo per aggiornare la Preview. Non toccati: motore gas, CTE, servizio dati, database, variabili Vercel, Production.

### 7.48 Validazione normativa ed economica delle CTE (22/12/2026, Tony 08:52Z, 09:02Z, 10:11Z e 11:10Z)
- **Regole di Tony.** Ogni CTE supera una validazione normativa ed economica prima delle simulazioni. Si leggono per intero la CTE e gli allegati, conservando originale e provenienza delle clausole. Le norme applicabili si scelgono per data, cliente e vettore. Una formula insolita non è per questo difforme. Una clausola ambigua, incompleta o potenzialmente incompatibile si segnala con clausola, norma e domanda di chiarimento, e la CTE resta sospesa. Le condizioni contrattuali non si modificano mai in autonomia. Niente regola generale PUN × (1+λ) + K: le CTE BPower sono casi di collaudo, non modelli.
- **Controlli** (`app/lib/cte/regulatory-check.ts`, profilo dalle norme di `app/lib/normative/archive.ts`):
  - simboli della formula non definiti nei documenti;
  - trattamento delle perdite non dichiarato, non specificato o contraddittorio;
  - per i domestici dall'1/4/2026 (386/2025): corrispettivi separati dallo spread, più quote fisse, dispacciamento diverso dal CDISPD;
  - componenti regolate duplicate tra i corrispettivi commerciali;
  - codice offerta e spread incoerenti tra CTE e Scheda sintetica;
  - preavviso per i prezzi fissi (189/2026);
  - corrispettivo di recesso (302/2016);
  - indice non calcolabile, segnalato a parte.
- **Stati.** Le difformità potenziali sono distinte dalle ambiguità. Gli stati mostrati sono «Verificata», «Da chiarire», «Potenziale difformità normativa» e «Scaduta». «Scaduta» segue la regola §7.42.
- **Flusso** (`app/lib/cte/regulatory-workflow.ts`):
  - il caricamento e l'approvazione validano la CTE;
  - i punti aperti bloccano l'approvazione (`CLARIFICATION_REQUIRED`);
  - Scheda sintetica, allegati e documenti del venditore si conservano con SHA-256 (`POST /api/cte/ingestion/[id]/documents`);
  - le risposte si registrano in sola aggiunta e non approvano né riattivano (`…/clarifications`);
  - «Rivalida CTE» opera su una sola CTE (`…/validation`): ripete i controlli su originale, allegati e risposte, e chiude un punto solo se il chiarimento contiene l'elemento mancante;
  - una CTE approvata con punti aperti viene sospesa con l'evento esistente `COMMERCIAL_BLOCKED`, e la riattivazione richiede una validazione senza punti aperti.
  - Storico per azienda nella raccolta `cte-validations` di `runtime_records`. Audit: `CTE_SOURCE_DOCUMENT_ADDED`, `CTE_CLARIFICATION_RECORDED`, `CTE_REGULATORY_VALIDATION`.
- **Interfaccia.** Sezione «Stato validazione» nella schermata CTE esistente (`CteIngestionPanel.tsx`), con i pulsanti «Allega Scheda sintetica», «Rispondi al chiarimento» e «Rivalida CTE».
- **Compatibilità.**
  - Nessuna migrazione: `runtime_records` non vincola i nomi delle raccolte.
  - I campi nuovi del caricamento sono facoltativi.
  - Nessun nuovo tipo di evento nell'archivio CTE: la Production `4949ba5` legge i record senza differenze.
  - Le CTE esistenti non vengono rivalidate né scritte in automatico: aprire lo stato non scrive nulla.
  - Le autorizzazioni sono lato server: READ per lo stato, WRITE per allegati, risposte e rivalidazione. L'azienda si ricava sempre dall'utente collegato.
- **Limite.** Il riconoscimento delle risposte usa regole di testo per tipo di anomalia. Una risposta corretta ma insolita può restare «Da chiarire»; non chiude mai un punto per errore.
- **Test.** Nuovo `tests/cte-regulatory-check.smoke.mjs`, che usa anche le due CTE BPower reali come collaudo. Adeguate le evidenze delle perdite in `cte-review-approval` e `cte-approval-single-action`. Suite completa: 257 PASS / 66 FAIL (stessi 66 della base `4789023`). `tsc` pulito, `eslint` senza errori sui file toccati, `next build` riuscito. Collaudo locale nel browser su dati sintetici, con schermate in `audit/validazione-cte/interfaccia-locale/`.
- **Stato.** DA COLLAUDARE in Preview. Un commit e un push autorizzati da Tony (11:10Z) solo per la Preview. Non toccati: database, 14 CTE di Energia Priva, dati ufficiali, Production.

### 7.49 Consolidamento del motore multiazienda (21–22/12/2026, Tony 21/12 15:39Z e 16:22Z, 22/12 08:32Z, 12:52Z e 13:31Z)
- **Regola 8 (Tony 22/12).** «La validazione normativa della CTE deve precedere la sua utilizzabilità nel motore.» Simulazione, confronto e ricalcolo della proposta usano una CTE solo se la sua ultima validazione (`cte-validations`) è VALIDATA per la versione approvata in uso (`validatedArchiveVersions` in `bill-driven.ts`, filtro in `comparison/service.ts`, `api/comparison`, `proposal/server.ts`). Altrimenti la CTE è bloccata con «CTE non ancora validata sul piano normativo». Una forzatura di ammissibilità non riapre una CTE non validata o «Da chiarire»: niente confronto, niente proposta commerciale. Le CTE approvate prima del §7.48 non si rivalidano in automatico. Controllo per azienda, lato server.
- **Perdite secondo la formula della CTE (Tony 21/12).** Se la CTE scrive «PUN × (1+λ) + K», λ si applica al solo indice e non allo spread (`app/lib/cte/loss-formula.ts`, `engine.ts`). «(PUN + spread) × (1+λ)», o nessuna formula, segue la regola del 15/11. Mai coefficienti artificiali.
- **Capacity regolato (Tony 21/12).** Il valore 0,003423 €/kWh × 1,10 resta applicato. È marcato `NOT_VERIFIED_ON_SOURCE` e il PDF lo riporta in «Componenti normative non accertate» con e senza fattore.
- **PDF e fattura (Tony 21/12).** Il PDF riporta numero ed emissione della fattura, il totale della fattura e il totale confrontato senza partite escluse, più la riga di riconciliazione (`app/lib/quote/bill-reconciliation.ts`). Il risparmio annuo e mensile sono indicati come «stimato».
- **Collaudo 22/12.**
  - Un confronto forzato (consumo, tensione, potenza, condominio) ora diventa proposta: la rilettura accetta tutti i motivi forzabili e conserva l'ora dell'autorizzazione (`calculation/input.ts`).
  - Senza i valori ARERA di rete e oneri del periodo, la schermata segna il risparmio come non determinabile, come il server (`quote/receipt.ts`).
  - Caso BPower 071808E con Be Relax 06.25: 35,00 → 35,32 €, risparmio non determinabile.
- **Test.** Nuovi `tests/cte-validazione-prima-del-motore.smoke.mjs` (anche forzatura che non aggira la validazione) e `tests/perdite-formula-cte-be-smile-flex.smoke.mjs`. Suite completa: 259 PASS / 66 FAIL (stessi 66 della base `8d7f96d`, che dà 257/66). `tsc` pulito, `eslint` con gli stessi 5 errori preesistenti, build OK.
- **Stato.** DA COLLAUDARE in Preview. Un commit e un push autorizzati da Tony (22/12 13:31Z). Energia Priva oggi non ha CTE attive: le 14 sono state disattivate definitivamente il 22/12, con collegamenti storici invariati. Non toccati: database, dati ufficiali, Area di Prova, Piattaforma, Production.

### 7.50 Validatore CTE v2 e verifica automatica (22/12/2026, Tony 14:43Z, 15:31Z, 16:06Z, 16:44Z e 16:49Z)
- **Esiti.** «Verificata automaticamente», «Da chiarire», «Bloccata per difformità sostanziale». I record v1 «Potenziale difformità» sono letti come bloccati.
- **Valutazione per componente.** Ogni componente è classificato come documento, fonte regolatoria, formula, non determinabile o contraddizione.
- **Regole verificate e versionate** (`app/lib/cte/verified-rules.ts`). λ è riconosciuto come fattore perdite solo se il documento cita la Tab. 4 TIS o l'Autorità e la regola copre vettore, periodo, cliente e tensione.
- **Scheda sintetica.** I totali sono riepiloghi e non vengono mai sommati.
- **Segnalazioni.** Una sola per problema, con tutte le fonti e le pagine.
- **Approvazione.** È automatica solo per una CTE «Verificata», sullo stesso percorso server di «Approva CTE» (`app/lib/cte/approval-service.ts`).
- **Penali (Tony 15:31Z, «non presumere che sia facoltativa»).** Una penale legata all'uscita dalla fornitura, o a un servizio incluso nell'offerta, è un onere di recesso. È facoltativa solo se i documenti dicono che il servizio è scelto dal cliente. Su una difformità sostanziale non si chiede nulla al venditore.
- **Clienti (Tony 16:06Z).** Una Scheda per l'altro tipo di cliente con lo stesso codice è un'altra offerta: non si applica e resta una nota. Se nessun documento corrisponde ai clienti della CTE, l'esito è «Da chiarire».
- **Correzioni del 16:49Z** (`review.ts`, `regulatory-check.ts`, `ingestion.ts`):
  - **Voci in €/kWh.** «Maggiorazione Corrispettivo mercato capacità pari a …» è letta come capacity della CTE, accanto a quella regolata. Prima andava persa (Be Relax, Be Smile 11.26). Se il documento indica una voce commerciale «pari a X €/kWh» che il contratto non contiene, l'approvazione è bloccata lato server (`unreadKwhCharges`). Sono escluse dal controllo le voci informative: valori «attualmente pari a», PUN, F0–F3, Totale.
  - **Perdite sulle voci.** Commercializzazione e sbilanciamento sono maggiorati solo se la CTE li scrive «al netto delle perdite» o li nomina tra le voci aumentate dal fattore Tab. 4. «Al lordo» o «comprese» non aggiunge nulla. Se la CTE tace, si applicano sui kWh fatturati (regola del 29/10). Prima la maggiorazione era fissa dal 19/12. La capacity della CTE segue la stessa logica.
  - **BT/MT.** Se la CTE ammette BT e MT e la Scheda riserva l'offerta agli «altri usi in BT», il contratto vale solo per la BT. Il limite si applica nel controllo di approvazione e nel contratto archiviato all'approvazione, anche quando c'è una correzione manuale. Prezzi e condizioni restano invariati e la scheda segnala il chiarimento necessario per la MT.
  - **Altre correzioni.** Il costo pratica di voltura o subentro non viene addebitato a un cambio fornitore anche per l'EE (`engine.ts`). La formula «PUN×(1+λ)+K» viene conservata con la clausola sulle perdite (Be Smart MT).
- **Collaudo** sulle 6 CTE dell'Area di Prova (testo integrale dal DB, sola lettura):
  - **Utilizzabili, solo BT:** Be Smart per MT, Be Special, Be Relax, Be Smile 11.26 (solo non domestici) e Family Fast.
  - **Bloccata:** CASA PROTETTA, per l'onere di recesso di 69 € su un'offerta domestica a prezzo variabile.
- **Test.**
  - `tests/cte-validator-v2.smoke.mjs` (nuovo) e `tests/cte-regulatory-check.smoke.mjs`: PASS.
  - 55 file pertinenti: 41 PASS. I 14 in errore erano già in errore sulla base 5700f66, per dati locali mancanti.
  - `tsc` pulito, `eslint` senza errori sui file toccati, `next build` OK.
  - Schermata controllata in locale nel browser con le CTE reali.
- **Stato.** Locale, non committato: nessun commit, push, deploy o scrittura nel database. Rapporti in `audit/validazione-cte/validatore-automatico/`.

### 7.51 Protocollo di affidabilità: correzioni (22/12/2026, Tony 17:47Z e 18:02Z)
Origine: rapporto diagnostico del 22/12 (errori E1–E8, rischi R1–R7) e autorizzazione di Tony delle 18:02Z alle correzioni in locale. Nessuna scrittura nel DB, nessun commit, push o deploy.

**Fatti confermati**
- Il testo integrale delle CTE è conservato con la lettura (`sourceDocuments[].text`, `pageStarts`, SHA-256). Le 6 CTE dell'Area di Prova sono state riesaminate sul testo integrale (43 pagine, ogni pagina confrontata per impronta con l'archivio).
- Be Family Fast 1126: la CTE (p. 1) riserva l'offerta ai «clienti già in fornitura con Bpower energia», la Scheda sintetica (p. 3) la dedica «alle utenze residenziali del mercato libero». Lo stesso vale per CASA PROTETTA.
- Be Relax 2026 (p. 1): «con un consumo annuo superiore a ⎵ kWh/A», soglia senza valore.
- Be Special NEW e Be Smart MT: CTE «Quota fissa business pari a 15 €/mese» (180 €/anno), Scheda sintetica «Costo fisso anno 181,11 €/anno»; il documento non spiega 1,11 €. Lo stesso nelle CTE originali di AZIENDA PROTETTA e Be Smile 11.25.
- Be Special NEW: la CTE e la prima Scheda valgono dal 03/08/2026 al 31/12/2026; una seconda Scheda con lo stesso codice vale dal 01/10/2026 al 31/12/2028 (Totale 0,02544 €/kWh, costo fisso 180 €/anno).
- Valori ARERA senza data di fine nell'archivio (ARIM, ASOS, UC3, UC6, tutti i tenant): confermati dalle delibere fino al 30/09/2026. Per ottobre–dicembre 2026 l'archivio non registra la conferma della delibera del trimestre.

**Correzioni (codice)**
- E1 (`regulatory-check.ts`, `documentVerifiedFields`): ogni campo che restringe l'offerta o entra nel calcolo (eligibility, pricing, commercialTerms, validity, expiry, codice offerta) è cercato nel testo integrale, qualunque stato gli abbia dato la lettura; trovato: confermato con documento, SHA-256, pagina e clausola (`documentEvidence`); non trovato: «non riscontrato». Le correzioni del Direttore restano.
- E2: restrizione «già in fornitura» in un documento e assente in un altro della stessa offerta → `COMMERCIAL_RESTRICTION_CONTRADICTORY`, «Da chiarire», con le due clausole.
- E3 (`review.ts`): nessuna unità predefinita per le quote fisse; un importo senza unità o periodo non entra nel contratto.
- E4 (`cteApprovalGate`): un campo di quei percorsi incerto o non riscontrato blocca l'approvazione, quindi il calcolo, finché non è confermato con Modifica.
- E5 (`bill-reconciliation.ts`, `QuickQuoteFlow.tsx`, `receipt-pdf.ts`): la bolletta non riconciliata resta tale, con differenza e causa a video e nel PDF.
- E6 e R1: voci del venditore duplicate e capacity letta due volte → `COMMERCIAL_CHARGE_DUPLICATED`; i controlli di doppio conteggio con le componenti regolate valgono per ogni contratto EE.
- E7 (`unreadOtherCharges`): anche importi in €, €/mese, una tantum e penali citati dal documento e assenti dal contratto bloccano l'approvazione; depositi, stime, interessi e importi informativi esclusi.
- E8 (`regulatory-timeline.ts`, opzione `verifiedApplicability` usata dal calcolo): un valore senza data di fine vale nel suo trimestre e in quelli delle delibere che lo confermano; le tariffe di rete, trasmissione e misura per l'anno solare. Oltre: `REGULATORY_TIMELINE_UNVERIFIED`, componente non determinabile. L'archivio non è modificato.
- R2/R3 (`receipt.ts`): lo scostamento della stessa CTE è nominato per causa (arrotondamenti documentati voce per voce, dati mancanti, da verificare), mai «entro tolleranza»; senza confronto voce per voce non è mai chiamato arrotondamento.
- R5: formula PUN×(1+λ)+K in un documento e (PUN+spread)×(1+λ) in un altro → `PRICE_FORMULA_CONTRADICTORY`.
- Dal riesame integrale: `ELIGIBILITY_THRESHOLD_MISSING` (soglia senza valore, «Da chiarire»), `FIXED_FEE_CONTRADICTORY` (quota fissa CTE diversa dal «Costo fisso anno» della Scheda oltre il centesimo, «Da chiarire»), `OFFER_VALIDITY_INCONSISTENT` (periodi di validità diversi, nota; vale il termine di adesione della CTE).
- R4 (capacity 0,003423 ×1,10, già «non accertata»), R6 (domestico = BT) e R7 (collaudi sul testo integrale) restano documentati, senza modifiche al codice.

**Risultati**
- 16 test negativi: 16 riconosciuti (prima 5), ognuno con prova di controllo senza il difetto.
- 6 CTE dell'Area di Prova: Be Smile 11.26 «Verificata automaticamente» (solo clienti non domestici BT); Be Family Fast 1126 «Da chiarire» (restrizione); Be Relax 2026 «Da chiarire» (soglia); Be Special NEW e Be Smart MT «Da chiarire» (quota fissa 180/181,11; superato il 23/12, vedi §7.52); CASA PROTETTA «Bloccata» (penale 69 €, più la restrizione contraddittoria).
- Test: 261 superati, 66 falliti, gli stessi 66 della base. Aggiornati alle nuove regole 10 test esistenti; nuovo `tests/protocollo-affidabilita.smoke.mjs`. TypeScript 0 errori; ESLint sui file toccati: 3 errori già presenti in `QuickQuoteFlow.tsx`; build riuscita.

**Problemi aperti**
- Ottobre–dicembre 2026: ARIM, ASOS, UC3, UC6 non determinabili finché l'archivio non registra la delibera ARERA del quarto trimestre (scrittura nel DB, non autorizzata).
- Quota fissa 181,11 €/anno nelle Schede delle offerte con formula PUN×(1+λ)+K: serve il chiarimento del venditore.
- Be Smart MT: «adesioni entro il 31/12/9999», data stampata dal venditore; nessun termine reale.
- CASA PROTETTA: il contratto letto non riporta l'onere di recesso di 69 € (il blocco lo segnala).
- La sezione del PDF «Totale della bolletta non riconciliato» non è stata verificata a vista.

### 7.52 Collaudo economico con quattro agenti (23/12/2026, Tony 09:56Z e 10:05Z)

Origine: Tony 23/12 09:56Z (completamento tecnico, quattro responsabilità: analisi documentale, regolatorio, calcolo economico, audit indipendente) e 10:05Z: «Per Be Special e Be Smart MT, la simulazione utilizza 15 €/mese come indicato nella CTE. La differenza rispetto ai 181,11 €/anno della Scheda è registrata come anomalia interna riservata e non costituisce da sola motivo di blocco. Gli errori effettivamente dimostrati devono essere corretti in locale e verificati con test.» Nessuna scrittura nel DB; incluso nel commit unico del 23/12 (registro v57). Rapporti degli agenti: `audit/collaudo-economico-2026-12-23/`.

**Fatti verificati (con evidenza ricontrollata dall'agente di audit)**
- Il motore lavora solo sul contratto costruito dalla CTE: nessun corrispettivo della Scheda sintetica entra come voce (181,11 €/anno e il K della Scheda mai usati).
- Il motore EE coincide al centesimo con un calcolo a mano indipendente su 7 casi: perdite, fasce, quote fisse €/mese, €/anno ed €/POD/anno, commercializzazione, sbilanciamento, capacity, TIDE.
- 17 bollette approvate (tutte Energia Priva; l'Area di Prova non ne ha): totale originale sempre conservato; 14 riconciliate. Non riconciliate, con causa visibile: Enel (canone RAI 9 € fuori dal totale stampato), Plenitude (4,40 €), Axpo (195,31 €, vendita non ripartita).
- Area di Prova: nessun PUN archiviato; ASOS e UC3/UC6 domestici partono dal 01/07/2026; nessuna conferma 343/2026 registrata.

**Correzioni (difetti dimostrati)**
- `regulatory-timeline.ts`: σ1/σ2/σ3 e totali di rete annuali; CDISPD e capacity mensile provati solo per il loro mese (prima il CDISPD di novembre copriva dicembre).
- `review.ts`: voltura, subentro e «costo pratica» fuori dal contratto e dal controllo delle voci non riportate (in CASA PROTETTA spostavano la penale di 69 €); «corrispettivo variabile comprensivo delle perdite» → perdite incluse; snapshot del dispacciamento solo da «attualmente pari a» (0,0075 era la maggiorazione capacity); «Tabella 4» nella formula solo se scritta nella CTE.
- `regulatory-check.ts`: `FIXED_FEE_CONTRADICTORY` è INFO, «anomalia interna riservata», non blocca.
- Anomalie interne (nuovo permesso `INTERNAL_ANOMALIES`, `app/lib/access/internal-anomalies.ts`): validazione CTE, elenco e dettaglio letture CTE, motivi di non calcolabilità e avvisi del calcolo visibili solo ad amministratore aziendale, proprietario NEX e utenti autorizzati; oscurate anche lato server. Le anomalie della bolletta del fornitore attuale sono riepilogate a chi simula, senza cambiare gli importi.
- Partite escluse (`bill-economic-analysis.ts`, `bill-reconciliation.ts`, `receipt.ts`): interessi di mora e IVA sul sollecito non entrano più nel risparmio; motivi specifici per CMOR, interessi, penali, indennizzi, insoluti; solo le classi straordinarie sono «partite escluse»; una voce sconosciuta non è mai un'esclusione: è nominata nella riconciliazione, e se il totale non quadra la bolletta è NON_RICONCILIATA.
- IVA dell'offerta (regola di Tony 18/11): la stessa della bolletta, mai 22% automatico; aliquota non stampata e non scelta dall'operatore → componente mancante, risparmio non definitivo.

- D8 (Tony 15/11, accise calcolate autonomamente): la colonna dell'offerta calcola la propria accisa per legge (`app/lib/quote/offer-excise.ts` su `electricity-taxes.ts`) più IVA; l'accisa del concorrente resta nella sua colonna e lo scarto è `exciseCheck`. Non determinabile (residenza fino a 3 kW, dati mancanti, 2027) → «accise dell'offerta» tra le componenti mancanti, risparmio non definitivo. Su 070990E il risparmio passa da 1,24 a 0,58 €.
- D4: voci non classificate fuori dagli importi confrontati → «base del confronto incompleta», risparmio non definitivo (solo Axpo tra le 17 bollette).

**Anomalie aperte**
- D9: IVA di una partita esclusa compresa solo nel totale «Accise e IVA».
- Scheda e CTE nello stesso PDF senza separazione per pagina: la formula PUN×(1+λ)+K e il limite BT di Be Smart MT vengono dalla Scheda.
- Classificazione e conferme ARERA: confirmationSource è un testo fisso; applicationBasis cita una conferma 343/2026 non archiviata; provenienza della conversione duplicata in 45 record. Non corretti qui: riguardano gli acquisitori, seguiti dall'attività sui dati ufficiali.

**Decisioni per Tony** (opzioni ed effetti nel rapporto finale §8): perdite con CTE silente; formula PUN×(1+λ)+K solo nella Scheda (Be Smart MT, Be Special); penale 69 € di CASA PROTETTA solo nella Scheda.

**Dati mancanti**
- ARIM, ASOS, UC3, UC6 da ottobre 2026 (delibera 343/2026 non registrata nell'archivio); CDISPD di dicembre; capacity Terna di picco; PUN mensile (fonte non configurata) e PUN per fasce nell'Area di Prova; ambito MT; tariffe e accise gas.

**Esiti**
- 6 CTE dell'Area di Prova: Be Smart MT, Be Smile 11.26 (non domestici BT) e Be Special NEW «Verificata automaticamente»; Be Relax 2026 «Da chiarire» (soglia vuota); Be Family Fast 1126 «Da chiarire» (restrizione); CASA PROTETTA «Bloccata» (penale 69 € e restrizione).
- Test (prima dell'unione con §7.53): 263 superati, 66 falliti, gli stessi 66 della base (nuovi `offer-excise-autonoma` e `base-confronto-incompleta`; aggiornati a nuove regole 5 test: business-vat-default, quote-receipt, bill-classification-unique, gas-engine-cte-reali, excluded-admin-only); TypeScript 0 errori; ESLint sui file toccati: 5 errori, tutti già presenti (3 in `QuickQuoteFlow.tsx`, 2 in `OperationalShell.tsx`); build riuscita.

### 7.53 Aggiornamento automatico dei dati ufficiali: PUN Index GME dalla Newsletter e conferma ARERA 343/2026 (23/12/2026, Tony 10:05Z, 10:48Z e 10:53Z)

**Regola.** Tony il 23/12 alle 10:48Z ha scritto: «AUTORIZZO l'utilizzo della Newsletter ufficiale GME, Tabella 1, come fonte del PUN Index GME mensile».

- L'unica fonte autorizzata del PUN Index GME mensile è la Newsletter GME che riporta il mese, Tabella 1 «MGP, dati di sintesi», blocco PUN INDEX GME, riga Baseload.
- L'identificativo di questa fonte è `GME_NEWSLETTER_PUN_INDEX`, e `AUTHORIZED_PUN_INDEX_SOURCES` contiene solo questa.
- Restano tolti: Grafico 1 (agosto 2026 compreso), ARERA PLACET, archivio MGP, media delle fasce, inserimento manuale e ogni ripiego.
- Le tre serie restano distinte: F1/F2/F3 («Prezzo medio per fasce»), PUN Index (Newsletter) e PUNop («Prezzo medio delibera 300/05»).

**Servizio dati** (copia in `services/dati-ufficiali` di questo ramo):
- Il job `gme` esistente (giorni 1, 3, 5 e 10, nessun cron nuovo) torna a leggere la Newsletter del mese con `newsletter.ts`.
- I controlli sono:
  - mese del report;
  - numero della Newsletter;
  - Tabella 1;
  - valore;
  - €/MWh;
  - campo ammesso;
  - coerenza con il commento;
  - coerenza con le fasce dello stesso mese (solo un controllo, mai una fonte).
- La Newsletter di un altro mese non viene mai usata.
- Per agosto 2026 GME non ha pubblicato una Newsletter: il valore manca e viene segnalato.
- Il documento è conservato con SHA-256, e il record conserva la fonte e il numero della Newsletter.
- Una seconda lettura degli stessi documenti non crea versioni.
- La prova a vuoto non scrive nulla.

**Motore:**
- Una CTE indicizzata al PUN senza definizione per fasce (`requiresMonthlyPunIndex`) si calcola solo sul PUN Index del mese, su tutti i kWh.
- Senza il valore documentato del mese il calcolo si ferma con `MARKET_MONTHLY_PUN_MISSING`, e non usa mai le fasce al suo posto.
- Un valore mensile archiviato da un'altra fonte dà `PUN_INDEX_SOURCE_NOT_CONFIGURED`.
- Le CTE a fasce restano calcolate sulle fasce, anche quando in archivio c'è il PUN Index.
- Le CTE sul PUNop restano non determinabili.

**Control Room:** la tabella della prova a vuoto ha la colonna «PUN Index GME». Lo stato «Pronto» richiede tutte e tre le serie.

**ARERA.** La delibera 343/2026/R/com (dal 01/10/2026) conferma i valori di 227/2026 e di 588/2025.
- Il lettore ora la registra come fonte dei valori aperti di ASOS, ARIM, UC3 e UC6. Ogni valore ha la stessa unità e lo stesso importo, e la nuova versione decorre dal 01/10/2026.
- Ogni nuova versione conserva:
  - il PDF della 343 con il suo SHA-256;
  - la data della delibera, letta dal PDF ufficiale (29/09/2026);
  - le tabelle confermate, in `confirmationSource`.
- Il refresh esistente chiude la versione precedente al 01/10.
- Se manca la data della delibera, viene segnalato `ARERA_CONFIRMATION_DATE_NOT_FOUND` e non viene datato nulla.

**Verifiche:**
- Test nuovi:
  - `pun-index-newsletter-novembre-2026`: 10 controlli superati;
  - `arera-confirmation-dating`: 10 controlli superati;
  - `official-data-service-newsletter-pdf`: ripristinato, superato.
- Suite: 265 superati e 63 falliti, contro 262 e 63 sulla base `5700f66`. I falliti sono gli stessi 63.
- Suite combinata con le modifiche del motore e del validatore: 267 superati e 63 falliti, sempre gli stessi 63.
- tsc: 0 errori. ESLint: 7 problemi, invariati rispetto alla base. Build dell'app e del servizio riuscite, anche nella versione combinata.

**Limiti:**
- Il valore di 248,85 €/MWh della Newsletter n. 209 l'ha verificato Tony; il coordinatore lo ha riletto sul testo del PDF originale (Tabella 1 «MGP, dati di sintesi»: Baseload 248,85, Picco 276,73, Fuori picco 233,83 €/MWh), senza SHA-256 del file. L'acquisitore non è stato eseguito sul documento reale (gme.mercatoelettrico.org non raggiungibile dall'ambiente di sviluppo): i test usano PDF sintetici con gli stessi valori, più `newsletter-due-tabelle-1` (la seconda «Tabella 1», greggi e combustibili, non viene mai letta).
- Il ramo `servizio/dati-ufficiali` (servizio in Production) non è aggiornato: lì il PUN Index resta «Fonte non configurata» finché non ci sono un commit e un deploy autorizzati.
- Nessuna scrittura nel database e nessuna pubblicazione nell'archivio operativo.
- La regola di validità dei trimestri (`verifiedOpenEndedUntil`) è nelle modifiche del motore dello stesso commit. Il collaudo ottobre–dicembre la replica nel test.
- Suite sul codice unito al commit: 270 superati e 63 falliti, nessun fallimento nuovo rispetto alla base (3 test del servizio passano ora che le dipendenze del servizio sono installate).

### 7.54 Approvazione con riserva delle anomalie CTE (23/12/2026, Tony 11:39Z e 11:57Z)

Origine: Tony 23/12 11:39Z, «introduci nel validatore CTE di NEX un sistema di approvazione amministrativa per le anomalie contrattuali non risolte automaticamente». Preparata su `6b6bed5`; Tony 11:57Z ha autorizzato un commit e un solo push su feature/access-management-v1, solo Preview, dopo la prova a schermo. Nessuna scrittura nel database condiviso, nessuna modifica alla Production.

**Chi:** solo l'amministratore (ADMIN) dell'azienda proprietaria della CTE (`app/lib/access/reserved-approval.ts`). Esclusi Direttore, Agente, Subagente, il proprietario della piattaforma e gli amministratori di altre aziende. Il controllo è ripetuto nel servizio e nelle due API; un tentativo rifiutato lascia un evento di audit DENIED.

**Cosa:** solo anomalie interpretative o commerciali (`RESERVED_APPROVAL_CATEGORY` in `regulatory-check.ts`). Non approvabili, ciascuna con il motivo mostrato: errori di calcolo (oneri duplicati, totali della Scheda sommati), dati economici essenziali mancanti (termini della formula, perdite, soglie, formula contraddittoria), violazioni accertate (struttura delle offerte domestiche, preavviso del prezzo fisso).

**Come:** prima della conferma la schermata mostra clausola originale e pagina, anomalia e norma, conseguenze, motivazione obbligatoria (10–256 caratteri). L'evento (append-only, campo `reservedApprovals` della lettura CTE) conserva amministratore, ruolo, azienda, data, motivazione, impronta dell'anomalia e versione documentale (SHA-256 dei documenti e del contratto letto). Il contratto non cambia mai.

**Effetto:** l'anomalia approvata passa a «Approvato con riserva»; lo stato della CTE è «Approvata con riserva dall'amministratore», distinto da «Verificata automaticamente». L'approvazione automatica resta solo per le CTE verificate automaticamente. Restano obbligatori il pulsante «Approva CTE» e tutti i controlli del gate e del motore.

**Versione e revoca:** un nuovo documento, una nuova lettura o un'anomalia cambiata riaprono il punto. La revoca (stessa autorizzazione, motivazione obbligatoria) è un nuovo evento; la rivalidazione sospende la CTE attiva.

**CASA PROTETTA (punto 8):** `EXIT_FEE_NOT_ALLOWED` non è più una difformità bloccante: è un'anomalia da valutare con clausole (p. 4–5) e norma, «ammissibilità non presunta», approvabile con riserva.

**Dati:** nessuna migrazione (raccolte a testo libero di `runtime_records`, campo nuovo opzionale). `main` 4949ba5 non legge il database condiviso.

**Prova a schermo (locale, `next start`, Playwright, archivio locale cancellato a fine prova):** amministratore, Direttore, Agente, proprietario NEX e un'altra azienda; CTE sintetiche e il testo integrale di CASA PROTETTA, Family Fast e Be Relax. Esito: superata. Ha trovato un difetto, corretto prima del rilascio: l'audit rifiuta le chiavi che contengono «document» (`AUDIT_REDACTION_REQUIRED`), quindi l'approvazione veniva salvata senza audit e la schermata dava errore. Ora la versione va nell'audit come `versioneCte` e l'audit si scrive prima dell'evento (`beforeWrite`): senza audit l'approvazione non si salva. Il riquadro di conferma ha ora una voce per riga (`.cte-reserved-approval`).

**Verifiche:** test nuovo `cte-approvazione-con-riserva` superato (anche le chiavi dell'audit e l'ordine audit → salvataggio); `cte-validator-v2` aggiornato al punto 8. Suite 271 superati e 63 falliti, gli stessi 63 della base. tsc 0 errori; ESLint 0 errori sui file toccati; build riuscita.

### 7.55 Storico approvazioni CTE e audit degli accessi negati (23/12/2026, Tony 12:49Z)

Origine: Tony 23/12 12:49Z, «completare la tracciabilità delle approvazioni CTE e dei tentativi di accesso non autorizzati, mantenendo l'isolamento tra aziende». Preparato e provato in locale su `dfbf9b5`; commit unico e push su feature/access-management-v1 autorizzati da Tony il 23/12 alle 14:26Z (nessuna migrazione, nessuna scrittura nel database condiviso, Production invariata). Diff e rapporto in `audit/storico-approvazioni-cte-2026-12-23/` (cartella condivisa del progetto).

**Controllo unico lato server** (`app/lib/cte/approval-access.ts`), usato da «Approva CTE», «Approva con riserva» e «Revoca approvazione»; sostituisce i controlli separati delle due rotte della riserva (nessun secondo sistema):
- ruolo: «Approva CTE» Amministratore o Direttore (come prima); riserva e revoca solo l'Amministratore dell'azienda proprietaria; il proprietario NEX (tenant_piattaforma) nessuna delle tre, anche nel servizio (`approveCteIngestionIntoArchive` e approvazione automatica);
- permesso: la membership esistente della persona (stato ACTIVE, non revocata, permesso `document:manage` per «Approva CTE», `tenant:manage` per riserva e revoca) e lo stato dell'account; chi non ha una membership registrata mantiene il comportamento del solo ruolo;
- azienda e risorsa: la CTE si cerca solo nell'azienda del chiamante; se non c'è, il server verifica solo l'esistenza in un'altra azienda per classificare il tentativo; al chiamante risponde sempre «CTE non trovata».

**Audit dei rifiuti** (raccolta `audit-events` esistente), scritto prima del rifiuto e senza toccare la CTE:
- `CTE_APPROVAL_ACCESS_DENIED` nell'azienda di chi prova: identità, ruolo, azienda, operazione, risorsa, data, esito DENIED, motivo tra RUOLO_NON_AUTORIZZATO, AZIENDA_DIVERSA, PERMESSO_MANCANTE_O_REVOCATO, RISORSA_NON_ACCESSIBILE, id del tentativo;
- `CTE_APPROVAL_ACCESS_NOTICE` nell'azienda proprietaria quando il tentativo viene da fuori: senza identità né azienda di chi ha provato;
- `CTE_APPROVAL_REFUSED` («Rifiutata») quando una persona autorizzata è fermata dai controlli dell'operazione (gate, versione, anomalia non aperta o non approvabile, motivazione);
- «Approva CTE» registra ora anche nome e versione della CTE; cookie, token, password e corpo della richiesta non sono mai registrati (l'audit rifiuta quelle chiavi e i valori null).

**Storico** (`app/lib/cte/approval-history.ts`, `GET /api/cte/approval-history`, schermata `CteApprovalHistoryPanel`): approvazioni (anche automatiche), approvazioni con riserva, revoche, rifiuti e accessi negati, con azienda, CTE, versione, utente responsabile, data, motivazione ed esito; filtri azienda, CTE, periodo (date di Roma) ed esito, applicati e validati dal server. Proprietario NEX: voce «Storico approvazioni CTE» della Control Room, tutte le aziende, ogni tentativo tra aziende una sola volta con le due aziende. Amministratore aziendale: scheda «Storico approvazioni» sotto «CTE», solo la propria azienda. Direttore, Agente e Subagente: nessuna voce, il server risponde 403 e registra il tentativo.

**Difetto trovato e corretto (presente in `dfbf9b5`):** «Approva CTE» su una CTE approvata con riserva rispondeva 503 dopo aver già approvato la CTE. La versione documentale includeva i metadati di approvazione del contratto: dopo l'approvazione la riserva non valeva più, la validazione successiva provava a sospendere la CTE e falliva (`CTE_NOT_APPROVED`). Ora `cteDocumentVersion` esclude il solo campo `approval`. Effetto: le eventuali approvazioni con riserva già registrate in Preview verrebbero ricalcolate con una versione diversa e il punto tornerebbe aperto (direzione prudente).

**Verifiche:** test nuovo `cte-approval-history` superato (12 tentativi negati con i 4 motivi, avvisi all'azienda proprietaria, nessun segreto nei file dell'archivio, CTE invariata, rifiuti, riserva, revoca, approvazione, storico per i 5 utenti, filtri e loro errori, rotte protette). Aggiornati con la decisione di Tony 5 test che fissavano i menu o i controlli precedenti. Suite 274 superati e 64 falliti; i 64 sono gli stessi della base `dfbf9b5` (273 e 64). tsc 0 errori; ESLint: nessun errore nuovo (restano i 2 di `OperationalShell.tsx` già presenti); build riuscita con la rotta nuova. Prova a schermo in locale (`next start`, archivio locale cancellato a fine prova): proprietario NEX (anche telefono), amministratori di due aziende, Direttore.

**Migrazioni:** nessuna. Eventi nuovi nella raccolta `audit-events` di `runtime_records`; `main` 4949ba5 non legge il database condiviso.

**Membership obbligatoria (rilascio autorizzato da Tony alle 14:26Z):** verificato in sola lettura sul database reale che ogni utente attivo delle aziende (Energia Priva: Amministratore e Direttore; Area di Prova: Amministratore) ha una membership ACTIVE con il permesso richiesto; il proprietario NEX non ne ha ed è comunque escluso; l'unico altro utente è disattivato. Ora chi non ha una membership registrata è rifiutato con «Permesso mancante o revocato» (prima valeva il solo ruolo). Test: `cte-approval-history`, Direttore senza membership → 403 registrato, CTE invariata.

**Storico completo oltre 1.000 eventi (stesso giorno, richiesta di completare la tracciabilità):** il database condiviso risponde con al massimo 1.000 righe per richiesta, quindi la semplice lettura degli eventi di un'azienda si fermava lì senza dirlo. Ora:
- `FilteredRecordRead.listWhere` (`persistence/types.ts`): lettura filtrata sul campo del payload, implementata in `SupabaseRecordRepository` (filtro `payload->>action` sul server, pagine da 1.000 righe in ordine `created_at` + `record_id`, nessun evento letto due volte, al massimo 200 pagine; oltre, `complete: false`) e nell'archivio locale (sempre completa); campo e valori validati (`PERSISTENCE_FILTER_INVALID`);
- lo storico legge solo le 7 azioni che lo riguardano; se la lettura non è finita, o un elenco di CTE o utenti arriva a 1.000, la risposta ha `complete: false` e il motivo per azienda; senza `listWhere` (lettura semplice) una risposta di 1.000 righe è considerata incompleta;
- lo storico non mostra più solo i 500 più recenti: pagine da 500 dal più recente (parametro `pagina`, validato), pulsanti «Più recenti» e «Meno recenti»;
- la schermata mostra il riquadro rosso «Storico incompleto: non tutti i dati sono stati letti» con l'elenco di ciò che manca.

Test nuovo `cte-approval-history-pagination`: fornitore finto con lo stesso limite di 1.000 righe, 3.100 eventi di cui 1.300 di approvazione; la lettura semplice si ferma a 1.000, quella filtrata legge 1.300 in 2 pagine, lo storico conta 1.300 eventi in 3 pagine e li raggiunge tutti; con il limite di pagine o senza lettura filtrata lo storico si dichiara incompleto. Suite 275 superati e 64 falliti, gli stessi 64 della base. Prova a schermo locale con 619 eventi (2 pagine) e con una risposta incompleta simulata. Nessuna migrazione: il filtro usa la colonna `payload` esistente; un indice su `payload->>'action'` servirebbe solo per la velocità con archivi molto grandi. Non provato sul database reale (vincolo: nessuna scrittura né collaudo sul database condiviso).

**Problemi residui:**
- una sessione revocata o una membership sospesa sono già respinte all'accesso (401) senza identità: quei tentativi restano nell'audit di autenticazione, non nello storico;
- i rifiuti generici registrati prima di questa modifica (`AUTHORIZATION_DENIAL`, per esempio di un Agente) non indicano la CTE e non entrano nello storico;
- l'area di Prova resta approvabile dal proprietario solo entrando come amministratore dell'Area di Prova (scelta già approvata il 12/12).

## 8. Architettura degli agenti (approvata da Tony il 24/11/2026)

### 8.1 Principi vincolanti
1. **Tre livelli separati.**
   - **AI**: solo la lettura di documenti (bollette, CTE) e, se approvata, una seconda lettura indipendente nel controllo qualità.
   - **Calcolo deterministico**: tutte le cifre (motore, dati ufficiali, ammissibilità).
   - **Autorizzazioni umane**: approvazione della bolletta, approvazione della CTE, forzature, emissione della proposta.

   L'AI non approva, non calcola importi e non decide autorizzazioni.
2. **Coordinatore senza AI.** È una macchina a stati deterministica sul server: decide quale agente attivare in base allo stato della pratica, non in base a un ragionamento libero.
3. **Tre stati per ogni dato**, ciascuno con la sua origine:
   - `CERTO`: stampato e confermato da una persona, oppure ufficiale con fonte e SHA;
   - `INCERTO`: letto dall'AI con un controllo fallito, ricavato o stimato;
   - `ASSENTE`: non stampato o non disponibile.

   Nessun passaggio automatico da `INCERTO` a `CERTO`: serve un'azione dell'utente registrata nell'audit (conferma o correzione) oppure un documento ufficiale.
4. **Risultati strutturati e verificabili.** Ogni agente restituisce un oggetto versionato, salvato nella pratica, con gli input usati (versioni e hash) e l'elenco dei controlli eseguiti con il loro esito.
5. **Multi-azienda.** Ogni pratica, risultato e audit ha `tenant_id`. Un agente non legge dati di un altro tenant. I dati ufficiali sono gli unici condivisi.

### 8.2 Componenti esistenti riutilizzati
| Ruolo | Riutilizzo (già in produzione nel codice) | Da aggiungere |
|---|---|---|
| Coordinatore | `reading/bill-analysis.ts` (job con fasi, interruzione, scarto), operazioni `confirm-fields`/`correct`/`approve` di `foundation/real-bill.ts`, `api/simulation/context`, `api/comparison`, `api/proposal` | Record «pratica» con stati e risultati degli agenti; sequenza spostata dal client (`QuickQuoteFlow`) al server; ripresa dopo la chiusura della pagina |
| Agente 1, Lettura | `reading/bill-reader.ts` + `bill-reader-schema.ts` (AI), `bill-reader-checks.ts` (controlli), `bill-reader-map.ts`, `ingestion/*` (periodo, storico, tipo cliente, vettore, profilo fornitura), `readingSources`/`readingAbsent`/`readingChecks` | Stato per campo (`CERTO`/`INCERTO`/`ASSENTE`) calcolato da questi dati; controlli espliciti su intestatario, POD, potenze e importi |
| Agente 2, Energia e CTE | `cte/anthropic.ts` + `cte/reading-review.ts` (AI lettura CTE), `cte/validation.ts`, `cte/calculation-ready.ts`, `eligibility/*`, `market/*` (PUN GME), `foundation/regulatory-*`, `arera-*`, `terna-*`, `calculation/engine.ts`, `quote/receipt.ts`, `comparison/*` | Uscita unica §8.3 con elenco dei parametri ufficiali usati (fonte, periodo, SHA) e delle componenti non determinabili |
| Agente 3, Controllo qualità | `bill-reader-checks.ts`, `quote/receipt.ts` (`regulatedVerification`, `reconcileSellerFixed`, determinabilità), `QuickQuoteFlow` `incoherentOffers`/`savingDetermined`, `ingestion/monthly-bands.ts` (riconciliazioni), `calculation/technical-quadrature.ts`, `engine-v3/reconcile.ts` | Esecuzione separata sul server, esito salvato, blocco della proposta; spostare in `app/lib` i controlli oggi nel componente |

### 8.3 Contratti di input/output (TypeScript, da implementare in `app/lib/agents/`)
```ts
type Certezza = "CERTO" | "INCERTO" | "ASSENTE";
interface Dato<T> { valore: T | null; certezza: Certezza; origine: "STAMPATO" | "CONFERMATO_UTENTE" | "CORRETTO_UTENTE" | "UFFICIALE" | "STIMATO" | "ASSENTE";
  fonte?: { pagina?: number; testo?: string; documento?: string; sha256?: string }; motivo?: string }
interface Controllo { codice: string; esito: "SUPERATO" | "FALLITO" | "NON_ESEGUIBILE"; messaggio: string; campi: string[] }

// Coordinatore: la pratica
interface Pratica { id: string; tenantId: string; utenteId: string; stato: "RICEVUTA" | "LETTURA" | "REVISIONE_UTENTE" | "CALCOLO" | "CONTROLLO" | "PRONTA" | "BLOCCATA" | "ANNULLATA";
  bolletta: { id: string; versione: string }; risultati: { lettura?: string; calcolo?: string; controllo?: string }; // id dei risultati versionati
  passi: { agente: 1 | 2 | 3 | "UTENTE"; inizio: string; fine?: string; esito?: "OK" | "ERRORE"; errore?: string }[] }

// Agente 1: lettura bolletta
interface InputLettura { tenantId: string; bollettaId: string; pdfSha256: string }
interface EsitoLettura { versione: string; lettore: string; modello: string; riletta: boolean;
  intestatario: Dato<string>; codiceFiscalePiva: Dato<string>; pod: Dato<string>; indirizzoFornitura: Dato<string>;
  categoria: Dato<"DOMESTICO_RESIDENTE" | "DOMESTICO_NON_RESIDENTE" | "ALTRI_USI">; tensione: Dato<"BT" | "MT" | "AT">;
  potenzaImpegnata: Dato<number>; potenzaDisponibile: Dato<number>; periodo: Dato<{ inizio: string; fine: string }>;
  consumi: { F1: Dato<number>; F2: Dato<number>; F3: Dato<number>; totale: Dato<number>; annuo: Dato<number> };
  contratto: { fornitore: Dato<string>; offerta: Dato<string>; codiceOfferta: Dato<string> };
  importi: { totale: Dato<number>; materiaEnergia: Dato<number>; rete: Dato<number>; oneri: Dato<number>; imposte: Dato<number>; iva: Dato<number>; altrePartite: Dato<number> };
  voci: { descrizione: string; quantita: Dato<number>; prezzo: Dato<number>; importo: Dato<number>; classe: string }[];
  controlli: Controllo[] }

// Agente 2: energia e CTE (solo dati con certezza CERTO entrano nel calcolo)
interface InputCalcolo { tenantId: string; lettura: { id: string; versioneApprovata: string }; cte: { archiveId: string; versione: string }[] }
interface EsitoCalcolo { versioneMotore: string; offerte: { cte: { archiveId: string; versione: string };
  ammissibilita: { esito: "AMMESSA" | "AMMESSA_PER_FORZATURA" | "ESCLUSA"; motivi: string[] };
  componenti: { codice: string; importo: number | null; determinabile: boolean; motivo?: string; parametri: { nome: string; valore: number; fonte: string; periodo: string; sha256?: string }[] }[];
  totaleOfferta: number | null; totaleBollettaConfronto: number | null; risparmio: number | null; risparmioDeterminato: boolean }[];
  controlli: Controllo[] }

// Agente 3: controllo qualità (non modifica nulla, emette solo un verdetto)
interface InputControllo { tenantId: string; lettura: string; calcolo: string }
interface EsitoControllo { verdetto: "SUPERATO" | "SUPERATO_CON_AVVISI" | "NON_SUPERATO"; controlli: Controllo[];
  riconciliazioni: { voce: string; stampato: number | null; ricostruito: number | null; differenza: number | null; tolleranza: number }[];
  bloccaProposta: boolean; motivi: string[] }
```

### 8.4 Coordinamento
- **Sequenza.**
  1. RICEVUTA → **Agente 1**.
  2. REVISIONE_UTENTE: l'utente conferma o corregge i dati `INCERTO` e approva la bolletta. È un'azione umana con audit.
  3. **Agente 2.**
  4. **Agente 3.**
  5. PRONTA, oppure BLOCCATA con i motivi.
- **Errori.** Ogni passo registra inizio, fine ed esito. Un errore lascia la pratica nello stato in cui si trovava, con il passo fallito visibile, e si può riprendere. Nessun risultato parziale viene presentato come completo.
- **Rilettura.** Se l'utente corregge la bolletta, si ricalcola da Agente 2. Se cambia la CTE o un parametro ufficiale, i risultati precedenti restano conservati e si crea una nuova versione.
- **Fine.** Il coordinatore dichiara completata la pratica solo se l'Agente 3 ha emesso `SUPERATO` o `SUPERATO_CON_AVVISI`.

### 8.5 Controlli obbligatori
- **Agente 1:**
  - F1+F2+F3 coincide con il totale;
  - le quote «di cui» tornano;
  - la somma dello scontrino coincide con il totale;
  - quantità × prezzo coincide con l'importo;
  - periodo e consumo sono presenti;
  - formato del POD (IT + 14 caratteri);
  - intestatario e codice fiscale/P.IVA presenti;
  - potenze coerenti con la tensione;
  - categoria cliente stampata.
- **Agente 2:**
  - la CTE è approvata e valida nel periodo;
  - ammissibilità deterministica;
  - ogni parametro ufficiale ha fonte, periodo e SHA;
  - nessun valore regolato è copiato dalla bolletta;
  - i valori regolati sono identici per ogni CTE;
  - le perdite e il CDISPD seguono le regole del §4;
  - le componenti non determinabili sono elencate.
- **Agente 3:**
  - la ricostruzione della bolletta coincide con il totale stampato, entro la tolleranza in centesimi;
  - le voci regolate sono confrontate con ARERA;
  - nessun doppio conteggio;
  - coerenza tra offerte (stesso fornitore: spread e PCV più alti non costano meno);
  - il risparmio è dichiarato solo se determinato;
  - nessun dato `INCERTO` usato come `CERTO`;
  - i campioni di regressione restano invariati al centesimo.

## Appendice A. 57 test falliti sulla baseline (prima riga d'errore)
```
anthropic-cte-provider.smoke.mjs — TypeError: Cannot read properties of undefined (reading 'get')
approved-cte-archive.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/phase6/cte-archives/tenant_local-demo/cte-ingestion-c30431e0-11ab-4
asos-arim-runtime-projection-real.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
auth-role-security-runtime.smoke.mjs — Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'node_modules/next/server'
available-power-no-derivation.smoke.mjs — AssertionError [ERR_ASSERTION]: BILL_QA_DOMESTIC_3KW.pdf approved fixture missing
bill-audit-ui.smoke.mjs — AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
bill-billing-address-overflow.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/foundation-documents/tenant_local-demo/93d9b1f0-c748-4c66-
bill-compact-audit-detail.smoke.mjs — AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
bill-cost-transparency-real.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
bill-final-ui.smoke.mjs — AssertionError [ERR_ASSERTION]: The input did not match the regular expression /bill-audit-regulated-table-wrap.*overflow-x:hi
bill-header-alignment.smoke.mjs — AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
bill-pdf-layout-billing-address.smoke.mjs — AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
bill-post-ocr-diagnostics.smoke.mjs — AssertionError [ERR_ASSERTION]: The input did not match the regular expression /document: await attachOfficialPun\
bill-receipt-complete.smoke.mjs — AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
bill-regulated-resolution.smoke.mjs — AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
bill-retention.smoke.mjs —   return new Error("METADATA_INVALID");
bill-role-governance-api.smoke.mjs — AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
bill-role-governance.smoke.mjs — AssertionError [ERR_ASSERTION]: real business bill exists
bill-summary-commercial-context.smoke.mjs —       Error.captureStackTrace(err);
bill-summary-golden-ui-contract.smoke.mjs —       Error.captureStackTrace(err);
bill-summary-regression-recovery.smoke.mjs —       Error.captureStackTrace(err);
bta6-arim-official.smoke.mjs — AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
bta6-official-sources.smoke.mjs — Error: ENOENT: no such file or directory, open '.tmp-regulatory-sources/ee-calc-3c2/575-2025-R-eel-TABELLE_TIT.xlsx'
bta6-scope-readiness.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/foundation-regulatory-data/records.json'
cte-approved-exact-review-parity.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/phase6/cte-archives/tenant_local-demo/cte-ingestion-c30
cte-authoritative-contract.smoke.mjs — Error: ENOENT: no such file or directory, scandir 'var/phase6/cte-archives'
cte-eligibility.smoke.mjs — Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'tests/fixtures/cte-product-qa.ts'
cte-http-json-boundary.smoke.mjs — AssertionError [ERR_ASSERTION]: Missing expected rejection.
cte-received-delete-snapshot.smoke.mjs — Error: ENOENT: no such file or directory, scandir 'var/phase6/cte-archives/tenant_local-demo'
cte-review-normalization.smoke.mjs — AssertionError [ERR_ASSERTION]: latest local EE CTE review or approved record is required for regression
domestic-cdispd-source.smoke.mjs — AssertionError [ERR_ASSERTION]: official workbook must be available in the system temp directory
ee-audit-gap-closure.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/foundation-documents/metadata.json'
ee-domestic-resident-matrix.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/foundation-documents/metadata.json'
ee-july-official-values.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/foundation-regulatory-data/records.json'
eligibility-override-security.smoke.mjs — Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'tests/fixtures/cte-product-qa.ts'
gme-historical-archive.smoke.mjs — Error: ENOENT: no such file or directory, open '/tmp/simulatore-gme-audit-20260911-075709/Anno2026.zip'
official-regulatory-2026-reconciliation.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
official-runtime-data-2026-acquisition.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
production-adapters.smoke.mjs — Error: ENOENT: no such file or directory, open '.env.example'
production-persistence-schema.smoke.mjs — Error: ENOENT: no such file or directory, open 'supabase/migrations/20260915090000_harden_runtime_acl.sql'
real-bill-arera-analysis-recovery.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-bill-current-cte-override-ui.smoke.mjs — AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
real-bill-economic-reconciliation.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-bill-manual-approval.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-cte-calculation-gaps-closure.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/cte-diagnostics/tenant_qa-company/cte-ingestion-a6ab55
real-cte-economic-contract-audit.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/cte-diagnostics/tenant_qa-company/cte-ingestion-a6ab55f
real-cte-eligibility.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-cte-provider-recovery.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-cte-runtime-data-closure.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/market-archive/metadata.json'
real-cte-schema-contract-reset-retry.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-cte-schema-contract-reset.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/cte-diagnostics/tenant_qa-company/cte-ingestion-a6ab55fe-
real-cte-text-protocol.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-cte-threshold-evidence.smoke.mjs — Error: ENOENT: no such file or directory, open 'var/cte-diagnostics/tenant_qa-company/cte-ingestion-a6ab55fe-713
real-regulatory-runtime-approval.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
real-regulatory-runtime-resolvers.smoke.mjs —   throw new Error(`RUNTIME_ENV_NOT_CONFIGURED:${reason}`);
regulatory-ee-economic.smoke.mjs — AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
simulation-bill-driven-backend.smoke.mjs — Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'tests/fixtures/cte-product-qa.ts'
```
