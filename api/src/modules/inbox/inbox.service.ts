import { Subject, filter } from 'rxjs';
import { createHash } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type AnyBulkWriteOperation, Model, Types } from 'mongoose';
import { Conversation, ConversationDocument, MessageDirection } from './schemas/conversation.schema';
import { Message, MessageAttachment, MessageDocument, MessageStatus } from './schemas/message.schema';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { assertWorkspaceCapability, hasWorkspaceCapability, WorkspaceCapability } from '../workspaces/utils/workspace-access.util';
import {
  SocialAccount,
  SocialAccountDocument,
  SocialAccountStatus,
  SocialPlatform,
} from '../social-accounts/schemas/social-account.schema';
import { Media, MediaDocument } from '../uploads/schemas/media.schema';
import { SocialAccountsService } from '../social-accounts/social-accounts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FacebookClient } from '../../providers/social/facebook/facebook.client';
import { FacebookGraphError } from '../../providers/social/facebook/facebook.errors';
import type { MessengerAttachmentType, MessengerSenderAction } from '../../providers/social/facebook/facebook.types';
import { WhatsAppClient } from '../whatsapp/whatsapp.client';
import { CHANNELS, INBOX_PLATFORMS, InboxPlatform, REPLY_WINDOW_MS, WhatsAppMediaType, canReply, isInboxPlatform, isPhoneNumber } from './channels';
import { decryptToken } from '../../common/utils';
import { ListConversationsDto, ListMessagesDto, SendMessageDto, SyncInboxDto } from './dto';
import { MessengerAttachmentPayload, MessengerEvent } from './facebook-webhook.types';

/** Delivery only ever moves forward, whatever order the platform reports it in. */
const STATUS_BEFORE: Record<string, MessageStatus[]> = {
  [MessageStatus.SENT]: [],
  [MessageStatus.DELIVERED]: [MessageStatus.SENT],
  [MessageStatus.READ]: [MessageStatus.SENT, MessageStatus.DELIVERED],
  [MessageStatus.FAILED]: [MessageStatus.SENT],
};

export interface IngestResult {
  stored: boolean;
  duplicate: boolean;
  conversationId?: string;
}

/** One message from any channel, ready to be stored. */
export interface NormalizedMessage {
  participantId: string;
  direction: MessageDirection;
  senderId: string;
  recipientId: string;
  mid: string | null;
  text: string;
  attachments: MessageAttachment[];
  sentAt: Date;
  /** Sent along by platforms that include the name with every message. */
  participantName?: string;
}

type OutgoingFile = { type: MessengerAttachmentType | WhatsAppMediaType; url: string; name?: string };

function isDuplicateKeyError(error: any): boolean {
  return error?.code === 11000;
}

function toObjectId(id: string, label: string): Types.ObjectId {
  if (!id || !Types.ObjectId.isValid(id)) {
    throw new BadRequestException(`Invalid ${label}.`);
  }
  return new Types.ObjectId(id);
}

export function previewText(text: string, attachments: MessageAttachment[]): string {
  if (text && text.trim()) return text.trim().slice(0, 140);
  if (attachments.length > 0) {
    const type = attachments[0].type;
    if (type === 'image') return '📷 Sent a photo';
    if (type === 'video') return '🎥 Sent a video';
    if (type === 'audio') return '🎤 Sent a voice message';
    if (type === 'sticker') return '👍 Sent a sticker';
    return '📎 Sent an attachment';
  }
  return '';
}

@Injectable()
export class InboxService {
  private readonly changes = new Subject<{ workspaceId: string; conversationId?: string }>();

  async watchWorkspace(userId: string, workspaceId: string) {
    await this.assertWorkspaceAccess(workspaceId, userId);
    return this.changes.pipe(filter((event) => event.workspaceId === workspaceId));
  }

  private publishChange(workspaceId: Types.ObjectId, conversationId?: Types.ObjectId) {
    this.changes.next({ workspaceId: workspaceId.toString(), conversationId: conversationId?.toString() });
  }
  private readonly logger = new Logger(InboxService.name);

  constructor(
    @InjectModel(Conversation.name) private readonly conversationModel: Model<ConversationDocument>,
    @InjectModel(Message.name) private readonly messageModel: Model<MessageDocument>,
    @InjectModel(Workspace.name) private readonly workspaceModel: Model<WorkspaceDocument>,
    @InjectModel(SocialAccount.name) private readonly socialAccountModel: Model<SocialAccountDocument>,
    private readonly socialAccountsService: SocialAccountsService,
    private readonly notificationsService: NotificationsService,
    private readonly facebookClient: FacebookClient,
    @InjectModel(Media.name) private readonly mediaModel: Model<MediaDocument>,
    private readonly whatsappClient: WhatsAppClient,
  ) {}

