import type { CalendarEntry } from "@/lib/api";

export type CalendarView = "month" | "week" | "list";

export const statuses: Record<CalendarEntry["status"], { label: string; color: string }> = {
    draft: { label: "Draft", color: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
    pending_approval: { label: "Waiting for approval", color: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200" },
    scheduled: { label: "Scheduled", color: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200" },
    publishing: { label: "Publishing", color: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200" },
    published: { label: "Published", color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" },
    partially_published: { label: "Partially published", color: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200" },
    awaiting_share: { label: "Awaiting share", color: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200" },
    failed: { label: "Failed", color: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200" },
    archived: { label: "Archived", color: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200" },
};

const platformNames: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", x: "X", tiktok: "TikTok", pinterest: "Pinterest", threads: "Threads", youtube: "YouTube", whatsapp: "WhatsApp" };
export const platformName = (platform: string) => platformNames[platform] || platform;

// Move by local calendar days so a DST transition never shifts a post to another day.
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
export const dayKey = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const dayLabel = (d: Date) => d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

export function calendarPeriod(anchor: Date, view: CalendarView) {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const next = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
    const start = view === "list" ? first : monday(view === "week" ? anchor : first);
    const end = view === "list" ? next : view === "week" ? addDays(start, 7) : addDays(monday(addDays(next, -1)), 7);
    const days: Date[] = [];
    for (let day = start; day < end; day = addDays(day, 1)) days.push(day);
    return { start, end, days };
}
