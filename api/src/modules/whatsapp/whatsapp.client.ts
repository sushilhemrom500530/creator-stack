import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformError, jsonRequest, platformRequest } from '../../providers/social/shared/platform-http';
import type { WhatsAppMediaType } from '../inbox/channels';
import { WhatsAppMessageResponse, WhatsAppPhoneNumber, WhatsAppTemplate } from './whatsapp.types';

const LABEL = 'WhatsApp';
/** Files are only fetched, with the account's token, from Meta's own servers. */
const MEDIA_HOSTS = /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/i;
const MAX_TEMPLATE_PAGES = 5;

/** What to tell people for the failures they can act on. https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes */
const FRIENDLY: Record<string, string> = {
  '131047': 'More than 24 hours have passed since this person last wrote. Send an approved template instead.',
  '131026': 'WhatsApp could not deliver this message. The number may not use WhatsApp, or the person has not accepted its latest terms.',
  '131051': 'WhatsApp does not support this type of message.',
  '131053': 'WhatsApp could not process this file. Try another format.',
  '132001': 'This template does not exist in the chosen language, or is not approved yet.',
  '132000': 'The number of values does not match the template.',
};
export const whatsAppErrorText = (code: string | number | undefined, fallback: string): string => FRIENDLY[String(code)] || fallback;

@Injectable()
export class WhatsAppClient {
  private readonly logger = new Logger(WhatsAppClient.name);

  constructor(private readonly configService: ConfigService) {}

  private async graph<T>(path: string, token: string, body?: unknown): Promise<T> {
    const version = this.configService.get<string>('social.meta.graphVersion') || 'v21.0';
    try {
      return (await platformRequest<T>(LABEL, `https://graph.facebook.com/${version}/${path}`, jsonRequest(token, body))).data;
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      this.logger.warn(`WhatsApp request failed (status ${error.httpStatus}, code ${error.code}).`);
      // Graph answers 400 or 401 with code 190 for a token that no longer works.
      if (error.code === '190' || error.requiresReauth) {
        throw new PlatformError('The WhatsApp access token has expired or was removed. Connect the number again with a new token.', { status: error.httpStatus, code: error.code, requiresReauth: true });
      }
      throw new PlatformError(whatsAppErrorText(error.code, error.message), { status: error.httpStatus, code: error.code, transient: error.transient });
    }
  }

  private send(phoneNumberId: string, token: string, to: string, type: string, content: unknown) {
    return this.graph<WhatsAppMessageResponse>(`${phoneNumberId}/messages`, token, {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type, [type]: content,
    });
  }

  sendTextMessage(phoneNumberId: string, token: string, to: string, body: string, previewUrl = false) {
    return this.send(phoneNumberId, token, to, 'text', { preview_url: previewUrl, body });
  }

  sendMediaMessage(phoneNumberId: string, token: string, to: string, type: WhatsAppMediaType, link: string, caption?: string, filename?: string) {
    return this.send(phoneNumberId, token, to, type, {
      link,
      ...(caption && type !== 'audio' ? { caption } : {}),
      ...(filename && type === 'document' ? { filename } : {}),
    });
  }

  sendTemplateMessage(phoneNumberId: string, token: string, to: string, name: string, language: string, components: unknown[]) {
    return this.send(phoneNumberId, token, to, 'template', { name, language: { code: language }, ...(components.length ? { components } : {}) });
  }

  /** Every template of the business account, whatever its review status. */
  async getMessageTemplates(wabaId: string, token: string): Promise<WhatsAppTemplate[]> {
    const templates: WhatsAppTemplate[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_TEMPLATE_PAGES; page++) {
      const result = await this.graph<{ data?: WhatsAppTemplate[]; paging?: { next?: string; cursors?: { after?: string } } }>(
        `${wabaId}/message_templates?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, token);
      templates.push(...(result.data || []));
      after = result.paging?.next ? result.paging.cursors?.after : undefined;
      if (!after) break;
    }
    return templates;
  }

  async getPhoneNumbers(wabaId: string, token: string): Promise<WhatsAppPhoneNumber[]> {
    return (await this.graph<{ data?: WhatsAppPhoneNumber[] }>(`${wabaId}/phone_numbers?fields=id,verified_name,display_phone_number,quality_rating&limit=100`, token)).data || [];
  }

  /** Asks WhatsApp to deliver this business account's messages to our webhook. */
  async subscribe(wabaId: string, token: string): Promise<boolean> {
    return (await this.graph<{ success?: boolean }>(`${wabaId}/subscribed_apps`, token, {})).success === true;
  }

  /** Shows the blue ticks for this message and everything before it. */
  async markAsRead(phoneNumberId: string, token: string, messageId: string): Promise<boolean> {
    return (await this.graph<{ success?: boolean }>(`${phoneNumberId}/messages`, token, {
      messaging_product: 'whatsapp', status: 'read', message_id: messageId,
    })).success === true;
  }

  /** Opens a received file. Its address is private and short-lived, so it is streamed rather than shared. */
  async openMedia(mediaId: string, token: string): Promise<{ body: ReadableStream<Uint8Array>; mimeType: string; size?: number }> {
    const gone = new PlatformError('This file is no longer available from WhatsApp.');
    const media = await this.graph<{ url?: string; mime_type?: string; file_size?: number }>(encodeURIComponent(mediaId), token).catch((error) => {
      throw error?.requiresReauth || error?.transient ? error : gone;
    });
    let url: URL;
    try {
      url = new URL(media.url || '');
    } catch {
      throw gone;
    }
    if (url.protocol !== 'https:' || !MEDIA_HOSTS.test(url.hostname)) throw gone;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(120_000) }).catch(() => null);
    if (!response?.ok || !response.body) throw gone;
    return { body: response.body, mimeType: media.mime_type || 'application/octet-stream', size: media.file_size };
  }
}
