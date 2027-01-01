import { FaFacebook, FaFacebookMessenger, FaInstagram, FaThreads, FaWhatsapp } from "react-icons/fa6";

const MB = 1024 * 1024;
const DOCUMENTS = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip";

interface Channel {
    label: string;
    /** Shown for people whose name the platform did not share. */
    person: string;
    maxLength: number;
    /** Instagram counts bytes, so emoji and non-Latin letters use more than one. */
    bytes?: boolean;
    accept: string;
    images: string[];
    imageText: string;
    maxImageMb: number;
    maxFileMb: number;
    pdfOnly?: boolean;
    /** Older conversations can be imported. */
    history: boolean;
    typing: boolean;
    windowClosed: string;
}

/** Mirrors `api/src/modules/inbox/channels.ts`; the API has the final say. */
export const CHANNELS: Record<string, Channel> = {
    facebook: {
        label: "Messenger", person: "Facebook user", maxLength: 2000,
        accept: `image/jpeg,image/png,image/gif,video/mp4,video/quicktime,video/webm,audio/*,${DOCUMENTS}`,
        images: ["image/jpeg", "image/png", "image/gif"], imageText: "JPG, PNG and GIF", maxImageMb: 8, maxFileMb: 25, history: true, typing: true,
        windowClosed: "Facebook lets Pages reply within 24 hours of a person's last message.",
    },
    instagram: {
        label: "Instagram", person: "Instagram user", maxLength: 1000, bytes: true,
        accept: "image/jpeg,image/png,video/mp4,video/quicktime,video/webm,audio/*,.pdf",
        images: ["image/jpeg", "image/png"], imageText: "JPG and PNG", maxImageMb: 8, maxFileMb: 25, pdfOnly: true, history: true, typing: false,
        windowClosed: "Instagram allows replies within 24 hours of a person's last message.",
    },
    whatsapp: {
        label: "WhatsApp", person: "WhatsApp user", maxLength: 4096,
        accept: `image/*,video/*,audio/*,${DOCUMENTS}`,
        images: [], imageText: "", maxImageMb: 100, maxFileMb: 100, history: false, typing: false,
        windowClosed: "WhatsApp allows free-form replies within 24 hours of a person's last message.",
    },
};
export const channelOf = (platform?: string) => CHANNELS[platform || ""] || CHANNELS.facebook;

export const textSize = (channel: Channel, text: string) => (channel.bytes ? new TextEncoder().encode(text).length : text.length);

/** Reason the platform would refuse this file, or null when it can be sent. */
export function fileProblem(channel: Channel, file: File): string | null {
    if (file.size === 0) return `${file.name} is empty.`;
    const image = file.type.startsWith("image/");
    if (image && channel.images.length && !channel.images.includes(file.type)) return `${file.name}: ${channel.label} supports ${channel.imageText} images.`;
    if (channel.pdfOnly && !/^(image|video|audio)\//.test(file.type) && file.type !== "application/pdf") return `${file.name}: ${channel.label} only accepts PDF documents.`;
    const limit = image ? channel.maxImageMb : channel.maxFileMb;
    return file.size > limit * MB ? `${file.name} is too large. The limit is ${limit} MB for ${image ? "images" : "files"}.` : null;
}

const ICONS = {
    facebook: [FaFacebookMessenger, "text-blue-600 dark:text-blue-400"],
    instagram: [FaInstagram, "text-pink-600 dark:text-pink-400"],
    whatsapp: [FaWhatsapp, "text-emerald-600 dark:text-emerald-400"],
    threads: [FaThreads, "text-slate-800 dark:text-zinc-100"],
} as const;

export function ChannelIcon({ platform, comments = false, className = "h-4 w-4" }: { platform?: string; comments?: boolean; className?: string }) {
    const [Icon, color] = ICONS[platform as keyof typeof ICONS] || ICONS.facebook;
    const Shown = comments && Icon === FaFacebookMessenger ? FaFacebook : Icon;
    return <Shown aria-hidden className={`shrink-0 ${color} ${className}`} />;
}
