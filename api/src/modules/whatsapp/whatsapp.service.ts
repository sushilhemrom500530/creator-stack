import { BadRequestException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { timingSafeEqual } from 'crypto';
import { Model, Types } from 'mongoose';
import { verifyMetaSignature } from '../inbox/utils/meta-signature.util';
import { InboxService } from '../inbox/inbox.service';
import { isPhoneNumber } from '../inbox/channels';
import { MessageDirection } from '../inbox/schemas/conversation.schema';
import { MessageStatus } from '../inbox/schemas/message.schema';
import { SocialAccountsService } from '../social-accounts/social-accounts.service';
import { SocialAccount, SocialAccountDocument, SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import { WorkspaceCapability } from '../workspaces/utils/workspace-access.util';
import { decryptToken } from '../../common/utils';
import { ConnectWhatsAppDto, SendTemplateDto } from './dto';
import { WhatsAppClient, whatsAppErrorText } from './whatsapp.client';
import { readIncoming, renderTemplate, templateComponents, toTemplateOption } from './whatsapp-messages';
import type { TemplateOption, WhatsAppWebhookPayload, WhatsAppWebhookValue } from './whatsapp.types';

const WEBHOOK_MISSING = 'WhatsApp did not confirm message delivery to this app. Connect the number again.';

@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly client: WhatsAppClient,
    private readonly socialAccounts: SocialAccountsService,
    private readonly inbox: InboxService,
    @InjectModel(SocialAccount.name) private readonly accountModel: Model<SocialAccountDocument>,
  ) {}

  /** Connects a business number after checking with WhatsApp that the token really controls it. */
  async connect(userId: string, dto: ConnectWhatsAppDto): Promise<SocialAccountDocument> {
    await this.socialAccounts.verifyWorkspaceAccess(dto.workspaceId, userId, 'manage');
    const number = (await this.client.getPhoneNumbers(dto.businessAccountId, dto.accessToken)).find((n) => n.id === dto.phoneNumberId);
    if (!number) throw new BadRequestException('This phone number ID does not belong to that WhatsApp Business Account.');

    let webhookError: string | null = null;
    try {
      if (!(await this.client.subscribe(dto.businessAccountId, dto.accessToken))) webhookError = WEBHOOK_MISSING;
    } catch (error: any) {
      webhookError = error.message || WEBHOOK_MISSING;
    }

    return this.socialAccounts.connect(userId, {
      workspaceId: dto.workspaceId,
      platform: SocialPlatform.WHATSAPP,
      platformAccountId: number.id,
      accountName: number.verified_name || number.display_phone_number,
      username: number.display_phone_number,
      accessToken: dto.accessToken,
      metadata: {
        businessAccountId: dto.businessAccountId,
        qualityRating: number.quality_rating,
        webhooksSubscribed: !webhookError,
        webhookError,
      },
    });
  }

  private async getAccount(accountId: string, userId: string, capability: WorkspaceCapability): Promise<SocialAccountDocument> {
    if (!Types.ObjectId.isValid(accountId)) throw new BadRequestException('Invalid account.');
    const account = await this.socialAccounts.findOne(accountId, userId, capability);
    if (account.platform !== SocialPlatform.WHATSAPP) throw new NotFoundException('WhatsApp number not found.');
    return account;
  }

  private async loadTemplates(account: SocialAccountDocument): Promise<TemplateOption[]> {
    const templates = await this.inbox.withReauth(account, () =>
      this.client.getMessageTemplates(account.metadata.businessAccountId, decryptToken(account.accessTokenEncrypted)));
    return templates.filter((t) => t.status?.toUpperCase() === 'APPROVED').map(toTemplateOption);
  }

  async getTemplates(accountId: string, userId: string): Promise<TemplateOption[]> {
    return this.loadTemplates(await this.getAccount(accountId, userId, 'content'));
  }

  /** Sends an approved template: the only way to write first, or after the 24-hour reply window. */
  async sendTemplate(accountId: string, userId: string, dto: SendTemplateDto) {
    const account = await this.getAccount(accountId, userId, 'content');
    let to: string;
    if (dto.conversationId) {
      to = (await this.inbox.getAccountConversation(account, dto.conversationId)).participantId;
      if (!isPhoneNumber(to)) throw new BadRequestException('WhatsApp did not share this person\'s phone number. Reply to them in the WhatsApp Business app.');
    } else {
      to = (dto.to || '').replace(/\D/g, '').replace(/^00/, '');
      if (!/^[1-9]\d{6,14}$/.test(to)) throw new BadRequestException('Enter the full phone number, including the country code.');
    }

    const template = (await this.loadTemplates(account)).find((t) => t.name === dto.name && t.language === dto.language);
    if (!template) throw new BadRequestException('This template is not approved any more. Choose another one.');
    if (template.unsupported) throw new BadRequestException(template.unsupported);
    const header = (dto.header || []).map((v) => v.trim());
    const body = (dto.body || []).map((v) => v.trim());
    if (header.length !== template.headerVariables.length || body.length !== template.bodyVariables.length || [...header, ...body].some((v) => !v)) {
      throw new BadRequestException('Fill in every blank of the template.');
    }

    const sent = await this.inbox.withReauth(account, () => this.client.sendTemplateMessage(
      account.platformAccountId, decryptToken(account.accessTokenEncrypted), to, template.name, template.language, templateComponents(template, header, body)));
    // WhatsApp may correct the number (e.g. Brazil's extra 9); replies will arrive from the corrected one.
    const corrected = sent.contacts?.[0]?.wa_id;
    const conversation = await this.inbox.openConversation(account, corrected && isPhoneNumber(corrected) ? corrected : to);
    const sentMessage = await this.inbox.recordOutbound(account, conversation, userId, sent.messages[0].id, renderTemplate(template, header, body), []);
    return { conversationId: conversation._id.toString(), sentMessage };
  }

  // ───────────────────────────── Webhook ─────────────────────────────

  verifyWebhookChallenge(mode: string, token: string, challenge: string): string {
    const expected = Buffer.from(this.configService.get<string>('social.whatsapp.webhookVerifyToken') || '');
    const given = Buffer.from(typeof token === 'string' ? token : '');
    if (mode === 'subscribe' && expected.length && given.length === expected.length && timingSafeEqual(given, expected) && typeof challenge === 'string') return challenge;
    throw new UnauthorizedException('WhatsApp webhook verification token mismatch.');
  }

  assertWebhookSignature(rawBody: Buffer | undefined, signatureHeader?: string): void {
    if (!verifyMetaSignature(rawBody, signatureHeader, this.configService.get<string>('social.meta.appSecret'))) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
  }

  /** Stores incoming messages and delivery reports. Each event is isolated; returns how many failed so Meta can retry. */
  async processWebhookEvent(payload: WhatsAppWebhookPayload): Promise<{ stored: number; failures: number }> {
    const result = { stored: 0, failures: 0 };
    if (payload?.object !== 'whatsapp_business_account') return result;
    for (const change of (payload.entry || []).flatMap((e) => e.changes || [])) {
      const numberId = change.field === 'messages' ? change.value?.metadata?.phone_number_id : undefined;
      if (!numberId) continue;
      // The same number can be connected in several workspaces.
      const accounts = await this.accountModel.find({ platform: SocialPlatform.WHATSAPP, platformAccountId: numberId, isDeleted: false });
      for (const account of accounts) await this.handleChange(account, change.value, result);
    }
    return result;
  }

  private async handleChange(account: SocialAccountDocument, value: WhatsAppWebhookValue, result: { stored: number; failures: number }) {
    const attempt = async (what: string, action: () => Promise<void>) => {
      try {
        await action();
      } catch (error: any) {
        result.failures++;
        this.logger.error(`Could not save a WhatsApp ${what}: ${error.message}`);
      }
    };
    const sentAt = (timestamp: string) => new Date((Number(timestamp) || Date.now() / 1000) * 1000);

    for (const message of value.messages || []) {
      await attempt('message', async () => {
        const participantId = message.from || message.from_user_id;
        const content = readIncoming(message);
        if (!participantId || !content) return;
        const contact = value.contacts?.find((c) => c.wa_id === participantId || c.user_id === participantId);
        const ingested = await this.inbox.ingestMessage(account, {
          participantId, participantName: contact?.profile?.name, direction: MessageDirection.INBOUND,
          senderId: participantId, recipientId: account.platformAccountId, mid: message.id, sentAt: sentAt(message.timestamp), ...content,
        });
        if (ingested.stored) result.stored++;
      });
    }
    for (const status of value.statuses || []) {
      await attempt('delivery report', async () => {
        if (!(Object.values(MessageStatus) as string[]).includes(status.status)) return;
        const error = status.errors?.[0];
        await this.inbox.updateDeliveryStatus(account, status.id, status.status as MessageStatus,
          status.status === 'failed' ? whatsAppErrorText(error?.code, error?.title || 'WhatsApp could not deliver this message.') : undefined);
      });
    }
  }
}
