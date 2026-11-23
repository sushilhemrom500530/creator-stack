"use client";

/**
 * Assisted publishing to a Facebook personal account.
 *
 * Meta does not let apps post to personal profiles, so the user finishes the post in Facebook:
 * we copy the caption, offer the media for download, open Facebook (the Share dialog when the post
 * has a link, the home composer otherwise), then let them mark it as shared.
 */

import { useMemo, useState } from "react";
import { App, Input, Modal } from "antd";
import { Check, Copy, Download, ExternalLink, Film, Link2 } from "lucide-react";
import { FaFacebook } from "react-icons/fa6";
import { publishingApi } from "@/lib/api";

export interface FacebookShareTarget {
    postId: string;
    accountId: string;
    accountName: string;
    avatarUrl?: string;
    content: string;
    mediaUrls: string[];
    linkUrl?: string;
}

interface Props {
    target: FacebookShareTarget | null;
    onClose: () => void;
    /** Called with the updated post after the user marks it as shared. */
    onShared: (post: unknown) => void;
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;
const VIDEO_URL = /\.(mp4|mov|m4v|avi|wmv|webm|mkv|3gp)(\?|#|$)|\/video\/upload\//i;

function openCentered(url: string) {
    const w = 640;
    const h = 720;
    const left = Math.max(0, (window.screenX ?? 0) + (window.outerWidth - w) / 2);
    const top = Math.max(0, (window.screenY ?? 0) + (window.outerHeight - h) / 2);
    const win = window.open(url, "creator-stack-facebook-share", `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    if (!win) window.open(url, "_blank", "noopener,noreferrer");
}

async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // Older browsers / insecure origins.
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
    }
}

async function downloadFile(url: string, index: number) {
    const fallbackName = `post-media-${index + 1}`;
    try {
        const res = await fetch(url, { mode: "cors" });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        const ext = (blob.type.split("/")[1] || "").split(";")[0];
        const name = url.split("?")[0].split("/").pop() || `${fallbackName}${ext ? `.${ext}` : ""}`;
        const href = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = href;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
        // Storage without CORS: let the browser handle it in a new tab.
        window.open(url, "_blank", "noopener,noreferrer");
    }
}

export default function FacebookShareDialog({ target, onClose, onShared }: Props) {
    if (!target) return null;
    // Remount per post so every opening starts fresh (copied/opened/link state).
    return <ShareDialogBody key={`${target.postId}:${target.accountId}`} target={target} onClose={onClose} onShared={onShared} />;
}

function ShareDialogBody({ target, onClose, onShared }: Props & { target: FacebookShareTarget }) {
    const { message } = App.useApp();
    const [copied, setCopied] = useState(false);
    const [opened, setOpened] = useState(false);
    const [postUrl, setPostUrl] = useState("");
    const [saving, setSaving] = useState(false);

    const link = useMemo(() => target.linkUrl || target.content.match(URL_IN_TEXT)?.[0], [target]);

    const hasMedia = target.mediaUrls.length > 0;

    const handleCopy = async () => {
        const ok = await copyText(target.content);
        setCopied(ok);
        if (!ok) message.error("Couldn't copy automatically — select the text and copy it.");
        return ok;
    };

    const handleOpenFacebook = async () => {
        await handleCopy();
        // With a link: Facebook's Share dialog (link preview card). Without: the composer on facebook.com.
        openCentered(
            link
                ? `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`
                : "https://www.facebook.com/",
        );
        setOpened(true);
    };

    const handleMarkShared = async () => {
        setSaving(true);
        try {
            const updated = await publishingApi.markShared(target.postId, target.accountId, postUrl.trim() || undefined);
            message.success("Marked as shared on Facebook ✅");
            onShared(updated);
        } catch (error: unknown) {
            message.error(error instanceof Error && error.message ? error.message : "Couldn't update the post.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            open
            onCancel={onClose}
            footer={null}
            centered
            width={560}
            title={
                <div className="flex items-center gap-2.5">
                    <span className="p-2 rounded-lg bg-blue-50 text-blue-600">
                        <FaFacebook className="w-5 h-5" />
                    </span>
                    <div className="leading-tight">
                        <span className="block text-base font-semibold">Share on Facebook</span>
                        <span className="block text-xs font-normal text-slate-500">
                            Posting as {target.accountName} · takes about 10 seconds
                        </span>
                    </div>
                </div>
            }
        >
            <div className="space-y-4 pt-2">
                <p className="text-xs text-slate-500">
                    Facebook doesn&apos;t allow apps to post to personal accounts on your behalf, so you&apos;ll publish it
                    yourself in Facebook — everything is prepared for you.
                </p>

                {/* Step 1: caption */}
                <section className="space-y-2">
                    <div className="flex items-center justify-between">
                        <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">1 · Your caption</h4>
                        <button
                            type="button"
                            onClick={handleCopy}
                            className="btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700"
                        >
                            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                            {copied ? "Copied" : "Copy"}
                        </button>
                    </div>
                    <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
                        {target.content}
                    </div>
                    {link && (
                        <p className="flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
                            <Link2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">Facebook will show a preview card for {link}</span>
                        </p>
                    )}
                </section>

                {/* Step 2: media */}
                {hasMedia && (
                    <section className="space-y-2">
                        <div className="flex items-center justify-between">
                            <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                                2 · Photos &amp; videos ({target.mediaUrls.length})
                            </h4>
                            <button
                                type="button"
                                onClick={() => target.mediaUrls.forEach((u, i) => downloadFile(u, i))}
                                className="btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700"
                            >
                                <Download className="w-3.5 h-3.5" /> Download all
                            </button>
                        </div>
                        <div className="flex gap-2 overflow-x-auto pb-1">
                            {target.mediaUrls.map((url, i) => (
                                <button
                                    key={url}
                                    type="button"
                                    onClick={() => downloadFile(url, i)}
                                    title="Download"
                                    className="btn group relative w-16 h-16 shrink-0 rounded-lg overflow-hidden border border-slate-200 bg-slate-100"
                                >
                                    {VIDEO_URL.test(url) ? (
                                        <span className="flex w-full h-full items-center justify-center text-slate-500">
                                            <Film className="w-6 h-6" />
                                        </span>
                                    ) : (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={url} alt="" className="w-full h-full object-cover" />
                                    )}
                                    <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity">
                                        <Download className="w-4 h-4 text-white" />
                                    </span>
                                </button>
                            ))}
                        </div>
                        <p className="text-xs text-slate-500">Add these with &ldquo;Photo/video&rdquo; in Facebook.</p>
                    </section>
                )}

                {/* Step 3: open Facebook */}
                <section className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                        {hasMedia ? "3" : "2"} · Post it on Facebook
                    </h4>
                    <button
                        type="button"
                        onClick={handleOpenFacebook}
                        className="btn w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold shadow-sm"
                    >
                        <FaFacebook className="w-4 h-4" />
                        {opened ? "Open Facebook again" : "Copy caption & open Facebook"}
                        <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                    </button>
                    {opened && (
                        <p className="text-xs text-slate-500">
                            In Facebook, click <b>{link ? "the text box" : "“What's on your mind?”"}</b>, press <b>Ctrl+V</b> (⌘V on Mac)
                            {hasMedia ? ", add your photos/videos" : ""}, then click <b>Post</b>.
                        </p>
                    )}
                </section>

                {/* Step 4: confirm */}
                <section className={`space-y-2 rounded-xl border p-3.5 transition-colors ${opened ? "border-emerald-200 bg-emerald-50/50" : "border-slate-200"}`}>
                    <h4 className="text-xs font-semibold text-slate-700">Posted it?</h4>
                    <Input
                        value={postUrl}
                        onChange={(e) => setPostUrl(e.target.value)}
                        placeholder="Paste the Facebook post link (optional)"
                        allowClear
                    />
                    <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                            type="button"
                            onClick={onClose}
                            className="btn px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100"
                        >
                            I&apos;ll do it later
                        </button>
                        <button
                            type="button"
                            onClick={handleMarkShared}
                            disabled={saving}
                            className="btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60"
                        >
                            <Check className="w-3.5 h-3.5" />
                            {saving ? "Saving…" : "Mark as shared"}
                        </button>
                    </div>
                </section>
            </div>
        </Modal>
    );
}

/** Builds the dialog input from a post record returned by the API. */
interface ShareablePost {
    _id: string;
    baseContent?: string;
    mediaUrls?: string[];
}

interface ShareableTarget {
    accountId: string | { _id: string; accountName?: string; profilePictureUrl?: string } | null;
    platformContent?: string;
    mediaOverrides?: string[];
    options?: { linkUrl?: string } & Record<string, unknown>;
}

export function toFacebookShareTarget(post: ShareablePost, target: ShareableTarget, fallbackName = "your Facebook account"): FacebookShareTarget {
    const account = target.accountId && typeof target.accountId === "object" ? target.accountId : null;
    return {
        postId: post._id,
        accountId: account?._id || (typeof target.accountId === "string" ? target.accountId : ""),
        accountName: account?.accountName || fallbackName,
        avatarUrl: account?.profilePictureUrl,
        content: target.platformContent || post.baseContent || "",
        mediaUrls: target.mediaOverrides?.length ? target.mediaOverrides : post.mediaUrls || [],
        linkUrl: target.options?.linkUrl,
    };
}
