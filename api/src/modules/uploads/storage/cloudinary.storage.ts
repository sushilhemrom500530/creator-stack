import { Injectable, Logger, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { extensionFor } from '../file-content.util';
import { StorageProvider, UploadResult } from './storage.interface';

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/** Large videos can take a while to reach Cloudinary; don't let a stalled request hang forever. */
const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const DESTROY_TIMEOUT_MS = 30 * 1000;

/** Parses `cloudinary://<api_key>:<api_secret>@<cloud_name>`. */
export function parseCloudinaryUrl(url?: string | null): Partial<CloudinaryCredentials> {
  const match = (url || '').trim().match(/^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/);
  return match ? { apiKey: match[1], apiSecret: match[2], cloudName: match[3] } : {};
}

/** Cloudinary request signature: SHA-1 of the alphabetically sorted params followed by the API secret. */
export function signCloudinaryParams(params: Record<string, string | number>, apiSecret: string): string {
  const serialized = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${serialized}${apiSecret}`).digest('hex');
}

/** Small square preview: a cropped image, or a still frame for videos. */
export function buildCloudinaryThumbnailUrl(cloudName: string, resourceType: string, publicId: string): string {
  const transform = 'c_fill,w_400,h_400,g_auto,f_auto,q_auto';
  return resourceType === 'video'
    ? `https://res.cloudinary.com/${cloudName}/video/upload/${transform},so_auto/${publicId}.jpg`
    : `https://res.cloudinary.com/${cloudName}/image/upload/${transform}/${publicId}`;
}

@Injectable()
export class CloudinaryStorageProvider implements StorageProvider {
  private readonly logger = new Logger(CloudinaryStorageProvider.name);

  constructor(private readonly configService: ConfigService) {}

  /** Reads credentials from CLOUDINARY_NAME/API_KEY/API_SECRET, falling back to CLOUDINARY_URL. */
  getCredentials(): CloudinaryCredentials {
    const fromUrl = parseCloudinaryUrl(this.configService.get<string>('CLOUDINARY_URL'));
    const read = (...keys: string[]) =>
      keys.map((k) => this.configService.get<string>(k)).find((v) => typeof v === 'string' && v.trim())?.trim() || '';

    return {
      cloudName:
        read('CLOUDINARY_NAME', 'CLOUDINARY_CLOUD_NAME', 'social.storage.cloudinary.cloudName') || fromUrl.cloudName || '',
      apiKey: read('CLOUDINARY_API_KEY', 'social.storage.cloudinary.apiKey') || fromUrl.apiKey || '',
      apiSecret: read('CLOUDINARY_API_SECRET', 'social.storage.cloudinary.apiSecret') || fromUrl.apiSecret || '',
    };
  }

  private requireCredentials(): CloudinaryCredentials {
    const creds = this.getCredentials();
    if (!creds.cloudName || !creds.apiKey || !creds.apiSecret) {
      this.logger.error('Cloudinary is not configured (CLOUDINARY_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET).');
      throw new ServiceUnavailableException('Media uploads are temporarily unavailable. Please try again later.');
    }
    return creds;
  }

  /**
   * Uploads a file buffer with a signed request to Cloudinary's REST API.
   * The returned `url`/`secureUrl` is Cloudinary's canonical HTTPS link (with file extension), which
   * social platforms can fetch directly. Optimized variants are only used for previews.
   */
  async upload(file: Express.Multer.File, folder = 'creator-stack'): Promise<UploadResult> {
    const { cloudName, apiKey, apiSecret } = this.requireCredentials();

    const resourceType = file.mimetype.startsWith('video/') || file.mimetype.startsWith('audio/') ? 'video'
      : file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf' ? 'image' : 'raw';
    const timestamp = Math.floor(Date.now() / 1000);
    const signed = { folder, timestamp, unique_filename: 'true', use_filename: 'false' };

    const formData = new FormData();
    formData.append('file', new Blob([new Uint8Array(file.buffer.buffer as ArrayBuffer, file.buffer.byteOffset, file.buffer.length)], { type: file.mimetype }), `upload${extensionFor(file.mimetype)}`);
    formData.append('api_key', apiKey);
    formData.append('timestamp', String(timestamp));
    formData.append('folder', folder);
    formData.append('unique_filename', 'true');
    formData.append('use_filename', 'false');
    formData.append('signature', signCloudinaryParams(signed, apiSecret));

    let response: Response;
    try {
      response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`, {
        method: 'POST',
        body: formData,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
    } catch (error: any) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      this.logger.error(`Cloudinary upload request failed: ${error?.message}`);
      throw new ServiceUnavailableException(
        timedOut ? 'The upload took too long. Please try again.' : 'Could not reach the media server. Please try again.',
      );
    }

    const data: any = await response.json().catch(() => null);
    if (!response.ok || !data || data.error || !data.secure_url || !data.public_id) {
      const reason = data?.error?.message || `HTTP ${response.status}`;
      this.logger.error(`Cloudinary upload rejected (${response.status}): ${reason}`);
      // 4xx from Cloudinary describe the file (too large, unsupported, corrupt) and are safe to show.
      if (response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 403) {
        throw new BadRequestException(`Upload rejected: ${reason}`);
      }
      throw new ServiceUnavailableException('The media server could not store this file. Please try again.');
    }

    const finalType = (data.resource_type || resourceType) as 'image' | 'video' | 'raw';
    this.logger.log(`Uploaded to Cloudinary: ${data.public_id} (${finalType}, ${data.bytes ?? file.size} bytes)`);

    return {
      publicId: data.public_id,
      url: data.secure_url,
      secureUrl: data.secure_url,
      thumbnailUrl: file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')
        ? buildCloudinaryThumbnailUrl(cloudName, finalType, data.public_id) : undefined,
      format: data.format || (finalType === 'video' ? 'mp4' : 'jpg'),
      resourceType: finalType,
      bytes: data.bytes || file.size,
      width: data.width,
      height: data.height,
      duration: data.duration,
    };
  }

  /**
   * Deletes an asset from Cloudinary. Returns false (never throws) so callers can still clean up records.
   */
  async delete(publicId: string, resourceType: string = 'image'): Promise<boolean> {
    const { cloudName, apiKey, apiSecret } = this.getCredentials();
    if (!cloudName || !apiKey || !apiSecret) return false;

    const timestamp = Math.floor(Date.now() / 1000);
    const formData = new FormData();
    formData.append('public_id', publicId);
    formData.append('api_key', apiKey);
    formData.append('timestamp', String(timestamp));
    formData.append('invalidate', 'true');
    formData.append('signature', signCloudinaryParams({ public_id: publicId, timestamp, invalidate: 'true' }, apiSecret));

    try {
      const type = resourceType === 'video' || resourceType === 'raw' ? resourceType : 'image';
      const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${type}/destroy`, {
        method: 'POST',
        body: formData,
        signal: AbortSignal.timeout(DESTROY_TIMEOUT_MS),
      });
      const data: any = await response.json().catch(() => null);
      return data?.result === 'ok' || data?.result === 'not found';
    } catch (error: any) {
      this.logger.warn(`Cloudinary delete failed for [${publicId}]: ${error?.message}`);
      return false;
    }
  }
}
