import type { TicketMessage } from "@/lib/platform-api";
import { dateTime } from "@/lib/format";

/** The messages of a support ticket. `viewer` decides whose messages sit on the right. */
export function Conversation({ messages, viewer }: { messages: TicketMessage[]; viewer: "staff" | "customer" }) {
    return (
        <ol className="space-y-4" aria-label="Messages">
            {messages.map((m) => {
                const mine = m.fromStaff === (viewer === "staff");
                const author = m.authorId?.name || (m.fromStaff ? "Support" : viewer === "customer" ? "You" : "Deleted user");
                return (
                    <li key={m._id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
                        <div className={`max-w-[85%] whitespace-pre-wrap wrap-break-word rounded-2xl px-4 py-3 text-sm ${m.internal ? "border border-dashed border-amber-400 bg-amber-50 text-slate-800 dark:bg-amber-950/40 dark:text-amber-50" : mine ? "bg-[#7C3AED] text-white" : "bg-slate-100 text-slate-800 dark:bg-zinc-800 dark:text-zinc-100"}`}>{m.body}</div>
                        <span className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{author}{m.internal && " · Internal note"} · {dateTime(m.createdAt)}</span>
                    </li>
                );
            })}
        </ol>
    );
}
