import * as crypto from 'crypto';
import { Types } from 'mongoose';
import { FacebookWebhookService } from './facebook-webhook.service';
import { SocialPlatform } from '../social-accounts/schemas/social-account.schema';

describe('FacebookWebhookService', () => {
  const account: any = {
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    workspaceId: new Types.ObjectId(),
    platform: SocialPlatform.FACEBOOK,
    platformAccountId: 'PAGE_1',
    accountName: 'My Page',
  };

  let socialAccountModel: any;
  let postModel: any;
  let inboxService: any;
  let notificationsService: any;
  let config: any;
  let service: FacebookWebhookService;

  beforeEach(() => {
    socialAccountModel = { find: jest.fn().mockResolvedValue([account]) };
    postModel = {
      findOne: jest.fn().mockReturnValue({
        select: () => ({ lean: () => Promise.resolve({ _id: 'POST_DB_ID' }) }),
      }),
    };
    inboxService = { ingestMessengerEvent: jest.fn().mockResolvedValue({ stored: true, duplicate: false }) };
    notificationsService = {
      sendNotification: jest.fn().mockResolvedValue({}),
    };
    config = { get: jest.fn().mockReturnValue('app-secret') };
    service = new FacebookWebhookService(socialAccountModel, postModel, inboxService, notificationsService, config);
  });

  describe('isValidSignature', () => {
    it('verifies Meta signatures with the app secret', () => {
      const body = Buffer.from('{"object":"page"}');
      const sig = `sha256=${crypto.createHmac('sha256', 'app-secret').update(body).digest('hex')}`;
      expect(service.isValidSignature(body, sig)).toBe(true);
      expect(service.isValidSignature(body, 'sha256=' + '0'.repeat(64))).toBe(false);
    });

    it('rejects everything when no app secret is configured', () => {
      config.get.mockReturnValue(undefined);
      const body = Buffer.from('{}');
      const sig = `sha256=${crypto.createHmac('sha256', '').update(body).digest('hex')}`;
      expect(service.isValidSignature(body, sig)).toBe(false);
    });
  });

  it('ignores payloads that are not Page events', async () => {
    const summary = await service.handlePayload({ object: 'instagram', entry: [] });
    expect(summary.entries).toBe(0);
    expect(socialAccountModel.find).not.toHaveBeenCalled();
  });

  it('routes Messenger events to the inbox for the connected Page', async () => {
    const event = { sender: { id: 'PSID' }, recipient: { id: 'PAGE_1' }, timestamp: 1, message: { mid: 'm1', text: 'hi' } };

    const summary = await service.handlePayload({ object: 'page', entry: [{ id: 'PAGE_1', time: 1, messaging: [event] }] });

    expect(socialAccountModel.find).toHaveBeenCalledWith({
      platform: SocialPlatform.FACEBOOK,
      platformAccountId: 'PAGE_1',
      isDeleted: false,
    });
    expect(inboxService.ingestMessengerEvent).toHaveBeenCalledWith(account, event);
    expect(summary).toMatchObject({ entries: 1, messagesStored: 1 });
  });

  it('skips Pages that are not connected and keeps processing other entries', async () => {
    socialAccountModel.find.mockResolvedValueOnce([]).mockResolvedValueOnce([account]);
    const event = { sender: { id: 'PSID' }, recipient: { id: 'PAGE_1' }, timestamp: 1, message: { mid: 'm2' } };

    const summary = await service.handlePayload({
      object: 'page',
      entry: [
        { id: 'UNKNOWN', time: 1, messaging: [event] },
        { id: 'PAGE_1', time: 1, messaging: [event] },
      ],
    });

    expect(summary).toMatchObject({ entries: 2, skipped: 1, messagesStored: 1 });
  });

  it('isolates failures of a single event', async () => {
    inboxService.ingestMessengerEvent.mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce({ stored: true });
    const ev = (mid: string) => ({ sender: { id: 'P' }, recipient: { id: 'PAGE_1' }, timestamp: 1, message: { mid } });

    const summary = await service.handlePayload({
      object: 'page',
      entry: [{ id: 'PAGE_1', time: 1, messaging: [ev('a'), ev('b')] }],
    });

    expect(summary.messagesStored).toBe(1);
    expect(summary.failures).toBe(1);
  });

  describe('feed changes (push notifications)', () => {
    it('notifies about a new comment on a published post, linking to its comments', async () => {
      const summary = await service.handlePayload({
        object: 'page',
        entry: [
          {
            id: 'PAGE_1',
            time: 1,
            changes: [
              {
                field: 'feed',
                value: { item: 'comment', verb: 'add', from: { id: 'U1', name: 'Alex' }, message: 'Love it!', post_id: 'PAGE_1_99' },
              },
            ],
          },
        ],
      });

      expect(summary.feedNotifications).toBe(1);
      expect(notificationsService.sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'engagement',
            accountIds: [account._id.toString()],
          message: 'Love it!',
          link: expect.stringMatching(/^\/user\/inbox\?view=comments&post=POST_DB_ID&account=/),
          platforms: ['facebook'],
          eventType: 'comment',
          eventKey: expect.stringMatching(/^facebook:/),
        }),
      );
    });

    it('does not notify about the Page\'s own activity or removals', async () => {
      await service.handleFeedChange(account, { item: 'comment', verb: 'add', from: { id: 'PAGE_1' }, post_id: 'x' });
      await service.handleFeedChange(account, { item: 'comment', verb: 'remove', from: { id: 'U1' }, post_id: 'x' });

      expect(notificationsService.sendNotification).not.toHaveBeenCalled();
    });

    it('notifies about visitor posts on the Page', async () => {
      const notified = await service.handleFeedChange(account, {
        item: 'status',
        verb: 'add',
        from: { id: 'U2', name: 'Sam' },
        message: 'Great service',
      });
      expect(notified).toBe(true);
      expect(notificationsService.sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Sam posted on your Facebook Page', category: 'engagement' }),
      );
    });

    it.each(['reaction', 'like', 'share'])('notifies about %s on a tracked post', async (item) => {
      await service.handleFeedChange(account, { item, verb: 'add', from: { id: 'U1', name: 'Alex' }, post_id: 'PAGE_1_99', reaction_type: 'LIKE' }, 1700000000);
      expect(notificationsService.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
        platforms: ['facebook'], category: 'engagement', link: '/user/posts/view/POST_DB_ID',
        occurredAt: new Date(1700000000000),
      }));
      expect(postModel.findOne).toHaveBeenCalledWith(expect.objectContaining({
        workspaceId: account.workspaceId,
        targets: { $elemMatch: { externalPostId: { $in: ['PAGE_1_99', '99'] }, accountId: account._id } },
      }));
    });

    it('ignores engagement on posts not published from this connected account', async () => {
      postModel.findOne.mockReturnValue({ select: () => ({ lean: async () => null }) });
      expect(await service.handleFeedChange(account, { item: 'comment', verb: 'add', post_id: 'untracked' })).toBe(false);
      expect(notificationsService.sendNotification).not.toHaveBeenCalled();
    });

    it('preserves full comment text and a stable event key across redeliveries', async () => {
      const value = { item: 'comment', verb: 'add', comment_id: 'c1', post_id: 'PAGE_1_99', message: 'Long comment '.repeat(100) };
      await service.handleFeedChange(account, value, 1700000000);
      await service.handleFeedChange(account, value, 1700000010);
      const [first, second] = notificationsService.sendNotification.mock.calls.map(([dto]) => dto);
      expect(first.message).toBe(value.message);
      expect(first.eventKey).toBe(second.eventKey);
      expect(first.title).toBe('Someone commented on your Facebook post');
    });

    it('keeps reactions to different comments separate even at the same timestamp', async () => {
      const value = { item: 'reaction', verb: 'add', post_id: 'PAGE_1_99', reaction_type: 'LIKE', from: { id: 'U1', name: 'Alex' } };
      await service.handleFeedChange(account, { ...value, comment_id: 'c1' }, 1700000000);
      await service.handleFeedChange(account, { ...value, comment_id: 'c2' }, 1700000000);
      const [first, second] = notificationsService.sendNotification.mock.calls.map(([dto]) => dto);
      expect(first.eventKey).not.toBe(second.eventKey);
      expect(first.title).toBe('Alex liked a comment on your Facebook post');
    });
  });
});
