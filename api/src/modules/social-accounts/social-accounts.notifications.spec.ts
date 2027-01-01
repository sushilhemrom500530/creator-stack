import { Types } from 'mongoose';
import { SocialAccountsService } from './social-accounts.service';
import { SocialAccountStatus, SocialPlatform } from './schemas/social-account.schema';

describe('Facebook connection notifications', () => {
  it('creates a token-scoped Facebook alert from every reauthorization detection path', async () => {
    const account = { _id: new Types.ObjectId(), userId: new Types.ObjectId(), workspaceId: new Types.ObjectId(), platform: SocialPlatform.FACEBOOK, accountName: 'My Page', accessTokenEncrypted: 'encrypted', notifyErrors: true };
    const model = { findOneAndUpdate: jest.fn().mockResolvedValue(account) };
    const notifications = { sendNotification: jest.fn().mockResolvedValue({}) };
    const service = new SocialAccountsService(model as any, {} as any, {} as any, notifications as any, {} as any, {} as any, {} as any);
    await service.markNeedsReauth(account._id.toString(), 'Permission revoked');
    await service.markNeedsReauth(account._id.toString(), 'Token rejected');
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ isDeleted: false }), { $set: { status: SocialAccountStatus.NEEDS_REAUTH, lastError: 'Permission revoked' } }, { new: true });
    expect(notifications.sendNotification.mock.calls[0][0]).toMatchObject({ platforms: ['facebook'], category: 'token_expiry', accountName: 'My Page', link: '/user/connected-accounts' });
    expect(notifications.sendNotification.mock.calls[0][0].eventKey).toBe(notifications.sendNotification.mock.calls[1][0].eventKey);
    expect(notifications.sendNotification.mock.calls[0][0].accountIds).toEqual([account._id.toString()]);
    account.notifyErrors = false;
    await service.markNeedsReauth(account._id.toString(), 'Token rejected');
    expect(notifications.sendNotification).toHaveBeenCalledTimes(2);
  });
});
