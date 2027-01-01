import { postsApi, type CalendarEntry } from "@/lib/api";
import { MAX_SCHEDULE_AHEAD_MS, validateScheduleTime } from "../create-post/post-rules";

/** Only posts that have not gone out yet can move. */
export const canMove = (entry?: Pick<CalendarEntry, "status"> | null) => entry?.status === "scheduled" || entry?.status === "pending_approval";

/** The same time of day on another date. */
export function onDay(iso: string, day: Date): Date {
    const time = new Date(iso);
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), time.getHours(), time.getMinutes());
}

/** Moves a post and returns what to tell the person. */
export async function reschedule(id: string, before: CalendarEntry["status"], at: Date): Promise<string> {
    const problem = validateScheduleTime(at);
    if (problem) throw new Error(problem);
    const post = await postsApi.updatePost(id, { scheduledAt: at.toISOString() });
    const when = at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    return before === "scheduled" && post.status === "pending_approval" ? `Moved to ${when}. It needs approval again.` : `Moved to ${when}.`;
}

export { MAX_SCHEDULE_AHEAD_MS };
