import { Types } from 'mongoose';
import { UploadsService } from '../src/modules/uploads/uploads.service';
import { Media, MediaSchema } from '../src/modules/uploads/schemas/media.schema';
import { createNotificationFixture, NotificationFixture } from './notifications.fixture';

jest.setTimeout(60000);
describe('media library persistence and deletion', () => {
  let f: NotificationFixture;
  let service: UploadsService;
  let media: ReturnType<NotificationFixture['connection']['model']>;
  const storage = { delete: jest.fn(), upload: jest.fn() };
  beforeAll(async () => {
    f = await createNotificationFixture();
    media = f.connection.model(Media.name, MediaSchema);
    service = new UploadsService(media as never, f.models.Workspace as never, storage as never, {} as never, f.models.Post as never);
  });
  beforeEach(async () => { await f.reset(); await media.deleteMany({}); storage.delete.mockReset().mockResolvedValue(true); });
  afterAll(async () => { await f?.close(); });
  const add = (mimeType = 'image/png', originalName = 'Campaign [final].png') => media.create({ workspaceId: f.workspaceId, userId: f.ownerId, provider: 'cloudinary', publicId: 'test-asset', url: 'https://example.invalid/asset', secureUrl: 'https://example.invalid/asset', fileName: originalName, originalName, mimeType, resourceType: 'image', size: 1024 });

  it('makes composer uploads immediately available in the workspace gallery', async () => {
    storage.upload.mockResolvedValue({ publicId: 'stored-photo', url: 'https://example.invalid/photo.png', secureUrl: 'https://example.invalid/photo.png', resourceType: 'image', bytes: 4 });
    const uploaded = await service.uploadFile({ originalname: 'Composer photo.png', mimetype: 'image/png', size: 4, buffer: Buffer.from('test') } as Express.Multer.File, f.workspaceId.toString(), f.ownerId.toString());
    const gallery = await service.findAll(f.workspaceId.toString(), f.ownerId.toString(), {});
    expect(gallery.data[0]._id.toString()).toBe(uploaded._id.toString());
    expect(gallery.data[0].originalName).toBe('Composer photo.png');
  });

  it('escapes literal searches, classifies PDFs by MIME type and reports storage totals', async () => {
    await add(); await add('application/pdf', 'Report.pdf');
    const query = await service.findAll(f.workspaceId.toString(), f.ownerId.toString(), { search: '[final]' });
    expect(query.meta.total).toBe(1);
    const documents = await service.findAll(f.workspaceId.toString(), f.ownerId.toString(), { resourceType: 'raw' });
    expect(documents.data[0].originalName).toBe('Report.pdf');
    expect(await service.summary(f.workspaceId.toString(), f.ownerId.toString())).toEqual({ total: 2, bytes: 2048, images: 1, videos: 0, documents: 1 });
  });

  it('blocks unauthorized deletion and preserves the record when storage fails', async () => {
    const file = await add();
    await expect(service.deleteMedia(file._id.toString(), f.otherId.toString())).rejects.toThrow('Workspace access denied');
    expect(storage.delete).not.toHaveBeenCalled();
    storage.delete.mockResolvedValue(false);
    await expect(service.deleteMedia(file._id.toString(), f.ownerId.toString())).rejects.toThrow('remains in your library');
    expect((await media.findById(file._id))?.isDeleted).toBe(false);
    storage.delete.mockResolvedValue(true);
    await service.deleteMedia(file._id.toString(), f.ownerId.toString());
    expect((await media.findById(file._id))?.isDeleted).toBe(true);
    expect((await service.findAll(f.workspaceId.toString(), f.ownerId.toString(), {})).meta.total).toBe(0);
  });

  it('protects pending posts, including platform-specific media overrides', async () => {
    const file = await add();
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Scheduled', status: 'scheduled', scheduledAt: new Date(Date.now() + 86400000), targets: [{ accountId: f.accountId, platform: 'facebook', mediaOverrides: [file.secureUrl] }] });
    await expect(service.deleteMedia(file._id.toString(), f.ownerId.toString())).rejects.toThrow('unfinished post');
    expect(storage.delete).not.toHaveBeenCalled();
    expect((await media.findById(file._id))?.isDeleted).toBe(false);
  });
});
