import { ConfigService } from '@nestjs/config';
import { CloudinaryStorageProvider } from './cloudinary.storage';

describe('Cloudinary library file routing', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  it.each([
    ['image/png', 'image', true], ['application/pdf', 'image', false],
    ['video/mp4', 'video', true], ['audio/mpeg', 'video', false],
    ['text/csv', 'raw', false], ['application/zip', 'raw', false],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'raw', false],
  ])('stores %s using %s and only generates visual previews for visual media', async (mimetype, resourceType, thumbnail) => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({
      public_id: 'workspace/file', secure_url: 'https://example.invalid/file', resource_type: resourceType, bytes: 4,
    }) });
    global.fetch = fetchMock;
    const service = new CloudinaryStorageProvider(new ConfigService({
      CLOUDINARY_NAME: 'test-cloud', CLOUDINARY_API_KEY: 'test-key', CLOUDINARY_API_SECRET: 'test-secret',
    }));
    const result = await service.upload({ mimetype, originalname: 'file', buffer: Buffer.from('test'), size: 4 } as Express.Multer.File);
    expect(fetchMock.mock.calls[0][0]).toBe(`https://api.cloudinary.com/v1_1/test-cloud/${resourceType}/upload`);
    expect(result.resourceType).toBe(resourceType);
    expect(Boolean(result.thumbnailUrl)).toBe(thumbnail);
    await service.delete(result.publicId, result.resourceType);
    expect(fetchMock.mock.calls[1][0]).toBe(`https://api.cloudinary.com/v1_1/test-cloud/${resourceType}/destroy`);
  });
});
