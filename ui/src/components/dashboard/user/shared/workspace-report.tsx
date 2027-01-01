"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Spin } from "antd";
import { BarChart3, Bell, CalendarDays, CheckCircle2, Download, Heart, Layers, MessageSquare, Plus, RefreshCw, Users } from "lucide-react";
import { FaFacebook, FaInstagram, FaLinkedin, FaPinterest, FaThreads, FaTiktok, FaWhatsapp, FaXTwitter, FaYoutube } from "react-icons/fa6";
import { analyticsApi } from "@/lib/api";
import type { AccountMetrics, ReportingPost, WorkspaceReport } from "@/types/reporting";
import { Select } from "@/components/reuseable/form-controls";
import WorkspaceContent from "./workspace-content";
import AccountScopePicker, { useAccountScope } from "./account-scope";
import Insights from "./insights";
import { EngagementBreakdown, metricFields, metricLabel, supportedFields } from "./engagement-breakdown";
import { platformName } from "../calender/calendar-utils";

export const reportControl = "btn inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold dark:border-zinc-700 dark:bg-zinc-900";
const muted = "text-slate-500 dark:text-zinc-400";
const number = (value: number | null | undefined) => value == null ? "—" : value.toLocaleString();
const icons = { facebook: FaFacebook, instagram: FaInstagram, linkedin: FaLinkedin, x: FaXTwitter, threads: FaThreads, tiktok: FaTiktok, pinterest: FaPinterest, youtube: FaYoutube, whatsapp: FaWhatsapp };
export function PlatformIcon({ platform }: { platform: string }) {
    const Icon = icons[platform as keyof typeof icons] || Layers;
    return <Icon aria-hidden className="h-5 w-5 shrink-0" />;
}

export function MetricCard({ label, value, hint, icon: Icon }: { label: string; value: string; hint: string; icon: typeof Users }) {
    return <div className="card space-y-4 p-5 dark:bg-[#1A1D21]">
        <div className={`flex items-center justify-between gap-3 text-sm ${muted}`}><span>{label}</span><Icon size={19} className="text-primary" /></div>
        <div className="text-3xl font-semibold tracking-tight tabular-nums">{value}</div>
        <p className={`text-xs ${muted}`}>{hint}</p>
    </div>;
}

