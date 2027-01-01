"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { App, Modal, Spin } from "antd";
import { ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";
import { postsApi, type FacebookTargetInsights } from "@/lib/api";
import ReviewPanel from "./review-panel";
import type { PostRecord } from "./index";
import { isValidHttpUrl } from "../create-post/post-rules";
import { platformName, statuses } from "../calender/calendar-utils";

type Detail = PostRecord & { userId?: { name?: string } | null };
const videoUrl = /\.(mp4|mov|m4v|webm)([?#]|$)|\/video\/upload\//i;
const counts = { views: "Views", likes: "Likes", comments: "Comments", shares: "Shares", reactions: "All reactions" } as const;

function FacebookEngagement({ postId }: { postId: string }) {
    const [targets, setTargets] = useState<FacebookTargetInsights[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [refresh, setRefresh] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        postsApi.getFacebookInsights(postId, controller.signal)
            .then((result) => { if (!controller.signal.aborted) setTargets(result.targets); })
            .catch((err: unknown) => {
                if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load Facebook metrics.");
            })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [postId, refresh]);

    return <section className="card space-y-4 p-5">
        <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">Facebook engagement</h2>
            <button disabled={loading} onClick={() => { setLoading(true); setError(""); setRefresh((r) => r + 1); }} className="btn inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-slate-100">
                <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh
            </button>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        {loading && !targets.length && <p role="status" className="text-sm text-slate-500">Loading metrics from Facebook…</p>}
        {targets.map((target, index) => <div key={target.accountId ?? index} className="space-y-2">
            <h3 className="font-semibold">{target.name}</h3>
            {target.metrics && <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {(Object.keys(counts) as Array<keyof typeof counts>).map((key) => {
                    const value = target.metrics![key];
                    return <div key={key} className="rounded-xl bg-slate-50 p-3 dark:bg-zinc-800">
                        <dt className="text-xs text-slate-500">{key === "views" && target.videoViews ? "3-second video views" : counts[key]}</dt>
                        <dd className="mt-1 text-xl font-semibold tabular-nums">{value == null ? <span aria-label="Unavailable">—</span> : value.toLocaleString()}</dd>
                    </div>;
                })}
            </dl>}
            {target.note && <p className="text-sm text-slate-500">{target.note}</p>}
        </div>)}
    </section>;
}

export default function PostDetails({ id }: { id: string }) {
    const { message } = App.useApp();
    const [post, setPost] = useState<Detail | null>(null);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [edit, setEdit] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        postsApi.getPost(id, controller.signal).then((data: Detail) => {
            if (!controller.signal.aborted) setPost(data);
        }).catch((err: unknown) => {
            if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load this post.");
        });
        return () => controller.abort();
    }, [id, attempt]);

    async function save() {
        if (!edit?.trim() || saving) return;
        setSaving(true);
        try {
            const updated = await postsApi.updatePost(id, { baseContent: edit.trim() });
            setPost(updated);
            setEdit(null);
            message.success("Post updated.");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "Could not save changes.");
        } finally {
            setSaving(false);
        }
    }

    return <main className="mx-auto max-w-5xl space-y-5 text-slate-800 dark:text-zinc-100">
        <Link href="/user/posts" className="inline-flex items-center gap-2 text-sm font-semibold text-primary"><ArrowLeft size={16} /> All posts</Link>
        <h1 className="text-2xl font-bold">Post overview</h1>
        {error && <p role="alert" className="card p-5">{error} <button onClick={() => { setError(""); setAttempt(attempt + 1); }} className="underline">Retry</button></p>}
        {!post && !error && <div role="status" className="card p-8 text-center"><Spin /> <span className="sr-only">Loading post</span></div>}
        {post && <>
            <ReviewPanel post={post} onDecided={() => setAttempt((n) => n + 1)} />
            <article className="card space-y-4 p-5">
                <div className="flex flex-wrap items-center gap-3">
                    <span className={`rounded-lg px-2 py-1 text-xs font-semibold ${statuses[post.status].color}`}>{statuses[post.status].label}</span>
                    {post.userId?.name && <span className="text-sm font-medium">{post.userId.name}</span>}
                    {["draft", "scheduled", "pending_approval"].includes(post.status) && <button className="btn ml-auto rounded-lg border px-3 py-1.5 text-sm" onClick={() => setEdit(post.baseContent)}>Edit content</button>}
                </div>
                <p className="whitespace-pre-wrap break-words">{post.baseContent}</p>
                {(post.mediaUrls || []).filter(isValidHttpUrl).map((url, i) => videoUrl.test(url)
                    ? <video key={i} controls preload="metadata" src={url} className="max-h-80 max-w-full rounded-xl" />
                    : <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="inline-block"><Image unoptimized width={960} height={720} src={url} alt={`Post attachment ${i + 1}`} className="h-auto w-auto max-h-80 max-w-full rounded-xl object-contain" /></a>)}
                <dl className="flex flex-wrap gap-x-6 gap-y-2 border-t border-slate-100 pt-3 text-sm">
                    {([["Created", post.createdAt], ["Scheduled", post.scheduledAt], ["Published", post.publishedAt]] as const).map(([label, date]) => date && <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd><time dateTime={date}>{new Date(date).toLocaleString()}</time></dd></div>)}
                </dl>
            </article>
            <section className="card p-5">
                <h2 className="mb-2 text-lg font-bold">Publishing destinations</h2>
                <ul className="divide-y divide-slate-100">{post.targets.map((t, i) => <li key={i} className="space-y-1 py-3">
                    <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold">{platformName(t.platform)}{typeof t.accountId === "object" && t.accountId?.accountName && ` · ${t.accountId.accountName}`}</span>
                        <span className="text-sm capitalize">{t.status.replaceAll("_", " ")}</span>
                    </div>
                    {t.platformContent && t.platformContent !== post.baseContent && <p className="whitespace-pre-wrap text-sm">{t.platformContent}</p>}
                    {t.errorMessage && <p className="text-sm text-rose-600">{t.errorMessage}</p>}
                    {t.externalPostUrl && isValidHttpUrl(t.externalPostUrl) && <a href={t.externalPostUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary">Open on {platformName(t.platform)} <ExternalLink size={13} /></a>}
                    {t.status === "awaiting_share" && t.accountId && <Link href={`/user/posts?share=${id}`} className="text-sm font-semibold text-primary">Finish sharing on Facebook</Link>}
                </li>)}</ul>
            </section>
            {post.targets.some((t) => t.platform === "facebook") && <FacebookEngagement postId={id} />}
        </>}
        <Modal open={edit !== null} title="Edit post content" onCancel={() => setEdit(null)} onOk={save} okText="Save changes" okButtonProps={{ disabled: !edit?.trim() }} confirmLoading={saving}>
            <textarea value={edit ?? ""} onChange={(e) => setEdit(e.target.value)} aria-label="Post content" rows={5} className="w-full rounded-lg border p-3" />
        </Modal>
    </main>;
}
