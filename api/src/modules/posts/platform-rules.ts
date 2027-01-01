import { SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import { FACEBOOK_MAX_PHOTOS, FACEBOOK_MAX_POST_LENGTH } from '../../providers/social/facebook/facebook.provider';
import { isVideoUrl } from '../../providers/social/shared/platform-http';
import { X_MAX_LENGTH, xTextLength } from '../../providers/social/x/x-text';

interface PlatformRule {
  label: string;
  maxLength: number;
  length?: (text: string) => number;
  /** Most photos per post; 0 means the platform only takes video. */
  maxPhotos: number;
  mediaRequired?: boolean;
  /** Photos and videos can be combined in one post. */
  mixedMedia?: boolean;
  options?: (options: Record<string, any>) => string | null;
}

const RULES: Record<SocialPlatform, PlatformRule> = {
  [SocialPlatform.FACEBOOK]: { label: 'Facebook', maxLength: FACEBOOK_MAX_POST_LENGTH, maxPhotos: FACEBOOK_MAX_PHOTOS },
  [SocialPlatform.INSTAGRAM]: { label: 'Instagram', maxLength: 2200, maxPhotos: 10, mediaRequired: true, mixedMedia: true },
  [SocialPlatform.THREADS]: { label: 'Threads', maxLength: 500, maxPhotos: 10, mixedMedia: true },
  [SocialPlatform.LINKEDIN]: { label: 'LinkedIn', maxLength: 3000, maxPhotos: 20 },
  [SocialPlatform.X]: { label: 'X', maxLength: X_MAX_LENGTH, length: xTextLength, maxPhotos: 4 },
  [SocialPlatform.YOUTUBE]: {
    label: 'YouTube', maxLength: 5000, maxPhotos: 0, mediaRequired: true,
    options: ({ title, privacyStatus, madeForKids }) => {
      if (typeof title !== 'string' || !title.trim()) return 'Give the YouTube video a title.';
      if (title.trim().length > 100) return 'YouTube titles can have up to 100 characters.';
      if (/[<>]/.test(title)) return 'YouTube titles cannot contain < or >.';
      if (!['public', 'unlisted', 'private'].includes(privacyStatus)) return 'Choose who can see the YouTube video.';
      return typeof madeForKids === 'boolean' ? null : 'Choose whether the YouTube video is made for kids.';
    },
  },
  [SocialPlatform.TIKTOK]: {
    label: 'TikTok', maxLength: 2200, maxPhotos: 0, mediaRequired: true,
    options: ({ privacyLevel, paidPartnership }) => {
      if (typeof privacyLevel !== 'string' || !privacyLevel) return 'Choose who can see the TikTok video.';
      return paidPartnership === true && privacyLevel === 'SELF_ONLY' ? 'TikTok does not allow paid partnership videos that only you can see.' : null;
    },
  },
  [SocialPlatform.PINTEREST]: {
    label: 'Pinterest', maxLength: 800, maxPhotos: 5, mediaRequired: true,
    options: ({ boardId, title }) => {
      if (typeof boardId !== 'string' || !boardId) return 'Choose a Pinterest board.';
      return typeof title === 'string' && title.length > 100 ? 'Pinterest titles can have up to 100 characters.' : null;
    },
  },
  [SocialPlatform.WHATSAPP]: { label: 'WhatsApp', maxLength: 0, maxPhotos: 0 },
};

/** Why this post cannot go to this platform, or null when it can. The composer mirrors these rules. */
export function platformProblem(platform: SocialPlatform, content: string, media: string[], options: Record<string, any> = {}): string | null {
  const rule = RULES[platform];
  if (platform === SocialPlatform.WHATSAPP) return 'WhatsApp is for conversations. Posts cannot be published to it.';
  const length = rule.length ? rule.length(content) : content.length;
  if (length > rule.maxLength) return `The text is too long for ${rule.label} (${length} of ${rule.maxLength} characters).`;
  if (platform === SocialPlatform.YOUTUBE && /[<>]/.test(content)) return 'YouTube descriptions cannot contain < or >.';

  const videos = media.filter(isVideoUrl).length;
  const photos = media.length - videos;
  if (rule.maxPhotos === 0) {
    if (videos !== 1 || photos) return `${rule.label} needs exactly one video.`;
  } else {
    if (rule.mediaRequired && !media.length) return `${rule.label} needs at least one photo or video.`;
    if (!rule.mixedMedia && videos && media.length > 1) return `${rule.label} posts can have one video or up to ${rule.maxPhotos} photos, not both.`;
    if (media.length > rule.maxPhotos) return `${rule.label} posts can have up to ${rule.maxPhotos} ${rule.mixedMedia ? 'photos and videos' : 'photos'}.`;
  }
  return rule.options?.(options) ?? null;
}
