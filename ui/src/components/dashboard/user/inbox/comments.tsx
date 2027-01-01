"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { App, Popconfirm, Spin } from "antd";
import { ArrowLeft, ExternalLink, Eye, EyeOff, MessageSquare, RefreshCw, Reply, Trash2 } from "lucide-react";
import { commentsApi, type CommentItem, type CommentPost } from "@/lib/api";
import { Select } from "@/components/reuseable/form-controls";
import { ChannelIcon } from "./channels";
import { listTime } from "./inbox-utils";

const LIMITS: Record<string, number> = { facebook: 8000, instagram: 2200, threads: 500 };
const action = "flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800";
const keyOf = (p: { postId: string; accountId: string }) => `${p.postId}:${p.accountId}`;
const isPicture = (url?: string) => !!url && !/\.(mp4|mov|webm|avi|m4v)(\?|$)/i.test(url) && !url.includes("/video/upload/");

function ReplyBox({ post, comment, onSent, onCancel }: { post: CommentPost; comment: CommentItem; onSent: () => void; onCancel: () => void }) {
    const [text, setText] = useState("");
    const [sending, setSending] = useState(false);
    const [error, setError] = useState("");
    const limit = LIMITS[post.platform] || 2000;
    const send = async () => {
        if (!text.trim() || sending) return;
        setSending(true);
        setError("");
        try {
            await commentsApi.reply(post, comment.id, text.trim());
            onSent();
        } catch (e) {
            setError(e instanceof Error ? e.message : "The reply could not be sent.");
            setSending(false);
        }
    };
    return (
        <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <textarea autoFocus rows={2} value={text} maxLength={limit} onChange={(e) => setText(e.target.value)} aria-label={`Reply to ${comment.author}`} placeholder={`Reply as ${post.accountName}`} className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100" />
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            <div className="flex items-center gap-2">
                <button type="submit" disabled={!text.trim() || sending} className="btn rounded-xl bg-primary px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50">{sending ? "Sending…" : "Reply publicly"}</button>
                <button type="button" onClick={onCancel} className={action}>Cancel</button>
                {text.length > limit - 100 && <span className="text-xs text-slate-500 dark:text-zinc-400">{text.length}/{limit}</span>}
            </div>
        </form>
    );
}