  // ───────────────────────────── Access control ─────────────────────────────

  private async assertWorkspaceAccess(workspaceId: string | Types.ObjectId, userId: string, capability: WorkspaceCapability = 'view'): Promise<WorkspaceDocument> {
    const userObjectId = toObjectId(userId, 'user id');
    const workspace = await this.workspaceModel.findOne({
      _id: typeof workspaceId === 'string' ? toObjectId(workspaceId, 'workspace id') : workspaceId,
      $or: [{ ownerId: userObjectId }, { 'members.userId': userObjectId }],
      isDeleted: false,
    });
    if (!workspace) throw new ForbiddenException('Workspace access denied.');
    assertWorkspaceCapability(workspace, userId, capability);
    return workspace;
  }

  private async getConversationForUser(conversationId: string, userId: string, capability: WorkspaceCapability = 'view'): Promise<ConversationDocument> {
    const conversation = await this.conversationModel.findById(toObjectId(conversationId, 'conversation id'));
    if (!conversation) throw new NotFoundException('Conversation not found.');
    await this.assertWorkspaceAccess(conversation.workspaceId, userId, capability);
    return conversation;
  }

  // ───────────────────────────── Webhook ingestion ─────────────────────────────

  private normalizeAttachments(raw?: MessengerAttachmentPayload[]): MessageAttachment[] {
    return (raw || []).map((a) => ({
      type: a.payload && 'sticker_id' in a.payload && a.payload.sticker_id ? 'sticker' : a.type || 'file',
      url: a.payload?.url,
      name: a.title || a.payload?.title,
    }));
  }

  private normalizeEvent(pageId: string, event: MessengerEvent): NormalizedMessage | null {
    const sentAt = new Date(event.timestamp || Date.now());

    if (event.message) {
      const isEcho = event.message.is_echo === true || event.sender?.id === pageId;
      return {
        participantId: isEcho ? event.recipient.id : event.sender.id,
        direction: isEcho ? MessageDirection.OUTBOUND : MessageDirection.INBOUND,
        senderId: event.sender.id,
        recipientId: event.recipient.id,
        mid: event.message.mid || null,
        text: event.message.text || '',
        attachments: this.normalizeAttachments(event.message.attachments),
        sentAt,
      };
    }

    if (event.postback) {
      // Button taps (e.g. "Get Started") show up in the thread as what the user tapped.
      return {
        participantId: event.sender.id,
        direction: MessageDirection.INBOUND,
        senderId: event.sender.id,
        recipientId: event.recipient.id,
        mid: event.postback.mid || `postback:${createHash('sha256').update(JSON.stringify([
          pageId, event.sender.id, event.timestamp, event.postback.title, event.postback.payload,
        ])).digest('hex')}`,
        text: event.postback.title || event.postback.payload || '',
        attachments: [],
        sentAt,
      };
    }

    return null; // delivery / read receipts and other event types are not stored
  }

  /**
   * Stores one Messenger or Instagram webhook event for a connected account.
   * Idempotent: Meta retries deliveries and echoes our own sends, both are de-duplicated by `mid`.
   */
  async ingestMessengerEvent(account: SocialAccountDocument, event: MessengerEvent): Promise<IngestResult> {
    if (event.read || event.delivery) {
      await this.applyWatermark(account, event);
      return { stored: false, duplicate: false };
    }
    if (event.message?.is_deleted && event.message.mid) {
      await this.removeUnsent(account, event.message.mid);
      return { stored: false, duplicate: false };
    }
    const normalized = this.normalizeEvent(account.platformAccountId, event);
    return normalized?.participantId ? this.ingestMessage(account, normalized) : { stored: false, duplicate: false };
  }

  private async applyWatermark(account: SocialAccountDocument, event: MessengerEvent): Promise<void> {
    let watermark: number | undefined = (event.read || event.delivery)?.watermark;
    if (event.read?.mid) {
      const read = await this.messageModel.findOne({ socialAccountId: account._id, platformMessageId: event.read.mid }).select('sentAt').lean();
      watermark = read?.sentAt?.getTime();
    }
    if (!watermark || !Number.isFinite(watermark) || watermark <= 0) return;
    const status = event.read ? MessageStatus.READ : MessageStatus.DELIVERED;
    await this.messageModel.updateMany({
      socialAccountId: account._id,
      recipientId: event.sender.id,
      direction: MessageDirection.OUTBOUND,
      status: { $in: STATUS_BEFORE[status] },
      sentAt: { $lte: new Date(watermark) },
    }, { $set: { status } });
    this.publishChange(account.workspaceId);
  }

