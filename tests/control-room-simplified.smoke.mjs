import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { currentMenuPath, groupOfficialIssues, issueCounts, pendingUpdates } from "../app/lib/ui/control-room.ts";

// Tony (14/12/2026, «Control Room semplificata»): presentation only. One real problem is shown once (months and companies
// merged), with source, period, problem and action; a value that reached the end of its period is not called wrong; the
// original messages stay in the details; nothing is recalculated or written. Synthetic records only.

const anomaly = (id, severity, period, message, origin = "Dati usati dal simulatore", source = "GME") => ({ id, severity, severityLabel: severity, source, period, origin, message, at: null });
const used = (tenantId, label) => ({ tenantId, label, status: "IN_USE" });
const overview = {
  gme: [{ month: "2026-11", used: [used("tenant_piattaforma", "Archivio produttore"), used("tenant_energia-priva", "Energia Priva")] }],
  anomalies: [
    anomaly("missing-2026-11-tenant_piattaforma", "BLOCKING", "novembre 2026", "Archivio produttore: nessun PUN approvato per novembre 2026."),
    anomaly("missing-2026-11-tenant_energia-priva", "BLOCKING", "novembre 2026", "Energia Priva: nessun PUN approvato per novembre 2026."),
    anomaly("derived-monthly-2026-06-tenant_energia-priva", "WARNING", "giugno 2026", "Energia Priva: il PUN mensile in uso è ricavato dalle fasce."),
    anomaly("derived-monthly-2026-07-tenant_energia-priva", "WARNING", "luglio 2026", "Energia Priva: il PUN mensile in uso è ricavato dalle fasce."),
    anomaly("derived-monthly-2026-07-tenant_piattaforma", "WARNING", "luglio 2026", "Archivio produttore: il PUN mensile in uso è ricavato dalle fasce."),
    anomaly("divergent-2026-09-tenant_energia-priva-monthly", "WARNING", "settembre 2026", "Energia Priva, PUN mensile: GME 1 €/MWh, motore 2 €/MWh.", "Confronto servizio / motore"),
    anomaly("never-ARERA", "WARNING", null, "ARERA: il servizio non ha ancora registrato nessuna esecuzione.", "Stato del servizio", "ARERA"),
    anomaly("alert-abc", "WARNING", "2026", "Tabella 5: manca", "Alert della Control Room", "ARERA"),
  ],
};
const issue = (component, kind, severity, periods, copies, detail, action = "Rilancia l'aggiornamento da Stato sistema → Aggiorna dati ufficiali → fonte ARERA.") => ({ id: `${component}:${kind}:${periods}:${copies}`, kind, kindLabel: kind, severity, severityLabel: severity, archive: component.split(":")[0], component, componentName: component === "ARERA:ASOS" ? "Oneri generali ASOS" : "PUN Index mensile unico e F1/F2/F3", source: "x", officialLink: "https://www.arera.it", periods, periodLabel: periods.join(", "), copies, detail, action });
const coverage = {
  archives: [{ source: "ARERA", components: [{ key: "ARERA:ASOS", lastAvailable: "2026-10", issues: [] }] }, { source: "GME", components: [{ key: "GME:PUN", lastAvailable: "2026-10", issues: [] }] }],
  alerts: [
    issue("ARERA:ASOS", "STALE", "CRITICAL", ["2026-11", "2026-12"], ["Archivio produttore"], "i dati si fermano a ottobre 2026"),
    issue("ARERA:ASOS", "STALE", "CRITICAL", ["2026-11", "2026-12"], ["Energia Priva"], "i dati si fermano a ottobre 2026"),
    issue("GME:PUN", "MISSING", "CRITICAL", ["2026-11"], ["Archivio produttore", "Energia Priva"], "nessun valore utilizzabile per questi periodi"),
  ],
};

