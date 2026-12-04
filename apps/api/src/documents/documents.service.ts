import { randomUUID } from 'node:crypto';
import {
  documentAcl,
  documents,
  documentVersions,
  groups,
  loadUserPrincipals,
  memberships,
  readableDocuments,
} from '@evidence/db';
import {
  AclEntry,
  aclToPrincipals,
  DocumentDetail,
  DocumentSharing,
  DocumentStatus,
  DocumentSummary,
  inProgressStatuses,
  INGEST_DOCUMENT_JOB,
  INGEST_JOB_OPTIONS,
  IngestDocumentJob,
  MAX_UPLOAD_BYTES,
  REINDEX_ACL_JOB,
  ReindexAclJob,
  sharingToAcl,
  titleFromFileName,
  UploadTicket,
  uploadFileType,
} from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { principalLabels, recordAudit } from '../audit/audit.js';
import { PG_UNIQUE_VIOLATION, pgErrorCode } from '../common/pg-error.js';
import { DOCUMENT_ACL, INGESTION } from '../queue/queue.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type { Actor } from './actor.js';
import { CollectionsService } from './collections.service.js';
import { DocumentQueriesService } from './document-queries.service.js';
import {
  DocumentNotFoundError,
  DuplicateDocumentError,
  FileTooLargeError,
  InvalidGroupError,
  InvalidShareUserError,
  NotRetryableError,
  SharingExcludesYouError,
  UnsupportedFileTypeError,
  UploadAlreadyUsedError,
  UploadNotFoundError,
  VersionInProgressError,
  VersionUnchangedError,
} from './document.errors.js';

/**
 * Built only from the caller's own tenant and user, never from client input, so an upload can
 * neither land in nor be claimed from another workspace or another user.
 */
export function uploadKey(actor: Actor, uploadId: string): string {
  return `tenants/${actor.tenantId}/uploads/${actor.userId}/${uploadId}`;
}

const hexToBase64 = (hex: string) => Buffer.from(hex, 'hex').toString('base64');
const base64ToHex = (base64: string) => Buffer.from(base64, 'base64').toString('hex');

function assertUploadable(fileName: string, contentType: string, sizeBytes: number): void {
  if (!uploadFileType(fileName, contentType)) throw new UnsupportedFileTypeError();
  if (sizeBytes > MAX_UPLOAD_BYTES) throw new FileTooLargeError();
}

interface StoredUpload {
  s3Key: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
}

interface LatestVersion {
  version: number;
  status: DocumentStatus;
  contentHash: string;
}

/**
 * One version indexes at a time (otherwise an obsolete one would be embedded and paid for),
 * and a new version must differ from the latest. A failed latest can be replaced by anything.
 */