  /** Someone who unsends a message expects it to be gone everywhere, so the content is erased. */
  private async removeUnsent(account: SocialAccountDocument, mid: string): Promise<void> {
    const message = await this.messageModel.findOneAndUpdate(
      { socialAccountId: account._id, platformMessageId: mid },
      { $set: { text: '', attachments: [], unsent: true } },
      { new: true },
    );
    if (!message) return;
    await this.conversationModel.updateOne(
      { _id: message.conversationId, lastMessageAt: message.sentAt },
      { $set: { lastMessageText: 'Message unsent' } },
    );
    this.publishChange(account.workspaceId, message.conversationId);
  }

  /** Applies a delivery report for one message we sent (WhatsApp). Returns false when the message is unknown. */
  async updateDeliveryStatus(account: SocialAccountDocument, mid: string, status: MessageStatus, errorMessage?: string): Promise<boolean> {
    const updated = await this.messageModel.findOneAndUpdate(
      { socialAccountId: account._id, platformMessageId: mid, direction: MessageDirection.OUTBOUND, status: { $in: STATUS_BEFORE[status] || [] } },
      { $set: { status, ...(errorMessage ? { errorMessage } : {}) } },
      { new: true },
    );
    if (updated) this.publishChange(account.workspaceId, updated.conversationId);
    return !!updated;
  }

