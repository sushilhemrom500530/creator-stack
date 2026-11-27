"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Modal, Spin } from "antd";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { postsApi, type CalendarEntry } from "@/lib/api";
import WorkspaceContent from "../shared/workspace-content";
import { addDays, calendarPeriod, dayKey, dayLabel, platformName, statuses, timeLabel, type CalendarView } from "./calendar-utils";
import PostPreview from "./post-preview";

const control = "btn rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";

function Entries({ entries, open }: { entries: CalendarEntry[]; open: (id: string) => void }) {
    return <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
        {entries.map((p) => <li key={p._id}>
            <button onClick={() => open(p._id)} className="w-full rounded-lg px-2 py-3 text-left hover:bg-slate-50 dark:hover:bg-zinc-800">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <time dateTime={p.calendarAt} className="font-semibold">{timeLabel(p.calendarAt)}</time>
                    <span className={`rounded-md px-2 py-0.5 ${statuses[p.status].color}`}>{statuses[p.status].label}</span>
                    <span>{p.platforms.map(platformName).join(", ")}</span>
                    {p.userId?.name && <span className="text-slate-500">{p.userId.name}</span>}
                </div>
                <p className="mt-1 line-clamp-2 text-sm break-words">{p.preview}</p>
            </button>
        </li>)}
    </ul>;
}

