import { randomUUID } from 'node:crypto';
import { documentAcl, documents, documentVersions, groups } from '@evidence/db';
import {
  DocumentSharing,
  DocumentSummary,
  INGEST_DOCUMENT_JOB,
  IngestDocumentJob,
  MAX_UPLOAD_BYTES,
  titleFromFileName,
  UploadTicket,
  uploadFileType,
} from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { PG_UNIQUE_VIOLATION, pgErrorCode } from '../common/pg-error.js';
import { INGESTION } from '../queue/queue.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type { Actor } from './actor.js';
import { CollectionsService } from './collections.service.js';
import {
  FileTooLargeError,
  InvalidGroupError,
  UnsupportedFileTypeError,
  UploadAlreadyUsedError,
  UploadNotFoundError,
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

@Injectable()
export class DocumentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly storage: ObjectStorage,
    private readonly collections: CollectionsService,
    @Inject(INGESTION) private readonly ingestion: Queue,
  ) {}

  /** A presigned URL for one file. Nothing is stored until `create`. */
  async initiateUpload(
    actor: Actor,
    file: { fileName: string; mimeType: string; sizeBytes: number; contentHash: string },
  ): Promise<UploadTicket> {
    assertUploadable(file.fileName, file.mimeType, file.sizeBytes);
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
    const s3Key = uploadKey(actor, input.uploadId);
    // S3's record of the file, not the client's claims: the type, size and hash it verified.
    const stored = await this.storage.head(s3Key);
    if (!stored?.sha256Base64) throw new UploadNotFoundError();
    const contentType = stored.contentType ?? '';
    assertUploadable(input.fileName, contentType, stored.sizeBytes);

    await this.collections.assertExists(actor.tenantId, input.collectionId);
    if (input.sharing.type === 'groups') {
      await this.assertGroupsExist(actor.tenantId, input.sharing.groupIds);
    }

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

    const [version] = await this.uniqueUpload(() =>
      tx
        .insert(documentVersions)
        .values({
          tenantId: actor.tenantId,
          documentId: document.id,
          version: 1,
          s3Key,
          fileName: input.fileName,
          mimeType: contentType,
          sizeBytes: stored.sizeBytes,
          contentHash: base64ToHex(stored.sha256Base64 ?? ''),
          uploadedBy: actor.userId,
        })
        .returning(),
    );
    if (!version) throw new UploadNotFoundError();

    await tx.insert(documentAcl).values(
      input.sharing.type === 'workspace'
        ? [
            {
              tenantId: actor.tenantId,
              documentId: document.id,
              principalType: 'workspace' as const,
            },
          ]
        : [...new Set(input.sharing.groupIds)].map((groupId) => ({
            tenantId: actor.tenantId,
            documentId: document.id,
            principalType: 'group' as const,
            groupId,
          })),
    );

    const job: IngestDocumentJob = {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      documentId: document.id,
      versionId: version.id,
    };
    // The job id is the version id, so adding it twice queues it once.
    this.tenantDb.afterCommit(() =>
      this.ingestion.add(INGEST_DOCUMENT_JOB, job, { jobId: version.id }),
    );

    return {
      id: document.id,
      title: document.title,
      collectionId: document.collectionId,
      status: version.status,
      fileName: version.fileName,
      sizeBytes: version.sizeBytes,
      createdAt: document.createdAt.toISOString(),
    };
  }

  private async assertGroupsExist(tenantId: string, groupIds: string[]): Promise<void> {
    const wanted = [...new Set(groupIds)];
    const found = await this.tenantDb.tx
      .select({ id: groups.id })
      .from(groups)
      .where(and(eq(groups.tenantId, tenantId), inArray(groups.id, wanted)));
    if (found.length !== wanted.length) throw new InvalidGroupError();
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