  /** Stores one message of any channel, updates its conversation and alerts the team. Safe to repeat. */
  async ingestMessage(account: SocialAccountDocument, normalized: NormalizedMessage): Promise<IngestResult> {
    if (normalized.mid && (await this.messageModel.exists({ socialAccountId: account._id, platformMessageId: normalized.mid }))) {
      await this.recoverMessageNotification(account, normalized);
      return { stored: false, duplicate: true };
    }

    const conversation = await this.conversationModel.findOneAndUpdate(
      { socialAccountId: account._id, participantId: normalized.participantId },
      {
        $setOnInsert: {
          workspaceId: account.workspaceId,
          socialAccountId: account._id,
          platform: account.platform,
          participantId: normalized.participantId,
          unreadCount: 0,
        },
        ...(normalized.participantName ? { $set: { participantName: normalized.participantName } } : {}),
      },
      { upsert: true, new: true },
    );

    try {
      await this.messageModel.create({
        conversationId: conversation._id,
        workspaceId: account.workspaceId,
        socialAccountId: account._id,
        platform: account.platform,
        platformMessageId: normalized.mid,
        direction: normalized.direction,
        senderId: normalized.senderId,
        recipientId: normalized.recipientId,
        text: normalized.text,
        attachments: normalized.attachments,
        status: normalized.direction === MessageDirection.INBOUND ? MessageStatus.RECEIVED : MessageStatus.SENT,
        sentAt: normalized.sentAt,
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        await this.recoverMessageNotification(account, normalized);
        return { stored: false, duplicate: true, conversationId: conversation._id.toString() };
      }
      throw error;
    }

    const preview = previewText(normalized.text, normalized.attachments);
    const isNewer = !conversation.lastMessageAt || normalized.sentAt >= conversation.lastMessageAt;
    const update: Record<string, any> = {};
    if (isNewer) {
      update.$set = {
        lastMessageText: preview,
        lastMessageAt: normalized.sentAt,
        lastMessageDirection: normalized.direction,
      };
    }
    if (normalized.direction === MessageDirection.INBOUND) {
      update.$inc = { unreadCount: 1 };
      if (!conversation.lastInboundAt || normalized.sentAt > conversation.lastInboundAt) {
        update.$set = { ...(update.$set || {}), lastInboundAt: normalized.sentAt };
      }
    }
    if (Object.keys(update).length > 0) {
      await this.conversationModel.updateOne({ _id: conversation._id }, update);
    }

    this.publishChange(account.workspaceId, conversation._id as Types.ObjectId);
    if (!conversation.participantName) {
      await this.enrichParticipant(account, conversation);
    }

    if (normalized.direction === MessageDirection.INBOUND) {
      await this.notifyInboundMessage(account, conversation, normalized.text || preview, normalized.mid || undefined, normalized.sentAt);
    }

    return { stored: true, duplicate: false, conversationId: conversation._id.toString() };
  }

  /** Best-effort lookup of the sender's name/avatar (requires pages_messaging). */
  private async enrichParticipant(account: SocialAccountDocument, conversation: ConversationDocument): Promise<void> {
    if (account.platform === SocialPlatform.WHATSAPP || !account.accessTokenEncrypted) return;
    try {
      const token = decryptToken(account.accessTokenEncrypted);
      const profile = account.platform === SocialPlatform.INSTAGRAM
        ? await this.facebookClient.getInstagramUserProfile(conversation.participantId, token)
        : await this.facebookClient.getMessengerUserProfile(conversation.participantId, token);
      if (!profile) return;
      const name = profile.name || [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() || (profile.username ? `@${profile.username}` : '');
      if (!name && !profile.profile_pic) return;
      conversation.participantName = name || conversation.participantName;
      conversation.participantAvatarUrl = profile.profile_pic || conversation.participantAvatarUrl;
      await this.conversationModel.updateOne(
        { _id: conversation._id },
        { $set: { participantName: conversation.participantName, participantAvatarUrl: conversation.participantAvatarUrl } },
      );
    } catch (error: any) {
      this.logger.debug(`Could not enrich Messenger participant ${conversation.participantId}: ${error.message}`);
    }
  }

  private async notifyInboundMessage(
    account: SocialAccountDocument,
    conversation: ConversationDocument,
    preview: string,
    messageId?: string,
    occurredAt?: Date,
  ): Promise<void> {
    const who = conversation.participantName || 'Someone';
    const { key, label } = CHANNELS[account.platform as InboxPlatform];
    await this.notificationsService.sendNotification({
      userId: account.userId.toString(),
      workspaceId: account.workspaceId.toString(),
      title: `New ${label} message from ${who}`,
      message: `${account.accountName}: ${preview || 'New message'}`,
      type: 'info',
      category: 'inbox',
      link: `/user/inbox?conversation=${conversation._id}`,
      groupKey: `${key}:${conversation._id}`,
      platforms: [account.platform],
      accountName: account.accountName,
      accountIds: [account._id.toString()],
      eventType: 'message',
      eventKey: messageId ? `${key}:${account._id}:${messageId}` : undefined,
      occurredAt,
    });
  }

  private async recoverMessageNotification(account: SocialAccountDocument, message: NormalizedMessage): Promise<void> {
    if (message.direction !== MessageDirection.INBOUND || !message.mid) return;
    const conversation = await this.conversationModel.findOne({ socialAccountId: account._id, participantId: message.participantId });
    if (!conversation) return;
    await this.notifyInboundMessage(account, conversation, message.text || previewText(message.text, message.attachments), message.mid, message.sentAt);
  }

  // ───────────────────────────── Dashboard API ─────────────────────────────

  async listConversations(userId: string, dto: ListConversationsDto) {
    await this.assertWorkspaceAccess(dto.workspaceId, userId);
    const workspaceObjectId = toObjectId(dto.workspaceId, 'workspace id');

    // Only show threads of accounts that are still connected.
    const accounts = await this.socialAccountModel
      .find({
        workspaceId: workspaceObjectId,
        isDeleted: false,
        platform: { $in: INBOX_PLATFORMS },
      })
      .select('_id accountName username platform profilePictureUrl status metadata')
      .lean()
      // Instagram accounts take part once messaging is switched on for this installation.
      .then((found) => found.filter((a) => a.platform !== SocialPlatform.INSTAGRAM || a.metadata?.webhooksSubscribed !== undefined));
    const accountIds = accounts.filter((a) => a.metadata?.connectionType !== 'profile').map((a) => a._id);

    const query: Record<string, any> = { workspaceId: workspaceObjectId, socialAccountId: { $in: accountIds } };
    if (dto.accountId) {
      const accountObjectId = toObjectId(dto.accountId, 'account id');
      query.socialAccountId = accountIds.some((id) => id.equals(accountObjectId)) ? accountObjectId : { $in: [] };
    }
    if (dto.unread === 'true') query.unreadCount = { $gt: 0 };
    if (dto.search) {
      const safe = dto.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { participantName: { $regex: safe, $options: 'i' } },
        { lastMessageText: { $regex: safe, $options: 'i' } },
      ];
    }

    const page = dto.page || 1;
    const limit = dto.limit || 30;

    const [conversations, total] = await Promise.all([
      this.conversationModel
        .find(query)
        .sort({ lastMessageAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.conversationModel.countDocuments(query),
    ]);

    const accountById = new Map(accounts.map((a) => [a._id.toString(), a]));

    return {
      data: conversations.map((c) => {
        const account = accountById.get(c.socialAccountId.toString());
        return {
          ...c,
          canReply: canReply(c),
          account: account
            ? {
                _id: account._id,
                accountName: account.accountName,
                platform: account.platform,
                profilePictureUrl: account.profilePictureUrl,
                status: account.status,
              }
            : null,
        };
      }),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      accounts: accounts.map((a) => ({
        _id: a._id,
        connectionType: a.metadata?.connectionType === 'profile' ? 'profile' : 'page',
        accountName: a.accountName,
        username: a.username,
        platform: a.platform,
        profilePictureUrl: a.profilePictureUrl,
        status: a.status,
        messagingEnabled: a.metadata?.webhooksSubscribed === true,
        messagingIssue:
          a.metadata?.webhookError ||
          (Array.isArray(a.metadata?.missingMessagingPermissions) && a.metadata.missingMessagingPermissions.length > 0
            ? `Missing permissions: ${a.metadata.missingMessagingPermissions.join(', ')}`
            : null),
      })),
    };
  }

  async getMessages(userId: string, conversationId: string, dto: ListMessagesDto) {
    const conversation = await this.getConversationForUser(conversationId, userId);
    const limit = dto.limit || 50;

    const query: Record<string, any> = { conversationId: conversation._id };
    if (dto.before) {
      const before = new Date(dto.before);
      if (dto.beforeId) {
        query.$or = [{ sentAt: { $lt: before } }, { sentAt: before, _id: { $lt: toObjectId(dto.beforeId, 'message id') } }];
      } else {
        query.sentAt = { $lt: before };
      }
    }

    // Fetch newest first for paging, return oldest first for rendering.
    const messages = await this.messageModel.find(query).sort({ sentAt: -1, _id: -1 }).limit(limit + 1).lean();
    const hasMore = messages.length > limit;
    const page = messages.slice(0, limit).reverse();

    return {
      conversation: {
        ...conversation.toObject(),
        canReply: canReply(conversation),
      },
      data: page,
      hasMore,
    };
  }

  async markAsRead(userId: string, conversationId: string): Promise<{ success: boolean }> {
    const conversation = await this.getConversationForUser(conversationId, userId);
    // Someone who can only look must not clear the team's unread badge or send a "seen" signal.
    const workspace = await this.assertWorkspaceAccess(conversation.workspaceId, userId);
    if (conversation.unreadCount > 0 && hasWorkspaceCapability(workspace, userId, 'content')) {
      // Preserve messages that arrived after this read began; concurrent reads must not subtract twice.
      await this.conversationModel.updateOne(
        { _id: conversation._id, unreadCount: conversation.unreadCount },
        { $set: { unreadCount: 0 } },
      );
      this.publishChange(conversation.workspaceId, conversation._id as Types.ObjectId);
      // Not awaited: opening a chat must never wait for (or fail because of) the platform.
      void this.sendSenderAction(conversation, 'mark_seen');
    }
    await this.notificationsService.markGroupAsRead(userId, `${CHANNELS[conversation.platform as InboxPlatform]?.key ?? 'messenger'}:${conversation._id}`);
    return { success: true };
  }

  async getUnreadCount(userId: string, workspaceId: string): Promise<{ unreadCount: number; unreadConversations: number }> {
    await this.assertWorkspaceAccess(workspaceId, userId);
    const workspaceObjectId = toObjectId(workspaceId, 'workspace id');
    const activeAccountIds = await this.socialAccountModel
      .find({ workspaceId: workspaceObjectId, isDeleted: false })
      .distinct('_id');

    const [result] = await this.conversationModel.aggregate([
      { $match: { workspaceId: workspaceObjectId, socialAccountId: { $in: activeAccountIds }, unreadCount: { $gt: 0 } } },
      { $group: { _id: null, unreadCount: { $sum: '$unreadCount' }, unreadConversations: { $sum: 1 } } },
    ]);

    return { unreadCount: result?.unreadCount || 0, unreadConversations: result?.unreadConversations || 0 };
  }

  /** Shows or hides "typing…" for the person while a teammate writes a reply. */
  async setTyping(userId: string, conversationId: string, typing: boolean): Promise<{ success: boolean }> {
    const conversation = await this.getConversationForUser(conversationId, userId, 'content');
    return { success: await this.sendSenderAction(conversation, typing ? 'typing_on' : 'typing_off') };
  }

  /** Cosmetic signals ("typing…", "seen"): best effort, never throws. */
  private async sendSenderAction(conversation: ConversationDocument, action: MessengerSenderAction): Promise<boolean> {
    try {
      if (!conversation.lastInboundAt || Date.now() - conversation.lastInboundAt.getTime() >= REPLY_WINDOW_MS) return false;
      const account = await this.socialAccountModel.findOne({
        _id: conversation.socialAccountId,
        platform: { $in: [SocialPlatform.FACEBOOK, SocialPlatform.WHATSAPP] },
        status: SocialAccountStatus.ACTIVE,
        isDeleted: false,
      });
      if (!account || account.metadata?.connectionType === 'profile') return false;
      if (account.platform === SocialPlatform.WHATSAPP) {
        if (action !== 'mark_seen') return false;
        const latest = await this.messageModel
          .findOne({ conversationId: conversation._id, direction: MessageDirection.INBOUND, platformMessageId: { $type: 'string' } })
          .sort({ sentAt: -1, _id: -1 }).select('platformMessageId').lean();
        if (!latest?.platformMessageId) return false;
        return await this.whatsappClient.markAsRead(account.platformAccountId, decryptToken(account.accessTokenEncrypted), latest.platformMessageId);
      }
      await this.facebookClient.sendMessengerAction(
        account.platformAccountId,
        decryptToken(account.accessTokenEncrypted),
        conversation.participantId,
        action,
      );
      return true;
    } catch (error: any) {
      this.logger.debug(`Inbox ${action} failed for conversation ${conversation._id}: ${error.message}`);
      return false;
    }
  }

  /** Resolves a library file of the conversation's own workspace into something the platform accepts. */
  private async resolveAttachment(workspaceId: Types.ObjectId, platform: InboxPlatform, mediaId: string): Promise<OutgoingFile> {
    const media = await this.mediaModel.findOne({ _id: toObjectId(mediaId, 'file id'), workspaceId, isDeleted: false });
    if (!media) throw new NotFoundException('This file is no longer in your media library.');
    return { type: CHANNELS[platform].fileType(media.mimeType, media.size), url: media.secureUrl, name: media.originalName };
  }

  /** Hands one message to the platform. Returns the id it was given. */
  private async deliver(account: SocialAccountDocument, to: string, text: string, file: OutgoingFile | null): Promise<string> {
    const token = decryptToken(account.accessTokenEncrypted);
    if (account.platform === SocialPlatform.WHATSAPP) {
      const sent = file
        ? await this.whatsappClient.sendMediaMessage(account.platformAccountId, token, to, file.type as WhatsAppMediaType, file.url, undefined, file.name)
        : await this.whatsappClient.sendTextMessage(account.platformAccountId, token, to, text, true);
      return sent.messages[0].id;
    }
    const instagram = account.platform === SocialPlatform.INSTAGRAM;
    // Instagram messages are sent through the Facebook Page the account is linked to.
    const senderId: string | undefined = instagram ? account.metadata?.facebookPageId : account.platformAccountId;
    if (!senderId) throw new BadRequestException('Reconnect this Instagram account to reply to messages.');
    const sent = file
      ? await this.facebookClient.sendMessengerAttachment(senderId, token, to, file as { type: MessengerAttachmentType; url: string })
      : await this.facebookClient.sendMessengerText(senderId, token, to, text);
    return sent.message_id;
  }

  /** Runs a platform call and turns a rejected token into a "reconnect" alert. */
  async withReauth<T>(account: SocialAccountDocument, action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error: any) {
      if (error?.requiresReauth === true) await this.socialAccountsService.markNeedsReauth(account._id.toString(), error.message);
      throw new BadRequestException(error.message || 'Failed to send the message.');
    }
  }

  /**
   * Sends one reply (text or a library file) from the connected account to the conversation participant.
   */
  async sendReply(userId: string, conversationId: string, dto: SendMessageDto) {
    const text = (dto.text || '').trim();
    if (!text && !dto.mediaId) throw new BadRequestException('Message cannot be empty.');
    if (text && dto.mediaId) throw new BadRequestException('Send the file and the text as separate messages.');

    const conversation = await this.getConversationForUser(conversationId, userId, 'content');
    const account = await this.socialAccountModel.findOne({ _id: conversation.socialAccountId, isDeleted: false });

    if (!account) {
      throw new BadRequestException('The account for this conversation is no longer connected.');
    }
    if (!isInboxPlatform(account.platform) || account.metadata?.connectionType === 'profile') {
      throw new BadRequestException('Replies are not supported for this account.');
    }
    const channel = CHANNELS[account.platform];
    if (account.status === SocialAccountStatus.NEEDS_REAUTH || account.status === SocialAccountStatus.REVOKED) {
      throw new BadRequestException(`Your ${channel.account} needs to be reconnected before you can reply.`);
    }
    if (account.platform === SocialPlatform.WHATSAPP && !isPhoneNumber(conversation.participantId)) {
      throw new BadRequestException('WhatsApp did not share this person\'s phone number. Reply to them in the WhatsApp Business app.');
    }
    if (!canReply(conversation)) throw new BadRequestException(channel.windowClosed);
    const problem = text ? channel.textProblem(text) : null;
    if (problem) throw new BadRequestException(problem);

    const file = dto.mediaId ? await this.resolveAttachment(conversation.workspaceId, account.platform, dto.mediaId) : null;
    const mid = await this.withReauth(account, () => this.deliver(account, conversation.participantId, text, file));
    return this.recordOutbound(account, conversation, userId, mid, text, file ? [file] : []);
  }

  /** A conversation, only when it belongs to this account. */
  async getAccountConversation(account: SocialAccountDocument, conversationId: string): Promise<ConversationDocument> {
    const conversation = await this.conversationModel.findOne({ _id: toObjectId(conversationId, 'conversation id'), socialAccountId: account._id });
    if (!conversation) throw new NotFoundException('Conversation not found.');
    return conversation;
  }

  /** Opens (or finds) the WhatsApp conversation with a phone number, for messages the business starts. */
  async openConversation(account: SocialAccountDocument, participantId: string): Promise<ConversationDocument> {
    return this.conversationModel.findOneAndUpdate(
      { socialAccountId: account._id, participantId },
      { $setOnInsert: { workspaceId: account.workspaceId, socialAccountId: account._id, platform: account.platform, participantId, unreadCount: 0 } },
      { upsert: true, new: true },
    );
  }

  /** Stores a message we just sent and moves its conversation to the top. */
  async recordOutbound(account: SocialAccountDocument, conversation: ConversationDocument, userId: string, mid: string, text: string, attachments: MessageAttachment[]) {
    const sentAt = new Date();
    let message: MessageDocument | null;
    try {
      message = await this.messageModel.create({
        conversationId: conversation._id,
        workspaceId: conversation.workspaceId,
        socialAccountId: account._id,
        platform: account.platform,
        platformMessageId: mid,
        direction: MessageDirection.OUTBOUND,
        senderId: account.platformAccountId,
        recipientId: conversation.participantId,
        text,
        attachments,
        status: MessageStatus.SENT,
        sentAt,
        sentByUserId: new Types.ObjectId(userId),
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      // The echo webhook was faster than us: attribute the stored echo to this user.
      // `Model<any>`: with the exact type, TypeScript gives up on this query as too deep.
      message = await (this.messageModel as Model<any>).findOneAndUpdate(
        { conversationId: conversation._id, platformMessageId: mid },
        { $set: { sentByUserId: new Types.ObjectId(userId) } },
        { new: true },
      );
    }

    await this.conversationModel.updateOne(
      { _id: conversation._id },
      {
        $set: {
          lastMessageText: previewText(text, attachments),
          lastMessageAt: sentAt,
          lastMessageDirection: MessageDirection.OUTBOUND,
        },
      },
    );

    this.publishChange(conversation.workspaceId, conversation._id as Types.ObjectId);
    return message;
  }

  /** Opens a file someone sent on WhatsApp. WhatsApp keeps received files for about a week. */
  async openAttachment(userId: string, messageId: string, index: number) {
    const message = await this.messageModel.findById(toObjectId(messageId, 'message id'));
    if (!message) throw new NotFoundException('Message not found.');
    await this.assertWorkspaceAccess(message.workspaceId, userId);
    const attachment = message.attachments[index];
    const account = attachment?.mediaId ? await this.socialAccountModel.findOne({ _id: message.socialAccountId, isDeleted: false }) : null;
    if (!attachment?.mediaId || !account) throw new NotFoundException('This file is no longer available.');
    const file = await this.whatsappClient.openMedia(attachment.mediaId, decryptToken(account.accessTokenEncrypted));
    return { ...file, name: attachment.name, mimeType: attachment.mimeType || file.mimeType };
  }

  /**
   * Imports recent Messenger or Instagram history (threads that existed before connecting,
   * or messages missed while webhooks were not configured).
   */
  async syncFacebookConversations(userId: string, accountId: string, dto: SyncInboxDto = {}) {
    const account = await this.socialAccountModel.findOne({
      _id: toObjectId(accountId, 'account id'),
      isDeleted: false,
    });
    if (!account) throw new NotFoundException('Social account not found.');
    await this.assertWorkspaceAccess(account.workspaceId, userId, 'content');
    const instagram = account.platform === SocialPlatform.INSTAGRAM;
    const ownerPageId: string | undefined = instagram ? account.metadata?.facebookPageId : account.platformAccountId;
    if ((account.platform !== SocialPlatform.FACEBOOK && !instagram) || account.metadata?.connectionType === 'profile' || !ownerPageId) {
      throw new BadRequestException('This account cannot import older messages.');
    }

    const pageId = account.platformAccountId;
    const token = decryptToken(account.accessTokenEncrypted);
    let result;
    try {
      result = await this.facebookClient.getPageConversations(ownerPageId, token, dto.includeHistory ? 5 : 25, 20, dto.after, instagram ? 'INSTAGRAM' : 'MESSENGER');
    } catch (error: any) {
      if (error instanceof FacebookGraphError && error.requiresReauth) {
        await this.socialAccountsService.markNeedsReauth(account._id.toString(), error.message);
      }
      if (error instanceof FacebookGraphError && error.isPermissionError) {
        throw new BadRequestException(
          instagram
            ? 'Instagram did not allow reading messages. Reconnect the account and allow access to messages. In the Instagram app, "Allow access to messages" must also be on.'
            : 'Facebook did not allow reading Page messages. Reconnect the Page and allow the "Manage and access Page conversations in Messenger" permission.',
        );
      }
      throw new BadRequestException(error.message || 'Failed to sync Messenger conversations.');
    }

    let conversationsSynced = 0;
    let messagesImported = 0;

    for (const thread of result.data || []) {
      const participant = thread.participants?.data?.find((p) => p.id !== pageId);
      if (!participant) continue;

      const conversation = await this.conversationModel.findOneAndUpdate(
        { socialAccountId: account._id, participantId: participant.id },
        {
          $setOnInsert: {
            workspaceId: account.workspaceId,
            socialAccountId: account._id,
            platform: account.platform,
            participantId: participant.id,
            unreadCount: 0,
          },
          $set: {
            platformConversationId: thread.id,
            ...(participant.name || participant.username ? { participantName: participant.name || `@${participant.username}` } : {}),
          },
        },
        { upsert: true, new: true },
      );
      conversationsSynced++;

      let latest: { at: Date; text: string; direction: MessageDirection } | null = null;
      let latestInbound: Date | null = null;

      for await (const batch of this.facebookClient.conversationMessagePages(thread, token, !!dto.includeHistory)) {
        const writes: AnyBulkWriteOperation<Message>[] = [];
        for (const m of batch) {
          const fromPage = m.from?.id === pageId;
          const sentAt = new Date(m.created_time);
          const attachments: MessageAttachment[] = (m.attachments?.data || []).map((a) => ({
            type: a.image_data ? 'image' : a.video_data ? 'video' : 'file',
            url: a.image_data?.url || a.video_data?.url || a.file_url,
            name: a.name,
          }));
          const direction = fromPage ? MessageDirection.OUTBOUND : MessageDirection.INBOUND;

          if (!latest || sentAt > latest.at) latest = { at: sentAt, text: previewText(m.message || '', attachments), direction };
          if (!fromPage && (!latestInbound || sentAt > latestInbound)) latestInbound = sentAt;

          const stored = {
            conversationId: conversation._id,
            workspaceId: account.workspaceId,
            socialAccountId: account._id,
            platform: account.platform,
            platformMessageId: m.id,
            direction,
            senderId: m.from?.id || (fromPage ? pageId : participant.id),
            recipientId: fromPage ? participant.id : pageId,
            text: m.message || '',
            attachments,
            status: fromPage ? MessageStatus.SENT : MessageStatus.RECEIVED,
            sentAt,
          };
          writes.push({
            updateOne: {
              filter: { socialAccountId: account._id, platformMessageId: m.id },
              update: { $setOnInsert: stored },
              upsert: true,
              timestamps: false,
            },
          });
        }
        if (writes.length) {
          const imported = await this.messageModel.bulkWrite(writes, { ordered: false });
          messagesImported += imported.upsertedCount;
        }
      }

      if (latest) {
        await this.conversationModel.updateOne(
          { _id: conversation._id, $or: [{ lastMessageAt: null }, { lastMessageAt: { $lte: latest.at } }] },
          { $set: { lastMessageAt: latest.at, lastMessageText: latest.text, lastMessageDirection: latest.direction } },
        );
      }
      if (latestInbound) {
        await this.conversationModel.updateOne({ _id: conversation._id }, { $max: { lastInboundAt: latestInbound } });
      }
    }

    this.logger.log(`Synced ${conversationsSynced} Messenger conversations (${messagesImported} new messages) for Page ${pageId}`);
    return { conversationsSynced, messagesImported, after: result.paging?.next ? result.paging.cursors?.after : undefined };
  }
}
