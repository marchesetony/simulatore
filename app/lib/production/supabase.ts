import type { CteValidationRecord } from "../cte/regulatory-check";
import type { CteForcingRecord } from "../eligibility/forcing";
import type { BillLinkRecord, CustomerRecord, SupplyRecord } from "../customers/model";
import type { BillAnalysisRecord } from "../reading/bill-analysis";
import type { CteAssignmentRepository, OrgChainRepository } from "../hierarchy/service";
import type { CteAssignment, OrgNode } from "../hierarchy/types";
import type { AccessAccount, AccessDirectory, Company } from "../access/types";
import type { CompanySubscriptionRecord, SeatLedger, SubscriptionHistoryEntry } from "../access/company-contract";
import type { PaymentChainHead, PaymentLedgerEntry } from "../access/company-payments";
import type { CompanyProfile } from "../company/profile";
import type { CommercialDiscountPolicy } from "../company/discount";
import type { ProposalPresentation } from "../proposal/presentation";
import type { ProposalSnapshotRecord } from "../proposal/reconstruction";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { SupabaseAccessDirectory } from "./supabase-directory.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PLATFORM_TENANT_ID } from "../access/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { COMPANY_STATUS_COLLECTION, COMPANY_STATUS_HISTORY_COLLECTION, readCompanyAccess, type CompanyAccessDecision } from "../access/company-status.ts";
import type { CompanyStatusHistoryEntry, CompanyStatusRecord } from "../access/company-status";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { authFail } from "../auth/errors.ts";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ServerSessionAdapter } from "../auth/adapter.ts";
import type { AuthenticatedPrincipal, AuthRole } from "../auth/types.ts";
import type { ProductionStorageAdapter } from "../persistence/adapter.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { ARCHIVE_CLEANUP_COLLECTIONS, type ArchiveCleanupCollectionName } from "../archive-cleanup/collections.ts";
import type { DeleteRecordInput, PutRecordInput, TenantRecord, TenantRecordRepository, UnscopedAppendRepository, UnscopedRecord } from "../persistence/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { PERSISTENCE_SCHEMA_VERSION } from "../persistence/types.ts";
import type { BillDocument, BillRepository, BillVersion, DocumentStoragePort } from "../foundation/real-bill.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { validateStoredDocument } from "../foundation/real-bill.ts";
import type { CteArchiveListResult, CteArchiveRecord, CteArchiveRepository } from "../cte/archive/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { CTE_ARCHIVE_APPROVAL_CAPABILITY } from "../cte/archive/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { CteArchiveRecordUnreadableError, logExcludedCteArchives, readStoredCteArchives, storedCteErrorCode, validateStoredCteArchive } from "../cte/archive/validation.ts";
import type { MarketArchiveRecord, MarketArchiveRepository } from "../market/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { validateStoredMarketArchive } from "../market/validation.ts";
import type { RegulatoryValueRecord } from "../foundation/regulatory-types.ts";
import type { RegulatoryApprovalDomainState } from "../regulatory-approval-domain.ts";
import type { AuditEvent, BillIngestionMetadata, CalculationResultRecord, CommercialProposalRecord, ComparisonResultRecord, DeletableTenantRecordRepository, ExportMetadataRecord, FoundationInvitationRecord, FoundationMembershipRecord, NormalizedBillSnapshot, JobIncidentRecord, JobRunRecord, EligibilityOverrideRepository, BillFeaturePermissionRecord } from "../persistence/types.ts";
import type { EligibilityOverride } from "../eligibility/override.ts";

const TENANT_PATTERN = /^tenant_[a-z0-9-]+$/;
const USER_PATTERN = /^user_[a-z0-9-]+$/;
const SESSION_PATTERN = /^session_[a-z0-9-]+$/;
const RECORD_PATTERN = /^[A-Za-z0-9._:-]{1,160}$/;
const COOKIE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;
const UNSCOPED_TENANT = "__unscoped__";
const RUNTIME_RECORDS_TABLE = "runtime_records";

type ProviderClient = SupabaseClient;

type ProviderError = { readonly message?: string; readonly code?: string } | null;
type RuntimeRow = {
  readonly collection: string;
  readonly tenant_id: string;
  readonly record_id: string;
  readonly schema_version: number;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly payload: unknown;
  readonly idempotency_key?: string | null;
};
type DocumentMetadataRecord = {
  readonly documentId: string;
  readonly storageKey: string;
  readonly sha256: string;
  readonly mime: "application/pdf";
  readonly size: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

type QueryResult<T> = PromiseLike<{ readonly data: T; readonly error: ProviderError }>;

export type ProductionProviderConfig = {
  readonly supabaseUrl: string;
  readonly secretKey: string;
  readonly publishableKey: string;
  readonly storageBucket: string;
  readonly sessionCookieName: string;
  readonly sessionMaxAgeSeconds: number;
};

export type ProductionProviderConfigResult =
  | { readonly valid: true; readonly config: ProductionProviderConfig }
  | { readonly valid: false; readonly missing: readonly string[] };

export function readProductionProviderConfig(env: NodeJS.ProcessEnv = process.env): ProductionProviderConfigResult {
  const missing: string[] = [];
  const supabaseUrl = env.SUPABASE_URL?.trim();
  const secretKey = env.SUPABASE_SECRET_KEY?.trim();
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  const storageBucket = env.SUPABASE_STORAGE_BUCKET?.trim();
  if (!supabaseUrl || !/^https:\/\/[-a-z0-9]+\.supabase\.co$/i.test(supabaseUrl)) missing.push("SUPABASE_URL");
  if (!secretKey || !/^sb_secret_[A-Za-z0-9_-]{8,4096}$/.test(secretKey)) missing.push("SUPABASE_SECRET_KEY");
  if (!publishableKey || publishableKey.length > 4096) missing.push("SUPABASE_PUBLISHABLE_KEY");
  if (!storageBucket || !/^[a-z0-9][a-z0-9._-]{1,62}$/.test(storageBucket)) missing.push("SUPABASE_STORAGE_BUCKET");
  const cookieName = env.PRODUCTION_SESSION_COOKIE_NAME?.trim() || "__Host-simulatore_session";
  if (!/^__Host-[A-Za-z0-9_-]{1,80}$/.test(cookieName)) missing.push("PRODUCTION_SESSION_COOKIE_NAME");
  const configuredMaxAge = env.PRODUCTION_SESSION_MAX_AGE_SECONDS?.trim();
  const maxAge = configuredMaxAge === undefined ? 28_800 : Number(configuredMaxAge);
  if (!Number.isSafeInteger(maxAge) || maxAge < 900 || maxAge > 2_592_000) missing.push("PRODUCTION_SESSION_MAX_AGE_SECONDS");
  if (missing.length > 0) return { valid: false, missing: [...new Set(missing)] };
  return { valid: true, config: { supabaseUrl: supabaseUrl!, secretKey: secretKey!, publishableKey: publishableKey!, storageBucket: storageBucket!, sessionCookieName: cookieName, sessionMaxAgeSeconds: maxAge } };
}

export function createSupabaseProviderClient(config: ProductionProviderConfig): ProviderClient {
  return createClient(config.supabaseUrl, config.secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { "x-application-name": "simulatore-production" } },
  });
}

