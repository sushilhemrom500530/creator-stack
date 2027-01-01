import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UploadsService } from './uploads.service';
import { UploadsController } from './uploads.controller';
import { UploadSlotsInterceptor } from './upload-slots.interceptor';
import { Media, MediaSchema } from './schemas/media.schema';
import { Workspace, WorkspaceSchema } from '../workspaces/schemas/workspace.schema';
import { CloudinaryStorageProvider } from './storage/cloudinary.storage';
import { S3StorageProvider } from './storage/s3.storage';
import { Post, PostSchema } from '../posts/schemas/post.schema';
import { SocialAccount, SocialAccountSchema } from '../social-accounts/schemas/social-account.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Media.name, schema: MediaSchema },
      { name: Workspace.name, schema: WorkspaceSchema },
      { name: Post.name, schema: PostSchema },
      { name: SocialAccount.name, schema: SocialAccountSchema },
    ]),
  ],
  controllers: [UploadsController],
  providers: [UploadSlotsInterceptor, UploadsService, CloudinaryStorageProvider, S3StorageProvider],
  exports: [UploadsService, CloudinaryStorageProvider, S3StorageProvider],
})
export class UploadsModule {}
