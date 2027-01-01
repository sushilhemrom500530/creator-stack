/**
 * Composer rules shared by the Create Post screen. They mirror the API's validation so people see
 * problems before submitting; the API remains the source of truth.
 */

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const FACEBOOK_MAX_PHOTOS = 10;
export const MAX_MEDIA_PER_POST = 10;
/** Slightly above the API's 1 minute so a scheduled post isn't rejected by the time it is submitted. */
export const MIN_SCHEDULE_LEAD_MS = 2 * 60 * 1000;
export const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const ACCEPTED_VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm", "video/x-m4v"];
export const ACCEPT_ATTRIBUTE = [...ACCEPTED_IMAGE_TYPES, ...ACCEPTED_VIDEO_TYPES].join(",");

export type MediaKind = "image" | "video";

interface PlatformLimit {
    label: string;
    maxChars: number;
    /** Most photos per post; 0 means the platform only takes video. */
    maxPhotos: number;
    mediaRequired?: boolean;
    /** Photos and videos can be combined in one post. */
    mixedMedia?: boolean;
}

export const PLATFORM_LIMITS: Record<string, PlatformLimit> = {
    facebook: { label: "Facebook", maxChars: 63206, maxPhotos: FACEBOOK_MAX_PHOTOS },
    instagram: { label: "Instagram", maxChars: 2200, maxPhotos: 10, mediaRequired: true, mixedMedia: true },
    threads: { label: "Threads", maxChars: 500, maxPhotos: 10, mixedMedia: true },
    x: { label: "X", maxChars: 280, maxPhotos: 4 },
    linkedin: { label: "LinkedIn", maxChars: 3000, maxPhotos: 20 },
    youtube: { label: "YouTube", maxChars: 5000, maxPhotos: 0, mediaRequired: true },
    tiktok: { label: "TikTok", maxChars: 2200, maxPhotos: 0, mediaRequired: true },
    pinterest: { label: "Pinterest", maxChars: 800, maxPhotos: 5, mediaRequired: true },
};

/** Settings one account needs besides text and media. */
export interface TargetOptions {
    title?: string;
    privacyStatus?: string;
    madeForKids?: boolean;
    containsSyntheticMedia?: boolean;
    privacyLevel?: string;
    allowComment?: boolean;
    allowDuet?: boolean;
    allowStitch?: boolean;
    ownBrand?: boolean;
    paidPartnership?: boolean;
    aiGenerated?: boolean;
    boardId?: string;
}

/** Length as X counts it: every link is 23, an emoji is 2, and most non-Latin characters are 2. */
function xTextLength(text: string): number {
    let length = 0;
    const rest = text.normalize("NFC").replace(/https?:\/\/\S+/gi, () => {
        length += 23;
        return "";
    });
    const single = (p: number) => p <= 4351 || (p >= 8192 && p <= 8205) || (p >= 8208 && p <= 8223) || (p >= 8242 && p <= 8247);
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(rest)) {
        if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment) && !/^[\d#*©®]$/u.test(segment)) length += 2;
        else for (const char of segment) length += single(char.codePointAt(0)!) ? 1 : 2;
    }
    return length;
}

/** Text length as the platform counts it. */
export const textLength = (platform: string | undefined, text: string) => (platform === "x" ? xTextLength(text) : text.length);

/** What is still missing in an account's own settings, or null. */
export function validateTargetOptions(platform: string, options: TargetOptions = {}): string | null {
    if (platform === "youtube") {
        if (!options.title?.trim()) return "Give the YouTube video a title.";
        if (/[<>]/.test(options.title)) return "YouTube titles cannot contain < or >.";
        if (!options.privacyStatus) return "Choose who can see the YouTube video.";
        if (options.madeForKids === undefined) return "Choose whether the YouTube video is made for kids.";
    }
    if (platform === "tiktok" && !options.privacyLevel) return "Choose who can see the TikTok video.";
    if (platform === "pinterest" && !options.boardId) return "Choose a Pinterest board.";
    return null;
}

export function mediaKindOf(file: { type: string }): MediaKind | null {
    if (ACCEPTED_IMAGE_TYPES.includes(file.type)) return "image";
    if (ACCEPTED_VIDEO_TYPES.includes(file.type)) return "video";
    return null;
}