export function createSupabaseAuthClient(config: ProductionProviderConfig): ProviderClient {
  return createClient(config.supabaseUrl, config.publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { "x-application-name": "simulatore-production-auth" } },
  });
}

function fail(code: string): never { throw new Error(code); }
function assertTenant(tenantId: string): void { if (!TENANT_PATTERN.test(tenantId)) fail("PERSISTENCE_TENANT_INVALID"); }
function assertRecordId(recordId: string): void { if (!RECORD_PATTERN.test(recordId) || recordId.includes("..")) fail("PERSISTENCE_RECORD_ID_INVALID"); }
function assertCollection(collection: string): void { if (!RECORD_PATTERN.test(collection) || collection.includes("..")) fail("PERSISTENCE_COLLECTION_INVALID"); }
function timestamp(value: string): string { if (!Number.isFinite(Date.parse(value))) return fail("PERSISTENCE_TIMESTAMP_INVALID"); return new Date(value).toISOString(); }
function clone<T>(value: T): T { return structuredClone(value); }
function providerError(error: ProviderError, fallback: string): never { throw new Error(error?.code || fallback); }

async function unwrap<T>(query: QueryResult<T>): Promise<T> {
  const result = await query;
  if (result.error) providerError(result.error, "PERSISTENCE_PROVIDER_ERROR");
  return result.data;
}

function normalizeRuntimeRow<T>(row: RuntimeRow, tenantId: string, recordId: string): TenantRecord<T> {
  if (row.collection === "" || row.tenant_id !== tenantId || row.record_id !== recordId || row.schema_version !== PERSISTENCE_SCHEMA_VERSION || !Number.isSafeInteger(row.version) || row.version < 1 || !row.created_at || !row.updated_at || row.payload === undefined) fail("PERSISTENCE_DATA_INVALID");
  return {
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    recordId,
    tenantId,
    version: row.version,
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
    payload: clone(row.payload as T),
    ...(row.idempotency_key ? { idempotencyKey: row.idempotency_key } : {}),
  };
}

function normalizeUnscopedRow<T>(row: RuntimeRow): UnscopedRecord<T> {
  if (row.tenant_id !== UNSCOPED_TENANT || row.schema_version !== PERSISTENCE_SCHEMA_VERSION || row.version !== 1 || row.payload === undefined) fail("PERSISTENCE_DATA_INVALID");
  return {
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    recordId: row.record_id,
    version: 1,
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
    payload: clone(row.payload as T),
    ...(row.idempotency_key ? { idempotencyKey: row.idempotency_key } : {}),
  };
}

export class SupabaseRecordRepository<TPayload> implements TenantRecordRepository<TPayload>, UnscopedAppendRepository<TPayload> {
  private readonly client: ProviderClient;
  private readonly collection: string;
  constructor(client: ProviderClient, collection: string) { this.client = client; this.collection = collection; assertCollection(collection); }

  private async row(tenantId: string, recordId: string): Promise<RuntimeRow | null> {
    assertTenant(tenantId); assertRecordId(recordId);
    const query = this.client.from(RUNTIME_RECORDS_TABLE).select("collection,tenant_id,record_id,schema_version,version,created_at,updated_at,payload,idempotency_key").eq("collection", this.collection).eq("tenant_id", tenantId).eq("record_id", recordId).maybeSingle();
    return unwrap(query as unknown as QueryResult<RuntimeRow | null>);
  }

  async get(tenantId: string, recordId: string): Promise<TenantRecord<TPayload> | null> {
    const row = await this.row(tenantId, recordId);
    return row ? normalizeRuntimeRow<TPayload>(row, tenantId, recordId) : null;
  }

  async list(tenantId: string): Promise<readonly TenantRecord<TPayload>[]> {
    assertTenant(tenantId);
    const query = this.client.from(RUNTIME_RECORDS_TABLE).select("collection,tenant_id,record_id,schema_version,version,created_at,updated_at,payload,idempotency_key").eq("collection", this.collection).eq("tenant_id", tenantId).order("record_id", { ascending: true });
    const rows = await unwrap(query as unknown as QueryResult<RuntimeRow[]>);
    return rows.map((row) => normalizeRuntimeRow<TPayload>(row, tenantId, row.record_id));
  }

