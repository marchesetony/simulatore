/**
 * Tony (12/12/2026 and 14/12/2026, «AREA DI PROVA PERMANENTE»): the platform owner tests the same Simulatore EE the client
 * companies use (bills, CTE, simulations, comparison, proposals) in a dedicated company of kind PROVA, isolated from every
 * commercial company by the same server-side tenant checks. It is permanent: it stays after the commercial release.
 *
 * The tenant id is fixed in the code and reserved (no company can be created with it), so whether a request belongs to the
 * Area di Prova never depends on data a user could write. Pure constants: also imported by the browser.
 */
export const TEST_AREA_TENANT_ID = "tenant_area-prova";
export const TEST_AREA_COMPANY_NAME = "Area di Prova";
export const TEST_AREA_LABEL = "AREA DI PROVA";
/** Printed on every PDF generated in the Area di Prova (commercial PDFs never carry it). */
export const TEST_AREA_PDF_NOTICE = "AREA DI PROVA · documento di collaudo, non valido come offerta commerciale";
/** Name printed in the header of the screens and of the PDFs of the Area di Prova when its profile is created. */
export const TEST_AREA_PROFILE_NAME = "AREA DI PROVA · NEX Simulatore EE - Gas";

export type CompanyKind = "COMMERCIALE" | "PROVA";

export function isTestAreaTenant(tenantId: string | null | undefined): boolean { return tenantId === TEST_AREA_TENANT_ID; }

/** Targets of the context switch: fixed values, never a tenant chosen by the browser. */
export type ContextTarget = "AREA_DI_PROVA" | "CONTROL_ROOM";
export function contextTarget(value: unknown): ContextTarget | null { return value === "AREA_DI_PROVA" || value === "CONTROL_ROOM" ? value : null; }