{
  const groups = groupOfficialIssues(overview, coverage);
  const byKey = new Map(groups.map((group) => [group.key, group]));
  // Coverage: the two copies of the same stale component become one card with both archives and both months.
  const asos = byKey.get("coverage|ARERA:ASOS|STALE");
  assert.deepEqual(asos.companies, ["Archivio produttore", "Energia Priva"]);
  assert.deepEqual(asos.periods, ["novembre 2026", "dicembre 2026"]);
  assert.match(asos.problem, /ottobre 2026: quel valore resta valido per il suo periodo/);
  assert.doesNotMatch(`${asos.title} ${asos.problem}`, /errat|errore/i, "a value at the end of its period is never called wrong");
  assert.equal(asos.level, "URGENT");
  assert.match(asos.action, /Control Room → Dati ufficiali → Aggiorna i dati ufficiali/, "old menu path shown with the new menu");
  assert.equal(asos.details.length, 2, "the original messages stay available");
  // Service: the PUN missing for a month is already the coverage card, not repeated per company.
  assert.ok(!groups.some((group) => group.key === "service|pun-missing"));
  // A month the coverage does not report (different window) stays visible.
  const later = groupOfficialIssues({ ...overview, anomalies: [...overview.anomalies, anomaly("missing-2026-12-tenant_energia-priva", "BLOCKING", "dicembre 2026", "Energia Priva: nessun PUN approvato per dicembre 2026.")] }, coverage);
  assert.deepEqual(later.find((group) => group.key === "service|pun-missing").periods, ["dicembre 2026"]);
  // Derived monthly PUN: three anomalies (two months, two archives) → one card.
  const derived = byKey.get("service|pun-derived-monthly");
  assert.deepEqual(derived.periods, ["giugno 2026", "luglio 2026"]);
  assert.deepEqual(derived.companies, ["Energia Priva", "Archivio produttore"]);
  assert.equal(derived.details.length, 3);
  assert.match(derived.action, /da autorizzare/);
  assert.ok(byKey.get("service|divergent"));
  assert.equal(byKey.get("service|run|ARERA").title, "Lettura automatica ARERA: mai eseguita");
  // Control Room alerts are the «Aggiornamenti da completare», never a second card here.
  assert.ok(!groups.some((group) => group.details.some((detail) => /Tabella 5/.test(detail))));
  assert.equal(groups[0].level, "URGENT", "the most urgent first");
  const counts = issueCounts(groups);
  assert.equal(counts.URGENT, 2); assert.equal(counts.CHECK, 3);
  console.log("GROUPING=PASS");
}

