import type { AccountMetrics, ReportingAccount } from "@/types/reporting";
import { platformName } from "../calender/calendar-utils";

export const metricFields = [
    { key: "followers", label: "Followers", period: "Current total" },
    { key: "views", label: "Content views", period: "Selected period" },
    { key: "engagements", label: "Interactions", period: "Selected period" },
    { key: "likes", label: "Post likes / reactions", period: "Selected period" },
    { key: "comments", label: "Comments / replies", period: "Selected period" },
    { key: "shares", label: "Shares / reposts & quotes", period: "Selected period" },
    { key: "reach", label: "Accounts reached", period: "Selected period" },
    { key: "pageLikes", label: "Page likes", period: "Lifetime total" },
] as const;

export function supportedFields(account: ReportingAccount, metrics?: AccountMetrics | null): readonly string[] {
    if (metrics?.supportedMetrics) return metrics.supportedMetrics;
    if (account.personal) return [];
    if (account.platform === "facebook") return ["followers", "views", "engagements", "likes", "pageLikes"];
    if (account.platform === "instagram") return ["followers", "views", "engagements", "likes", "comments", "shares", "reach"];
    if (account.platform === "threads") return ["followers", "views", "engagements", "likes", "comments", "shares"];
    return [];
}

export function metricLabel(key: string, accounts: ReportingAccount[], fallback: string): string {
    const platforms = new Set(accounts.map((a) => a.platform));
    if (platforms.size !== 1) return fallback;
    if (key === "likes") return platforms.has("facebook") ? "Like reactions" : "Post likes";
    if (key === "comments") return platforms.has("threads") ? "Replies" : "Comments";
    if (key === "shares") return platforms.has("threads") ? "Reposts & quotes" : "Shares";
    return fallback;
}

export function EngagementBreakdown({ accounts, values }: { accounts: ReportingAccount[]; values: Record<string, AccountMetrics | null> }) {
    const fields = metricFields.filter((field) => !["followers", "views", "engagements"].includes(field.key) && accounts.some((a) => supportedFields(a, values[a.id]).includes(field.key)));
    return <section className="card overflow-hidden dark:bg-[#1A1D21]">
        <div className="p-6"><h2 className="text-lg font-semibold">Engagement breakdown</h2><p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">Metrics available for the selected account types. Totals across accounts may include the same people.</p></div>
        {!fields.length ? <p className="px-6 pb-6 text-sm text-slate-500 dark:text-zinc-400">Platform insights are not supported for the selected account type. Publishing activity is shown below.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-slate-50 text-slate-500 dark:bg-zinc-800 dark:text-zinc-400"><tr><th scope="col" className="px-6 py-3">Account</th>{fields.map((f) => <th scope="col" key={f.key} className="px-6 py-3 font-medium"><span className="block">{metricLabel(f.key, accounts, f.label)}</span><span className="mt-1 block text-xs font-normal">{f.period}</span></th>)}</tr></thead>
            <tbody>{accounts.map((account) => <tr key={account.id} className="border-t border-slate-100 dark:border-zinc-800"><th scope="row" className="px-6 py-4 font-medium"><span className="block">{account.name}</span><span className="mt-1 block text-xs font-normal text-slate-500">{platformName(account.platform)}</span></th>{fields.map((field) => {
                const metric = values[account.id];
                const supported = supportedFields(account, metric).includes(field.key);
                const value = metric?.[field.key];
                return <td key={field.key} className="px-6 py-4 tabular-nums">{!supported ? <span className="text-xs text-slate-500">Not supported</span> : metric === undefined ? <span className="text-xs text-slate-500">Loading…</span> : value == null ? <span className="text-xs text-slate-500" title={metric?.note || "Could not retrieve this metric"}>Unavailable</span> : value.toLocaleString()}</td>;
            })}</tr>)}</tbody>
        </table></div>}
    </section>;
}