  /**
   * Tony 23/12/2026 (storico approvazioni CTE): filtered on `payload->>field`, read page by page (1,000 rows, the default
   * server limit) in creation order, so the records written while reading land on the last pages instead of shifting the
   * earlier ones. `complete` is false only when the page cap is reached; a provider error throws, as for list().
   */
  async listWhere(tenantId: string, field: string, values: readonly string[], options: { readonly maxPages?: number } = {}): Promise<{ readonly records: readonly TenantRecord<TPayload>[]; readonly complete: boolean }> {
    assertTenant(tenantId);
    if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(field) || values.length === 0 || values.length > 50 || values.some((value) => !/^[A-Za-z0-9_.:-]{1,120}$/.test(value))) throw new Error("PERSISTENCE_FILTER_INVALID");
    const pageSize = 1000;
    const maxPages = Math.max(1, Math.min(options.maxPages ?? 200, 1000));
    const seen = new Map<string, TenantRecord<TPayload>>();
    for (let page = 0; page < maxPages; page += 1) {
      const query = this.client.from(RUNTIME_RECORDS_TABLE).select("collection,tenant_id,record_id,schema_version,version,created_at,updated_at,payload,idempotency_key").eq("collection", this.collection).eq("tenant_id", tenantId).in(`payload->>${field}`, [...values]).order("created_at", { ascending: true }).order("record_id", { ascending: true }).range(page * pageSize, page * pageSize + pageSize - 1);
      const rows = await unwrap(query as unknown as QueryResult<RuntimeRow[]>);
      for (const row of rows) seen.set(row.record_id, normalizeRuntimeRow<TPayload>(row, tenantId, row.record_id));
      if (rows.length < pageSize) return { records: [...seen.values()], complete: true };
    }
    return { records: [...seen.values()], complete: false };
  }

  async put(input: PutRecordInput<TPayload>): Promise<TenantRecord<TPayload>> { return this.write(input, false); }
  async append(input: PutRecordInput<TPayload>): Promise<TenantRecord<TPayload>> { return this.write(input, true); }

  private async write(input: PutRecordInput<TPayload>, appendOnly: boolean): Promise<TenantRecord<TPayload>> {
    assertTenant(input.tenantId); assertRecordId(input.recordId);
    const query = this.client.rpc("runtime_put_record", {
      p_collection: this.collection,
      p_tenant_id: input.tenantId,
      p_record_id: input.recordId,
      p_payload: input.payload,
      p_expected_version: input.expectedVersion ?? null,
      p_idempotency_key: input.idempotencyKey ?? null,
      p_now: input.now ?? null,
      p_append_only: appendOnly,
    });
    const result = await unwrap(query as unknown as QueryResult<RuntimeRow | RuntimeRow[]>);
    const row = Array.isArray(result) ? result[0] : result;
    if (!row) fail("PERSISTENCE_PROVIDER_EMPTY_RESULT");
    return normalizeRuntimeRow<TPayload>(row, input.tenantId, input.recordId);
  }

  async appendUnscoped(input: Omit<PutRecordInput<TPayload>, "tenantId">): Promise<UnscopedRecord<TPayload>> {
    assertRecordId(input.recordId);
    const query = this.client.rpc("runtime_put_record", {
      p_collection: this.collection,
      p_tenant_id: UNSCOPED_TENANT,
      p_record_id: input.recordId,
      p_payload: input.payload,
      p_expected_version: null,
      p_idempotency_key: input.idempotencyKey ?? null,
      p_now: input.now ?? null,
      p_append_only: true,
    });
    const result = await unwrap(query as unknown as QueryResult<RuntimeRow | RuntimeRow[]>);
    const row = Array.isArray(result) ? result[0] : result;
    if (!row) fail("PERSISTENCE_PROVIDER_EMPTY_RESULT");
    return normalizeUnscopedRow<TPayload>(row);
  }

  async listUnscoped(): Promise<readonly UnscopedRecord<TPayload>[]> {
    const query = this.client.from(RUNTIME_RECORDS_TABLE).select("collection,tenant_id,record_id,schema_version,version,created_at,updated_at,payload,idempotency_key").eq("collection", this.collection).eq("tenant_id", UNSCOPED_TENANT).order("record_id", { ascending: true });
    const rows = await unwrap(query as unknown as QueryResult<RuntimeRow[]>);
    return rows.map((row) => normalizeUnscopedRow<TPayload>(row));
  }

  async delete(input: DeleteRecordInput): Promise<void> {
    assertTenant(input.tenantId); assertRecordId(input.recordId);
    const query = this.client.rpc("runtime_delete_record", { p_collection: this.collection, p_tenant_id: input.tenantId, p_record_id: input.recordId, p_expected_version: input.expectedVersion ?? null });
    await unwrap(query as unknown as QueryResult<unknown>);
  }
}

class SupabaseBillRepository implements BillRepository {
  private readonly records: SupabaseRecordRepository<BillDocument>;
  constructor(client: ProviderClient) { this.records = new SupabaseRecordRepository(client, "bills"); }
  async save(document: BillDocument): Promise<void> {
    const valid = validateStoredDocument(document);
    const previous = await this.records.get(valid.tenantId, valid.id);
    await this.records.put({ tenantId: valid.tenantId, recordId: valid.id, payload: valid, expectedVersion: previous?.version });
  }
  async saveIfCurrentVersion(document: BillDocument, expectedVersionId: string, expectedVersion: BillVersion): Promise<void> {
    const valid = validateStoredDocument(document);
    const previous = await this.records.get(valid.tenantId, valid.id);
    const previousDocument = previous ? validateStoredDocument(previous.payload) : null;
    const previousVersion = previousDocument?.versions.find((version) => version.versionId === expectedVersionId);
    if (!previous || previousDocument?.currentVersionId !== expectedVersionId || !previousVersion || JSON.stringify(previousVersion) !== JSON.stringify(expectedVersion)) throw new Error("DOCUMENT_VERSION_STALE");
    await this.records.put({ tenantId: valid.tenantId, recordId: valid.id, payload: valid, expectedVersion: previous.version });
  }
  async get(tenantId: string, id: string): Promise<BillDocument | null> { const record = await this.records.get(tenantId, id); return record ? validateStoredDocument(record.payload) : null; }
  async list(tenantId: string): Promise<readonly BillDocument[]> { const records = await this.records.list(tenantId); return records.map((record) => validateStoredDocument(record.payload)).sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)); }
  async delete(tenantId: string, id: string): Promise<void> { const record = await this.records.get(tenantId, id); if (record) await this.records.delete({ tenantId, recordId: id, expectedVersion: record.version }); }
}

