import { Types } from 'mongoose';
import { scrubSensitiveFields } from './transform.interceptor';

describe('scrubSensitiveFields', () => {
  it('serializes ObjectIds as 24-char hex strings instead of walking their internals', () => {
    const id = new Types.ObjectId();
    const workspaceId = new Types.ObjectId();

    const result = scrubSensitiveFields({ _id: id, workspaceId, nested: [{ ref: id }] });

    expect(result._id).toBe(id.toHexString());
    expect(result.workspaceId).toBe(workspaceId.toHexString());
    expect(result.nested[0].ref).toBe(id.toHexString());
  });

  it('still strips sensitive keys and keeps dates', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const result = scrubSensitiveFields({
      accountName: 'Page',
      accessTokenEncrypted: 'secret',
      refreshTokenEncrypted: 'secret',
      createdAt,
    });

    expect(result).toEqual({ accountName: 'Page', createdAt });
  });

  it('serializes ObjectIds inside Mongoose-like documents (toObject)', () => {
    const id = new Types.ObjectId();
    const doc = { toObject: () => ({ _id: id, accessTokenEncrypted: 'x' }) };

    expect(scrubSensitiveFields(doc)).toEqual({ _id: id.toHexString() });
  });
});
