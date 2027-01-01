import { NewsletterService } from './newsletter.service';

describe('NewsletterService', () => {
  const setup = (updateOne: jest.Mock) => new NewsletterService({ updateOne } as any);

  it('stores an address once', async () => {
    const updateOne = jest.fn().mockResolvedValue({});
    await setup(updateOne).subscribe('a@example.test');
    expect(updateOne).toHaveBeenCalledWith({ email: 'a@example.test' }, { $setOnInsert: { email: 'a@example.test' } }, { upsert: true });
  });

  it('gives the same answer when another request stored the address first', async () => {
    const expected = await setup(jest.fn().mockResolvedValue({})).subscribe('a@example.test');
    await expect(setup(jest.fn().mockRejectedValue({ code: 11000 })).subscribe('a@example.test')).resolves.toEqual(expected);
  });

  it('reports other database problems', async () => {
    await expect(setup(jest.fn().mockRejectedValue(new Error('db down'))).subscribe('a@example.test')).rejects.toThrow('db down');
  });
});
