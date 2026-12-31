import type { InboxMessage } from "@/lib/api";

export const MAX_LENGTH = 2000;
export const MAX_FILES = 10;
const MB = 1024 * 1024;

/** A server message, or a local one still on its way (`pending`) or that did not go through (`failed`). */
export type UiMessage = InboxMessage & {
    pending?: boolean;
    failed?: string;
    file?: File;
    /** Set once the file is uploaded, so a retry does not upload it again. */
    mediaId?: string;
    progress?: number;
};

export const ACCEPTED_FILES = "image/jpeg,image/png,image/gif,video/mp4,video/quicktime,video/webm,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip";

/** Reason Messenger would refuse this file, or null when it can be sent. */
export function fileProblem(file: File): string | null {
    if (file.size === 0) return `${file.name} is empty.`;
    const image = file.type.startsWith("image/");
    if (image && !["image/jpeg", "image/png", "image/gif"].includes(file.type)) return `${file.name}: Messenger supports JPG, PNG and GIF images.`;
    const limit = image ? 8 : 25;
    return file.size > limit * MB ? `${file.name} is too large. The limit is ${limit} MB for ${image ? "images" : "files"}.` : null;
}

export function attachmentKind(mime: string) {
    return mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "file";
}

export const isHttpUrl = (url?: string) => !!url && /^(https?:|blob:)/i.test(url);

export const firstName = (name?: string | null) => name?.trim().split(/\s+/)[0] || "";

/** Starting points only: they go into the composer so the person can edit them before sending. */
export function quickReplies(name?: string | null) {
    const first = firstName(name);
    return [
        { label: "Greeting", text: `Hi${first ? ` ${first}` : ""}, thanks for getting in touch! How can we help?` },
        { label: "Checking", text: "Thanks for your message. Let me check on that and get back to you shortly." },
        { label: "More details", text: "Happy to help! Could you share a few more details so I can look into it?" },
        { label: "Closing", text: `You're welcome${first ? `, ${first}` : ""}! Message us any time if you need anything else.` },
    ];
}

const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function listTime(iso?: string | null) {
    if (!iso) return "";
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return clock(d);
    if ((now.getTime() - d.getTime()) / 86_400_000 < 7) return d.toLocaleDateString([], { weekday: "short" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** "Today, 9:41 AM" · "Yesterday, 6:05 PM" · "Mon, Dec 8, 2:30 PM" */
export function separatorTime(iso: string) {
    const d = new Date(iso);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (d.toDateString() === new Date().toDateString()) return `Today, ${clock(d)}`;
    if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${clock(d)}`;
    const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const };
    return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", ...year })}, ${clock(d)}`;
}

export function replyWindowLeft(lastInboundAt?: string | null): string | null {
    if (!lastInboundAt) return null;
    const ms = new Date(lastInboundAt).getTime() + 24 * 3_600_000 - Date.now();
    if (ms <= 0) return null;
    const h = Math.floor(ms / 3_600_000);
    return h >= 1 ? `${h}h left to reply` : `${Math.max(1, Math.floor(ms / 60_000))}m left to reply`;
}

const minutesBetween = (a: UiMessage, b: UiMessage) => Math.abs(new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime()) / 60_000;

/** A time heading appears after a pause of an hour or on a new day. */
export function needsSeparator(prev: UiMessage | undefined, m: UiMessage) {
    return !prev || minutesBetween(prev, m) >= 60 || new Date(prev.sentAt).toDateString() !== new Date(m.sentAt).toDateString();
}

/** Consecutive messages from the same side within five minutes read as one group. */
export function sameGroup(a: UiMessage | undefined, b: UiMessage | undefined) {
    return !!a && !!b && a.direction === b.direction && minutesBetween(a, b) < 5 && !needsSeparator(a, b);
}
