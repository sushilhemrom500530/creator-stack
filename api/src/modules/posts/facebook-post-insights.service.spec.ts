import { Types } from 'mongoose';
import { encryptToken } from '../../common/utils';
import { FacebookPostInsightsService } from './facebook-post-insights.service';

describe('Facebook post insights', () => {
  const workspaceId = new Types.ObjectId();
  const accountId = new Types.ObjectId();
  const target = { platform: 'facebook', status: 'published', accountId, externalPostId: '12_34' };
  const posts = { findOne: jest.fn() };
  const accounts = { find: jest.fn() };
  const facebook = { getPostEngagement: jest.fn() };
  const service = new FacebookPostInsightsService(posts as never, accounts as never, facebook as never);

  beforeEach(() => {
    jest.resetAllMocks();
    posts.findOne.mockResolvedValue({ workspaceId, targets: [target] });
  });

  it('authorizes the post before requesting credentials or metrics', async () => {
    posts.findOne.mockRejectedValue(new Error('Workspace access denied'));
    await expect(service.forPost('id', 'user')).rejects.toThrow('access denied');
    expect(accounts.find).not.toHaveBeenCalled();
    expect(facebook.getPostEngagement).not.toHaveBeenCalled();
  });

  it('uses the workspace Page token only for the published Facebook destination', async () => {
    const profileId = new Types.ObjectId();
    posts.findOne.mockResolvedValue({ workspaceId, targets: [
      target, { ...target, accountId: profileId }, { ...target, status: 'failed' }, { ...target, platform: 'instagram' },
    ] });
    const page = { _id: accountId, status: 'active', accountName: 'Page', accessTokenEncrypted: encryptToken('TEST_TOKEN') };
    accounts.find.mockReturnValue({ select: () => ({ lean: async () => [page, { ...page, _id: profileId, metadata: { connectionType: 'profile' } }] }) });
    facebook.getPostEngagement.mockResolvedValue({ metrics: { likes: 0 } });
    const result = await service.forPost('id', 'user');
    expect(accounts.find).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, platform: 'facebook', isDeleted: false }));
    expect(facebook.getPostEngagement).toHaveBeenCalledTimes(1);
    expect(facebook.getPostEngagement).toHaveBeenCalledWith('12_34', 'TEST_TOKEN', false);
    expect(result.targets).toHaveLength(3);
    expect(result.targets[1].note).toMatch(/Personal profile/);
    expect(result.targets[2].note).toMatch(/after/);
    expect(JSON.stringify(result)).not.toContain('TEST_TOKEN');
  });
});
