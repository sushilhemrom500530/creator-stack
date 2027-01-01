import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import { extensionFor } from '../file-content.util';
import { StorageProvider, UploadResult } from './storage.interface';

/**
 * Amazon S3, or a compatible service through AWS_S3_ENDPOINT.
 * Files need a public address, because social platforms download them: allow public reads on the bucket,
 * or put a CDN in front of it and set AWS_S3_PUBLIC_URL.
 */
@Injectable()
export class S3StorageProvider implements StorageProvider {
  private readonly logger = new Logger(S3StorageProvider.name);
  private client?: S3Client;

  constructor(private readonly config: ConfigService) {}

  private connect() {
    const read = (key: string) => this.config.get<string>(key)?.trim() || '';
    const bucket = read('AWS_S3_BUCKET');
    const region = read('AWS_REGION');
    const endpoint = read('AWS_S3_ENDPOINT');
    const publicUrl = (read('AWS_S3_PUBLIC_URL') || (endpoint ? '' : `https://${bucket}.s3.${region}.amazonaws.com`)).replace(/\/+$/, '');
    if (!bucket || !region || !publicUrl) {
      this.logger.error('S3 is not configured (AWS_S3_BUCKET, AWS_REGION, and AWS_S3_PUBLIC_URL when AWS_S3_ENDPOINT is set).');
      throw new ServiceUnavailableException('Media uploads are temporarily unavailable. Please try again later.');
    }
    const accessKeyId = read('AWS_ACCESS_KEY_ID');
    this.client ??= new S3Client({
      region, ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      // Without keys the SDK uses the server's own role, which is safer than long-lived keys.
      ...(accessKeyId ? { credentials: { accessKeyId, secretAccessKey: read('AWS_SECRET_ACCESS_KEY') } } : {}),
    });
    return { client: this.client, bucket, publicUrl };
  }

  async upload(file: Express.Multer.File, folder = 'creator-stack'): Promise<UploadResult> {
    const { client, bucket, publicUrl } = this.connect();
    const extension = extensionFor(file.mimetype);
    const key = `${folder}/${randomUUID()}${extension}`;
    const visual = /^(image|video)\//.test(file.mimetype);
    try {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: file.buffer, ContentType: file.mimetype, CacheControl: 'public, max-age=31536000, immutable',
        // Documents are downloaded rather than opened on the storage address.
        ...(visual ? {} : { ContentDisposition: 'attachment' }),
      }));
    } catch (error: any) {
      this.logger.error(`S3 upload failed: ${error.name}: ${error.message}`);
      throw new ServiceUnavailableException('The media server could not store this file. Please try again.');
    }
    const url = `${publicUrl}/${key}`;
    return {
      publicId: key, url, secureUrl: url, thumbnailUrl: file.mimetype.startsWith('image/') ? url : undefined, format: extension.slice(1),
      resourceType: file.mimetype.startsWith('image/') ? 'image' : /^(video|audio)\//.test(file.mimetype) ? 'video' : 'raw', bytes: file.size,
    };
  }

  async delete(publicId: string): Promise<boolean> {
    const { client, bucket } = this.connect();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: publicId }));
    return true;
  }
}
