"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, Clock, Share2, ShieldAlert, Trash2, RefreshCw, AlertCircle, CheckCircle2, Info, MessageCircle, Heart, Inbox } from "lucide-react";
import Link from "next/link";
import { notificationsApi } from "@/lib/api";

type NotificationItem = Awaited<ReturnType<typeof notificationsApi.getNotifications>>["data"][number];
const platforms = [
    ["all", "All platforms"], ["facebook", "Facebook"], ["instagram", "Instagram"],
    ["x", "X / Twitter"], ["linkedin", "LinkedIn"], ["threads", "Threads"],
    ["youtube", "YouTube"], ["tiktok", "TikTok"], ["pinterest", "Pinterest"],
];
const categories = [["all", "All activity"], ["unread", "Unread"], ["publishing", "Publishing"], ["engagement", "Comments, likes & shares"], ["inbox", "Messages"], ["security", "Security & connections"]];

function visual(item: NotificationItem) {
    if (item.category === "security" || item.category === "token_expiry" || item.type === "error") return { Icon: ShieldAlert, color: "bg-rose-500/10 text-rose-500" };
    if (item.eventType === "reaction") return { Icon: Heart, color: "bg-pink-500/10 text-pink-500" };
    if (item.eventType === "share") return { Icon: Share2, color: "bg-blue-500/10 text-blue-500" };
    if (item.category === "inbox") return { Icon: Inbox, color: "bg-blue-500/10 text-blue-500" };
    if (item.category === "engagement") return { Icon: MessageCircle, color: "bg-violet-500/10 text-violet-500" };
    if (item.type === "success") return { Icon: CheckCircle2, color: "bg-emerald-500/10 text-emerald-500" };
    return { Icon: Info, color: "bg-primary/10 text-primary" };
}