function WorkspaceCalendar({ workspaceId }: { workspaceId: string }) {
    const [anchor, setAnchor] = useState(() => new Date());
    const [view, setView] = useState<CalendarView>("month");
    const [platform, setPlatform] = useState("");
    const [status, setStatus] = useState("");
    const [author, setAuthor] = useState({ id: "", label: "" });
    const [selectedDay, setSelectedDay] = useState<Date | null>(null);
    const [selectedPost, setSelectedPost] = useState("");
    const [retry, setRetry] = useState(0);
    const [snapshot, setSnapshot] = useState<{ key: string; entries: CalendarEntry[] } | null>(null);
    const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);

    const { start, end, days } = calendarPeriod(anchor, view);
    const from = start.toISOString();
    const until = end.toISOString();
    const key = from + "/" + until;
    useEffect(() => {
        const controller = new AbortController();
        let loading = false;
        async function refresh() {
            if (loading || document.hidden) return;
            loading = true;
            try {
                const entries = new Map<string, CalendarEntry>();
                let after: string | undefined;
                do {
                    const page = await postsApi.getCalendar({ workspaceId, start: from, end: until, after }, controller.signal);
                    for (const entry of page.entries) entries.set(entry._id, entry);
                    after = page.nextCursor || undefined;
                } while (after && !controller.signal.aborted);
                if (!controller.signal.aborted) {
                    setSnapshot({ key, entries: [...entries.values()].sort((a, b) => a.calendarAt.localeCompare(b.calendarAt) || a._id.localeCompare(b._id)) });
                    setProblem(null);
                }
            } catch (err) {
                if (!controller.signal.aborted) setProblem({ key, message: err instanceof Error ? err.message : "Could not load the calendar." });
            } finally {
                loading = false;
            }
        }
        void refresh();
        const timer = setInterval(refresh, 30_000);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            controller.abort();
            clearInterval(timer);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [workspaceId, from, until, key, retry]);

    const { byDay, platforms, authors, availableStatuses, count } = useMemo(() => {
        const byDay = new Map<string, CalendarEntry[]>();
        const platforms = new Set<string>();
        const authors = new Map<string, string>();
        const availableStatuses = new Set<CalendarEntry["status"]>();
        let count = 0;
        for (const p of snapshot?.key === key ? snapshot.entries : []) {
            p.platforms.forEach((name) => platforms.add(name));
            availableStatuses.add(p.status);
            if (p.userId?.name) authors.set(p.userId._id, p.userId.name);
            if ((platform && !p.platforms.includes(platform)) || (status && status !== p.status)) continue;
            if (author.id === "me" ? !p.isMine : author.id && p.userId?._id !== author.id) continue;
            const date = dayKey(new Date(p.calendarAt));
            const group = byDay.get(date) || [];
            group.push(p);
            byDay.set(date, group);
            count++;
        }
        // Keep an active filter visible when navigating to a period without matches.
        if (platform) platforms.add(platform);
        if (status) availableStatuses.add(status as CalendarEntry["status"]);
        if (author.id && author.id !== "me") authors.set(author.id, author.label);
        return { byDay, platforms: [...platforms].sort(), authors: [...authors].sort((a,b) => a[1].localeCompare(b[1])), availableStatuses, count };
    }, [snapshot, key, platform, status, author]);

    const today = dayKey(new Date());
    const title = view === "week"
        ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).formatRange(start, addDays(end, -1))
        : anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const hasFilters = Boolean(platform || status || author.id);
    const resetFilters = () => { setPlatform(""); setStatus(""); setAuthor({ id: "", label: "" }); };
    const move = (step: number) => setAnchor((date) => view === "week" ? addDays(date, step * 7) : new Date(date.getFullYear(), date.getMonth() + step, 1));
    const openPost = (id: string) => { setSelectedDay(null); setSelectedPost(id); };
    const error = problem?.key === key ? problem.message : "";
    const ready = snapshot?.key === key;

    return <div className="space-y-5 text-slate-800 dark:text-zinc-100">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex items-center gap-2 text-2xl font-bold"><CalendarDays className="text-primary" /> Content Calendar</h1>
            <Link href="/user/create-post" className="btn inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white"><Plus size={16} /> Create post</Link>
        </header>
        <section className="card space-y-4 p-3 sm:p-5 dark:bg-zinc-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <h2 className="mr-2 text-lg font-bold">{title}</h2>
                    <button aria-label="Previous period" onClick={() => move(-1)} className={control}><ChevronLeft size={16} /></button>
                    <button onClick={() => setAnchor(new Date())} className={control}>Today</button>
                    <button aria-label="Next period" onClick={() => move(1)} className={control}><ChevronRight size={16} /></button>
                </div>
                <div role="group" aria-label="Calendar view" className="flex rounded-xl bg-slate-100 p-1 dark:bg-zinc-800">
                    {(["month", "week", "list"] as const).map((mode) =>
                        <button key={mode} aria-pressed={view === mode} onClick={() => setView(mode)} className={`rounded-lg px-4 py-1.5 text-sm font-semibold capitalize ${view === mode ? "bg-white text-primary shadow-sm dark:bg-zinc-900" : ""}`}>{mode}</button>)}
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value)} className={control}>
                    <option value="">All platforms</option>{platforms.map((p) => <option key={p} value={p}>{platformName(p)}</option>)}
                </select>
                <select aria-label="Post status" value={status} onChange={(e) => setStatus(e.target.value)} className={control}>
                    <option value="">All statuses</option>{[...availableStatuses].sort().map((s) => <option key={s} value={s}>{statuses[s].label}</option>)}
                </select>
                <select aria-label="Author" value={author.id} onChange={(e) => setAuthor({ id: e.target.value, label: e.target.selectedOptions[0].text })} className={control}>
                    <option value="">Everyone</option><option value="me">Only me</option>{authors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
                {hasFilters && <button onClick={resetFilters} className="px-2 text-xs font-semibold text-primary">Clear filters</button>}
                <span className="ml-auto text-xs text-slate-500">{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
            </div>
            {error && <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{error} <button className="underline" onClick={() => { setProblem(null); setRetry(retry + 1); }}>Retry</button></div>}
            {!ready && !error && <div role="status" className="py-16 text-center"><Spin /> <span className="sr-only">Loading posts</span></div>}
            {ready && <>
                <p role="status" className="text-xs text-slate-500">{count ? `${count} ${count === 1 ? "post" : "posts"} in view` : hasFilters ? "No posts match these filters." : "No posts in this period."}</p>
                {view === "list" ? days.filter((day) => byDay.has(dayKey(day))).map((day) =>
                    <section key={dayKey(day)}><h3 className="border-b border-slate-200 py-2 text-sm font-semibold dark:border-zinc-700">{dayLabel(day)}</h3><Entries entries={byDay.get(dayKey(day))!} open={openPost} /></section>)
                : <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-700">
                    <div className="grid grid-cols-7 bg-slate-50 dark:bg-zinc-800">{days.slice(0, 7).map((day) =>
                        <div key={dayKey(day)} className="py-2 text-center text-xs font-semibold">{day.toLocaleDateString(undefined, { weekday: "short" })}</div>)}</div>
                    <div className="grid grid-cols-7">{days.map((day) => {
                        const date = dayKey(day);
                        const posts = byDay.get(date) || [];
                        const isToday = date === today;
                        const limit = view === "week" ? 8 : 3;
                        return <div key={date} className={`min-w-0 border-t border-r border-slate-100 p-1 last:border-r-0 sm:p-2 dark:border-zinc-800 ${view === "week" ? "min-h-48" : "min-h-20 sm:min-h-32"} ${day.getMonth() !== anchor.getMonth() && view === "month" ? "bg-slate-50 dark:bg-zinc-950" : ""}`}>
                            <button aria-label={`${dayLabel(day)}, ${posts.length} posts`} aria-current={isToday ? "date" : undefined} onClick={() => setSelectedDay(day)} className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${isToday ? "bg-primary text-white" : "hover:bg-primary/10"}`}>{day.getDate()}</button>
                            {posts.length > 0 && <button onClick={() => setSelectedDay(day)} className="mt-1 w-full rounded bg-primary/10 text-xs text-primary sm:hidden">{posts.length}<span className="sr-only"> posts</span></button>}
                            <div className="mt-1 hidden space-y-1 sm:block">{posts.slice(0, limit).map((p) =>
                                <button key={p._id} onClick={() => openPost(p._id)} title={p.preview} className={`block w-full rounded-md px-2 py-1 text-left ${statuses[p.status].color}`}>
                                    <span className="block truncate text-[10px]">{timeLabel(p.calendarAt)} · {statuses[p.status].label}</span>
                                    <span className="block truncate text-xs font-semibold">{p.preview}</span>
                                </button>)}
                                {posts.length > limit && <button onClick={() => setSelectedDay(day)} className="text-xs font-semibold text-primary">+{posts.length - limit} more</button>}
                            </div>
                        </div>;
                    })}</div>
                </div>}
            </>}
        </section>
        {selectedDay && <Modal open title={dayLabel(selectedDay)} onCancel={() => setSelectedDay(null)} footer={null}>
            {byDay.has(dayKey(selectedDay)) ? <Entries entries={byDay.get(dayKey(selectedDay))!} open={openPost} /> : <p>No posts for this day{hasFilters ? " with these filters" : ""}.</p>}
        </Modal>}
        {selectedPost && <PostPreview key={selectedPost} id={selectedPost} onClose={() => setSelectedPost("")} />}
    </div>;
}

export default function UserCalender() {
    return <WorkspaceContent>{(id) => <WorkspaceCalendar key={id} workspaceId={id} />}</WorkspaceContent>;
}
