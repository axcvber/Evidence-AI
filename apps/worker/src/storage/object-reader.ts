import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

export interface ObjectReaderOptions {
  /** Unset for AWS; set for MinIO and other S3-compatible stores. */
  endpoint?: string | undefined;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

/** Reads uploaded files from the document bucket. The worker never writes to it. */
export class ObjectReader {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(options: ObjectReaderOptions) {
    this.bucket = options.bucket;
    this.client = new S3Client({
      ...(options.endpoint && { endpoint: options.endpoint }),
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    });
  }

  async read(key: string): Promise<Uint8Array> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!result.Body) throw new Error(`Object ${key} has no body`);
    return result.Body.transformToByteArray();
  }

  destroy(): void {
    this.client.destroy();
  }
}