export default function NotificationsComponent() {
    const [notifications, setNotifications] = useState<NotificationItem[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState("");
    const [category, setCategory] = useState("all");
    const [platform, setPlatform] = useState("all");
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(0);
    const [total, setTotal] = useState(0);
    const [busy, setBusy] = useState(false);
    const requestVersion = useRef(0);
    const mutation = useRef(false);

    const load = useCallback(async (quiet = false) => {
        if (mutation.current) return;
        const version = ++requestVersion.current;
        if (!quiet) {
            setIsLoading(true);
            setNotifications([]);
        }
        try {
            const result = await notificationsApi.getNotifications({
                page, limit: 20, platform: platform === "all" ? undefined : platform,
                category: ["all", "unread"].includes(category) ? undefined : category,
                unreadOnly: category === "unread",
            });
            if (version !== requestVersion.current) return;
            if (page > Math.max(1, result.meta.totalPages)) {
                setPage(Math.max(1, result.meta.totalPages));
                return;
            }
            setNotifications(result.data);
            setUnreadCount(result.meta.unreadCount);
            setTotalPages(result.meta.totalPages);
            setTotal(result.meta.total);
            setError("");
            window.dispatchEvent(new CustomEvent("notifications:count", { detail: result.meta.unreadCount }));
        } catch (err) {
            if (version === requestVersion.current) setError(err instanceof Error ? err.message : "Notifications could not be loaded. Please try again.");
        } finally {
            if (version === requestVersion.current) setIsLoading(false);
        }
    }, [page, platform, category]);

    useEffect(() => {
        void load();
        const refresh = () => { if (document.visibilityState === "visible") void load(true); };
        const timer = window.setInterval(refresh, 15000);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            ++requestVersion.current;
            clearInterval(timer);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [load]);

    async function update(action: () => Promise<unknown>) {
        if (mutation.current) return;
        mutation.current = true;
        ++requestVersion.current;
        setBusy(true);
        try {
            await action();
            mutation.current = false;
            await load(true);
            window.dispatchEvent(new Event("notifications:changed"));
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not update this notification. Please try again.");
        } finally {
            mutation.current = false;
            setBusy(false);
            setIsLoading(false);
        }
    }

    return (
        <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6 text-slate-800 dark:text-zinc-100">
            <div className="card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="rounded-2xl bg-primary/10 p-3 text-primary"><Bell size={24} /></div>
                    <div>
                        <h1 className="text-2xl font-semibold">Notifications</h1>
                        <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">Your posts, conversations, and account updates in one place.</p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <button onClick={() => void load()} disabled={isLoading || busy} aria-label="Refresh notifications" className="btn rounded-xl p-2.5 bg-slate-100 dark:bg-zinc-800 disabled:opacity-50"><RefreshCw size={18} className={isLoading ? "animate-spin" : ""} /></button>
                    <button onClick={() => void update(() => notificationsApi.markAllAsRead())} disabled={!unreadCount || busy} className="btn flex items-center gap-2 rounded-xl px-4 py-2.5 bg-primary/10 text-primary text-sm font-medium disabled:opacity-40"><CheckCheck size={17} /> Mark all read</button>
                </div>
            </div>

            <div className="card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-medium"><span className="rounded-lg bg-primary/10 px-2.5 py-1 text-primary">{unreadCount} unread</span><span className="text-slate-500 dark:text-zinc-400">Updates every 15 seconds</span></div>
                    <label className="flex items-center gap-2 text-sm text-slate-500 dark:text-zinc-400">Platform
                        <select disabled={busy} value={platform} onChange={e => { setPlatform(e.target.value); setPage(1); }} className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-slate-800 dark:text-zinc-100 disabled:opacity-50">
                            {platforms.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                        </select>
                    </label>
                </div>
                <div className="flex flex-wrap gap-2" aria-label="Filter notification activity">
                    {categories.map(([id, name]) => <button key={id} disabled={busy} aria-pressed={category === id} onClick={() => { setCategory(id); setPage(1); }} className={`btn rounded-xl px-3 py-2 text-sm font-medium disabled:opacity-50 ${category === id ? "bg-primary text-white" : "bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"}`}>{name}</button>)}
                </div>
                <p className="text-sm leading-relaxed text-slate-500 dark:text-zinc-400">
                    {!["all", "facebook"].includes(platform)
                        ? "This platform is ready for notification filtering. Live social activity is currently available for Facebook Pages only."
                        : "Facebook Page comments, reactions, shares reported by Facebook, and Messenger messages appear here. Personal-profile activity and Facebook login alerts are unavailable. Connection alerts appear when CreatorStack detects an issue."}
                </p>
            </div>

            {error && <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 dark:bg-rose-950/20 p-4 text-sm text-rose-600 dark:text-rose-300"><AlertCircle size={18} className="shrink-0" />{error}<button className="btn ml-auto underline" onClick={() => void load()}>Retry</button></div>}

            <div className="card overflow-hidden" aria-busy={isLoading}>
                {isLoading ? <div role="status" className="p-16 text-center text-slate-500"><RefreshCw className="mx-auto mb-3 animate-spin" size={24} />Loading notifications…</div>
                    : notifications.length ? <div className="divide-y divide-slate-100 dark:divide-zinc-800">{notifications.map(item => {
                        const { Icon, color } = visual(item);
                        const safeLink = item.link?.startsWith("/") && !item.link.startsWith("//") && !item.link.includes("\\") ? item.link : undefined;
                        return <article key={item._id} className={`flex gap-3 p-4 sm:gap-4 sm:p-5 ${item.read ? "" : "bg-primary/[0.035]"}`}>
                            <div className={`mt-1 self-start shrink-0 rounded-2xl p-3 ${color}`}><Icon size={20} /></div>
                            <div className="min-w-0 flex-1 space-y-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                                    {(item.platforms || []).map(p => <span key={p} className="rounded-md bg-slate-100 dark:bg-zinc-800 px-2 py-1 font-medium">{platforms.find(([id]) => id === p)?.[1] || p}</span>)}
                                    {item.accountName && <span>{item.accountName}</span>}
                                    {!item.read && <span className="font-medium text-primary">Unread</span>}
                                </div>
                                <h2 className="text-sm sm:text-base font-semibold break-words">{item.title}</h2>
                                <p className="text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-600 dark:text-zinc-300">{item.message}</p>
                                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-zinc-400">
                                    <time dateTime={item.occurredAt || item.createdAt} className="flex items-center gap-1"><Clock size={13} />{new Date(item.occurredAt || item.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>
                                    {safeLink && <Link href={safeLink} onClick={() => { if (!item.read) void update(() => notificationsApi.markAsRead(item._id)); }} className="!text-primary dark:!text-violet-400 font-medium hover:underline">{item.category === "inbox" ? "Open conversation" : item.category === "engagement" && item.eventType !== "visitor_post" ? "View post" : "View details"}</Link>}
                                    {!item.read && <button disabled={busy} onClick={() => void update(() => notificationsApi.markAsRead(item._id))} className="btn text-primary font-medium disabled:opacity-50">Mark as read</button>}
                                </div>
                            </div>
                            <button disabled={busy} aria-label={`Dismiss notification: ${item.title}`} onClick={() => void update(() => notificationsApi.deleteNotification(item._id))} className="btn self-start rounded-lg p-2 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-50"><Trash2 size={17} /></button>
                        </article>;
                    })}</div>
                        : <div className="p-12 sm:p-16 text-center"><Bell size={34} className="mx-auto mb-4 text-slate-300 dark:text-zinc-600" /><h2 className="font-semibold">{error ? "Notifications are unavailable" : "No notifications here yet"}</h2><p className="mt-2 text-sm text-slate-500 dark:text-zinc-400">{error ? "Retry to load your latest activity." : "New activity will appear automatically. Try another filter to see more updates."}</p></div>}
            </div>
            {totalPages > 1 && <div className="flex items-center justify-between text-sm"><span className="text-slate-500 dark:text-zinc-400">{total} notifications · Page {page} of {totalPages}</span><div className="flex gap-2"><button disabled={page <= 1 || isLoading || busy} onClick={() => setPage(p => p - 1)} className="btn rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-2 disabled:opacity-40">Previous</button><button disabled={page >= totalPages || isLoading || busy} onClick={() => setPage(p => p + 1)} className="btn rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-2 disabled:opacity-40">Next</button></div></div>}
        </div>
    );
}