function assertNewVersionAllowed(latest: LatestVersion, contentHash: string): void {
  if (inProgressStatuses.includes(latest.status)) throw new VersionInProgressError();
  if (latest.status !== 'failed' && latest.contentHash === contentHash) {
    throw new VersionUnchangedError(latest.version);
  }
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly storage: ObjectStorage,
    private readonly collections: CollectionsService,
    private readonly queries: DocumentQueriesService,
    @Inject(INGESTION) private readonly ingestion: Queue,
    @Inject(DOCUMENT_ACL) private readonly documentAclQueue: Queue,
  ) {}

  /** A presigned URL for one file. Nothing is stored until `create`. */
  async initiateUpload(
    actor: Actor,
    file: {
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      contentHash: string;
      documentId?: string | undefined;
    },
  ): Promise<UploadTicket> {
    assertUploadable(file.fileName, file.mimeType, file.sizeBytes);
    // Early, from the client's hash, so a pointless upload isn't made at all; `create` and
    // `createVersion` check again from S3's hash.
    if (file.documentId) {
      await this.queries.assertReadable(actor, file.documentId);
      assertNewVersionAllowed(await this.latestVersion(file.documentId), file.contentHash);
    }
    await this.assertNotDuplicate(actor, file.contentHash, file.documentId);
    const uploadId = randomUUID();
    const presigned = await this.storage.presignUpload(uploadKey(actor, uploadId), {
      contentType: file.mimeType,
      sizeBytes: file.sizeBytes,
      sha256Base64: hexToBase64(file.contentHash),
    });
    return {
      uploadId,
      url: presigned.url,
      headers: presigned.headers,
      expiresAt: presigned.expiresAt.toISOString(),
    };
  }

  /**
   * Creates the document and its first version from an uploaded file, shares it, and queues
   * it for ingestion once the transaction has committed.
   */
  async create(
    actor: Actor,
    input: {
      uploadId: string;
      collectionId: string;
      fileName: string;
      title?: string | undefined;
      sharing: DocumentSharing;
    },
  ): Promise<DocumentSummary> {
    const upload = await this.storedUpload(actor, input.uploadId, input.fileName);
    await this.assertNotDuplicate(actor, upload.contentHash);

    await this.collections.assertExists(actor.tenantId, input.collectionId);
    const acl = await this.validSharing(actor, input.sharing);

    const tx = this.tenantDb.tx;
    const [document] = await tx
      .insert(documents)
      .values({
        tenantId: actor.tenantId,
        collectionId: input.collectionId,
        title: input.title ?? titleFromFileName(input.fileName),
        createdBy: actor.userId,
      })
      .returning();
    if (!document) throw new UploadNotFoundError();

    const version = await this.insertVersion(actor, document.id, 1, upload);

    await this.insertAcl(actor, document.id, acl);

    this.enqueue(actor, document.id, version.id);

    return {
      id: document.id,
      title: document.title,
      collectionId: document.collectionId,
      status: version.status,
      error: null,
      progress: null,
      fileName: version.fileName,
      sizeBytes: version.sizeBytes,
      version: version.version,
      currentVersion: null,
      aclPending: false,
      createdAt: document.createdAt.toISOString(),
    };
  }

  /**
   * Adds an uploaded file as the document's next version. It keeps the document's title,
   * collection and sharing; the current version stays searchable until the new one is ready
   * (and if it fails). The document row is locked so two uploads can't take the same number.
   */
  async createVersion(
    actor: Actor,
    documentId: string,
    input: { uploadId: string; fileName: string },
  ): Promise<DocumentSummary> {
    await this.queries.assertReadable(actor, documentId);
    const upload = await this.storedUpload(actor, input.uploadId, input.fileName);
    await this.tenantDb.tx
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.id, documentId))
      .for('update');
    const latest = await this.latestVersion(documentId);
    assertNewVersionAllowed(latest, upload.contentHash);
    // The document's own older versions don't count: uploading one again is a revert.
    await this.assertNotDuplicate(actor, upload.contentHash, documentId);

    const version = await this.insertVersion(actor, documentId, latest.version + 1, upload);
    this.enqueue(actor, documentId, version.id);
    return this.queries.summary(actor, documentId);
  }

  /**
   * Changes who can see a document. The document is hidden from search (`acl_pending`) until
   * the worker has copied the new sharing onto its chunks, so nobody retrieves a passage under
   * the old sharing meanwhile; reading it through the document endpoints follows the new
   * sharing at once. An unchanged sharing changes nothing.
   */
  async updateSharing(
    actor: Actor,
    documentId: string,
    sharing: DocumentSharing,
  ): Promise<DocumentDetail> {
    await this.queries.assertReadable(actor, documentId);
    const tx = this.tenantDb.tx;
    // The worker's ACL copy and ingestion's chunk write lock the same row, so each sees the
    // sharing either before or after this change, never half of it.
    await tx
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.id, documentId))
      .for('update');
    const acl = await this.validSharing(actor, sharing);

    const current = await tx
      .select({
        principalType: documentAcl.principalType,
        groupId: documentAcl.groupId,
        userId: documentAcl.userId,
      })
      .from(documentAcl)
      .where(eq(documentAcl.documentId, documentId));
    const before = aclToPrincipals(current as AclEntry[]);
    const after = aclToPrincipals(acl);
    if (before.join('\n') === after.join('\n')) return this.queries.get(actor, documentId);

    await tx.delete(documentAcl).where(eq(documentAcl.documentId, documentId));
    await this.insertAcl(actor, documentId, acl);
    await tx
      .update(documents)
      .set({ aclPending: true, aclPendingSince: new Date() })
      .where(eq(documents.id, documentId));
    await recordAudit(
      tx,
      { tenantId: actor.tenantId, actorUserId: actor.userId },
      {
        action: 'document.sharing_changed',
        targetId: documentId,
        metadata: {
          before: await principalLabels(tx, before),
          after: await principalLabels(tx, after),
        },
      },
    );

    const job: ReindexAclJob = { tenantId: actor.tenantId, actorUserId: actor.userId, documentId };
    // A lost enqueue leaves the document hidden (fail closed) until the worker's sweep.
    this.tenantDb.afterCommit(() => this.documentAclQueue.add(REINDEX_ACL_JOB, job));
    return this.queries.get(actor, documentId);
  }

  /**
   * Queues a document's failed latest version again. The file is still in storage, so the
   * worker starts over from it. The old job (kept a while after failing) is removed first,
   * because BullMQ ignores a job whose id (= version id) already exists.
   */
  async retry(actor: Actor, documentId: string): Promise<DocumentSummary> {
    await this.queries.assertReadable(actor, documentId);
    const tx = this.tenantDb.tx;
    const [latest] = await tx
      .select({ id: documentVersions.id, status: documentVersions.status })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.version))
      .limit(1)
      .for('update');
    if (latest?.status !== 'failed') throw new NotRetryableError();

    await tx
      .update(documentVersions)
      .set({ status: 'queued', error: null })
      .where(eq(documentVersions.id, latest.id));
    const job: IngestDocumentJob = {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      documentId,
      versionId: latest.id,
    };
    this.tenantDb.afterCommit(async () => {
      await (await this.ingestion.getJob(latest.id))?.remove();
      await this.ingestion.add(INGEST_DOCUMENT_JOB, job, {
        ...INGEST_JOB_OPTIONS,
        jobId: latest.id,
      });
    });
    return this.queries.summary(actor, documentId);
  }

  /**
   * Deletes a document the caller can read: its versions, sharing and chunks go with it (FK
   * cascade). Its files and queued jobs are removed after the commit; a job already running
   * finds the version gone and stops.
   */
  async delete(actor: Actor, documentId: string): Promise<void> {
    await this.queries.assertReadable(actor, documentId);
    const tx = this.tenantDb.tx;
    const versions = await tx
      .select({ id: documentVersions.id, s3Key: documentVersions.s3Key })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId));
    const deleted = await tx
      .delete(documents)
      .where(eq(documents.id, documentId))
      .returning({ id: documents.id });
    if (deleted.length === 0) throw new DocumentNotFoundError();

    this.tenantDb.afterCommit(async () => {
      await this.storage.delete(versions.map((version) => version.s3Key));
      for (const version of versions) {
        // A running job is locked and can't be removed; it stops on its own.
        await (await this.ingestion.getJob(version.id))?.remove().catch(() => undefined);
      }
    });
  }

  /**
   * Refuses a file that is already a document the caller can read (any version that didn't
   * fail). A copy they can't read doesn't count: refusing would reveal it exists. Two identical
   * uploads at the same moment can both pass; that only makes two documents.
   */
  private async assertNotDuplicate(
    actor: Actor,
    contentHash: string,
    exceptDocumentId?: string,
  ): Promise<void> {
    const tx = this.tenantDb.tx;
    const principals = await loadUserPrincipals(tx, actor.userId);
    const [existing] = await tx
      .select({ documentId: documents.id, title: documents.title })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(
        and(
          eq(documentVersions.tenantId, actor.tenantId),
          eq(documentVersions.contentHash, contentHash),
          ne(documentVersions.status, 'failed'),
          exceptDocumentId ? ne(documents.id, exceptDocumentId) : undefined,
          readableDocuments(principals),
        ),
      )
      .limit(1);
    if (existing) throw new DuplicateDocumentError(existing);
  }

  /**
   * The uploaded file as S3 recorded it (the type, size and hash it verified), not as the
   * client describes it. Refuses an upload that is missing, not allowed, or already used.
   */
  private async storedUpload(
    actor: Actor,
    uploadId: string,
    fileName: string,
  ): Promise<StoredUpload> {
    const s3Key = uploadKey(actor, uploadId);
    const stored = await this.storage.head(s3Key);
    if (!stored?.sha256Base64) throw new UploadNotFoundError();
    const mimeType = stored.contentType ?? '';
    assertUploadable(fileName, mimeType, stored.sizeBytes);
    // Reusing an upload is its own error, checked before the duplicate check would catch it.
    const [used] = await this.tenantDb.tx
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .where(eq(documentVersions.s3Key, s3Key));
    if (used) throw new UploadAlreadyUsedError();
    return {
      s3Key,
      fileName,
      mimeType,
      sizeBytes: stored.sizeBytes,
      contentHash: base64ToHex(stored.sha256Base64),
    };
  }

  private async insertVersion(
    actor: Actor,
    documentId: string,
    number: number,
    upload: StoredUpload,
  ) {
    const [version] = await this.uniqueUpload(() =>
      this.tenantDb.tx
        .insert(documentVersions)
        .values({
          tenantId: actor.tenantId,
          documentId,
          version: number,
          ...upload,
          uploadedBy: actor.userId,
        })
        .returning(),
    );
    if (!version) throw new UploadNotFoundError();
    return version;
  }

  private async latestVersion(documentId: string): Promise<LatestVersion> {
    const [latest] = await this.tenantDb.tx
      .select({
        version: documentVersions.version,
        status: documentVersions.status,
        contentHash: documentVersions.contentHash,
      })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.version))
      .limit(1);
    if (!latest) throw new DocumentNotFoundError();
    return latest;
  }

  /** Queues a version once the transaction commits; job id = version id, so it queues once. */
  private enqueue(actor: Actor, documentId: string, versionId: string): void {
    const job: IngestDocumentJob = {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      documentId,
      versionId,
    };
    this.tenantDb.afterCommit(() =>
      this.ingestion.add(INGEST_DOCUMENT_JOB, job, { jobId: versionId }),
    );
  }

  /**
   * The ACL rows for a sharing choice, once its groups and people are checked to belong to the
   * workspace and the caller is among those who will see the document.
   */
  private async validSharing(actor: Actor, sharing: DocumentSharing): Promise<AclEntry[]> {
    if (sharing.type === 'restricted') {
      await this.assertGroupsExist(actor.tenantId, sharing.groupIds);
      await this.assertMembers(actor.tenantId, sharing.userIds);
    }
    const acl = sharingToAcl(sharing);
    const mine = new Set(await loadUserPrincipals(this.tenantDb.tx, actor.userId));
    if (!aclToPrincipals(acl).some((principal) => mine.has(principal))) {
      throw new SharingExcludesYouError();
    }
    return acl;
  }

  private async insertAcl(actor: Actor, documentId: string, acl: AclEntry[]): Promise<void> {
    await this.tenantDb.tx.insert(documentAcl).values(
      acl.map((entry) => ({
        tenantId: actor.tenantId,
        documentId,
        principalType: entry.principalType,
        groupId: entry.principalType === 'group' ? entry.groupId : null,
        userId: entry.principalType === 'user' ? entry.userId : null,
      })),
    );
  }

  private async assertGroupsExist(tenantId: string, groupIds: string[]): Promise<void> {
    const wanted = [...new Set(groupIds)];
    if (wanted.length === 0) return;
    const found = await this.tenantDb.tx
      .select({ id: groups.id })
      .from(groups)
      .where(and(eq(groups.tenantId, tenantId), inArray(groups.id, wanted)));
    if (found.length !== wanted.length) throw new InvalidGroupError();
  }

  private async assertMembers(tenantId: string, userIds: string[]): Promise<void> {
    const wanted = [...new Set(userIds)];
    if (wanted.length === 0) return;
    const found = await this.tenantDb.tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), inArray(memberships.userId, wanted)));
    if (found.length !== wanted.length) throw new InvalidShareUserError();
  }

  /** An upload becomes one document version only (s3_key is unique). */
  private async uniqueUpload<T>(query: () => Promise<T>): Promise<T> {
    try {
      return await query();
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new UploadAlreadyUsedError();
      throw error;
    }
  }
}
