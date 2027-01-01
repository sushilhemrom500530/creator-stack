"use client";

import { Tooltip } from "antd";
import { adminApi, type AdminAccount } from "@/lib/platform-api";
import { useQuery } from "@/hooks/use-query";
import { dateTime, number } from "@/lib/format";
import { PageHeading } from "@/components/reuseable/panel";
import { AdminList } from "../shared/admin-list";
import { LoadState } from "../shared/load-state";
import { Person } from "../shared/person";
import { platformName, platformOptions } from "../shared/platforms";
import { Stats } from "../shared/stats";
import { StatusTag, statusLabel } from "../shared/status-tag";

export default function ConnectedPlatforms() {
    const platforms = useQuery("platforms", adminApi.platforms);
    return (
        <div className="space-y-6">
            <PageHeading title="Connected platforms" description="Every social account customers have connected. Access tokens are never shown." />
            <LoadState query={platforms}>{(rows) => rows.length ? (
                <Stats items={rows.map((r) => ({
                    label: platformName(r.platform), value: `${number(r.accounts)} ${r.accounts === 1 ? "account" : "accounts"}`,
                    note: `${r.accounts - r.healthy ? `${number(r.accounts - r.healthy)} need attention` : "All healthy"} · 30 days: ${number(r.published)} delivered, ${number(r.failed)} failed`,
                }))} />
            ) : null}</LoadState>
            <AdminList<AdminAccount>
                label="Connected accounts" endpoint="/admin/accounts" searchPlaceholder="Search account, owner or workspace" emptyText="Nobody has connected an account yet."
                filters={[
                    { name: "platform", label: "All platforms", options: platformOptions },
                    { name: "status", label: "All statuses", options: ["active", "needs_reauth", "expired", "revoked", "error"].map((value) => ({ value, label: statusLabel(value) })) },
                ]}
                columns={[
                    { title: "Account", render: (_, a) => <><span className="block font-medium">{a.accountName}</span>{a.username && <span className="text-xs text-slate-500 dark:text-zinc-400">@{a.username.replace(/^@/, "")}</span>}</> },
                    { title: "Platform", render: (_, a) => platformName(a.platform) },
                    { title: "Connected by", render: (_, a) => <Person person={a.userId} /> },
                    { title: "Workspace", render: (_, a) => a.workspaceId?.name || "Removed workspace" },
                    { title: "Status", render: (_, a) => a.lastError ? <Tooltip title={a.lastError}><span tabIndex={0}><StatusTag status={a.status} /></span></Tooltip> : <StatusTag status={a.status} /> },
                    { title: "Last synced", render: (_, a) => dateTime(a.lastSyncedAt) },
                ]}
            />
        </div>
    );
}