class SupabaseCteArchiveRepository implements CteArchiveRepository {
  private readonly records: SupabaseRecordRepository<CteArchiveRecord>;
  constructor(client: ProviderClient) { this.records = new SupabaseRecordRepository(client, "cte-archives"); }
  async remove(tenantId: string, archiveId: string): Promise<void> { const record = await this.records.get(tenantId, archiveId); if (record) await this.records.delete({ tenantId, recordId: archiveId, expectedVersion: record.version }); }
  // Tony (9/11/2026, "lettura tollerante, scrittura rigorosa"): a single read of an unreadable CTE is an explicit error;
  // the list leaves it out and reports it, so the company's other CTEs and simulations keep working. Database,
  // connection and authorization errors are raised by `this.records` before validation and still fail the call.
  async get(tenantId: string, archiveId: string): Promise<CteArchiveRecord | null> { const record = await this.records.get(tenantId, archiveId); return record ? this.strict(tenantId, archiveId, record.payload) : null; }
  async listWithExclusions(tenantId: string): Promise<CteArchiveListResult> { const records = await this.records.list(tenantId); const result = readStoredCteArchives(records.map((record) => ({ tenantId, archiveId: record.recordId, payload: record.payload }))); logExcludedCteArchives(result.excluded); return result; }
  async list(tenantId: string): Promise<ReadonlyArray<CteArchiveRecord>> { return (await this.listWithExclusions(tenantId)).records; }
  private strict(tenantId: string, archiveId: string, payload: unknown): CteArchiveRecord { try { return validateStoredCteArchive(payload); } catch (error) { throw new CteArchiveRecordUnreadableError(tenantId, archiveId, storedCteErrorCode(error)); } }
  async save(record: CteArchiveRecord, capability?: symbol): Promise<void> { const valid = validateStoredCteArchive(record); const previous = await this.records.get(valid.tenantId, valid.archiveId); const previousArchive = previous ? this.strict(valid.tenantId, valid.archiveId, previous.payload) : null; if (valid.currentApprovedVersionId !== (previousArchive?.currentApprovedVersionId ?? null) && capability !== CTE_ARCHIVE_APPROVAL_CAPABILITY) throw new Error("CTE_APPROVAL_WORKFLOW_REQUIRED"); await this.records.put({ tenantId: valid.tenantId, recordId: valid.archiveId, payload: valid, expectedVersion: previous?.version }); }
}

class SupabaseMarketArchiveRepository implements MarketArchiveRepository {
  private readonly records: SupabaseRecordRepository<MarketArchiveRecord>;
  constructor(client: ProviderClient) { this.records = new SupabaseRecordRepository(client, "market-archives"); }
  async get(tenantId: string, archiveId: string): Promise<MarketArchiveRecord | null> { const record = await this.records.get(tenantId, archiveId); return record ? validateStoredMarketArchive(record.payload) : null; }
  async list(tenantId: string): Promise<ReadonlyArray<MarketArchiveRecord>> { const records = await this.records.list(tenantId); return records.map((record) => validateStoredMarketArchive(record.payload)); }
  async save(record: MarketArchiveRecord): Promise<void> { const valid = validateStoredMarketArchive(record); const previous = await this.records.get(valid.tenantId, valid.archiveId); await this.records.put({ tenantId: valid.tenantId, recordId: valid.archiveId, payload: valid, expectedVersion: previous?.version }); }
}

class SupabaseDocumentStorage implements DocumentStoragePort {
  private readonly client: ProviderClient;
  private readonly bucket: string;
  private readonly metadata: SupabaseRecordRepository<DocumentMetadataRecord>;
  constructor(client: ProviderClient, bucket: string) { this.client = client; this.bucket = bucket; this.metadata = new SupabaseRecordRepository(client, "document-metadata"); }
  private key(tenantId: string, id: string): string { assertTenant(tenantId); assertRecordId(id); return `${tenantId}/${id}.pdf`; }
  async store(tenantId: string, id: string, bytes: Uint8Array): Promise<string> {
    const objectKey = this.key(tenantId, id);
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const result = await this.client.storage.from(this.bucket).upload(objectKey, body, { contentType: "application/pdf", upsert: false });
    if (result.error) providerError(result.error, "DOCUMENT_STORAGE_ERROR");
    const now = new Date().toISOString();
    const previous = await this.metadata.get(tenantId, id);
    try {
      await this.metadata.put({ tenantId, recordId: id, expectedVersion: previous?.version, payload: { documentId: id, storageKey: objectKey, sha256: createHash("sha256").update(bytes).digest("hex"), mime: "application/pdf", size: bytes.byteLength, createdAt: previous?.payload.createdAt ?? now, updatedAt: now } });
    } catch (error) {
      await this.client.storage.from(this.bucket).remove([objectKey]);
      throw error;
    }
    return objectKey;
  }
  private uploadKey(tenantId: string, uploadId: string): string { assertTenant(tenantId); assertRecordId(uploadId); return `${tenantId}/uploads/${uploadId}`; }
  async createUploadTarget(tenantId: string, uploadId: string): Promise<{ readonly signedUrl: string }> {
    const result = await this.client.storage.from(this.bucket).createSignedUploadUrl(this.uploadKey(tenantId, uploadId));
    if (result.error || !result.data) providerError(result.error, "DOCUMENT_STORAGE_ERROR");
    return { signedUrl: result.data!.signedUrl };
  }
  async takeUpload(tenantId: string, uploadId: string): Promise<Uint8Array> {
    const key = this.uploadKey(tenantId, uploadId);
    const result = await this.client.storage.from(this.bucket).download(key);
    if (result.error || !result.data) providerError(result.error, "UPLOAD_NOT_FOUND");
    const bytes = new Uint8Array(await result.data!.arrayBuffer());
    await this.client.storage.from(this.bucket).remove([key]);
    return bytes;
  }
  async read(tenantId: string, id: string): Promise<Uint8Array> {
    assertTenant(tenantId);
    assertRecordId(id);
    const objectKey = this.key(tenantId, id);
    const metadata = await this.metadata.get(tenantId, id);
    if (!metadata || metadata.payload.documentId !== id || metadata.payload.storageKey !== objectKey) fail("DOCUMENT_STORAGE_NOT_FOUND");
    const result = await this.client.storage.from(this.bucket).download(objectKey);
    if (result.error) providerError(result.error, "DOCUMENT_STORAGE_ERROR");
    return new Uint8Array(await result.data.arrayBuffer());
  }
  async remove(tenantId: string, id: string): Promise<void> {
    assertTenant(tenantId);
    assertRecordId(id);
    const objectKey = this.key(tenantId, id);
    const metadata = await this.metadata.get(tenantId, id);
    if (!metadata || metadata.payload.documentId !== id || metadata.payload.storageKey !== objectKey) fail("DOCUMENT_STORAGE_NOT_FOUND");
    const result = await this.client.storage.from(this.bucket).remove([objectKey]);
    if (result.error) providerError(result.error, "DOCUMENT_STORAGE_ERROR");
    await this.metadata.delete({ tenantId, recordId: id, expectedVersion: metadata.version });
  }
}

