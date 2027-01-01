"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { App } from "antd";
import { FileText, MessageSquareText, Paperclip, Send, Smile, X } from "lucide-react";
import { channelOf, fileProblem, textSize } from "./channels";
import { MAX_FILES, quickReplies } from "./inbox-utils";

const EMOJIS = "😀 😄 😂 😊 😍 🥰 😉 😎 🤔 😅 😢 😮 👍 👎 👏 🙏 🙌 👋 💪 🤝 ❤️ 💙 💯 🔥 ✨ 🎉 🎁 ⭐ ✅ ❌ ⏰ 📅 📍 📞 📦 🚚".split(" ");
/** Messenger hides "typing…" after about 20 seconds, so it is renewed while the person keeps writing. */
const TYPING_RENEW_MS = 10_000;

const iconButton = "flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-blue-600 transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-blue-400 dark:hover:bg-zinc-800";
const panel = "absolute bottom-full z-20 mb-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-lg dark:border-zinc-700 dark:bg-zinc-900";

type Picked = { id: number; file: File; preview?: string };

/** Mount with `key={conversationId}`: the text draft is restored from `loadDraft`. */
export default function Composer({ platform, loadDraft, participantName, pageName, disabled, onDraft, onSend, onTyping }: {
    platform?: string;
    loadDraft: () => string;
    participantName?: string | null;
    pageName?: string;
    disabled: boolean;
    onDraft: (text: string) => void;
    onSend: (text: string, files: File[]) => void;
    onTyping: (typing: boolean) => void;
}) {
    const { message } = App.useApp();
    const channel = channelOf(platform);
    const [draft, setDraft] = useState(loadDraft);
    const [files, setFiles] = useState<Picked[]>([]);
    const [open, setOpen] = useState<"emoji" | "replies" | null>(null);
    const [dragging, setDragging] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const input = useRef<HTMLTextAreaElement>(null);
    const picker = useRef<HTMLInputElement>(null);
    const nextId = useRef(0);
    /** Set while the person is being shown "typing…". */
    const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const latestFiles = useRef<Picked[]>([]);
    const notifyTyping = useRef(onTyping);

    useEffect(() => { latestFiles.current = files; notifyTyping.current = onTyping; });
    useEffect(() => () => {
        latestFiles.current.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
        if (typingTimer.current) { clearTimeout(typingTimer.current); notifyTyping.current(false); }
    }, []);

    // Grow with the text, and shrink back after sending.
    useLayoutEffect(() => {
        const el = input.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    }, [draft]);

    useEffect(() => {
        if (!open) return;
        const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(null); };
        const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(null); input.current?.focus(); } };
        document.addEventListener("mousedown", outside);
        document.addEventListener("keydown", escape);
        return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); };
    }, [open]);

    const stopTyping = () => { clearTimeout(typingTimer.current); typingTimer.current = undefined; };

    const change = (value: string) => {
        const text = value.slice(0, channel.maxLength);
        setDraft(text);
        onDraft(text);
        if (!channel.typing) return;
        if (!text.trim()) {
            if (typingTimer.current) onTyping(false);
            stopTyping();
        } else if (!typingTimer.current) {
            typingTimer.current = setTimeout(() => { typingTimer.current = undefined; }, TYPING_RENEW_MS);
            onTyping(true);
        }
    };

    const insert = (text: string) => {
        const el = input.current;
        const start = el?.selectionStart ?? draft.length;
        const end = el?.selectionEnd ?? draft.length;
        change(draft.slice(0, start) + text + draft.slice(end));
        requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + text.length, start + text.length); });
    };

    const addFiles = (list: FileList | File[]) => {
        const added: Picked[] = [];
        for (const file of Array.from(list)) {
            const problem = files.length + added.length >= MAX_FILES ? `You can attach up to ${MAX_FILES} files at once.` : fileProblem(channel, file);
            if (problem) { message.warning(problem); continue; }
            added.push({ id: ++nextId.current, file, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined });
        }
        if (added.length) setFiles((prev) => [...prev, ...added]);
        input.current?.focus();
    };

    const removeFile = (picked: Picked) => {
        if (picked.preview) URL.revokeObjectURL(picked.preview);
        setFiles((prev) => prev.filter((f) => f.id !== picked.id));
    };

    const size = textSize(channel, draft);
    const canSend = !disabled && size <= channel.maxLength && (!!draft.trim() || files.length > 0);
    const submit = () => {
        if (!canSend) return;
        onSend(draft.trim(), files.map((f) => f.file));
        files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
        setFiles([]);
        setDraft("");
        onDraft("");
        setOpen(null);
        stopTyping(); // Messenger clears "typing…" itself when the message arrives.
        input.current?.focus();
    };

    return (
        <div
            ref={root}
            onDragOver={(e) => { if (!disabled && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
            onDrop={(e) => { e.preventDefault(); setDragging(false); if (!disabled) addFiles(e.dataTransfer.files); }}
            className={`relative px-3 py-2.5 ${dragging ? "bg-blue-50 dark:bg-blue-500/10" : ""}`}
        >
            {open === "emoji" && (
                <div role="group" aria-label="Emoji" className={`${panel} right-3 grid grid-cols-9 gap-0.5`}>
                    {EMOJIS.map((emoji) => <button key={emoji} type="button" aria-label={`Insert ${emoji}`} onClick={() => insert(emoji)} className="h-8 w-8 cursor-pointer rounded-lg text-xl hover:bg-slate-100 dark:hover:bg-zinc-800">{emoji}</button>)}
                </div>
            )}
            {open === "replies" && (
                <div role="group" aria-label="Quick replies" className={`${panel} left-3 w-[min(26rem,calc(100%-1.5rem))]`}>
                    <p className="px-3 pb-1 pt-1.5 text-xs text-slate-500 dark:text-zinc-400">Pick a starting point, then make it your own.</p>
                    {quickReplies(participantName).map((reply) => (
                        <button key={reply.label} type="button" onClick={() => { insert(reply.text); setOpen(null); }} className="block w-full cursor-pointer rounded-xl px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-zinc-800">
                            <span className="block text-sm font-semibold text-slate-800 dark:text-zinc-100">{reply.label}</span>
                            <span className="block text-sm text-slate-600 dark:text-zinc-400">{reply.text}</span>
                        </button>
                    ))}
                </div>
            )}

            {files.length > 0 && (
                <ul aria-label="Files to send" className="flex gap-2 overflow-x-auto pb-2 pt-1.5">
                    {files.map((f) => (
                        <li key={f.id} className="relative shrink-0">
                            {f.preview
                                // eslint-disable-next-line @next/next/no-img-element
                                ? <img src={f.preview} alt={f.file.name} className="h-16 w-16 rounded-xl border border-slate-200 object-cover dark:border-zinc-700" />
                                : <div className="flex h-16 w-44 items-center gap-2 rounded-xl bg-slate-100 px-3 text-xs font-medium text-slate-700 dark:bg-zinc-800 dark:text-zinc-200"><FileText className="h-5 w-5 shrink-0" /><span className="truncate">{f.file.name}</span></div>}
                            <button type="button" aria-label={`Remove ${f.file.name}`} onClick={() => removeFile(f)} className="absolute -right-1.5 -top-1.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"><X className="h-3.5 w-3.5" /></button>
                        </li>
                    ))}
                </ul>
            )}

            <div className="flex items-end gap-0.5">
                <input ref={picker} type="file" multiple hidden accept={channel.accept} aria-label="Attach files" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
                <button type="button" disabled={disabled} onClick={() => picker.current?.click()} aria-label="Attach photos or files" title="Attach photos or files" className={iconButton}><Paperclip className="h-5 w-5" /></button>
                <button type="button" disabled={disabled} onClick={() => setOpen(open === "replies" ? null : "replies")} aria-expanded={open === "replies"} aria-label="Quick replies" title="Quick replies" className={iconButton}><MessageSquareText className="h-5 w-5" /></button>
                <div className="mx-1 flex min-w-0 flex-1 items-end rounded-[20px] bg-slate-100 focus-within:outline-2 focus-within:outline-blue-500 dark:bg-zinc-800">
                    <textarea
                        ref={input}
                        rows={1}
                        value={draft}
                        onChange={(e) => change(e.target.value)}
                        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
                        placeholder={pageName ? `Reply as ${pageName}` : "Write a reply"}
                        aria-label="Reply message"
                        className="max-h-[140px] min-w-0 flex-1 resize-none bg-transparent py-2 pl-4 text-[15px] leading-6 text-slate-900 outline-none placeholder:truncate placeholder:text-slate-500 dark:text-zinc-100 dark:placeholder:text-zinc-400"
                    />
                    <button type="button" disabled={disabled} onClick={() => setOpen(open === "emoji" ? null : "emoji")} aria-expanded={open === "emoji"} aria-label="Emoji" title="Emoji" className={iconButton}><Smile className="h-5 w-5" /></button>
                </div>
                <button type="button" onClick={submit} disabled={!canSend} aria-label="Send" title="Send" className={iconButton}><Send className="h-5 w-5 fill-current" /></button>
            </div>
            {size > channel.maxLength - 200 && <p className={`mt-1 text-right text-xs ${size > channel.maxLength ? "font-semibold text-red-700 dark:text-red-300" : "text-slate-500 dark:text-zinc-400"}`}>{size > channel.maxLength ? `Too long for ${channel.label}: ` : ""}{size}/{channel.maxLength}</p>}
        </div>
    );
}
