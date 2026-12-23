import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Tony (1/11): "questi dati non facciamoli vedere a tutti se vuole solo amministratore. creano confusione, partiamo dalla regola
// semplificare per evitare domande e confusione". The bill items left out of the comparison show only to the company
// administrator, and the customer's proposal never lists them.
const flow = readFileSync(new URL("../app/components/QuickQuoteFlow.tsx", import.meta.url), "utf8");
const shell = readFileSync(new URL("../app/components/OperationalShell.tsx", import.meta.url), "utf8");
assert.match(flow, /\{showExcluded && receipt\.excluded\?\.length \? <div className="quote-excluded">/);
// Tony (19/12/2026) supersedes «semplificare» (1/11) for the PDF: the customer sees the excluded items with their reason.
assert.match(flow, /excluded: \(receipt\.excluded \?\? \[\]\)\.slice\(0, 20\)\.map\(\(item\) => \(\{ \.\.\.item, reason:/);
// Tony (3/12/2026, "MODULO CLIENTI"): the flow also receives the bill to reopen from «Clienti».
assert.match(shell, /<QuickQuoteFlow readonly=\{operateReadonly\} showExcluded=\{companyAdmin\} openRequest=\{billToOpen\} internalAnomalies=\{context\?\.internalAnomalies === true\} \/>/);
assert.match(shell, /const companyAdmin = context\?\.role === "ADMIN";/);
console.log("excluded admin only ok");