export class SupabaseProductionStorageAdapter implements ProductionStorageAdapter {
  readonly kind = "provider" as const;
  readonly cteArchiveRepository: CteArchiveRepository;
  readonly marketArchiveRepository: MarketArchiveRepository;
  readonly billRepository: BillRepository;
  readonly documentStorage: DocumentStoragePort;
  readonly billIngestionMetadata: TenantRecordRepository<BillIngestionMetadata>;
  readonly normalizedBillSnapshots: TenantRecordRepository<NormalizedBillSnapshot>;
  readonly cteArchives: DeletableTenantRecordRepository<unknown>;
  readonly marketDataArchives: TenantRecordRepository<unknown>;
  readonly regulatoryValues: TenantRecordRepository<RegulatoryValueRecord>;
  readonly approvalDomains: TenantRecordRepository<RegulatoryApprovalDomainState>;
  readonly calculationResults: TenantRecordRepository<CalculationResultRecord>;
  readonly comparisonResults: TenantRecordRepository<ComparisonResultRecord>;
  readonly proposals: TenantRecordRepository<CommercialProposalRecord>;
  readonly exports: TenantRecordRepository<ExportMetadataRecord>;
  readonly foundationInvitations: DeletableTenantRecordRepository<FoundationInvitationRecord>;
  readonly foundationMemberships: DeletableTenantRecordRepository<FoundationMembershipRecord>;
  readonly orgChain: OrgChainRepository;
  readonly cteAssignments: CteAssignmentRepository;
  readonly billFeaturePermissions: TenantRecordRepository<BillFeaturePermissionRecord>;
  readonly auditEvents: SupabaseRecordRepository<AuditEvent>;
  readonly eligibilityOverrides: EligibilityOverrideRepository;
  readonly regulatoryRefreshState: TenantRecordRepository<unknown>;
  readonly regulatoryRefreshRuns: TenantRecordRepository<unknown>;
  readonly marketRefreshState: TenantRecordRepository<unknown>;
  readonly marketRefreshRuns: TenantRecordRepository<unknown>;
  readonly marketRefreshLocks: TenantRecordRepository<unknown>;
  readonly jobRuns: TenantRecordRepository<JobRunRecord>;
  readonly jobIncidents: TenantRecordRepository<JobIncidentRecord>;

  readonly companies: TenantRecordRepository<Company>;
  readonly companyProfiles: TenantRecordRepository<CompanyProfile>;
  readonly commercialDiscounts: TenantRecordRepository<CommercialDiscountPolicy>;
  readonly proposalPresentations: TenantRecordRepository<ProposalPresentation>;
  readonly proposalSnapshots: TenantRecordRepository<ProposalSnapshotRecord>;
  readonly archiveCollection: (name: ArchiveCleanupCollectionName) => DeletableTenantRecordRepository<unknown>;
  readonly accessAccounts: TenantRecordRepository<AccessAccount>;
  readonly companySubscriptions: TenantRecordRepository<CompanySubscriptionRecord>;
  readonly companySubscriptionHistory: TenantRecordRepository<SubscriptionHistoryEntry>;
  readonly companySeatLedger: TenantRecordRepository<SeatLedger>;
  readonly companyPayments: TenantRecordRepository<PaymentLedgerEntry>;
  readonly companyPaymentHeads: TenantRecordRepository<PaymentChainHead>;
  readonly companyStatuses: TenantRecordRepository<CompanyStatusRecord>;
  readonly companyStatusHistory: TenantRecordRepository<CompanyStatusHistoryEntry>;
  readonly accessDirectory?: AccessDirectory;
  readonly officialAlerts: TenantRecordRepository<unknown>;
  readonly officialChecks: TenantRecordRepository<unknown>;
  readonly officialDocuments: TenantRecordRepository<unknown>;
  readonly officialPublications: TenantRecordRepository<unknown>;
  readonly officialServiceRuns: TenantRecordRepository<unknown>;
  readonly officialServiceLocks: TenantRecordRepository<unknown>;
  readonly cteForcingRecords: TenantRecordRepository<CteForcingRecord>;
  readonly customers: TenantRecordRepository<CustomerRecord>;
  readonly customerSupplies: TenantRecordRepository<SupplyRecord>;
  readonly customerBillLinks: TenantRecordRepository<BillLinkRecord>;
  readonly billAnalyses: TenantRecordRepository<BillAnalysisRecord>;
  readonly cteValidations: TenantRecordRepository<CteValidationRecord>;

