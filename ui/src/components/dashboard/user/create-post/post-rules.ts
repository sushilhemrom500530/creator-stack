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

export const PLATFORM_LIMITS: Record<string, { label: string; maxChars: number }> = {
    facebook: { label: "Facebook", maxChars: 63206 },
    instagram: { label: "Instagram", maxChars: 2200 },
    threads: { label: "Threads", maxChars: 500 },
    x: { label: "X / Twitter", maxChars: 280 },
    linkedin: { label: "LinkedIn", maxChars: 3000 },
};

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
    if (platforms.includes("facebook")) {
        const videos = kinds.filter((k) => k === "video").length;
        if (videos > 0 && kinds.length > 1) return "Facebook posts can have one video, or up to 10 photos — not both.";
        if (kinds.length > FACEBOOK_MAX_PHOTOS) return `Facebook posts support up to ${FACEBOOK_MAX_PHOTOS} photos.`;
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
}

/** First problem that blocks posting, or null when the post is ready. */
export function validateComposer(s: ComposerState): string | null {
    if (s.platforms.length === 0) return "Select at least one account to post to.";
    if (!s.content.trim()) return "Write the text of your post.";
    const { limit, platform } = characterLimit(s.platforms);
    if (s.content.length > limit) {
        return `Text is too long for ${PLATFORM_LIMITS[platform || "facebook"]?.label || "this platform"} (${s.content.length.toLocaleString()}/${limit.toLocaleString()}).`;
    }
    if (s.linkUrl.trim() && !isValidHttpUrl(s.linkUrl)) return "The link must be a valid http(s) URL.";
    if (s.uploading > 0) return "Wait for your media to finish uploading.";
    if (s.failedUploads > 0) return "Remove or retry the files that failed to upload.";
    const mediaError = validateMediaSet(s.mediaKinds, s.platforms);
    if (mediaError) return mediaError;
    if (s.platforms.includes("instagram") && s.mediaKinds.length === 0) return "Instagram needs at least one photo or video.";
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
