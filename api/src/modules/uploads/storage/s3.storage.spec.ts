import { ConfigService } from '@nestjs/config';
import { S3Client } from '@aws-sdk/client-s3';
import { S3StorageProvider } from './s3.storage';

const file = (originalname: string, mimetype: string) => ({ originalname, mimetype, size: 4, buffer: Buffer.from('data') }) as Express.Multer.File;
const storage = (env: Record<string, string>) => new S3StorageProvider(new ConfigService(env));
const env = { AWS_S3_BUCKET: 'acme', AWS_REGION: 'eu-west-1' };

describe('S3StorageProvider', () => {
  let send: jest.SpyInstance;
  beforeEach(() => { send = jest.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never); });
  afterEach(() => jest.restoreAllMocks());

  it('stores a picture under an unguessable name and returns its public address', async () => {
    const result = await storage(env).upload(file('../My Photo.PNG', 'image/png'), 'team');
    const input = send.mock.calls[0][0].input;
    expect(input).toMatchObject({ Bucket: 'acme', ContentType: 'image/png', Body: Buffer.from('data') });
    expect(input.ContentDisposition).toBeUndefined();
    expect(input.Key).toMatch(/^team\/[0-9a-f-]{36}\.png$/);
    expect(result).toMatchObject({ publicId: input.Key, secureUrl: `https://acme.s3.eu-west-1.amazonaws.com/${input.Key}`, resourceType: 'image', bytes: 4 });
  });

  it('serves documents as downloads, through the configured public address', async () => {
    const result = await storage({ ...env, AWS_S3_ENDPOINT: 'https://s3.example.test', AWS_S3_PUBLIC_URL: 'https://cdn.example.test/' }).upload(file('terms.html', 'text/html'));
    expect(send.mock.calls[0][0].input.ContentDisposition).toBe('attachment');
    expect(result.url).toMatch(/^https:\/\/cdn\.example\.test\/creator-stack\//);
  });

  it('deletes by key, and lets a failure reach the caller so the library keeps the file', async () => {
    await expect(storage(env).delete('team/a.png')).resolves.toBe(true);
    expect(send.mock.calls[0][0].input).toEqual({ Bucket: 'acme', Key: 'team/a.png' });
    send.mockRejectedValueOnce(new Error('AccessDenied'));
    await expect(storage(env).delete('team/a.png')).rejects.toThrow();
  });

  it.each([[{}], [{ ...env, AWS_S3_ENDPOINT: 'https://s3.example.test' }]])('refuses uploads when it is not fully set up', async (settings) => {
    await expect(storage(settings as Record<string, string>).upload(file('a.png', 'image/png'))).rejects.toMatchObject({ status: 503 });
    expect(send).not.toHaveBeenCalled();
  });
});