  constructor(client: ProviderClient, storageBucket: string, authClient?: () => ProviderClient) {
    this.cteArchiveRepository = new SupabaseCteArchiveRepository(client);
    this.marketArchiveRepository = new SupabaseMarketArchiveRepository(client);
    this.billRepository = new SupabaseBillRepository(client);
    this.documentStorage = new SupabaseDocumentStorage(client, storageBucket);
    this.billIngestionMetadata = new SupabaseRecordRepository(client, "bill-ingestion-metadata");
    this.normalizedBillSnapshots = new SupabaseRecordRepository(client, "normalized-bill-snapshots");
    this.cteArchives = new SupabaseRecordRepository(client, "cte-records") as SupabaseRecordRepository<unknown> & DeletableTenantRecordRepository<unknown>;
    this.marketDataArchives = new SupabaseRecordRepository(client, "market-data-archives");
    this.regulatoryValues = new SupabaseRecordRepository<RegulatoryValueRecord>(client, "regulatory-values");
    this.approvalDomains = new SupabaseRecordRepository<RegulatoryApprovalDomainState>(client, "regulatory-approval-domains");
    this.calculationResults = new SupabaseRecordRepository(client, "calculations");
    this.comparisonResults = new SupabaseRecordRepository(client, "comparisons");
    this.proposals = new SupabaseRecordRepository(client, "proposals");
    this.exports = new SupabaseRecordRepository(client, "exports");
    this.foundationInvitations = new SupabaseRecordRepository(client, "foundation-invitations") as SupabaseRecordRepository<FoundationInvitationRecord> & DeletableTenantRecordRepository<FoundationInvitationRecord>;
    this.foundationMemberships = new SupabaseRecordRepository(client, "foundation-memberships") as SupabaseRecordRepository<FoundationMembershipRecord> & DeletableTenantRecordRepository<FoundationMembershipRecord>;
    this.billFeaturePermissions = new SupabaseRecordRepository<BillFeaturePermissionRecord>(client, "bill-feature-permissions");
    this.auditEvents = new SupabaseRecordRepository(client, "audit-events");
    this.eligibilityOverrides = new SupabaseRecordRepository<EligibilityOverride>(client, "eligibility-overrides");
    this.regulatoryRefreshState = new SupabaseRecordRepository(client, "regulatory-refresh-state");
    this.regulatoryRefreshRuns = new SupabaseRecordRepository(client, "regulatory-refresh-runs");
    this.marketRefreshState = new SupabaseRecordRepository(client, "market-refresh-state");
    this.marketRefreshRuns = new SupabaseRecordRepository(client, "market-refresh-runs");
    this.marketRefreshLocks = new SupabaseRecordRepository(client, "market-refresh-locks");
    this.jobRuns = new SupabaseRecordRepository<JobRunRecord>(client, "job-runs");
    this.jobIncidents = new SupabaseRecordRepository<JobIncidentRecord>(client, "job-incidents");
    this.officialAlerts = new SupabaseRecordRepository(client, "official-alerts");
    this.officialChecks = new SupabaseRecordRepository(client, "official-checks");
    this.officialDocuments = new SupabaseRecordRepository(client, "official-documents");
    this.officialPublications = new SupabaseRecordRepository(client, "official-publications");
    this.officialServiceRuns = new SupabaseRecordRepository(client, "official-service-runs");
    this.officialServiceLocks = new SupabaseRecordRepository(client, "official-service-locks");
    this.cteForcingRecords = new SupabaseRecordRepository<CteForcingRecord>(client, "cte-forcing-records");
    this.customers = new SupabaseRecordRepository<CustomerRecord>(client, "customers");
    this.customerSupplies = new SupabaseRecordRepository<SupplyRecord>(client, "customer-supplies");
    this.customerBillLinks = new SupabaseRecordRepository<BillLinkRecord>(client, "customer-bill-links");
    this.billAnalyses = new SupabaseRecordRepository<BillAnalysisRecord>(client, "bill-analyses");
    this.cteValidations = new SupabaseRecordRepository<CteValidationRecord>(client, "cte-validations");
    this.orgChain = new SupabaseRecordRepository<OrgNode>(client, "org-chain") as SupabaseRecordRepository<OrgNode> & OrgChainRepository;
    this.cteAssignments = new SupabaseRecordRepository<CteAssignment>(client, "cte-assignments");
    this.companies = new SupabaseRecordRepository<Company>(client, "companies");
    this.companyProfiles = new SupabaseRecordRepository<CompanyProfile>(client, "company-profiles");
    this.commercialDiscounts = new SupabaseRecordRepository<CommercialDiscountPolicy>(client, "commercial-discounts");
    this.proposalPresentations = new SupabaseRecordRepository<ProposalPresentation>(client, "proposal-presentations");
    this.proposalSnapshots = new SupabaseRecordRepository<ProposalSnapshotRecord>(client, "proposal-snapshots");
    // Tony (13/12/2026, «Bonifica archivi»): only the whitelisted collections, checked again here.
    this.archiveCollection = (name) => {
      if (!(ARCHIVE_CLEANUP_COLLECTIONS as readonly string[]).includes(name)) fail("ARCHIVE_CLEANUP_COLLECTION_FORBIDDEN");
      return new SupabaseRecordRepository<unknown>(client, name) as SupabaseRecordRepository<unknown> & DeletableTenantRecordRepository<unknown>;
    };
    this.accessAccounts = new SupabaseRecordRepository<AccessAccount>(client, "access-accounts");
    // Tony (8/12/2026, "GESTIONE ABBONAMENTI"): new collections of the existing runtime_records table, unknown to main.
    this.companySubscriptions = new SupabaseRecordRepository<CompanySubscriptionRecord>(client, "company-subscriptions");
    this.companySubscriptionHistory = new SupabaseRecordRepository<SubscriptionHistoryEntry>(client, "company-subscription-history");
    this.companySeatLedger = new SupabaseRecordRepository<SeatLedger>(client, "company-seat-ledger");
    this.companyPayments = new SupabaseRecordRepository<PaymentLedgerEntry>(client, "company-payments");
    this.companyPaymentHeads = new SupabaseRecordRepository<PaymentChainHead>(client, "company-payments-head");
    // Tony (12/12/2026, "PASSO 1 — CONTROLLO DI SOSPENSIONE"): operational state of each company and its history.
    this.companyStatuses = new SupabaseRecordRepository<CompanyStatusRecord>(client, COMPANY_STATUS_COLLECTION);
    this.companyStatusHistory = new SupabaseRecordRepository<CompanyStatusHistoryEntry>(client, COMPANY_STATUS_HISTORY_COLLECTION);
    if (authClient) this.accessDirectory = new SupabaseAccessDirectory(client, authClient);
  }
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    const value = decodeURIComponent(part.slice(index + 1).trim());
    return COOKIE_TOKEN_PATTERN.test(value) ? value : null;
  }
  return null;
}

