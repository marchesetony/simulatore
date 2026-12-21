import { TERNA_CAPACITY_DATASOURCE, TERNA_DISPATCHING_DATASOURCE } from "../../../app/lib/foundation/terna-electricity-regulatory.ts";

/** Synthetic dati.terna.it for the Terna jobs of the Area di Prova (Tony 21/12/2026). The 2026 figures are placeholders. */
export const pdf = (lines) => new TextEncoder().encode(`%PDF-1.4\n1 0 obj << /Length 10 >>\nstream\n${lines.map((line) => `(${line}) Tj`).join("\n")}\nendstream\nendobj\n%%EOF`);
export const capacityPdf = (value) => pdf(["Corrispettivo unitario ore diverse dalle ore di picco del sistema elettrico", `${value} €/MWh`]);
export const tidePdf = (total) => pdf(["Corrispettivo uplift 0,1234567 c€/kWh", `Totale corrispettivo dispacciamento ${total} c€/kWh`]);

export function ternaSite(overrides = {}) {
  const docs = {
    "/docs/cm-2q2026.pdf": capacityPdf("3,619"), "/docs/cm-3q2026.pdf": capacityPdf("3,197"), "/docs/cm-4q2026.pdf": capacityPdf("3,423"), "/docs/cm-iqtr27.pdf": capacityPdf("2,462"),
    "/docs/tide-2q2026.pdf": tidePdf("1,0500000"), "/docs/tide-3q2026.pdf": tidePdf("1,0501000"), "/docs/tide-4q2026.pdf": tidePdf("0,9888000"), "/docs/avviso_udd_pubblicazione_1q2027.pdf": tidePdf("0,5301000"),
    ...overrides.docs,
  };
  const listing = {
    [`${TERNA_CAPACITY_DATASOURCE}|2026`]: [["2Q2026", "/docs/cm-2q2026.pdf", "15/03/2026"], ["3Q2026", "/docs/cm-3q2026.pdf", "15/06/2026"], ["4Q2026", "/docs/cm-4q2026.pdf", "16/09/2026"]],
    [`${TERNA_CAPACITY_DATASOURCE}|2027`]: overrides.no2027 ? [] : [["1° trimestre 2027", "/docs/cm-iqtr27.pdf", "15/12/2026"]],
    [`${TERNA_DISPATCHING_DATASOURCE}|2026`]: [["2Q2026", "/docs/tide-2q2026.pdf", "15/03/2026"], ["3Q2026", "/docs/tide-3q2026.pdf", "15/06/2026"], ["4Q2026", "/docs/tide-4q2026.pdf", "16/09/2026"]],
    [`${TERNA_DISPATCHING_DATASOURCE}|2027`]: overrides.no2027 ? [] : [["1Q2027", "/docs/avviso_udd_pubblicazione_1q2027.pdf", "15/12/2026"]],
  };
  return async (input) => {
    const url = new URL(String(input));
    if (url.origin !== "https://dati.terna.it") return new Response("", { status: 404 });
    let body;
    if (url.pathname === "/corrispettivi") body = `<html><script src="/bundle.js"></script><div data-ds="${TERNA_DISPATCHING_DATASOURCE}"></div><div data-ds="${TERNA_CAPACITY_DATASOURCE}"></div></html>`;
    else if (url.pathname === "/bundle.js") body = `fetch("/api/sitecore/dati/corrispettivi/get")`;
    else if (url.pathname === "/api/sitecore/dati/corrispettivi/get") {
      const kind = url.searchParams.get("datasource") === TERNA_CAPACITY_DATASOURCE ? "Corrispettivo mercato capacità" : "Corrispettivi dispacciamento TIDE";
      body = JSON.stringify({ Results: (listing[`${url.searchParams.get("datasource")}|${url.searchParams.get("year")}`] ?? []).map(([quarter, Url, PublicationDate]) => ({ Title: `${kind} ${quarter}`, Url, PublicationDate })) });
    } else body = docs[url.pathname];
    if (body === undefined) return new Response("", { status: 404 });
    return new Response(typeof body === "string" ? new TextEncoder().encode(body) : body, { status: 200, headers: { "content-type": url.pathname.endsWith(".pdf") ? "application/pdf" : "text/html" } });
  };
}

