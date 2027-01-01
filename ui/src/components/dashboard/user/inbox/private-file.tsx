"use client";

import { useEffect, useRef, useState } from "react";
import { Image } from "antd";
import { Download, FileText, Play } from "lucide-react";
import { inboxApi } from "@/lib/api";

const SHOWN_AT_ONCE = ["image", "sticker", "audio"];
const note = "rounded-2xl bg-slate-100 px-3.5 py-2 text-sm text-slate-600 dark:bg-zinc-800 dark:text-zinc-300";

/** A file received on WhatsApp. It can only be read with our sign-in, so it is fetched instead of linked. */
export default function PrivateFile({ messageId, index, type, name }: { messageId: string; index: number; type: string; name?: string }) {
    const [url, setUrl] = useState("");
    const [state, setState] = useState<"idle" | "loading" | "failed">(SHOWN_AT_ONCE.includes(type) ? "loading" : "idle");
    const wanted = useRef(true);
    const current = useRef("");

    useEffect(() => {
        wanted.current = true;
        return () => { wanted.current = false; if (current.current) URL.revokeObjectURL(current.current); current.current = ""; };
    }, []);

    const load = async () => {
        const blob = await inboxApi.getAttachment(messageId, index);
        const address = URL.createObjectURL(blob);
        if (!wanted.current) { URL.revokeObjectURL(address); return ""; }
        current.current = address;
        return address;
    };

    useEffect(() => {
        if (!SHOWN_AT_ONCE.includes(type)) return;
        let active = true;
        load().then((address) => { if (active && address) { setUrl(address); setState("idle"); } }).catch(() => { if (active) setState("failed"); });
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messageId, index, type]);

    const open = async () => {
        setState("loading");
        try {
            const address = await load();
            if (!address) return;
            setState("idle");
            if (type === "video") return setUrl(address);
            const link = document.createElement("a");
            link.href = address;
            link.download = name || "file";
            link.click();
        } catch {
            if (wanted.current) setState("failed");
        }
    };

    if (state === "failed") return <p className={note}>This file is no longer available. WhatsApp keeps received files for about a week.</p>;
    if (url && type === "sticker") {
        // eslint-disable-next-line @next/next/no-img-element
        return <img src={url} alt="Sticker" className="h-24 w-24 object-contain" />;
    }
    if (url && type === "image") return <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-zinc-700"><Image src={url} alt={name || "Photo"} style={{ display: "block", maxHeight: 280, maxWidth: "100%", objectFit: "cover" }} /></div>;
    if (url && type === "audio") return <audio src={url} controls className="w-64 max-w-full" />;
    if (url && type === "video") return <video src={url} controls autoPlay className="max-h-72 max-w-full rounded-2xl bg-black" />;
    if (SHOWN_AT_ONCE.includes(type)) return <p className={note}>Loading {type === "audio" ? "voice message" : "photo"}…</p>;
    return (
        <button type="button" onClick={open} disabled={state === "loading"} className="flex max-w-full cursor-pointer items-center gap-3 rounded-2xl bg-slate-100 px-3.5 py-2.5 text-sm font-medium text-slate-900 disabled:opacity-60 dark:bg-zinc-800 dark:text-zinc-100">
            {type === "video" ? <Play className="h-5 w-5 shrink-0" /> : <FileText className="h-5 w-5 shrink-0" />}
            <span className="truncate">{state === "loading" ? "Loading…" : type === "video" ? "Play video" : name || "Download file"}</span>
            {type !== "video" && <Download className="h-4 w-4 shrink-0" />}
        </button>
    );
}