function tokenDigest(token: string): string { return createHash("sha256").update(token, "utf8").digest("hex"); }

type SessionRow = { readonly session_id: string; readonly user_id: string; readonly tenant_id: string; readonly role: AuthRole; readonly issued_at: string; readonly expires_at: string; readonly revoked_at?: string | null };
type UserRow = { readonly user_id: string; readonly display_name: string; readonly active: boolean };
type MembershipRow = { readonly tenant_id?: string; readonly role: AuthRole; readonly status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED" };
type IdentityRow = { readonly auth_user_id: string; readonly user_id: string; readonly provider: "supabase" };

export type ProductionMembership = { readonly tenantId: string; readonly role: AuthRole };

export type ProductionIdentityResolution =
  | { readonly kind: "IDENTITY_MAPPING_REQUIRED" }
  | { readonly kind: "USER_INACTIVE" }
  | { readonly kind: "MEMBERSHIP_REQUIRED" }
  | { readonly kind: "TENANT_SELECTION_REQUIRED"; readonly memberships: readonly ProductionMembership[] }
  | { readonly kind: "READY"; readonly userId: string; readonly displayName: string; readonly membership: ProductionMembership };

const AUTH_USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class SupabaseServerSessionAdapter implements ServerSessionAdapter {
  private readonly client: ProviderClient;
  private readonly cookieName: string;
  constructor(client: ProviderClient, cookieName: string) { this.client = client; this.cookieName = cookieName; }
  async resolve(request: Request): Promise<AuthenticatedPrincipal | null> {
    const token = cookieValue(request, this.cookieName);
    if (!token) return null;
    const sessionQuery = this.client.from("runtime_sessions").select("session_id,user_id,tenant_id,role,issued_at,expires_at,revoked_at").eq("session_hash", tokenDigest(token)).maybeSingle();
    const session = await unwrap(sessionQuery as unknown as QueryResult<SessionRow | null>);
    if (!session || session.revoked_at || !SESSION_PATTERN.test(session.session_id) || !USER_PATTERN.test(session.user_id) || !TENANT_PATTERN.test(session.tenant_id) || !["ADMIN", "ANALYST", "VIEWER"].includes(session.role)) return null;
    const now = Date.now();
    const issuedAt = Date.parse(session.issued_at);
    const expiresAt = Date.parse(session.expires_at);
    if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || issuedAt > now || expiresAt <= now) return null;
    const userQuery = this.client.from("runtime_users").select("user_id,display_name,active").eq("user_id", session.user_id).maybeSingle();
    const user = await unwrap(userQuery as unknown as QueryResult<UserRow | null>);
    if (!user || user.user_id !== session.user_id || user.active !== true) return null;
    const membershipQuery = this.client.from("runtime_memberships").select("role,status").eq("user_id", session.user_id).eq("tenant_id", session.tenant_id).maybeSingle();
    const membership = await unwrap(membershipQuery as unknown as QueryResult<MembershipRow | null>);
    if (!membership || membership.status !== "ACTIVE" || membership.role !== session.role) return null;
    // Tony (12/12/2026, "PASSO 1"): a suspended company stops on its next request, open sessions included; a state that cannot
    // be read closes access too. The platform tenant is never checked, so the owner cannot be locked out.
    const decision = await readProductionCompanyAccess(this.client, session.tenant_id);
    if (decision === "SUSPENDED") authFail("COMPANY_SUSPENDED");
    if (decision !== "ALLOWED") authFail("COMPANY_STATUS_UNAVAILABLE");
    return Object.freeze({ userId: session.user_id, tenantId: session.tenant_id, role: session.role, sessionId: session.session_id, issuedAt: new Date(issuedAt).toISOString(), expiresAt: new Date(expiresAt).toISOString(), source: "VERIFIED_SESSION" });
  }
}

export async function findProductionSessionId(client: ProviderClient, request: Request, cookieName: string): Promise<string | null> {
  const token = cookieValue(request, cookieName);
  if (!token) return null;
  const query = client.from("runtime_sessions").select("session_id").eq("session_hash", tokenDigest(token)).maybeSingle();
  const session = await unwrap(query as unknown as QueryResult<{ readonly session_id: string } | null>);
  return session && SESSION_PATTERN.test(session.session_id) ? session.session_id : null;
}