{
  // Same cause for several items of one archive: one card naming the items.
  const same = (component, name) => ({ ...issue(component, "MISSING", "CRITICAL", ["2026-11"], ["Archivio produttore"], "nessun valore utilizzabile nel periodo atteso"), componentName: name });
  const groups = groupOfficialIssues(null, { archives: [], alerts: [same("ARERA:UC3", "Componente UC3"), same("ARERA:UC6", "Componente UC6"), same("ARERA:ARIM", "Oneri generali ARIM")] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, "ARERA: dato mancante per 3 voci");
  assert.match(groups[0].problem, /Componente UC3, Componente UC6, Oneri generali ARIM/);
  assert.equal(groups[0].details.length, 3);
  console.log("SAME_CAUSE=PASS");
}

{
  // Without coverage the missing PUN stays visible, grouped once.
  const groups = groupOfficialIssues(overview, null);
  const missing = groups.find((group) => group.key === "service|pun-missing");
  assert.deepEqual(missing.companies, ["Archivio produttore", "Energia Priva"]);
  assert.deepEqual(groupOfficialIssues(null, null), []);
  console.log("NO_COVERAGE=PASS");
}

{
  assert.equal(currentMenuPath("Menu Stato sistema → Control Room Produttore → Archivi ufficiali"), "Control Room → Dati ufficiali → Aggiornamenti da completare");
  assert.equal(currentMenuPath("Menu Stato sistema → Azione richiesta: tabelle ARERA → Carica tabella"), "Control Room → Dati ufficiali → Tabelle ARERA da caricare");
  const doc = (documentId, version, status = "VALIDATED") => ({ documentId, code: "ARERA_TIT_TABLE5_REACTIVE", period: "2026", version, status, checks: [{ ok: true }], provenance: { level: "MATCHES_OFFICIAL_DOWNLOAD" } });
  const archives = [{ source: "ARERA", label: "ARERA", alerts: [{ alertId: "a1", code: "ARERA_TIT_TABLE5_REACTIVE", period: "2026", status: "OPEN" }, { alertId: "a2", code: "ARERA_TIME_TABLES", period: "2026", status: "OPEN" }, { alertId: "a3", code: "ARERA_TIME_TABLES", period: "2025", status: "RESOLVED" }], history: [{ kind: "PUBLICATION", documentId: "d1" }] }];
  const result = pendingUpdates(archives, [doc("d1", 1), doc("d2", 2), doc("d3", 3, "REJECTED")]);
  assert.equal(result.publishable.size, 1); assert.equal(result.publishable.get("ARERA_TIT_TABLE5_REACTIVE|2026").documentId, "d2");
  assert.deepEqual(result.openAlerts.map((item) => item.alert.alertId), ["a2"], "an alert with a publishable document is one action, a resolved one none");
  console.log("PENDING=PASS");
}

{
  const shell = await readFile("app/components/OperationalShell.tsx", "utf8");
  const room = await readFile("app/components/ControlRoom.tsx", "utf8");
  const access = await readFile("app/components/AccessPanel.tsx", "utf8");
  const cleanup = await readFile("app/components/ArchiveCleanupPanel.tsx", "utf8");
  // Tony (23/12/2026 12:49Z): «Storico approvazioni CTE» added to the Control Room (read only).
  assert.match(shell, /const PLATFORM_SECTIONS: readonly string\[\] = \["dashboard", "access", "approvals", "official", "testarea", "system"\];/);
  // Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): the fifth entry «Area di Prova» (declared change of the expected menu).
  assert.match(shell, /dashboard: "Riepilogo", access: "Aziende", approvals: "Storico approvazioni CTE", official: "Dati ufficiali", testarea: "Area di Prova", system: "Manutenzione"/);
  assert.match(shell, /item\.id !== "official"/, "«Dati ufficiali» of the owner never in a company's «Altre funzioni»");
  assert.match(shell, /section === "official" && platformTenant \? <OwnerOfficialData \/>/);
  assert.doesNotMatch(room, /Phase 6|readiness contract|Principal/, "no server internals on the main screens");
  assert.match(room, /<summary>Dettagli tecnici<\/summary>/, "technical data still available, collapsed");
  // Destructive or not yet authorised: still disabled.
  assert.match(access, /type="button" disabled>Sospendi azienda<\/button>/);
  assert.match(access, /type="button" disabled>Riattiva azienda<\/button>/);
  assert.match(cleanup, /Non attiva in questo ambiente/);
  assert.match(access, /const OWNER_AUTHORITY: Authority = \{ scope: "COMPANY", levels: \["AMMINISTRATORE", "DIRETTORE", "AGENTE", "SUB_AGENTE"\] \};/, "Area Manager not offered in the Control Room");
  const data = await readFile("app/components/OfficialDataPanel.tsx", "utf8");
  assert.match(data, /readOnly=\{overview\?\.service\.mode === "DRY_RUN"\}/, "«Leggi ora» only while the service is in test mode");
  assert.match(data, /Leggi e pubblica ora/, "otherwise the label says the service may publish");
  // Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): now that it works, the entry is in the menu and opens only the owner's panel.
  assert.match(shell.match(/const PLATFORM_LABELS[^;]*;/)[0], /testarea: "Area di Prova"/, "Area di Prova in the Control Room menu");
  assert.match(shell, /section === "testarea" && platformTenant \? <TestAreaPanel \/>/, "the panel only on the platform tenant");
  console.log("CONTROL_ROOM_UI=PASS");
}
