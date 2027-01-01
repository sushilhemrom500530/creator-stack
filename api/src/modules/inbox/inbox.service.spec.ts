import { Types } from 'mongoose';
import { InboxService, previewText } from './inbox.service';
import { REPLY_WINDOW_MS as MESSENGER_REPLY_WINDOW_MS } from './channels';
import { MessageDirection } from './schemas/conversation.schema';
import { SocialAccountStatus, SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import { encryptToken } from '../../common/utils';
import { FacebookGraphError } from '../../providers/social/facebook/facebook.errors';
import { ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { InboxController } from './inbox.controller';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';

describe('InboxService (Facebook Messenger)', () => {
  const userId = new Types.ObjectId().toString();
  const workspaceId = new Types.ObjectId();
  const accountId = new Types.ObjectId();
  const conversationId = new Types.ObjectId();

  let conversationModel: any;
  let messageModel: any;
  let workspaceModel: any;
  let socialAccountModel: any;
  let socialAccountsService: any;
  let notificationsService: any;
  let facebookClient: any;
  let mediaModel: any;
  let service: InboxService;
  let conversation: any;

  const account: any = {
    _id: accountId,
    userId: new Types.ObjectId(),
    workspaceId,
    platform: SocialPlatform.FACEBOOK,
    platformAccountId: 'PAGE_1',
    accountName: 'My Page',
    status: SocialAccountStatus.ACTIVE,
    accessTokenEncrypted: encryptToken('PAGE_TOKEN'),
  };

  const inboundEvent = (mid = 'm_in_1', text = 'Hi, is this available?') => ({
    sender: { id: 'PSID_1' },
    recipient: { id: 'PAGE_1' },
    timestamp: Date.now(),
    message: { mid, text },
  });

  beforeEach(() => {
    conversation = {
      _id: conversationId,
      workspaceId,
      socialAccountId: accountId,
      participantId: 'PSID_1',
      participantName: null,
      lastMessageAt: null,
      lastInboundAt: null,
      unreadCount: 0,
    };
    conversationModel = {
      findOne: jest.fn().mockResolvedValue(null),
      findOneAndUpdate: jest.fn().mockResolvedValue(conversation),
      findById: jest.fn().mockResolvedValue(conversation),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    messageModel = {
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      exists: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async (doc) => ({ _id: new Types.ObjectId(), ...doc })),
      findOneAndUpdate: jest.fn(),
    };
    workspaceModel = { findOne: jest.fn().mockResolvedValue({ _id: workspaceId, ownerId: new Types.ObjectId(userId), members: [] }) };
    socialAccountModel = { findOne: jest.fn().mockResolvedValue(account) };
    socialAccountsService = { markNeedsReauth: jest.fn() };
    notificationsService = {
      sendNotification: jest.fn().mockResolvedValue({}),
      markGroupAsRead: jest.fn().mockResolvedValue({ updatedCount: 1 }),
    };
    facebookClient = {
      getMessengerUserProfile: jest.fn().mockResolvedValue({ id: 'PSID_1', first_name: 'Jane', last_name: 'Doe', profile_pic: 'https://pic' }),
      sendMessengerText: jest.fn().mockResolvedValue({ recipient_id: 'PSID_1', message_id: 'm_out_1' }),
      sendMessengerAttachment: jest.fn().mockResolvedValue({ recipient_id: 'PSID_1', message_id: 'm_file_1' }),
      sendMessengerAction: jest.fn().mockResolvedValue(undefined),
    };
    mediaModel = { findOne: jest.fn() };
    service = new InboxService(
      conversationModel,
      messageModel,
      workspaceModel,
      socialAccountModel,
      socialAccountsService,
      notificationsService,
      facebookClient,
      mediaModel,
      {} as any,
    );
  });

  it('delivers connected accounts, Page threads and message history through the HTTP response formatter', async () => {
    const profile = { ...account, _id: new Types.ObjectId(), metadata: { connectionType: 'profile' } };
    socialAccountModel.find = jest.fn().mockReturnValue({
      select: () => ({ lean: async () => [profile, account] }),
    });
    const leanConversation = { ...conversation };
    conversationModel.find = jest.fn().mockReturnValue({
      sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [leanConversation] }) }) }),
    });
    conversationModel.countDocuments = jest.fn().mockResolvedValue(1);
    conversation.toObject = () => ({ _id: conversationId, socialAccountId: accountId });
    messageModel.find = jest.fn().mockReturnValue({
      sort: () => ({ limit: () => ({ lean: async () => [{ text: 'Hello' }] }) }),
    });
    const controller = new InboxController(service);
    const unwrap = async (payload: unknown) => (await firstValueFrom(new TransformInterceptor().intercept(
      {} as ExecutionContext, { handle: () => of(payload) },
    ))).data;
    const list = await unwrap(await controller.listConversations(userId, { workspaceId: workspaceId.toString() }));
    expect(list.accounts.map((a: any) => a.connectionType)).toEqual(['profile', 'page']);
    expect(list.data[0].account._id).toBe(accountId.toString());
    expect(list.meta.total).toBe(1);
    expect(conversationModel.find).toHaveBeenCalledWith(expect.objectContaining({ socialAccountId: { $in: [accountId] } }));

    const thread = await unwrap(await controller.getMessages(userId, conversationId.toString(), {}));
    expect(thread).toMatchObject({ conversation: { _id: conversationId.toString() }, data: [{ text: 'Hello' }], hasMore: false });
  });

  it('declines personal inbox sync before sending any request to Facebook', async () => {
    socialAccountModel.findOne.mockResolvedValue({ ...account, metadata: { connectionType: 'profile' } });
    await expect(service.syncFacebookConversations(userId, accountId.toString())).rejects.toThrow(/cannot import older messages/);
  });

  it('imports history in batches and returns only the continuation cursor', async () => {
    facebookClient.getPageConversations = jest.fn().mockResolvedValue({
      data: [{ id: 'thread', participants: { data: [{ id: 'PSID_1' }] } }],
      paging: { next: 'private-url', cursors: { after: 'next' } },
    });
    facebookClient.conversationMessagePages = async function* () {
      yield [{ id: 'm1', from: { id: 'PSID_1' }, message: 'Hello', created_time: new Date().toISOString() }];
    };
    messageModel.bulkWrite = jest.fn().mockResolvedValue({ upsertedCount: 1 });
    const result = await service.syncFacebookConversations(userId, accountId.toString(), { includeHistory: true, after: 'start' });
    expect(facebookClient.getPageConversations).toHaveBeenCalledWith('PAGE_1', 'PAGE_TOKEN', 5, 20, 'start', 'MESSENGER');
    expect(messageModel.bulkWrite).toHaveBeenCalledWith([{
      updateOne: expect.objectContaining({ filter: { platformMessageId: 'm1', socialAccountId: accountId }, upsert: true }),
    }], { ordered: false });
    expect(result).toEqual({ conversationsSynced: 1, messagesImported: 1, after: 'next' });
  });

  describe('ingestMessengerEvent (user sends a message from Facebook)', () => {
    it('stores the message, bumps unread, enriches the sender and notifies the user', async () => {
      const result = await service.ingestMessengerEvent(account, inboundEvent() as any);

      expect(result).toEqual({ stored: true, duplicate: false, conversationId: conversationId.toString() });
      expect(messageModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          platformMessageId: 'm_in_1',
          direction: MessageDirection.INBOUND,
          text: 'Hi, is this available?',
        }),
      );
      expect(conversationModel.updateOne).toHaveBeenCalledWith(
        { _id: conversationId },
        expect.objectContaining({
          $inc: { unreadCount: 1 },
          $set: expect.objectContaining({ lastMessageText: 'Hi, is this available?', lastInboundAt: expect.any(Date) }),
        }),
      );
      expect(facebookClient.getMessengerUserProfile).toHaveBeenCalledWith('PSID_1', 'PAGE_TOKEN');
      expect(notificationsService.sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'New Messenger message from Jane Doe',
          category: 'inbox',
          link: `/user/inbox?conversation=${conversationId}`,
          groupKey: `messenger:${conversationId}`,
        }),
      );
    });

    it('ignores webhook retries of the same message (dedupe by mid)', async () => {
      messageModel.exists.mockResolvedValue({ _id: 'existing' });

      const result = await service.ingestMessengerEvent(account, inboundEvent() as any);

      expect(result).toEqual({ stored: false, duplicate: true });
      expect(messageModel.create).not.toHaveBeenCalled();
      expect(notificationsService.sendNotification).not.toHaveBeenCalled();
    });

    it('recovers a notification write failure on message redelivery without duplicating the inbox message', async () => {
      messageModel.exists.mockResolvedValue({ _id: 'existing' });
      conversationModel.findOne.mockResolvedValue(conversation);
      const text = 'Exact message '.repeat(50);
      await service.ingestMessengerEvent(account, inboundEvent('retry-mid', text));
      expect(messageModel.create).not.toHaveBeenCalled();
      expect(notificationsService.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
        eventKey: `messenger:${accountId}:retry-mid`, message: `My Page: ${text}`, platforms: ['facebook'],
        accountIds: [accountId.toString()],
      }));
    });

    it('treats a race on the unique mid index as a duplicate', async () => {
      messageModel.create.mockRejectedValue({ code: 11000 });
      const result = await service.ingestMessengerEvent(account, inboundEvent() as any);
      expect(result.duplicate).toBe(true);
      expect(notificationsService.sendNotification).not.toHaveBeenCalled();
    });

    it('stores Page echoes as outbound messages in the participant thread without notifying', async () => {
      const echo = {
        sender: { id: 'PAGE_1' },
        recipient: { id: 'PSID_1' },
        timestamp: Date.now(),
        message: { mid: 'm_echo', text: 'Replied from Business Suite', is_echo: true },
      };

      await service.ingestMessengerEvent(account, echo as any);

      expect(conversationModel.findOneAndUpdate).toHaveBeenCalledWith(
        { socialAccountId: accountId, participantId: 'PSID_1' },
        expect.anything(),
        expect.anything(),
      );
      expect(messageModel.create).toHaveBeenCalledWith(expect.objectContaining({ direction: MessageDirection.OUTBOUND }));
      expect(notificationsService.sendNotification).not.toHaveBeenCalled();
    });

    it('stores read receipts without creating messages', async () => {
      const result = await service.ingestMessengerEvent(account, {
        sender: { id: 'PSID_1' },
        recipient: { id: 'PAGE_1' },
        timestamp: Date.now(),
        read: { watermark: Date.now() },
      } as any);
      expect(result.stored).toBe(false);
      expect(messageModel.updateMany).toHaveBeenCalledWith(expect.objectContaining({ socialAccountId: accountId, recipientId: "PSID_1", status: { $in: ["sent", "delivered"] } }), { $set: { status: "read" } });
      expect(conversationModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('shows a friendly preview for attachment-only messages', () => {
      expect(previewText('', [{ type: 'image', url: 'x' }])).toBe('📷 Sent a photo');
      expect(previewText('  hello  ', [])).toBe('hello');
    });
  });

  it('isolates live changes by workspace and denies unauthorized subscriptions', async () => {
    const received = jest.fn();
    const other = jest.fn();
    const a = (await service.watchWorkspace(userId, workspaceId.toString())).subscribe(received);
    const b = (await service.watchWorkspace(userId, new Types.ObjectId().toString())).subscribe(other);
    await service.ingestMessengerEvent(account, inboundEvent());
    expect(received).toHaveBeenCalledWith({ workspaceId: workspaceId.toString(), conversationId: conversationId.toString() });
    expect(other).not.toHaveBeenCalled();
    a.unsubscribe(); b.unsubscribe();
    workspaceModel.findOne.mockResolvedValue(null);
    await expect(service.watchWorkspace(userId, workspaceId.toString())).rejects.toThrow('Workspace access denied');
  });

  it('does not downgrade read messages when delivery arrives late', async () => {
    await service.ingestMessengerEvent(account, { sender: { id: 'PSID_1' }, recipient: { id: 'PAGE_1' }, timestamp: Date.now(), delivery: { watermark: Date.now() } });
    expect(messageModel.updateMany).toHaveBeenCalledWith(expect.objectContaining({ status: { $in: ['sent'] }, direction: 'outbound', recipientId: 'PSID_1' }), { $set: { status: 'delivered' } });
  });

  describe('sendReply (reply from the dashboard)', () => {
    it('sends the reply through Messenger and stores it as outbound', async () => {
      conversation.lastInboundAt = new Date(Date.now() - 60_000);

      const message = await service.sendReply(userId, conversationId.toString(), { text: '  Yes, it is!  ' });

      expect(facebookClient.sendMessengerText).toHaveBeenCalledWith('PAGE_1', 'PAGE_TOKEN', 'PSID_1', 'Yes, it is!');
      expect(message).toMatchObject({ platformMessageId: 'm_out_1', direction: MessageDirection.OUTBOUND, text: 'Yes, it is!' });
      expect(conversationModel.updateOne).toHaveBeenCalledWith(
        { _id: conversationId },
        { $set: expect.objectContaining({ lastMessageDirection: MessageDirection.OUTBOUND }) },
      );
    });

    it('blocks replies outside the 24-hour Messenger window before calling Facebook', async () => {
      conversation.lastInboundAt = new Date(Date.now() - MESSENGER_REPLY_WINDOW_MS - 1000);

      await expect(service.sendReply(userId, conversationId.toString(), { text: 'Hello?' })).rejects.toThrow(/24 hours/);
      expect(facebookClient.sendMessengerText).not.toHaveBeenCalled();
    });

    it('rejects users outside the workspace', async () => {
      workspaceModel.findOne.mockResolvedValue(null);
      await expect(service.sendReply(userId, conversationId.toString(), { text: 'Hi' })).rejects.toThrow(/access denied/);
    });

    it('marks the Page for reconnection when Facebook rejects the token', async () => {
      conversation.lastInboundAt = new Date();
      facebookClient.sendMessengerText.mockRejectedValue(new FacebookGraphError({ code: 190, message: 'expired' }, 'x'));

      await expect(service.sendReply(userId, conversationId.toString(), { text: 'Hi' })).rejects.toThrow(/reconnect/);
      expect(socialAccountsService.markNeedsReauth).toHaveBeenCalledWith(accountId.toString(), expect.any(String));
    });

    it('attributes the stored echo to the sender when the echo webhook arrived first', async () => {
      conversation.lastInboundAt = new Date();
      messageModel.create.mockRejectedValue({ code: 11000 });
      messageModel.findOneAndUpdate.mockResolvedValue({ platformMessageId: 'm_out_1' });

      const message = await service.sendReply(userId, conversationId.toString(), { text: 'Hi' });

      expect(messageModel.findOneAndUpdate).toHaveBeenCalledWith(
        { conversationId, platformMessageId: 'm_out_1' },
        { $set: { sentByUserId: expect.any(Types.ObjectId) } },
        { new: true },
      );
      expect(message).toEqual({ platformMessageId: 'm_out_1' });
    });
  });

  describe('files, typing and seen', () => {
    const mediaId = new Types.ObjectId().toString();
    const file = (over = {}) => ({ mimeType: 'image/png', size: 1000, secureUrl: 'https://cdn/x.png', originalName: 'menu.png', ...over });
    beforeEach(() => { conversation.lastInboundAt = new Date(); });

    it('sends a workspace library file and stores it as an attachment', async () => {
      mediaModel.findOne.mockResolvedValue(file());
      const message = await service.sendReply(userId, conversationId.toString(), { mediaId });

      expect(mediaModel.findOne).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, isDeleted: false }));
      expect(facebookClient.sendMessengerAttachment).toHaveBeenCalledWith(
        'PAGE_1', 'PAGE_TOKEN', 'PSID_1', { type: 'image', url: 'https://cdn/x.png', name: 'menu.png' });
      expect(facebookClient.sendMessengerText).not.toHaveBeenCalled();
      expect(message).toMatchObject({ platformMessageId: 'm_file_1', attachments: [{ type: 'image', name: 'menu.png' }] });
    });

    it.each([
      ['application/pdf', 'file'], ['audio/mpeg', 'audio'], ['video/mp4', 'video'],
    ])('sends %s as %s', async (mimeType, type) => {
      mediaModel.findOne.mockResolvedValue(file({ mimeType }));
      await service.sendReply(userId, conversationId.toString(), { mediaId });
      expect(facebookClient.sendMessengerAttachment.mock.calls[0][3].type).toBe(type);
    });

    it.each([
      ['a file from another workspace', null, /no longer in your media library/],
      ['an oversized image', file({ size: 9 * 1024 * 1024 }), /limit is 8 MB/],
      ['an oversized video', file({ mimeType: 'video/mp4', size: 26 * 1024 * 1024 }), /limit is 25 MB/],
      ['an unsupported image', file({ mimeType: 'image/webp' }), /JPG, PNG and GIF/],
    ])('rejects %s before calling Facebook', async (_label, media, error) => {
      mediaModel.findOne.mockResolvedValue(media);
      await expect(service.sendReply(userId, conversationId.toString(), { mediaId })).rejects.toThrow(error);
      expect(facebookClient.sendMessengerAttachment).not.toHaveBeenCalled();
    });

    it('requires exactly one of text or file', async () => {
      await expect(service.sendReply(userId, conversationId.toString(), {})).rejects.toThrow(/empty/);
      await expect(service.sendReply(userId, conversationId.toString(), { text: 'Hi', mediaId })).rejects.toThrow(/separate/);
    });

    it('shows typing, and never fails when Facebook refuses it', async () => {
      expect(await service.setTyping(userId, conversationId.toString(), true)).toEqual({ success: true });
      expect(facebookClient.sendMessengerAction).toHaveBeenCalledWith('PAGE_1', 'PAGE_TOKEN', 'PSID_1', 'typing_on');
      facebookClient.sendMessengerAction.mockRejectedValue(new Error('down'));
      expect(await service.setTyping(userId, conversationId.toString(), false)).toEqual({ success: false });
    });

    it('does not signal typing outside the reply window or to users outside the workspace', async () => {
      conversation.lastInboundAt = new Date(Date.now() - MESSENGER_REPLY_WINDOW_MS - 1);
      expect(await service.setTyping(userId, conversationId.toString(), true)).toEqual({ success: false });
      workspaceModel.findOne.mockResolvedValue(null);
      await expect(service.setTyping(userId, conversationId.toString(), true)).rejects.toThrow(/access denied/);
      expect(facebookClient.sendMessengerAction).not.toHaveBeenCalled();
    });

    it('marks the chat as seen in Messenger only when there was something unread', async () => {
      await service.markAsRead(userId, conversationId.toString());
      await new Promise(setImmediate);
      expect(facebookClient.sendMessengerAction).not.toHaveBeenCalled();
      conversation.unreadCount = 2;
      await service.markAsRead(userId, conversationId.toString());
      await new Promise(setImmediate);
      expect(facebookClient.sendMessengerAction).toHaveBeenCalledWith('PAGE_1', 'PAGE_TOKEN', 'PSID_1', 'mark_seen');
    });
  });

  it('markAsRead clears unread count and the grouped notification', async () => {
    conversation.unreadCount = 3;
    await service.markAsRead(userId, conversationId.toString());
    expect(conversationModel.updateOne).toHaveBeenCalledWith({ _id: conversationId, unreadCount: conversation.unreadCount }, { $set: { unreadCount: 0 } });
    expect(notificationsService.markGroupAsRead).toHaveBeenCalledWith(userId, `messenger:${conversationId}`);
  });
});