function Comment({ post, comment, canReply, onChanged }: { post: CommentPost; comment: CommentItem; canReply: boolean; onChanged: () => void }) {
    const { message } = App.useApp();
    const [replying, setReplying] = useState(false);
    const [busy, setBusy] = useState(false);
    const run = async (work: () => Promise<unknown>, done: string) => {
        setBusy(true);
        try {
            await work();
            message.success(done);
            onChanged();
        } catch (e) {
            message.error(e instanceof Error ? e.message : "That did not work. Try again.");
        } finally {
            setBusy(false);
        }
    };
    return (
        <li className="py-3">
            <div className={comment.hidden ? "opacity-70" : ""}>
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-semibold text-slate-900 dark:text-zinc-100">{comment.author}</span>
                    {comment.mine && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary dark:text-purple-300">You</span>}
                    {comment.hidden && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">Hidden</span>}
                    <span className="text-xs text-slate-500 dark:text-zinc-400">{listTime(comment.createdAt)}{comment.likes ? ` · ${comment.likes} like${comment.likes === 1 ? "" : "s"}` : ""}</span>
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-700 [overflow-wrap:anywhere] dark:text-zinc-200">{comment.text || <i>No text (a sticker, photo or GIF)</i>}</p>
            </div>
            <div className="-ml-2 mt-1 flex flex-wrap">
                {canReply && <button type="button" aria-expanded={replying} onClick={() => setReplying(!replying)} className={action}><Reply className="h-3.5 w-3.5" />Reply</button>}
                {!comment.mine && (
                    <button type="button" disabled={busy} onClick={() => run(() => commentsApi.setHidden(post, comment.id, !comment.hidden), comment.hidden ? "The comment is visible again." : "The comment is hidden.")} className={action}>
                        {comment.hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}{comment.hidden ? "Show" : "Hide"}
                    </button>
                )}
                {post.platform !== "threads" && (
                    <Popconfirm title="Delete this comment?" description="It is removed from the platform for everyone. This cannot be undone." okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => run(() => commentsApi.remove(post, comment.id), "The comment was deleted.")}>
                        <button type="button" disabled={busy} className={action}><Trash2 className="h-3.5 w-3.5" />Delete</button>
                    </Popconfirm>
                )}
            </div>
            {replying && <ReplyBox post={post} comment={comment} onCancel={() => setReplying(false)} onSent={() => { setReplying(false); message.success("Your reply is published."); onChanged(); }} />}
            {comment.replies.length > 0 && (
                <ul aria-label={`Replies to ${comment.author}`} className="mt-1 border-l-2 border-slate-200 pl-4 dark:border-zinc-700">
                    {/* Instagram only accepts replies to the first comment of a thread. */}
                    {comment.replies.map((r) => <Comment key={r.id} post={post} comment={r} canReply={post.platform === "threads"} onChanged={onChanged} />)}
                </ul>
            )}
        </li>
    );
}

function Thread({ post, onBack }: { post: CommentPost; onBack: () => void }) {
    const [comments, setComments] = useState<CommentItem[] | null>(null);
    const [after, setAfter] = useState<string>();
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const request = useRef(0);

    const load = useCallback(async (cursor?: string) => {
        const id = ++request.current;
        setLoading(true);
        setError("");
        try {
            const page = await commentsApi.list(post, cursor);
            if (id !== request.current) return;
            setComments((prev) => (cursor && prev ? [...prev, ...page.comments.filter((c) => !prev.some((p) => p.id === c.id))] : page.comments));
            setAfter(page.after);
        } catch (e) {
            if (id === request.current) setError(e instanceof Error ? e.message : "Comments could not be loaded.");
        } finally {
            if (id === request.current) setLoading(false);
        }
    }, [post]);
    useEffect(() => { void load(); return () => { request.current++; }; }, [load]);

    return (
        <section aria-label="Comments" className="flex min-h-0 flex-col">
            <header className="flex items-start gap-3 border-b border-slate-100 p-4 dark:border-zinc-800">
                <button type="button" onClick={onBack} aria-label="Back to posts" className="cursor-pointer rounded-lg p-1.5 hover:bg-slate-100 md:hidden dark:hover:bg-zinc-800"><ArrowLeft className="h-5 w-5" /></button>
                <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-zinc-100"><ChannelIcon platform={post.platform} comments />{post.accountName}</p>
                    <p className="mt-0.5 line-clamp-2 text-sm text-slate-600 dark:text-zinc-300">{post.text || "Post without text"}</p>
                </div>
                {post.url && <a href={post.url} target="_blank" rel="noopener noreferrer" className={action}><ExternalLink className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">Open post</span></a>}
                <button type="button" onClick={() => load()} disabled={loading} aria-label="Refresh comments" className={action}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                {error && <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{error} <button type="button" className="cursor-pointer font-semibold underline" onClick={() => load()}>Try again</button></p>}
                {!comments && !error && <div className="flex justify-center py-12"><Spin /></div>}
                {comments?.length === 0 && !error && <p className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">No comments on this post yet.</p>}
                <ul className="divide-y divide-slate-100 dark:divide-zinc-800">{comments?.map((c) => <Comment key={c.id} post={post} comment={c} canReply onChanged={() => load()} />)}</ul>
                {after && <button type="button" disabled={loading} onClick={() => load(after)} className="mx-auto mt-2 block cursor-pointer rounded-full border border-slate-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-700">{loading ? "Loading…" : "Load more comments"}</button>}
            </div>
        </section>
    );
}

export default function CommentsView({ workspaceId }: { workspaceId: string }) {
    const router = useRouter();
    const params = useSearchParams();
    const wanted = params.get("post") && params.get("account") ? { postId: params.get("post")!, accountId: params.get("account")! } : null;
    const [posts, setPosts] = useState<CommentPost[] | null>(null);
    const [accounts, setAccounts] = useState<Array<{ _id: string; accountName: string; platform: string }>>([]);
    const [accountId, setAccountId] = useState("");
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(0);
    const [error, setError] = useState("");

    useEffect(() => {
        if (!workspaceId) return;
        let active = true;
        commentsApi.getPosts({ workspaceId, accountId: accountId || undefined, page })
            .then((r) => { if (active) { setPosts((prev) => (page > 1 && prev ? [...prev, ...r.data] : r.data)); setAccounts(r.accounts); setTotalPages(r.meta.totalPages); setError(""); } })
            .catch((e: Error) => { if (active) { setError(e.message); setPosts((p) => p || []); } });
        return () => { active = false; };
    }, [workspaceId, accountId, page]);

    const select = (post: CommentPost | null) => router.replace(`/user/inbox?view=comments${post ? `&post=${post.postId}&account=${post.accountId}` : ""}`, { scroll: false });
    // A notification can point to an older post that is not in the loaded list.
    const selected = wanted && (posts?.find((p) => keyOf(p) === keyOf(wanted)) || (posts && accounts.length
        ? { ...wanted, platform: accounts.find((a) => a._id === wanted.accountId)?.platform || "facebook", accountName: accounts.find((a) => a._id === wanted.accountId)?.accountName || "Post", text: "" } as CommentPost
        : null));
    const selectedKey = selected ? keyOf(selected) : "";

    return (
        <div className={`card grid min-h-[420px] grid-cols-1 overflow-hidden h-[calc(100dvh-250px)] md:grid-cols-[minmax(260px,36%)_minmax(0,1fr)]`}>
            <div className={`min-h-0 flex-col border-r border-slate-100 dark:border-zinc-800 ${wanted ? "hidden md:flex" : "flex"}`}>
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 p-3 dark:border-zinc-800">
                    <h2 className="px-1 text-xl font-bold text-slate-900 dark:text-zinc-100">Posts</h2>
                    {accounts.length > 1 && (
                        <Select aria-label="Show posts from" value={accountId} onChange={(e) => { setPosts(null); setPage(1); setAccountId(e.target.value); }}>
                            <option value="">All accounts</option>
                            {accounts.map((a) => <option key={a._id} value={a._id}>{a.accountName}</option>)}
                        </Select>
                    )}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                    {error && <p role="alert" className="p-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
                    {!posts && <div className="flex justify-center py-10"><Spin /></div>}
                    {posts?.length === 0 && !error && <p className="p-8 text-center text-sm text-slate-500 dark:text-zinc-400">{accounts.length ? "Posts you publish from here appear in this list, with their comments." : "Connect a Facebook Page, Instagram or Threads account to manage comments."}</p>}
                    {posts?.map((p) => (
                        <button key={keyOf(p)} type="button" aria-pressed={keyOf(p) === selectedKey} onClick={() => select(p)} className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2.5 text-left ${keyOf(p) === selectedKey ? "bg-blue-50 dark:bg-blue-500/15" : "hover:bg-slate-50 dark:hover:bg-zinc-800/60"}`}>
                            {isPicture(p.mediaUrl)
                                // eslint-disable-next-line @next/next/no-img-element
                                ? <img src={p.mediaUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                                : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-zinc-800"><ChannelIcon platform={p.platform} comments className="h-5 w-5" /></span>}
                            <span className="min-w-0 flex-1">
                                <span className="line-clamp-2 text-sm font-medium text-slate-800 dark:text-zinc-100">{p.text || "Post without text"}</span>
                                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400"><ChannelIcon platform={p.platform} comments className="h-3 w-3" /><span className="truncate">{p.accountName}</span><span className="shrink-0">· {listTime(p.publishedAt)}</span></span>
                            </span>
                        </button>
                    ))}
                    {page < totalPages && <button type="button" onClick={() => setPage(page + 1)} className="mx-auto my-2 block cursor-pointer rounded-full border border-slate-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-700">Load more posts</button>}
                </div>
            </div>
            {selected ? <Thread key={selectedKey} post={selected} onBack={() => select(null)} /> : (
                <div className="hidden flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500 md:flex dark:text-zinc-400">
                    <MessageSquare className="h-9 w-9 text-slate-300 dark:text-zinc-600" />
                    <p className="font-semibold text-slate-600 dark:text-zinc-300">Choose a post to read its comments</p>
                </div>
            )}
        </div>
    );
}