function PostList({ posts, empty }: { posts: ReportingPost[]; empty: string }) {
    if (!posts.length) return <p className={`py-8 text-sm ${muted}`}>{empty}</p>;
    return <ul className="divide-y divide-slate-100 dark:divide-zinc-800">{posts.map((post) => <li key={post._id}>
        <Link href={`/user/posts/view/${post._id}`} className="block rounded-lg py-4 transition hover:bg-primary/5">
            <p className="line-clamp-2 text-sm font-medium">{post.baseContent}</p>
            <div className={`mt-2 flex flex-wrap items-center gap-2 text-xs ${muted}`}>
                <span className="rounded-md bg-primary/10 px-2 py-1 capitalize text-primary">{post.status.replaceAll("_", " ")}</span>
                <span>{[...new Set(post.targets.map((t) => platformName(t.platform)))].join(", ")}</span>
                {(post.publishedAt || post.scheduledAt || post.createdAt) && <time>{new Date(post.publishedAt || post.scheduledAt || post.createdAt!).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>}
            </div>
        </Link>
    </li>)}</ul>;
}

function ReportBody({ workspaceId, analytics = false }: { workspaceId: string; analytics?: boolean }) {
    const scope = useAccountScope(workspaceId);
    const { accountId, platform, ready } = scope;
    const [timeframe, setTimeframe] = useState("30d");
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState<{ key: string; report: WorkspaceReport } | null>(null);
    const [error, setError] = useState<{ key: string; message: string } | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [metrics, setMetrics] = useState<{ key: string; values: Record<string, AccountMetrics | null> }>({ key: "", values: {} });
    const key = `${workspaceId}:${timeframe}:${platform}:${accountId}`;
    const report = ready && state?.key === key ? state.report : null;
    const accounts = state?.report.accounts || [];
    const selected = (report?.accounts || []).filter((a) => (!accountId || a.id === accountId) && (!platform || a.platform === platform) && !(analytics && a.platform === "whatsapp"));
    const metricIds = selected.map((a) => a.id).join(",");
    const reportVersion = report?.generatedAt;

    useEffect(() => {
        if (!ready) return;
        const controller = new AbortController();
        let pending = false;
        async function refresh() {
            if (pending || document.hidden) return;
            pending = true; setRefreshing(true);
            try {
                const report = await analyticsApi.getWorkspaceReport(workspaceId, timeframe, accountId || undefined, controller.signal, platform || undefined);
                if (!controller.signal.aborted) { setState({ key, report }); setError(null); }
            } catch (err) {
                if (!controller.signal.aborted) setError({ key, message: err instanceof Error ? err.message : "Could not load this report." });
            } finally { pending = false; if (!controller.signal.aborted) setRefreshing(false); }
        }
        void refresh();
        const timer = setInterval(refresh, 60_000);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
    }, [workspaceId, timeframe, accountId, platform, key, revision, ready]);

    useEffect(() => {
        if (!ready) return;
        const controller = new AbortController();
        const ids = metricIds.split(",").filter(Boolean);
        async function worker() {
            while (ids.length && !controller.signal.aborted) {
                const id = ids.shift()!;
                let result: AccountMetrics | null = null;
                try { result = await analyticsApi.getAccountMetrics(workspaceId, timeframe, id, controller.signal); } catch { /* Display an account-specific failure. */ }
                if (!controller.signal.aborted) setMetrics((current) => ({ key, values: { ...(current.key === key ? current.values : {}), [id]: result } }));
            }
        }
        void Promise.all([worker(), worker(), worker()]);
        return () => controller.abort();
    }, [workspaceId, timeframe, key, metricIds, revision, reportVersion, ready]);

    const values = metrics.key === key ? metrics.values : {};
    const sum = (field: "published" | "scheduled" | "drafts" | "failed" | "unreadMessages") => selected.reduce((total, a) => total + a[field], 0);
    const audience = selected.map((a) => values[a.id]?.followers).filter((v): v is number => v != null);
    const totalMetric = (field: keyof Pick<AccountMetrics, "views" | "likes" | "engagements" | "pageLikes">) => {
        const available = selected.map((a) => values[a.id]?.[field]).filter((v): v is number => v != null);
        return { total: available.length ? available.reduce((a, b) => a + b, 0) : null, count: available.length };
    };
    const views = totalMetric("views"), likes = totalMetric("likes"), engagements = totalMetric("engagements"), pageLikes = totalMetric("pageLikes");
    const coverage = (count: number) => `${count} of ${selected.length} accounts reporting · ${timeframe.replace("d", " days")}`;
    const max = Math.max(1, ...(report?.timeline.map((d) => d.published) || []));
    const columns = metricFields.filter((field) => selected.some((a) => supportedFields(a, values[a.id]).includes(field.key)));
    const hasConversations = (a: (typeof selected)[number]) => a.platform === "whatsapp" || a.conversations > 0 || (a.platform === "facebook" && !a.personal);
    const hasInbox = selected.some(hasConversations);
    const onlyPersonal = selected.length > 0 && selected.every((a) => a.personal);
    const metricValue = (total: number | null) => selected.some((a) => values[a.id] === undefined) && total === null ? "Loading…" : number(total);
    const exportReport = () => {
        const rows: (string | number | null | undefined)[][] = [["Account ID", "Account", "Platform", "Period", "Published in Creator Stack", ...columns.map((c) => `${metricLabel(c.key, selected, c.label)} (${c.period})`), "Metrics refreshed", "Availability"]];
        for (const a of selected) rows.push([a.id, a.name, platformName(a.platform), timeframe, a.published, ...columns.map((c) => supportedFields(a, values[a.id]).includes(c.key) ? values[a.id]?.[c.key] : "Not supported"), values[a.id]?.fetchedAt, values[a.id]?.note || values[a.id]?.availability || (values[a.id] ? "Available" : "Unavailable")]);
        const escape = (value: string | number | null | undefined) => {
            let cell = value == null ? "Unavailable" : String(value);
            if (/^[=+@\-\t\r]/.test(cell)) cell = "'" + cell;
            return '"' + cell.replaceAll('"', '""') + '"';
        };
        const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((r) => r.map(escape).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
        const anchor = document.createElement("a"); anchor.href = url; anchor.download = `creator-stack-analytics-${timeframe}.csv`; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return <div className="space-y-6 p-4 text-slate-800 sm:p-6 dark:text-zinc-100">
        <header className="card flex flex-wrap items-center justify-between gap-5 p-6 dark:bg-[#1A1D21]">
            <div><p className="mb-2 text-xs font-semibold uppercase tracking-widest text-primary">Your workspace, connected</p>
                <h1 className="text-2xl font-bold tracking-tight">{analytics ? "Account analytics" : "Workspace overview"}</h1>
                <p className={`mt-2 text-sm ${muted}`}>{analytics ? "Understand performance across your connected accounts." : "Your audience, publishing queue and conversations in one place."}</p></div>
            <div className="flex flex-wrap gap-2"><button aria-label="Refresh report" disabled={refreshing} className={reportControl} onClick={() => { scope.refresh(); setRevision((r) => r + 1); }}><RefreshCw size={16} className={refreshing ? "animate-spin" : ""} /> Refresh</button>
                <Link href="/user/create-post" className="btn inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white"><Plus size={16} /> Create post</Link></div>
        </header>
        <AccountScopePicker scope={scope} />
        <div className="flex flex-wrap items-center justify-between gap-3">
            <p className={`text-sm ${muted}`}>{scope.label} · Publishing activity in Creator Stack; audience metrics from the platform.</p>
            <Select aria-label="Reporting period" value={timeframe} onChange={(e) => setTimeframe(e.target.value)} className={reportControl}>{[7, 30, 90].map((n) => <option key={n} value={`${n}d`}>Last {n} days</option>)}</Select>
            {analytics && <button className={reportControl} onClick={exportReport} disabled={!report || !selected.length || selected.some((a) => values[a.id] === undefined)}><Download size={16} /> Export CSV</button>}
        </div>
        {error?.key === key && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{error.message} {report && "Showing the last successful report."} <button className="btn underline" onClick={() => setRevision((r) => r + 1)}>Retry</button></div>}
        {ready && !report && error?.key !== key && <div role="status" className="card py-20 text-center"><Spin /><p className={`mt-3 text-sm ${muted}`}>Loading your workspace…</p></div>}
        {report && !accounts.length && <div className="card space-y-3 p-12 text-center"><Users className="mx-auto text-primary" size={36} /><h2 className="text-xl font-semibold">Connect your first account</h2><p className={muted}>Your audience and publishing activity will appear here.</p><Link href="/user/connected-accounts" className={`${reportControl} mt-3 text-primary`}>Connect accounts</Link></div>}
        {report && !!accounts.length && <>
            {onlyPersonal && <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-zinc-700 dark:bg-zinc-900">This is a personal Facebook profile. Your Creator Stack publishing activity is available below; audience and engagement insights are not provided for this account type.</div>}
            {onlyPersonal ? <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">{([{ label: "Published", field: "published" }, { label: "Scheduled", field: "scheduled" }, { label: "Drafts", field: "drafts" }, { label: "Needs attention", field: "failed" }] as const).map((card) => <MetricCard key={card.field} label={card.label} value={number(sum(card.field))} hint={card.field === "published" ? `Last ${timeframe.replace("d", " days")} in Creator Stack` : "Current Creator Stack activity"} icon={CalendarDays} />)}</div> : <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                <MetricCard label="Followers" value={number(audience.length ? audience.reduce((a, b) => a + b, 0) : null)} hint={onlyPersonal ? "Not available for personal profiles" : `${audience.length} of ${selected.length} accounts reporting current followers`} icon={Users} />
                <MetricCard label={analytics ? "Content views" : "Published"} value={analytics ? metricValue(views.total) : number(sum("published"))} hint={analytics ? coverage(views.count) : `Account publications · last ${timeframe.replace("d", " days")}`} icon={analytics ? BarChart3 : CheckCircle2} />
                <MetricCard label={analytics ? "Interactions" : "Scheduled"} value={analytics ? metricValue(engagements.total) : number(sum("scheduled"))} hint={analytics ? coverage(engagements.count) : "Account destinations in your queue"} icon={analytics ? Heart : CalendarDays} />
                <MetricCard label={analytics ? metricLabel("likes", selected, "Post likes / reactions") : hasInbox ? "Unread messages" : "Drafts"} value={analytics ? metricValue(likes.total) : number(sum(hasInbox ? "unreadMessages" : "drafts"))} hint={analytics ? coverage(likes.count) : hasInbox ? "Messages received in Creator Stack" : "Ready to continue in Creator Stack"} icon={analytics ? Heart : MessageSquare} />
            </div>}
            {!analytics && <div className="grid gap-4 lg:grid-cols-3">
                <section className="card p-5 dark:bg-[#1A1D21]"><h2 className="font-semibold">Audience engagement</h2><dl className="mt-4 grid grid-cols-3 gap-3 text-sm">{[{ label: "Content views", value: views.total }, { label: "Post likes / reactions", value: likes.total }, ...(selected.some((a) => a.platform === "facebook" && !a.personal) ? [{ label: "Page likes", value: pageLikes.total }] : [{ label: "Interactions", value: engagements.total }])].map(({ label, value }) => <div key={label}><dt className={muted}>{label}</dt><dd className="mt-2 text-xl font-semibold">{number(value)}</dd></div>)}</dl><p className={`mt-4 text-xs ${muted}`}>Available platform metrics. Page likes are lifetime totals.</p></section>
                <Link href={hasInbox ? "/user/inbox" : "/user/posts"} className="card p-5 dark:bg-[#1A1D21]"><MessageSquare size={20} className="text-primary" /><h2 className="mt-3 font-semibold">{hasInbox ? "Keep the conversation going" : "Keep your content moving"}</h2><p className={`mt-2 text-sm ${muted}`}>{hasInbox ? `${sum("unreadMessages")} unread messages across ${selected.reduce((n, a) => n + a.conversations, 0)} synced conversations.` : `${sum("drafts")} drafts and ${sum("scheduled")} scheduled account publications in Creator Stack.`}</p><span className="mt-3 inline-block text-sm font-semibold text-primary">{hasInbox ? "Open inbox" : "View posts"}</span></Link>
                <Link href="/user/notifications" className="card p-5 dark:bg-[#1A1D21]"><Bell size={20} className="text-primary" /><h2 className="mt-3 font-semibold">Activity & alerts</h2><p className={`mt-2 text-sm ${muted}`}>{report.unreadNotifications} unread {accountId || platform ? "selected account" : "workspace"} alerts. {sum("failed")} account publications need attention.</p><span className="mt-3 inline-block text-sm font-semibold text-primary">View notifications</span></Link>
            </div>}
            {analytics && !onlyPersonal && <Insights workspaceId={workspaceId} timeframe={timeframe} accountId={accountId} platform={platform} />}
            {analytics && <EngagementBreakdown accounts={selected} values={values} />}
            <div className="grid gap-6 lg:grid-cols-3">
                <section className="card p-6 lg:col-span-2 dark:bg-[#1A1D21]">
                    <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Publishing activity</h2><p className={`mt-1 text-sm ${muted}`}>Successful account publications by day · UTC</p></div><span className="rounded-lg bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary">{sum("published")} published</span></div>
                    {sum("published") === 0 ? <div className={`flex h-52 items-center justify-center text-sm ${muted}`}>No publications in this period.</div> : <div role="img" aria-label={`${sum("published")} account publications over the last ${timeframe.replace("d", " days")}`} className="mt-8 flex h-44 items-end gap-1 border-b border-slate-200 dark:border-zinc-700">{report.timeline.map((d) => <div key={d.date} title={`${d.date}: ${d.published} publications`} className="flex h-full flex-1 items-end"><div className="w-full min-w-0 rounded-t bg-primary/75 transition-colors hover:bg-primary" style={{ height: `${d.published / max * 100}%` }} /></div>)}</div>}
                    <div className={`mt-3 flex justify-between text-xs ${muted}`}><span>{report.timeline[0]?.date}</span><span>{report.timeline.at(-1)?.date}</span></div>
                    <details className="mt-4 text-sm"><summary className="cursor-pointer text-primary">View daily counts</summary><div className="mt-2 max-h-48 overflow-auto"><table className="w-full text-left"><thead><tr><th className="py-2">Date (UTC)</th><th>Published</th></tr></thead><tbody>{report.timeline.map((d) => <tr key={d.date}><td className="py-1">{d.date}</td><td>{d.published}</td></tr>)}</tbody></table></div></details>
                </section>
                <section className="card p-6 dark:bg-[#1A1D21]"><div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Upcoming schedule</h2><Link href="/user/calendar" className="text-sm font-semibold text-primary">Calendar</Link></div><PostList posts={report.upcoming} empty="Your queue is clear. Schedule a post to plan your next publication." /></section>
            </div>
            <section className="card overflow-hidden dark:bg-[#1A1D21]"><div className="flex flex-wrap items-center justify-between gap-2 p-6"><div><h2 className="text-lg font-semibold">{analytics ? "Account performance" : "Connected accounts"}</h2><p className={`mt-1 text-sm ${muted}`}>Metrics are reported by each platform; unavailable values are shown as —.</p></div><Link href="/user/connected-accounts" className="text-sm font-semibold text-primary">Manage connections</Link></div>
                <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className={`bg-slate-50 dark:bg-zinc-800 ${muted}`}><tr>{["Account", "Connection", "Followers", "Published", analytics ? "Views" : "Scheduled", analytics ? "Interactions" : hasInbox ? "Unread messages" : "Drafts"].map((h) => <th key={h} className="px-6 py-3 font-medium">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-zinc-800">{selected.map((a) => <tr key={a.id}><td className="max-w-64 px-6 py-4"><div className="flex items-center gap-3"><span className="rounded-xl bg-primary/10 p-2.5 text-primary"><PlatformIcon platform={a.platform} /></span><div className="min-w-0"><p className="truncate font-semibold">{a.name}</p><p className={`text-xs ${muted}`}>{platformName(a.platform)}{a.personal ? " · Personal profile" : ""}</p></div></div></td><td className="px-6 py-4"><span className={`rounded-lg px-2 py-1 text-xs ${a.status === "active" ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}>{a.status === "active" ? "Connected" : "Reconnect needed"}</span></td><td className="px-6 py-4 tabular-nums">{number(values[a.id]?.followers)}</td><td className="px-6 py-4 tabular-nums">{a.published}</td><td className="px-6 py-4 tabular-nums">{analytics ? number(values[a.id]?.views) : a.scheduled}</td><td className="px-6 py-4 tabular-nums">{analytics ? number(values[a.id]?.engagements) : hasInbox ? (hasConversations(a) ? a.unreadMessages : "Not supported") : a.drafts}</td></tr>)}</tbody></table></div>
                <div className={`space-y-2 border-t border-slate-100 px-6 py-4 text-xs dark:border-zinc-800 ${muted}`}>{selected.map((a) => <p key={a.id}>{values[a.id] === undefined ? `${a.name}: loading platform metrics…` : values[a.id] === null ? `${a.name}: could not load platform metrics. Refresh to retry.` : values[a.id]?.note ? `${a.name}: ${values[a.id]?.note}` : `${a.name}: updated ${values[a.id]?.fetchedAt ? new Date(values[a.id]!.fetchedAt!).toLocaleString() : "just now"}.`}</p>)}</div>
            </section>
            <div className="grid gap-6 lg:grid-cols-2"><section className="card p-6 dark:bg-[#1A1D21]"><div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Recent content</h2><Link href="/user/posts" className="text-sm font-semibold text-primary">All posts</Link></div><PostList posts={report.recent} empty="Your workspace content will appear here when you create a post." /></section>
                <section className="card p-6 dark:bg-[#1A1D21]"><h2 className="text-lg font-semibold">Recent activity</h2>{report.activity.length ? <ul className="mt-3 divide-y divide-slate-100 dark:divide-zinc-800">{report.activity.map((a) => <li key={a._id} className="py-3"><p className="text-sm font-medium">{a.title}</p><p className={`mt-1 line-clamp-2 text-sm ${muted}`}>{a.message}</p><time className={`mt-1 block text-xs ${muted}`}>{new Date(a.createdAt).toLocaleString()}</time></li>)}</ul> : <p className={`py-8 text-sm ${muted}`}>No recent activity for these accounts.</p>}</section></div>
            <p className={`text-xs ${muted}`}>Workspace updated {new Date(report.generatedAt).toLocaleTimeString()}. Platform metrics are cached for five minutes. Unavailable metrics are never counted as zero. Counts across accounts can include the same audience or post.</p>
        </>}
    </div>;
}

export default function WorkspaceReportView({ analytics = false }: { analytics?: boolean }) {
    return <WorkspaceContent>{(id) => <ReportBody key={id} workspaceId={id} analytics={analytics} />}</WorkspaceContent>;
}
