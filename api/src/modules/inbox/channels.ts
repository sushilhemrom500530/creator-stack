import { BadRequestException } from '@nestjs/common';
import { SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import type { MessengerAttachmentType } from '../../providers/social/facebook/facebook.types';

const MB = 1024 * 1024;

export type WhatsAppMediaType = 'image' | 'video' | 'audio' | 'document';
export type InboxPlatform = SocialPlatform.FACEBOOK | SocialPlatform.INSTAGRAM | SocialPlatform.WHATSAPP;
export const INBOX_PLATFORMS: InboxPlatform[] = [SocialPlatform.FACEBOOK, SocialPlatform.INSTAGRAM, SocialPlatform.WHATSAPP];
export const isInboxPlatform = (platform: string): platform is InboxPlatform => (INBOX_PLATFORMS as string[]).includes(platform);

/** Messenger, Instagram and WhatsApp all allow free-form replies for 24 hours after the person's last message. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MESSENGER_MAX_IMAGE_BYTES = 8 * MB;
export const MESSENGER_MAX_FILE_BYTES = 25 * MB;
const MESSENGER_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif']);
const WHATSAPP_AUDIO_TYPES = new Set(['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg']);

export function messengerAttachmentType(mimeType: string): MessengerAttachmentType {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

const tooLarge = (label: string, mb: number) => new BadRequestException(`This file is too large for ${label}. The limit is ${mb} MB.`);

/** Messenger and Instagram: one limit for photos, one for everything else. */
function metaFile(label: string, mimeType: string, size: number, images: Set<string>, imageText: string): MessengerAttachmentType {
  const type = messengerAttachmentType(mimeType);
  if (type === 'image' && !images.has(mimeType)) throw new BadRequestException(`${label} supports ${imageText} images.`);
  const limit = type === 'image' ? MESSENGER_MAX_IMAGE_BYTES : MESSENGER_MAX_FILE_BYTES;
  if (size > limit) throw tooLarge(label, limit / MB);
  return type;
}

interface Channel {
  label: string;
  /** Used in notification group and event keys; changing it would repeat old notifications. */
  key: string;
  /** What the connected account is called in messages to the person using the app. */
  account: string;
  textProblem(text: string): string | null;
  /** How the platform sends a file of this kind, or an explanation why it cannot. */
  fileType(mimeType: string, size: number): MessengerAttachmentType | WhatsAppMediaType;
  windowClosed: string;
}

export const CHANNELS: Record<InboxPlatform, Channel> = {
  [SocialPlatform.FACEBOOK]: {
    label: 'Messenger',
    key: 'messenger',
    account: 'Facebook Page',
    textProblem: (text) => (text.length > 2000 ? 'Messenger messages can have up to 2,000 characters.' : null),
    fileType: (mime, size) => metaFile('Messenger', mime, size, MESSENGER_IMAGE_TYPES, 'JPG, PNG and GIF'),
    windowClosed: "Facebook only allows replies within 24 hours of the person's last message. You can reply once they message your Page again.",
  },
  [SocialPlatform.INSTAGRAM]: {
    label: 'Instagram',
    key: 'instagram',
    account: 'Instagram account',
    // Instagram counts bytes, so emoji and non-Latin letters use more than one.
    textProblem: (text) => (Buffer.byteLength(text, 'utf8') > 1000 ? 'This message is too long for Instagram. Shorten it or send it in parts.' : null),
    fileType: (mime, size) => {
      const type = metaFile('Instagram', mime, size, new Set(['image/jpeg', 'image/png']), 'JPG and PNG');
      if (type === 'file' && mime !== 'application/pdf') throw new BadRequestException('Instagram only accepts PDF documents.');
      return type;
    },
    windowClosed: "Instagram only allows replies within 24 hours of the person's last message. You can reply once they message you again.",
  },
  [SocialPlatform.WHATSAPP]: {
    label: 'WhatsApp',
    key: 'whatsapp',
    account: 'WhatsApp number',
    textProblem: (text) => (text.length > 4096 ? 'WhatsApp messages can have up to 4,096 characters.' : null),
    // Whatever WhatsApp cannot show inside the chat is sent as a document instead of being refused.
    fileType: (mime, size) => {
      if ((mime === 'image/jpeg' || mime === 'image/png') && size <= 5 * MB) return 'image';
      if ((mime === 'video/mp4' || mime === 'video/3gpp') && size <= 16 * MB) return 'video';
      if (WHATSAPP_AUDIO_TYPES.has(mime) && size <= 16 * MB) return 'audio';
      if (size > 100 * MB) throw tooLarge('WhatsApp', 100);
      return 'document';
    },
    windowClosed: "WhatsApp only allows free-form replies within 24 hours of the person's last message. Send an approved template to write to them now.",
  },
};

/** WhatsApp can identify people by an opaque id instead of a phone number; only a number can be written to. */
export const isPhoneNumber = (id: string): boolean => /^\d{6,15}$/.test(id);

export function canReply(conversation: { platform: string; participantId: string; lastInboundAt?: Date | null }, now = Date.now()): boolean {
  if (!conversation.lastInboundAt || now - new Date(conversation.lastInboundAt).getTime() >= REPLY_WINDOW_MS) return false;
  return conversation.platform !== (SocialPlatform.WHATSAPP as string) || isPhoneNumber(conversation.participantId);
}
