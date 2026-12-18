// Tony (13/12/2026, bonifica archivi): dry run of the cleanup on a read-only extract of the archive. It reads two JSON files
// (extract and manifest) and writes the plan as JSON. It opens no database connection and writes nothing else.
// Usage: node --experimental-strip-types --experimental-loader ./tests/node-ts-extension-loader.mjs \
//   scripts/archive-cleanup-dry-run.mjs <estratto.json> <manifest.json> <piano.json> [now]
import { readFile, writeFile } from "node:fs/promises";
import { planArchiveCleanup } from "../app/lib/archive-cleanup/plan.ts";

const [snapshotPath, manifestPath, outPath, now = new Date().toISOString()] = process.argv.slice(2);
if (!snapshotPath || !manifestPath || !outPath) { console.error("uso: archive-cleanup-dry-run <estratto> <manifest> <piano> [now]"); process.exit(2); }
const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const k = (ref) => `${ref.collection}|${ref.tenantId}|${ref.recordId}`;
const source = {
  async get(ref) { const row = snapshot.records[k(ref)]; return row ? structuredClone(row) : null; },
  async referencesTo(ref) { return structuredClone(snapshot.references[k(ref)] ?? []); },
  async effectiveApprovals(tenantId) { return new Map(Object.entries(snapshot.effectiveApprovals[tenantId] ?? {})); },
  async regulatoryValues(tenantId) { return Object.entries(snapshot.records).filter(([key]) => key.startsWith(`regulatory-values|${tenantId}|`)).map(([, row]) => row.payload); },
};
const plan = await planArchiveCleanup(source, manifest, now);
await writeFile(outPath, `${JSON.stringify(plan, null, 1)}\n`);
console.log(JSON.stringify({ planSha256: plan.planSha256, manifestSha256: plan.manifestSha256, summary: plan.summary }, null, 1));
