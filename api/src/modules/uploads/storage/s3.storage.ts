import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { StorageProvider, UploadResult } from './storage.interface';

/** Fail explicitly until a real S3 transport is configured; never return fabricated URLs. */
@Injectable()
export class S3StorageProvider implements StorageProvider {
  async upload(_file: Express.Multer.File, _folder?: string): Promise<UploadResult> {
    throw new ServiceUnavailableException('S3 uploads are not available. Use Cloudinary storage.');
  }

  async delete(_publicId: string): Promise<boolean> {
    throw new ServiceUnavailableException('S3 deletion is not available. The file has not been deleted.');
  }
}
