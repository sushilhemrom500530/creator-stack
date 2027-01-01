"use client";

import Link from "next/link";
import { Tag } from "antd";
import { adminApi, type Money } from "@/lib/platform-api";
import { useQuery } from "@/hooks/use-query";
import { useCurrentUser } from "@/providers/auth/current-user";
import { dateTime, money, number } from "@/lib/format";
import { PageHeading, Panel } from "@/components/reuseable/panel";
import { LoadState } from "../shared/load-state";
import { Person } from "../shared/person";
import { platformName } from "../shared/platforms";
import { Stats } from "../shared/stats";
import { StatusTag } from "../shared/status-tag";

export const moneyList = (rows: Money[]) => (rows.length ? rows.map((row) => money(row.amount, row.currency)).join(" + ") : money(0));

export default function AdminOverview() {
    const { user } = useCurrentUser();
    const query = useQuery("overview", adminApi.overview);
    return (
        <div className="space-y-6">
            <PageHeading title={`Welcome, ${user.name}`} description="How CreatorStack is doing right now." />
            <LoadState query={query}>{(data) => (
                <div className="space-y-6">
                    <Stats items={[
                        { label: "Users", value: number(data.users.total), note: `${number(data.users.new)} new in 30 days · ${number(data.users.active)} active`, href: "/admin/users" },
                        { label: "Monthly recurring revenue", value: moneyList(data.revenue.monthlyRecurring), note: `Estimate · ${number(data.revenue.subscribers)} paying customers`, href: "/admin/subscribers" },
                        { label: "Posts published in 30 days", value: number(data.posts.published), note: `${number(data.posts.failed)} failed · ${number(data.posts.scheduled)} scheduled`, href: "/admin/posts" },
                        { label: "Tickets waiting for you", value: number(data.openTickets), href: "/admin/support" },
                        { label: "Workspaces", value: number(data.workspaces), href: "/admin/workspaces" },
                        { label: "Connected accounts", value: number(data.accounts.total), note: data.accounts.needAttention ? `${number(data.accounts.needAttention)} need attention` : "All healthy", href: "/admin/connected-platforms" },
                        { label: "AI tokens this month", value: number(data.aiTokensThisMonth), href: "/admin/ai-management" },
                        { label: "Payments received in 30 days", value: moneyList(data.revenue.paidLast30Days), href: "/admin/transactions" },
                    ]} />
                    <div className="grid gap-6 xl:grid-cols-2">
                        <Panel title="Recent publishing problems">
                            {!data.recentFailures.length ? <p className="text-sm text-slate-500 dark:text-zinc-400">No failed posts.</p> : (
                                <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                                    {data.recentFailures.map((post) => (
                                        <li key={post._id} className="py-3">
                                            <div className="flex items-start justify-between gap-3">
                                                <Link href={`/admin/posts/view/${post._id}`} className="line-clamp-1 font-medium text-slate-900 hover:text-primary dark:text-zinc-100">{post.baseContent}</Link>
                                                <StatusTag status={post.status} />
                                            </div>
                                            <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{post.workspaceId?.name || "Removed workspace"} · {dateTime(post.updatedAt)}</p>
                                            {post.targets.filter((t) => t.errorMessage).slice(0, 2).map((t, i) => <p key={i} className="mt-1 text-sm text-slate-600 dark:text-zinc-300">{platformName(t.platform)}: {t.errorMessage}</p>)}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Panel>
                        <div className="space-y-6">
                            <Panel title="Newest users">
                                <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                                    {data.recentUsers.map((u) => <li key={u._id} className="flex items-center justify-between gap-3 py-3"><Person person={u} /><span className="shrink-0 text-xs text-slate-500 dark:text-zinc-400">{dateTime(u.createdAt)}</span></li>)}
                                </ul>
                            </Panel>
                            <Panel title="Services" description="Whether each service has its keys set on the server.">
                                <ul className="grid gap-2 sm:grid-cols-2">
                                    {data.integrations.map((i) => <li key={i.name} className="flex items-center justify-between gap-2 text-sm"><span>{i.name}</span><Tag color={i.configured ? "green" : "default"} className="m-0!">{i.configured ? "Set up" : "Not set up"}</Tag></li>)}
                                </ul>
                            </Panel>
                        </div>
                    </div>
                </div>
            )}</LoadState>
        </div>
    );
}
