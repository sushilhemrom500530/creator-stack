import { downloadMedia } from './platform-http';

describe('downloadMedia', () => {
  const env = process.env;
  let fetchMock: jest.SpyInstance;
  beforeEach(() => {
    process.env = { ...env, AWS_S3_PUBLIC_URL: 'https://cdn.example.test/media' };
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response('data', { headers: { 'content-type': 'image/png' } }));
  });
  afterEach(() => { process.env = env; jest.restoreAllMocks(); });

  it.each(['https://cdn.example.test/media/a.png', 'https://res.cloudinary.com/demo/a.png'])('loads library files from %s', async (url) => {
    await expect(downloadMedia(url)).resolves.toMatchObject({ contentType: 'image/png' });
  });

  it.each(['https://cdn.example.test.evil.test/a.png', 'http://cdn.example.test/a.png', 'http://169.254.169.254/latest', 'https://localhost/a.png'])('never requests %s', async (url) => {
    await expect(downloadMedia(url)).rejects.toThrow('media library');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
