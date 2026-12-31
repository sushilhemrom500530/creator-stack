import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  ServiceUnavailableException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Media, MediaDocument } from './schemas/media.schema';
import { CloudinaryStorageProvider } from './storage/cloudinary.storage';
import { S3StorageProvider } from './storage/s3.storage';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { Post, PostDocument, PostStatus } from '../posts/schemas/post.schema';
import { SocialAccount, SocialAccountDocument, SocialPlatform } from '../social-accounts/schemas/social-account.schema';

export interface FileValidationOptions {
  allowedMimeTypes?: string[];
  maxSizeBytes?: number;
}

/** Hard cap per file; also enforced while streaming by the upload interceptors (UPLOAD_LIMITS). */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const UPLOAD_LIMITS = { fileSize: MAX_UPLOAD_BYTES } as const;

const ROOT_FOLDER = 'creator-stack';

/**
 * Storage folder for a workspace's media: `creator-stack/<workspaceId>[/<sub>]`.
 * The optional client-supplied sub-folder is reduced to safe path segments, so uploads can never
 * escape the workspace's folder.
 */
export function resolveUploadFolder(workspaceId: string, requested?: string | null): string {
  const segments = (requested || '')
    .split('/')
    .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
    .filter((s) => s && s !== ROOT_FOLDER)
    .slice(0, 3);
  return [ROOT_FOLDER, workspaceId, ...segments].join('/');
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly defaultAllowedMimes = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-m4v',
    'application/pdf',
    'audio/mpeg',
    'audio/mp4',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'text/plain',
    'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip',
  ];
  private readonly defaultMaxSize = MAX_UPLOAD_BYTES;

  constructor(
    @InjectModel(Media.name) private readonly mediaModel: Model<MediaDocument>,
    @InjectModel(Workspace.name) private readonly workspaceModel: Model<WorkspaceDocument>,
    private readonly cloudinaryStorage: CloudinaryStorageProvider,
    private readonly s3Storage: S3StorageProvider,
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
  ) {}

  private async verifyWorkspaceAccess(workspaceId: string, userId: string): Promise<WorkspaceDocument> {
    if (!workspaceId || !Types.ObjectId.isValid(workspaceId)) {
      throw new BadRequestException('A valid workspace is required. Please reload the page and try again.');
    }
    const userObjectId = new Types.ObjectId(userId);
    const workspace = await this.workspaceModel.findOne({
      _id: new Types.ObjectId(workspaceId),
      $or: [{ ownerId: userObjectId }, { 'members.userId': userObjectId }],
      isDeleted: false,
    });

    if (!workspace) {
      throw new ForbiddenException('Workspace access denied.');
    }
    return workspace;
  }

  /**
   * High performance file upload pipeline to Cloudinary or S3.
   */
  async uploadFile(
    file: Express.Multer.File,
    workspaceId: string,
    userId: string,
    provider: 'cloudinary' | 's3' = 'cloudinary',
    folder?: string,
    tags: string[] = [],
  ): Promise<MediaDocument> {
    if (!file || !file.buffer || file.size === 0) {
      throw new BadRequestException('No file provided for upload, or the file is empty.');
    }

    await this.verifyWorkspaceAccess(workspaceId, userId);

    // Validate MIME type
    if (!this.defaultAllowedMimes.includes(file.mimetype)) {
      throw new BadRequestException(
        `${file.originalname}: unsupported file type (${file.mimetype || 'unknown'}). Choose an image, video, audio file, PDF, Office document, text file or ZIP archive.`,
      );
    }

    // Validate file size
    if (file.size > this.defaultMaxSize) {
      throw new BadRequestException(
        `File size (${(file.size / (1024 * 1024)).toFixed(1)}MB) exceeds maximum limit of 100MB.`,
      );
    }

    // Dispatch to requested storage provider
    const storageProvider = provider === 's3' ? this.s3Storage : this.cloudinaryStorage;
    const result = await storageProvider.upload(file, resolveUploadFolder(workspaceId, folder));

    // Save metadata in database
    const media = new this.mediaModel({
      workspaceId: new Types.ObjectId(workspaceId),
      userId: new Types.ObjectId(userId),
      provider,
      publicId: result.publicId,
      url: result.url,
      secureUrl: result.secureUrl,
      thumbnailUrl: result.thumbnailUrl || result.secureUrl,
      fileName: result.publicId.split('/').pop() || file.originalname,
      originalName: file.originalname,
      mimeType: file.mimetype,
      resourceType: result.resourceType,
      size: result.bytes,
      width: result.width,
      height: result.height,
      duration: result.duration,
      tags,
    });

    const saved = await media.save();
    this.logger.log(`Saved media record [${saved._id}] via ${provider} -> ${result.url}`);
    return saved;
  }

  /**
   * High performance multiple files batch upload pipeline.
   */
  async uploadMultipleFiles(
    files: Express.Multer.File[],
    workspaceId: string,
    userId: string,
    provider: 'cloudinary' | 's3' = 'cloudinary',
    folder?: string,
  ): Promise<MediaDocument[]> {
    if (!files || files.length === 0) {
      throw new BadRequestException('No files provided for batch upload.');
    }

    await this.verifyWorkspaceAccess(workspaceId, userId);

    // Upload all files concurrently in parallel
    const uploadPromises = files.map((file) =>
      this.uploadFile(file, workspaceId, userId, provider, folder),
    );

    return Promise.all(uploadPromises);
  }

  /**
   * Retrieves paginated media gallery for the workspace.
   */
  async findAll(
    workspaceId: string,
    userId: string,
    filter: { accountId?: string; platform?: string; resourceType?: string; search?: string; page?: number; limit?: number },
  ) {
    await this.verifyWorkspaceAccess(workspaceId, userId);

    const query = await this.mediaScope(workspaceId, filter.accountId, filter.platform);

    if (filter.resourceType && filter.resourceType !== 'all') {
      query.mimeType = filter.resourceType === 'raw' ? { $not: /^(image|video)\// } : { $regex: `^${filter.resourceType}/` };
    }

    if (filter.search) {
      query.originalName = { $regex: filter.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }

    const page = Math.max(1, Math.floor(filter.page || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(filter.limit || 24)));
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.mediaModel
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate('userId', 'name email avatar')
        .exec(),
      this.mediaModel.countDocuments(query),
    ]);

    return {
      data: items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Deletes media asset from storage provider and soft deletes from database.
   */
  async deleteMedia(id: string, userId: string): Promise<{ message: string }> {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid media ID.');
    const media = await this.mediaModel.findOne({ _id: new Types.ObjectId(id), isDeleted: false });
    if (!media) throw new NotFoundException('Media item not found.');

    await this.verifyWorkspaceAccess(media.workspaceId.toString(), userId);

    const inUse = await this.posts.exists({ workspaceId: media.workspaceId, isDeleted: false,
      status: { $in: [PostStatus.DRAFT, PostStatus.SCHEDULED, PostStatus.PUBLISHING, PostStatus.PARTIALLY_PUBLISHED, PostStatus.AWAITING_SHARE, PostStatus.FAILED] },
      $or: [{ mediaUrls: { $in: [media.url, media.secureUrl] } }, { 'targets.mediaOverrides': { $in: [media.url, media.secureUrl] } }],
    });
    if (inUse) throw new ConflictException('This file is attached to an unfinished post. Remove it from the post or archive the post before deleting the file.');

    // Delete from storage provider
    let deleted = false;
    try {
      if (media.provider === 'cloudinary') {
        deleted = await this.cloudinaryStorage.delete(media.publicId, media.resourceType);
      } else if (media.provider === 's3') {
        deleted = await this.s3Storage.delete(media.publicId);
      }
    } catch (err: any) {
      this.logger.warn(`Storage delete error for [${media.publicId}]: ${err.message}`);
    }
    if (!deleted) throw new ServiceUnavailableException('The storage provider could not delete this file. It remains in your library; please try again.');

    media.isDeleted = true;
    media.deletedAt = new Date();
    await media.save();

    this.logger.log(`Deleted media record [${id}]`);
    return { message: 'Media deleted successfully.' };
  }

  private async mediaScope(workspaceId: string, accountId?: string, platform?: string): Promise<Record<string, any>> {
    const scope = { workspaceId: new Types.ObjectId(workspaceId), isDeleted: false };
    if (accountId === undefined && !platform) return scope;
    if (accountId !== undefined && !Types.ObjectId.isValid(accountId)) throw new BadRequestException('Invalid account ID.');
    if (platform && !Object.values(SocialPlatform).includes(platform as SocialPlatform)) throw new BadRequestException('Invalid platform.');
    const accounts = await this.accounts.find({ ...scope, ...(accountId ? { _id: new Types.ObjectId(accountId) } : {}), ...(platform ? { platform: platform as SocialPlatform } : {}) }).select('_id').lean();
    if (accountId && !accounts.length) {
      throw new NotFoundException('Connected account not found in this workspace.');
    }
    // Uploads remain shared; account associations come from effective post media.
    const accountIds = accounts.map((a) => a._id);
    const ids = new Set(accountIds.map(String));
    const posts = await this.posts.find({ ...scope, 'targets.accountId': { $in: accountIds } })
      .select('mediaUrls targets.accountId targets.mediaOverrides').lean().exec();
    const urls = new Set<string>();
    for (const post of posts) {
      for (const target of post.targets) {
        if (!ids.has(target.accountId.toString())) continue;
        for (const url of target.mediaOverrides?.length ? target.mediaOverrides : post.mediaUrls || []) urls.add(url);
      }
    }
    return { ...scope, $or: [{ url: { $in: [...urls] } }, { secureUrl: { $in: [...urls] } }] };
  }

  async summary(workspaceId: string, userId: string, accountId?: string, platform?: string) {
    await this.verifyWorkspaceAccess(workspaceId, userId);
    const rows = await this.mediaModel.aggregate([
      { $match: await this.mediaScope(workspaceId, accountId, platform) },
      { $group: { _id: null, total: { $sum: 1 }, bytes: { $sum: '$size' },
        images: { $sum: { $cond: [{ $regexMatch: { input: '$mimeType', regex: '^image/' } }, 1, 0] } },
        videos: { $sum: { $cond: [{ $regexMatch: { input: '$mimeType', regex: '^video/' } }, 1, 0] } },
      } },
    ]);
    const row = rows[0] || { total: 0, bytes: 0, images: 0, videos: 0 };
    return { total: row.total, bytes: row.bytes, images: row.images, videos: row.videos, documents: row.total - row.images - row.videos };
  }
}
