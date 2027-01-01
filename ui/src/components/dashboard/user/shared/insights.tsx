"use client";

import { useEffect, useState } from "react";
import { App, Button, Skeleton } from "antd";
import { analyticsApi, type AudienceReport, type BestTimes, type HistoryDay, type SentimentReport } from "@/lib/api";
import { Panel } from "@/components/reuseable/panel";
import { BarList, TrendChart } from "@/components/dashboard/admin/shared/charts";

const muted = "text-sm text-slate-500 dark:text-zinc-400";
const errorText = (error: unknown) => (error instanceof Error ? error.message : "Could not load this.");
const hour = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" });
const countryName = (code: string) => { try { return new Intl.DisplayNames(undefined, { type: "region" }).of(code) || code; } catch { return code; } };

/** Loads again when the scope changes and never shows the previous scope's answer. */
function useReport<T>(key: string, load: (signal: AbortSignal) => Promise<T>) {
    const [state, setState] = useState<{ key: string; data?: T; error?: string } | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        load(controller.signal).then((data) => { if (!controller.signal.aborted) setState({ key, data }); }, (error) => { if (!controller.signal.aborted) setState({ key, error: errorText(error) }); });
        return () => controller.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names everything `load` depends on
    }, [key]);
    return state?.key === key ? state : null;
}

function BestTimesPanel({ data, error }: { data?: BestTimes; error?: string }) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return <Panel title="Best times to post" description={`From your posts of the last 6 months. Times in ${zone}.`}>
        {error ? <p role="alert" className={muted}>{error}</p> : !data ? <Skeleton active title={false} /> : data.times.length ? (
            <ol className="divide-y divide-slate-100 dark:divide-zinc-800">{data.times.map((t) => <li key={t.day + t.fromHour} className="flex items-baseline justify-between gap-4 py-3 text-sm">
                <span><span className="font-semibold">{t.day}</span>, {hour(t.fromHour)} to {hour(t.toHour % 24)}<span className={`block text-xs ${muted}`}>{t.posts} posts</span></span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">{t.comparedToUsual}% above usual</span>
            </li>)}</ol>
        ) : <p className={muted}>{data.analyzedPosts < data.neededPosts
            ? `We need at least ${data.neededPosts} published posts with engagement data to compare times. You have ${data.analyzedPosts} so far.`
            : "No time stands out yet: your posts do about equally well whenever they go out."}</p>}
    </Panel>;
}

function SentimentPanel({ workspaceId }: { workspaceId: string }) {
    const { message } = App.useApp();
    const stored = useReport(workspaceId, () => analyticsApi.getSentiment(workspaceId));
    const [fresh, setFresh] = useState<SentimentReport | null>(null);
    const [busy, setBusy] = useState(false);
    const report = fresh || stored?.data?.report;
    const analyse = async () => {
        setBusy(true);
        try { setFresh((await analyticsApi.analyseSentiment(workspaceId)).report); } catch (error) { message.error(errorText(error), 6); } finally { setBusy(false); }
    };
    const total = report ? report.positive + report.neutral + report.negative : 0;
    return <Panel title="How people sound" description="An AI estimate from messages received in the last 30 days."
        actions={<Button size="small" loading={busy} disabled={!stored} onClick={() => void analyse()}>{report ? "Update" : "Analyse messages"}</Button>}>
        {stored?.error ? <p role="alert" className={muted}>{stored.error}</p> : !stored ? <Skeleton active title={false} /> : report ? <>
            <dl className="grid grid-cols-3 gap-3">{([["Positive", report.positive], ["Neutral", report.neutral], ["Negative", report.negative]] as const).map(([label, count]) =>
                <div key={label}><dt className={muted}>{label}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{Math.round((count / total) * 100)}%</dd></div>)}</dl>
            {report.themes.length > 0 && <p className="mt-4 text-sm"><span className="font-semibold">Often mentioned:</span> {report.themes.join(", ")}</p>}
            <p className={`mt-3 text-xs ${muted}`}>{total} messages, analysed {new Date(report.analyzedAt).toLocaleDateString(undefined, { dateStyle: "medium" })}.</p>
        </> : <p className={muted}>Uses AI tokens from your plan. Message texts are sent to the AI provider, without names.</p>}
    </Panel>;
}

export default function Insights({ workspaceId, timeframe, accountId, platform }: { workspaceId: string; timeframe: string; accountId: string; platform: string }) {
    const scope = { workspaceId, accountId: accountId || undefined, platform: platform || undefined };
    const key = JSON.stringify(scope);
    const history = useReport<HistoryDay[]>(`${key}${timeframe}`, (signal) => analyticsApi.getHistory({ ...scope, timeframe }, signal));
    const times = useReport<BestTimes>(key, (signal) => analyticsApi.getBestTimes({ ...scope, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, signal));
    const audience = useReport<AudienceReport>(key, (signal) => analyticsApi.getAudience(scope, signal));
    const days = history?.data || [];
    const collected = days.some((d) => d.followers !== null || d.views !== null || d.engagements !== null);
    return <section aria-label="Trends and audience" className="space-y-6">
        {history?.error ? <Panel title="Trends"><p role="alert" className={muted}>{history.error}</p></Panel>
            : !history ? <Panel title="Trends"><Skeleton active title={false} /></Panel>
            : !collected ? <Panel title="Trends"><p className={muted}>Daily numbers are collected from the day after you connect a Facebook Page, Instagram or Threads account. Your first day will appear here tomorrow.</p></Panel>
            : <div className="grid gap-6 xl:grid-cols-3">{([["Followers", "followers"], ["Views per day", "views"], ["Interactions per day", "engagements"]] as const).map(([title, field]) =>
                <TrendChart key={field} title={title} dateLabels={3} dates={days.map((d) => d.date)} series={[{ name: title, data: days.map((d) => d[field]) }]} />)}</div>}
        <div className="grid gap-6 lg:grid-cols-3">
            <BestTimesPanel data={times?.data} error={times?.error} />
            {audience?.data?.countries.length ? <BarList title="Where followers live" description="Share of Instagram and Threads followers, in percent." unit="percent" rows={audience.data.countries.slice(0, 5).map((c) => ({ key: c.country, label: countryName(c.country), value: c.percentage }))} />
                : <Panel title="Where followers live">{!audience ? <Skeleton active title={false} /> : <p className={muted}>{audience.error || audience.data?.note}</p>}</Panel>}
            <SentimentPanel workspaceId={workspaceId} />
        </div>
    </section>;
}
