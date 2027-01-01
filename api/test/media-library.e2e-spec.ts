import 'reflect-metadata';
import { Model, Types } from 'mongoose';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GalleryQueryDto } from '../src/modules/uploads/gallery-query.dto';
import { UploadsService } from '../src/modules/uploads/uploads.service';
import { Media, MediaSchema } from '../src/modules/uploads/schemas/media.schema';
import { createNotificationFixture, NotificationFixture } from './notifications.fixture';

jest.setTimeout(60000);
describe('media account query validation', () => {
  it('accepts an optional account and rejects malformed account filters', async () => {
    const workspaceId = new Types.ObjectId().toString();
    expect(await validate(plainToInstance(GalleryQueryDto, { workspaceId }))).toHaveLength(0);
    expect(await validate(plainToInstance(GalleryQueryDto, { workspaceId, accountId: new Types.ObjectId().toString() }))).toHaveLength(0);
    for (const accountId of ['', 'bad', { $ne: null }, ['bad']]) {
      expect((await validate(plainToInstance(GalleryQueryDto, { workspaceId, accountId }))).some((error) => error.property === 'accountId')).toBe(true);
    }
  });
});
describe('media library persistence and deletion', () => {
  let f: NotificationFixture;
  let service: UploadsService;
  let media: Model<Media>;
  const storage = { delete: jest.fn(), upload: jest.fn() };
  beforeAll(async () => {
    f = await createNotificationFixture();
    media = f.connection.model<Media>(Media.name, MediaSchema);
    service = new UploadsService(media as never, f.models.Workspace as never, storage as never, {} as never, f.models.Post as never, f.models.SocialAccount as never);
  });
  beforeEach(async () => { await f.reset(); await media.deleteMany({}); storage.delete.mockReset().mockResolvedValue(true); });
  afterAll(async () => { await f?.close(); });
  const add = (mimeType = 'image/png', originalName = 'Campaign [final].png') => media.create({ workspaceId: f.workspaceId, userId: f.ownerId, provider: 'cloudinary', publicId: 'test-asset', url: 'https://example.invalid/asset', secureUrl: 'https://example.invalid/asset', fileName: originalName, originalName, mimeType, resourceType: 'image', size: 1024 });

  it('scopes category totals to connected accounts and deduplicates media shared by multiple accounts', async () => {
    const second = new Types.ObjectId(), instagram = new Types.ObjectId();
    for (const [id, platform] of [[second, 'facebook'], [instagram, 'instagram']] as const) await f.models.SocialAccount.create({ _id: id, workspaceId: f.workspaceId, userId: f.ownerId, platform, platformAccountId: id.toString(), accountName: 'Page', accessTokenEncrypted: 'test' });
    const shared = await add();
    await media.create({ ...shared.toObject(), _id: new Types.ObjectId(), publicId: 'other', url: 'https://example.invalid/instagram', secureUrl: 'https://example.invalid/instagram' });
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Shared media', mediaUrls: [shared.url], targets: [
      { accountId: f.accountId, platform: 'facebook', status: 'pending' },
      { accountId: second, platform: 'facebook', status: 'pending' },
      { accountId: instagram, platform: 'instagram', status: 'pending', mediaOverrides: ['https://example.invalid/instagram'] },
    ] });
    const args = [f.workspaceId.toString(), f.ownerId.toString()] as const;
    expect((await service.findAll(...args, { platform: 'facebook' })).data.map((row) => row.url)).toEqual([shared.url]);
    expect(await service.summary(...args, undefined, 'facebook')).toMatchObject({ total: 1, bytes: 1024 });
    await expect(service.findAll(...args, { platform: 'facebook', accountId: instagram.toString() })).rejects.toThrow('not found');
    await f.models.SocialAccount.updateMany({ platform: 'facebook' }, { isDeleted: true });
    expect((await service.findAll(...args, { platform: 'facebook' })).meta.total).toBe(0);
  });

  it('makes composer uploads immediately available in the workspace gallery', async () => {
    storage.upload.mockResolvedValue({ publicId: 'stored-photo', url: 'https://example.invalid/photo.png', secureUrl: 'https://example.invalid/photo.png', resourceType: 'image', bytes: 4 });
    const uploaded = await service.uploadFile({ originalname: 'Composer photo.png', mimetype: 'image/png', size: 8, buffer: Buffer.from('89504e470d0a1a0a', 'hex') } as Express.Multer.File, f.workspaceId.toString(), f.ownerId.toString());
    const gallery = await service.findAll(f.workspaceId.toString(), f.ownerId.toString(), {});
    expect(gallery.data[0]._id.toString()).toBe(uploaded._id.toString());
    expect(gallery.data[0].originalName).toBe('Composer photo.png');
  });

  it.each(['audio/mpeg', 'text/csv', 'application/zip', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])('retains %s uploads in the library and other-files totals', async (mimetype) => {
    storage.upload.mockResolvedValue({ publicId: 'stored-file', url: 'https://example.invalid/file', secureUrl: 'https://example.invalid/file', resourceType: mimetype.startsWith('audio/') ? 'video' : 'raw', bytes: 4 });
    await service.uploadFile({ originalname: 'Library file', mimetype, size: 5, buffer: Buffer.from(mimetype === 'audio/mpeg' ? 'ID3\x04\0' : mimetype === 'text/csv' ? 'a,b\n1' : 'PK\x03\x04\0', 'latin1') } as Express.Multer.File, f.workspaceId.toString(), f.ownerId.toString());
    const gallery = await service.findAll(f.workspaceId.toString(), f.ownerId.toString(), { resourceType: 'raw' });
    expect(gallery.data[0].mimeType).toBe(mimetype);
    expect(await service.summary(f.workspaceId.toString(), f.ownerId.toString())).toMatchObject({ total: 1, documents: 1, images: 0, videos: 0 });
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

  it('scopes effective target media and totals without changing shared uploads', async () => {
    const shared = await add();
    const override = await add('application/pdf', 'Override.pdf');
    override.url = override.secureUrl = 'https://example.invalid/override'; await override.save();
    const otherAccount = new Types.ObjectId();
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Multi target',
      mediaUrls: [shared.url], targets: [
        { accountId: f.accountId, platform: 'facebook', mediaOverrides: [override.secureUrl] },
        { accountId: otherAccount, platform: 'instagram', mediaOverrides: [shared.url] },
      ] });
    const args = [f.workspaceId.toString(), f.ownerId.toString()] as const;
    const accountId = f.accountId.toString();
    const scoped = await service.findAll(...args, { accountId, limit: 1 });
    expect(scoped.meta.total).toBe(1);
    expect(scoped.data[0]._id.toString()).toBe(override._id.toString());
    expect(await service.summary(...args, accountId)).toEqual({ total: 1, bytes: 1024, images: 0, videos: 0, documents: 1 });
    expect((await service.findAll(...args, { accountId, resourceType: 'image' })).meta.total).toBe(0);
    expect((await service.findAll(...args, {})).meta.total).toBe(2);
    // Even a matching URL in another workspace must never enter the account view.
    await media.create({ ...override.toObject(), _id: new Types.ObjectId(), workspaceId: new Types.ObjectId() });
    expect((await service.findAll(...args, { accountId })).meta.total).toBe(1);
    await f.models.Post.updateMany({}, { $set: { 'targets.0.mediaOverrides': [] } });
    expect((await service.findAll(...args, { accountId })).data[0]._id.toString()).toBe(shared._id.toString());
    await f.models.Post.updateMany({}, { $set: { isDeleted: true } });
    expect((await service.findAll(...args, { accountId })).meta.total).toBe(0);
  });

  it('rejects invalid, foreign, deleted accounts and unauthorized workspace access', async () => {
    const args = [f.workspaceId.toString(), f.ownerId.toString()] as const;
    await expect(service.findAll(...args, { accountId: 'bad' })).rejects.toThrow('Invalid account');
    await expect(service.summary(...args, new Types.ObjectId().toString())).rejects.toThrow('not found');
    await expect(service.findAll(f.workspaceId.toString(), f.otherId.toString(), { accountId: f.accountId.toString() })).rejects.toThrow('access denied');
    await f.models.SocialAccount.updateOne({ _id: f.accountId }, { workspaceId: new Types.ObjectId() });
    await expect(service.findAll(...args, { accountId: f.accountId.toString() })).rejects.toThrow('not found');
    await f.models.SocialAccount.updateOne({ _id: f.accountId }, { workspaceId: f.workspaceId, isDeleted: true });
    await expect(service.summary(...args, f.accountId.toString())).rejects.toThrow('not found');
  });
});
