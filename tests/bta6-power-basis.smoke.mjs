import assert from "node:assert/strict";
import { buildBillSupplyProfile } from "../app/lib/ingestion/bill-supply-profile.ts";
import { buildTrustedElectricitySupplyContext } from "../app/lib/calculation/trusted-ee-supply-context.ts";
import { bta6PowerBasis } from "../app/lib/ingestion/bta6-power-basis.ts";
import { parseSimulationRequest } from "../app/lib/calculation/input.ts";

const fact = (code, value, status = "FOUND") => ({ code, value, status });
const profile = ({ basis = "Potenza contrattualmente impegnata", maximum = "24 kW" } = {}) => buildBillSupplyProfile([
  fact("SUPPLY_USE_CATEGORY_RAW", "Altri usi"), fact("DOMESTIC_RESIDENCE_STATUS_RAW", "Non applicabile"), fact("VOLTAGE_CLASS_RAW", "BT"),
  fact("POWER_COMMITTED", "20 kW"), fact("POWER_AVAILABLE", "30 kW"), ...(maximum === null ? [] : [fact("POWER_MAXIMUM_DRAWN", maximum)]), ...(basis === null ? [] : [fact("POWER_BILLING_BASIS_RAW", basis)]),
]);
// Tony (27/11/2026, 17:36, attività 06), superseding 1/11 and 27/10 on this point: the power of each month is decided by
// ingestion/bta6-power-basis.ts from the bill's evidence kept in the context. A printed maximum is that month's power only on a
// one-month bill; a stated committed basis up to 30 kW is a documented limiter; nothing else is presumed.
const month = ["2026-08"];
const basisOf = (context, months = month) => bta6PowerBasis(context.bta6PowerEvidence, months);
const contractual = buildTrustedElectricitySupplyContext(profile());
assert.equal(contractual.regulatoryCustomerScope, "NON_DOMESTIC_BT_BTA6");
assert.deepEqual(basisOf(contractual).months, [{ month: "2026-08", kw: 24, origin: "PRINTED_MAXIMUM" }]);
// Without a printed maximum, the stated committed basis (limiter documented, 20 kW <= 30) is the basis.
assert.deepEqual(basisOf(buildTrustedElectricitySupplyContext(profile({ maximum: null }))).months, [{ month: "2026-08", kw: 20, origin: "DOCUMENTED_LIMITER" }]);
assert.deepEqual(basisOf(buildTrustedElectricitySupplyContext(profile({ basis: "Massimo valore della potenza prelevata nel mese" }))).months, [{ month: "2026-08", kw: 24, origin: "PRINTED_MAXIMUM" }]);
// No basis stated, no maximum: not determinable (before: committed power, a limiter presumed).
assert.deepEqual(basisOf(buildTrustedElectricitySupplyContext(profile({ basis: null, maximum: null }))).undetermined, [{ month: "2026-08", reason: "MONTH_NOT_DOCUMENTED" }]);
// Two months with one printed maximum: one peak never stands for two months.
assert.deepEqual(basisOf(contractual, ["2026-08", "2026-09"]).undetermined.map((item) => item.reason), ["MONTH_NOT_DOCUMENTED", "MONTH_NOT_DOCUMENTED"]);
const large = (maximum) => buildBillSupplyProfile([
  fact("SUPPLY_USE_CATEGORY_RAW", "Altri usi"), fact("DOMESTIC_RESIDENCE_STATUS_RAW", "Non applicabile"), fact("VOLTAGE_CLASS_RAW", "BT"),
  fact("POWER_COMMITTED", "85 kW"), fact("POWER_AVAILABLE", "85 kW"), ...(maximum === null ? [] : [fact("POWER_MAXIMUM_DRAWN", maximum)]), fact("POWER_BILLING_BASIS_RAW", "Potenza contrattualmente impegnata"),
]);
const repower = buildTrustedElectricitySupplyContext(large("151,80 kW"));
assert.deepEqual(basisOf(repower).months, [{ month: "2026-08", kw: 151.8, origin: "PRINTED_MAXIMUM" }]);
// Above 30 kW no limiter exists: a stated committed basis does not make the committed power the basis.
assert.equal(basisOf(buildTrustedElectricitySupplyContext(large(null))).undetermined.length, 1);
const baseRequest = { schemaVersion: 1, tenantId: "tenant_bta6-power", vector: "EE", calculationDate: "2026-09-04", supplyPeriod: { periodStart: "2026-08-01", periodEnd: "2026-09-01" }, customerCategory: "NON_RESIDENTIAL", currency: "EUR", taxTreatment: "EXCLUDED", voltageLevel: "LV", consumption: { basis: "PERIOD", unit: "KWH", f1: 100, f2: 0, f3: 0 } };
for (const [key, value] of [["powerMaximumDrawn", 24], ["powerBillingBasis", "MONTHLY_MAX_DRAWN"], ["regulatoryPowerBasisKw", 24], ["regulatoryPowerBasisKind", "MONTHLY_MAX_DRAWN"]]) assert.throws(() => parseSimulationRequest({ ...baseRequest, [key]: value }, baseRequest.tenantId), /TRUSTED_OUTCOME_FORBIDDEN/);
console.log("BTA6_POWER_CONTRACT_TEST_CONTRACTUAL=PASS");
console.log("BTA6_POWER_CONTRACT_TEST_MAX_DRAWN=PASS");
console.log("BTA6_POWER_UNKNOWN_FAIL_CLOSED=PASS");
console.log("BTA6_POWER_MISSING_MAX_FAIL_CLOSED=PASS");
console.log("BTA6_POWER_BASIS_CLIENT_FORBIDDEN=PASS");
console.log("BTA6_MAX_POWER_CLIENT_FORBIDDEN=PASS");
console.log("BTA6_MULTI_MONTH_MAX_DRAWN_FAIL_CLOSED=PASS (economic branch) ");

// Tony (27/11/2026, attività 06): the regulated engine prices the power quota month by month and never stops on several
// months; a month not documented leaves the power quota NON DETERMINABILE. The scontrino shows one kW only when all months agree.
{
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../app/lib/calculation/regulated-ee.ts", import.meta.url), "utf8");
  assert.doesNotMatch(engine, /BTA6_MONTHLY_MAX_POWER_PROFILE_REQUIRED/);
  assert.match(engine, /bta6PowerQuotaMissing: powerMissing/);
  const flow = readFileSync(new URL("../app/components/QuickQuoteFlow.tsx", import.meta.url), "utf8");
  assert.match(flow, /if \(context\.supply\.powerQuotaKw !== undefined\) return context\.supply\.powerQuotaKw;/);
  assert.match(flow, /above && maximumDrawnPowerKw \? maximumDrawnPowerKw : contractedPowerKw/);
  assert.match(flow, /powerKw: powerQuotaKw\(context\)/);
  console.log("BTA6_SCONTRINO_KW=PASS");
}
