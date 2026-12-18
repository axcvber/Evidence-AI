import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface ObjectStorageOptions {
  /** Unset for AWS; set for MinIO and other S3-compatible stores. */
  endpoint?: string | undefined;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface PresignedUpload {
  url: string;
  /** Headers the client must send with the PUT, exactly as given (they are signed). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StoredObject {
  sizeBytes: number;
  contentType: string | undefined;
  /** SHA-256 S3 verified when the object was written, base64. */
  sha256Base64: string | undefined;
}

const UPLOAD_URL_TTL_SECONDS = 15 * 60;

/** The document bucket. Clients only ever get presigned URLs; credentials stay here. */
export class ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(options: ObjectStorageOptions) {
    this.bucket = options.bucket;
    this.client = new S3Client({
      ...(options.endpoint && { endpoint: options.endpoint }),
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
      // Otherwise the SDK adds its own CRC32 checksum to every PUT, which a presigned URL used
      // by a browser cannot send. We sign our own SHA-256 instead.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  /**
   * A URL the browser can PUT one file to. The type, size and SHA-256 are part of the
   * signature, so S3 refuses any other file.
   */
  async presignUpload(
    key: string,
    file: { contentType: string; sizeBytes: number; sha256Base64: string },
  ): Promise<PresignedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: file.contentType,
      ContentLength: file.sizeBytes,
      ChecksumSHA256: file.sha256Base64,
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: UPLOAD_URL_TTL_SECONDS,
      signableHeaders: new Set(['content-type', 'content-length']),
      // Kept as a header (not a query parameter) so S3 checks the body against it.
      unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
    });
    return {
      url,
      headers: { 'Content-Type': file.contentType, 'x-amz-checksum-sha256': file.sha256Base64 },
      expiresAt: new Date(Date.now() + UPLOAD_URL_TTL_SECONDS * 1000),
    };
  }

  /** What S3 knows about an object, or null when there is none. */
  async head(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key, ChecksumMode: 'ENABLED' }),
      );
      return {
        sizeBytes: result.ContentLength ?? 0,
        contentType: result.ContentType,
        sha256Base64: result.ChecksumSHA256,
      };
    } catch (error) {
      if (error instanceof NotFound) return null;
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
        return null;
      throw error;
    }
  }

  /** Deletes objects; keys that don't exist are ignored. */
  async delete(keys: string[]): Promise<void> {
    // S3 takes at most 1,000 keys per request.
    for (let i = 0; i < keys.length; i += 1000) {
      await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
        }),
      );
    }
  }

  /** Copies an object inside the bucket, server-side (the bytes never pass through here). */
  async copy(fromKey: string, toKey: string): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: toKey,
        // Bucket and key, URL-encoded except for the slashes between path segments.
        CopySource: `${this.bucket}/${fromKey}`.split('/').map(encodeURIComponent).join('/'),
      }),
    );
  }

  /** Deletes every object whose key starts with `prefix`; returns how many there were. */
  async deletePrefix(prefix: string): Promise<number> {
    if (!prefix.endsWith('/')) throw new Error('A prefix to delete must end with "/"');
    let deleted = 0;
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      const keys = (page.Contents ?? []).flatMap((object) => (object.Key ? [object.Key] : []));
      await this.delete(keys);
      deleted += keys.length;
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return deleted;
  }

  destroy(): void {
    this.client.destroy();
  }
}
