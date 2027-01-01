"use client";

import { Fragment } from "react";
import { Image } from "antd";
import { AlertCircle, FileText, RefreshCw } from "lucide-react";
import { channelOf } from "./channels";
import PrivateFile from "./private-file";
import { UiMessage, isHttpUrl, needsSeparator, sameGroup, separatorTime } from "./inbox-utils";

export function Avatar({ name, url, size = 40 }: { name?: string | null; url?: string | null; size?: number }) {
    if (url) {
        // eslint-disable-next-line @next/next/no-img-element
        return <img src={url} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-full object-cover" />;
    }
    return (
        <div
            aria-hidden
            style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
            className="flex shrink-0 items-center justify-center rounded-full bg-blue-100 font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
        >
            {(name || "?").trim().charAt(0).toUpperCase()}
        </div>
    );
}

/** Message text with clickable links. */
function LinkedText({ text }: { text: string }) {
    return <>{text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => {
        if (i % 2 === 0) return part;
        const url = part.replace(/[.,!?;:)\]]+$/, "");
        return <Fragment key={i}><a href={url} target="_blank" rel="noopener noreferrer" className="!text-inherit !underline underline-offset-2">{url}</a>{part.slice(url.length)}</Fragment>;
    })}</>;
}

function Attachment({ item, out, channel }: { item: UiMessage["attachments"][number]; out: boolean; channel: string }) {
    if (!isHttpUrl(item.url)) return <p className="rounded-2xl bg-slate-100 px-3.5 py-2 text-sm text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">Attachment unavailable. Open it in {channel}.</p>;
    if (item.type === "sticker") {
        // eslint-disable-next-line @next/next/no-img-element
        return <img src={item.url} alt="Sticker" className="h-24 w-24 object-contain" />;
    }
    if (item.type === "image") {
        return <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-zinc-700"><Image src={item.url} alt={item.name || "Photo"} style={{ display: "block", maxHeight: 280, maxWidth: "100%", objectFit: "cover" }} /></div>;
    }
    if (item.type === "video") return <video src={item.url} controls preload="metadata" className="max-h-72 max-w-full rounded-2xl bg-black" />;
    if (item.type === "audio") return <audio src={item.url} controls preload="metadata" className="w-64 max-w-full" />;
    return (
        <a href={item.url} target="_blank" rel="noopener noreferrer" className={`flex max-w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium ${out ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-900 dark:bg-zinc-800 dark:text-zinc-100"}`}>
            <FileText className="h-5 w-5 shrink-0" /><span className="truncate">{item.name || "Open attachment"}</span>
        </a>
    );
}

const STATUS_LABEL: Record<string, string> = { sent: "Sent", delivered: "Delivered", read: "Seen", failed: "Not delivered" };

export default function MessageList({ platform, messages, participant, onRetry, onDiscard }: {
    platform?: string;
    messages: UiMessage[];
    participant: { name?: string | null; url?: string | null };
    onRetry: (id: string) => void;
    onDiscard: (id: string) => void;
}) {
    const channel = channelOf(platform);
    // Like in the apps themselves, delivery state is shown once, under the newest message we sent.
    const lastSent = [...messages].reverse().find((m) => m.direction === "outbound" && !m.pending && !m.failed)?._id;

    return (
        <ol aria-label="Messages" className="flex flex-col">
            {messages.map((m, i) => {
                const out = m.direction === "outbound";
                const prev = messages[i - 1];
                const joinsPrev = sameGroup(prev, m);
                const joinsNext = sameGroup(m, messages[i + 1]);
                const corners = out
                    ? `${joinsPrev ? "rounded-tr-md" : ""} ${joinsNext ? "rounded-br-md" : ""}`
                    : `${joinsPrev ? "rounded-tl-md" : ""} ${joinsNext ? "rounded-bl-md" : ""}`;
                const uploading = m.pending && m.file && !m.mediaId;
                return (
                    <li key={m._id}>
                        {needsSeparator(prev, m) && <p className="py-4 text-center text-xs font-medium text-slate-500 dark:text-zinc-400">{separatorTime(m.sentAt)}</p>}
                        <div className={`flex items-end gap-2 ${out ? "justify-end" : "justify-start"} ${joinsPrev ? "mt-0.5" : needsSeparator(prev, m) ? "" : "mt-3"}`}>
                            {!out && <div className="w-7 shrink-0">{!joinsNext && <Avatar name={participant.name} url={participant.url} size={28} />}</div>}
                            <div title={new Date(m.sentAt).toLocaleString()} className={`flex min-w-0 max-w-[78%] flex-col gap-1 sm:max-w-[68%] ${out ? "items-end" : "items-start"} ${m.pending ? "opacity-70" : ""}`}>
                                <span className="sr-only">{out ? "You" : participant.name || channel.person}, {separatorTime(m.sentAt)}:</span>
                                {m.text && (
                                    <div className={`max-w-full whitespace-pre-wrap rounded-[18px] px-3.5 py-2 text-[15px] leading-snug [overflow-wrap:anywhere] ${corners} ${out ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-900 dark:bg-zinc-800 dark:text-zinc-100"}`}>
                                        <LinkedText text={m.text} />
                                    </div>
                                )}
                                {m.attachments?.map((a, n) => a.mediaId
                                    ? <PrivateFile key={n} messageId={m._id} index={n} type={a.type} name={a.name} />
                                    : <Attachment key={n} item={a} out={out} channel={channel.label} />)}
                                {!m.text && !m.attachments?.length && <p className="rounded-[18px] bg-slate-100 px-3.5 py-2 text-sm italic text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">{m.unsent ? "This message was unsent." : `This message can only be viewed in ${channel.label}.`}</p>}
                            </div>
                        </div>
                        {m.pending && <p className="mt-1 text-right text-xs text-slate-500 dark:text-zinc-400">{uploading ? `Uploading ${m.progress ?? 0}%` : "Sending…"}</p>}
                        {m.failed && (
                            <div role="alert" className="mt-1 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-red-600 dark:text-red-400">
                                <span className="flex items-center gap-1"><AlertCircle className="h-3.5 w-3.5 shrink-0" />{m.failed}</span>
                                <button type="button" onClick={() => onRetry(m._id)} className="flex cursor-pointer items-center gap-1 font-semibold underline"><RefreshCw className="h-3 w-3" />Try again</button>
                                <button type="button" onClick={() => onDiscard(m._id)} className="cursor-pointer font-semibold text-slate-600 underline dark:text-zinc-300">Delete</button>
                            </div>
                        )}
                        {m.status === "failed" && !m.failed && <p className="mt-1 flex items-center justify-end gap-1 text-right text-xs text-red-700 dark:text-red-300"><AlertCircle className="h-3.5 w-3.5 shrink-0" />{m.errorMessage || "Not delivered"}</p>}
                        {m._id === lastSent && m.status !== "failed" && <p className="mt-1 text-right text-xs text-slate-500 dark:text-zinc-400">{STATUS_LABEL[m.status] || "Sent"}</p>}
                    </li>
                );
            })}
        </ol>
    );
}