function formatMb(bytes: number): string {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Why a single file can't be uploaded, or null when it can. */
export function validateFileForUpload(file: { name: string; type: string; size: number }): string | null {
    if (!mediaKindOf(file)) return `${file.name}: unsupported file type. Use JPG, PNG, WEBP, GIF, MP4, MOV or WEBM.`;
    if (file.size === 0) return `${file.name} is empty.`;
    if (file.size > MAX_UPLOAD_BYTES) return `${file.name} is ${formatMb(file.size)} — the limit is 100 MB per file.`;
    return null;
}

/** Why this combination of media can't be posted to the selected platforms, or null when it can. */
export function validateMediaSet(kinds: MediaKind[], platforms: string[]): string | null {
    if (kinds.length > MAX_MEDIA_PER_POST) return `A post can include up to ${MAX_MEDIA_PER_POST} photos or videos.`;
    const videos = kinds.filter((k) => k === "video").length;
    for (const platform of platforms) {
        const rule = PLATFORM_LIMITS[platform];
        if (!rule || kinds.length === 0) continue;
        if (rule.maxPhotos === 0) {
            if (kinds.length !== 1 || videos !== 1) return `${rule.label} posts need exactly one video.`;
        } else if (!rule.mixedMedia && videos > 0 && kinds.length > 1) {
            return `${rule.label} posts can have one video, or up to ${rule.maxPhotos} photos — not both.`;
        } else if (kinds.length > rule.maxPhotos) {
            return `${rule.label} posts support up to ${rule.maxPhotos} ${rule.mixedMedia ? "photos or videos" : "photos"}.`;
        }
    }
    return null;
}

export function isValidHttpUrl(value: string): boolean {
    try {
        const u = new URL(value.trim());
        return u.protocol === "http:" || u.protocol === "https:";
    } catch {
        return false;
    }
}

/** The strictest character limit across the selected platforms. */
export function characterLimit(platforms: string[]): { limit: number; platform?: string } {
    let best: { limit: number; platform?: string } = { limit: PLATFORM_LIMITS.facebook.maxChars };
    for (const p of platforms) {
        const max = PLATFORM_LIMITS[p]?.maxChars;
        if (max !== undefined && (best.platform === undefined || max < best.limit)) best = { limit: max, platform: p };
    }
    return best;
}

export interface ComposerState {
    platforms: string[];
    content: string;
    mediaKinds: MediaKind[];
    linkUrl: string;
    uploading: number;
    failedUploads: number;
    /** Settings of each selected account, in the same order as `platforms`. */
    options?: TargetOptions[];
}

/** First problem that blocks posting, or null when the post is ready. */
export function validateComposer(s: ComposerState): string | null {
    if (s.platforms.length === 0) return "Select at least one account to post to.";
    if (!s.content.trim()) return "Write the text of your post.";
    for (const platform of s.platforms) {
        const rule = PLATFORM_LIMITS[platform];
        // X counts the link as part of the text.
        const length = textLength(platform, platform === "x" && s.linkUrl.trim() ? `${s.content}\n${s.linkUrl.trim()}` : s.content);
        if (rule && length > rule.maxChars) return `Text is too long for ${rule.label} (${length.toLocaleString()}/${rule.maxChars.toLocaleString()}).`;
    }
    if (s.platforms.includes("youtube") && /[<>]/.test(s.content)) return "YouTube descriptions cannot contain < or >.";
    if (s.linkUrl.trim() && !isValidHttpUrl(s.linkUrl)) return "The link must be a valid http(s) URL.";
    if (s.uploading > 0) return "Wait for your media to finish uploading.";
    if (s.failedUploads > 0) return "Remove or retry the files that failed to upload.";
    const mediaError = validateMediaSet(s.mediaKinds, s.platforms);
    if (mediaError) return mediaError;
    const needsMedia = s.platforms.map((p) => PLATFORM_LIMITS[p]).find((rule) => rule?.mediaRequired);
    if (needsMedia && s.mediaKinds.length === 0) return needsMedia.maxPhotos === 0 ? `${needsMedia.label} needs a video.` : `${needsMedia.label} needs at least one photo or video.`;
    for (const [index, platform] of s.platforms.entries()) {
        const problem = validateTargetOptions(platform, s.options?.[index]);
        if (problem) return problem;
    }
    return null;
}

/** Why a scheduled time can't be used, or null when it can. */
export function validateScheduleTime(when: Date | null | undefined, now = Date.now()): string | null {
    if (!when || Number.isNaN(when.getTime())) return "Pick a date and time.";
    if (when.getTime() < now + MIN_SCHEDULE_LEAD_MS) return "Pick a time at least 2 minutes from now.";
    if (when.getTime() > now + MAX_SCHEDULE_AHEAD_MS) return "Posts can be scheduled up to 1 year ahead.";
    return null;
}

/** Default suggestion for the schedule picker: the next full hour that is at least 30 minutes away. */
export function defaultScheduleTime(now = new Date()): Date {
    const d = new Date(now.getTime() + 30 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d;
}

/** Runs async tasks with at most `limit` in flight; resolves when all have settled. */
export async function runWithConcurrency<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
    let index = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        while (index < items.length) {
            const item = items[index++];
            await task(item).catch(() => undefined);
        }
    });
    await Promise.all(workers);
}