export async function resolveProductionIdentity(client: ProviderClient, authUserId: string): Promise<ProductionIdentityResolution> {
  if (!AUTH_USER_ID_PATTERN.test(authUserId)) return { kind: "IDENTITY_MAPPING_REQUIRED" };
  const identityQuery = client.from("runtime_identities").select("auth_user_id,user_id,provider").eq("auth_user_id", authUserId).maybeSingle();
  const identity = await unwrap(identityQuery as unknown as QueryResult<IdentityRow | null>);
  if (!identity || identity.provider !== "supabase" || !USER_PATTERN.test(identity.user_id)) return { kind: "IDENTITY_MAPPING_REQUIRED" };

  const userQuery = client.from("runtime_users").select("user_id,display_name,active").eq("user_id", identity.user_id).maybeSingle();
  const user = await unwrap(userQuery as unknown as QueryResult<UserRow | null>);
  if (!user || user.user_id !== identity.user_id) return { kind: "IDENTITY_MAPPING_REQUIRED" };
  if (user.active !== true) return { kind: "USER_INACTIVE" };

  const membershipQuery = client.from("runtime_memberships").select("tenant_id,role,status").eq("user_id", identity.user_id).eq("status", "ACTIVE").order("tenant_id", { ascending: true });
  const memberships = await unwrap(membershipQuery as unknown as QueryResult<MembershipRow[]>);
  const activeMemberships = memberships.filter((row): row is MembershipRow & { readonly tenant_id: string } => Boolean(row.tenant_id && TENANT_PATTERN.test(row.tenant_id) && ["ADMIN", "ANALYST", "VIEWER"].includes(row.role) && row.status === "ACTIVE")).map((row) => ({ tenantId: row.tenant_id, role: row.role }));
  if (activeMemberships.length === 0) return { kind: "MEMBERSHIP_REQUIRED" };
  if (activeMemberships.length > 1) {
    // Tony (12/12/2026, "PASSO 1 — LOGIN CON PIÙ CONTESTI"): whoever belongs to the platform tenant (the platform owner) always
    // signs in to the Control Room, whatever other contexts they are allowed to; any other context is reached afterwards only
    // through an explicit, checked switch. Everybody else with several companies still has to choose (unchanged): no tenant is
    // ever picked for them, so no access between companies opens by itself.
    const platform = activeMemberships.find((membership) => membership.tenantId === PLATFORM_TENANT_ID);
    if (!platform) return { kind: "TENANT_SELECTION_REQUIRED", memberships: activeMemberships };
    return { kind: "READY", userId: identity.user_id, displayName: user.display_name, membership: platform };
  }
  return { kind: "READY", userId: identity.user_id, displayName: user.display_name, membership: activeMemberships[0] };
}

/** Operational state of the company of a session or login (company-status.ts), read with the server client. */
export async function readProductionCompanyAccess(client: ProviderClient, tenantId: string): Promise<CompanyAccessDecision> {
  return readCompanyAccess(new SupabaseRecordRepository<unknown>(client, COMPANY_STATUS_COLLECTION), tenantId);
}

/** Tony (12/12/2026, "PASSO 1"): ends every open session of a company when it is suspended (sessions already ended keep their time). */
export async function revokeProductionTenantSessions(client: ProviderClient, tenantId: string, at = new Date()): Promise<void> {
  if (!TENANT_PATTERN.test(tenantId) || tenantId === PLATFORM_TENANT_ID) fail("SESSION_TENANT_INVALID");
  const update = client.from("runtime_sessions").update({ revoked_at: at.toISOString() }).eq("tenant_id", tenantId).is("revoked_at", null);
  await unwrap(update as unknown as QueryResult<unknown>);
}

export type ProductionSessionInput = { readonly userId: string; readonly tenantId: string; readonly role: AuthRole; readonly now?: Date; readonly expiresAt?: Date };

export async function createProductionSession(client: ProviderClient, input: ProductionSessionInput, cookieName: string, maxAgeSeconds: number): Promise<{ readonly token: string; readonly sessionId: string; readonly expiresAt: string; readonly cookie: string }> {
  if (!USER_PATTERN.test(input.userId) || !TENANT_PATTERN.test(input.tenantId) || !["ADMIN", "ANALYST", "VIEWER"].includes(input.role)) fail("SESSION_INPUT_INVALID");
  const membershipQuery = client.from("runtime_memberships").select("role,status").eq("user_id", input.userId).eq("tenant_id", input.tenantId).maybeSingle();
  const membership = await unwrap(membershipQuery as unknown as QueryResult<MembershipRow | null>);
  if (!membership || membership.status !== "ACTIVE" || membership.role !== input.role) fail("SESSION_MEMBERSHIP_DENIED");
  // Tony (12/12/2026, "PASSO 1"): no new session for a suspended company (or one whose state cannot be read).
  const decision = await readProductionCompanyAccess(client, input.tenantId);
  if (decision === "SUSPENDED") fail("COMPANY_SUSPENDED");
  if (decision !== "ALLOWED") fail("COMPANY_STATUS_UNAVAILABLE");
  const now = input.now ?? new Date();
  const expiresAt = input.expiresAt ?? new Date(now.getTime() + maxAgeSeconds * 1000);
  if (expiresAt.getTime() <= now.getTime()) fail("SESSION_EXPIRY_INVALID");
  const token = randomBytes(32).toString("base64url");
  const sessionId = `session_${randomUUID()}`;
  const insert = client.from("runtime_sessions").insert({ session_id: sessionId, session_hash: tokenDigest(token), user_id: input.userId, tenant_id: input.tenantId, role: input.role, issued_at: now.toISOString(), expires_at: expiresAt.toISOString(), revoked_at: null });
  await unwrap(insert as unknown as QueryResult<unknown>);
  const secureName = cookieName.startsWith("__Host-") ? cookieName : cookieName;
  return { token, sessionId, expiresAt: expiresAt.toISOString(), cookie: `${secureName}=${encodeURIComponent(token)}; Max-Age=${maxAgeSeconds}; Path=/; HttpOnly; Secure; SameSite=Lax` };
}

export async function revokeProductionSession(client: ProviderClient, sessionId: string, at = new Date()): Promise<void> {
  if (!SESSION_PATTERN.test(sessionId)) fail("SESSION_ID_INVALID");
  const update = client.from("runtime_sessions").update({ revoked_at: at.toISOString() }).eq("session_id", sessionId);
  await unwrap(update as unknown as QueryResult<unknown>);
}

export function createProductionAdapters(config: ProductionProviderConfig): { readonly client: ProviderClient; readonly auth: ServerSessionAdapter; readonly storage: ProductionStorageAdapter } {
  const client = createSupabaseProviderClient(config);
  return { client, auth: new SupabaseServerSessionAdapter(client, config.sessionCookieName), storage: new SupabaseProductionStorageAdapter(client, config.storageBucket, () => createSupabaseAuthClient(config)) };
}
