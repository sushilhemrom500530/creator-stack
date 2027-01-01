"use client";

import Link from "next/link";
import type { AdminPost } from "@/lib/platform-api";
import { dateTime } from "@/lib/format";
import { PageHeading } from "@/components/reuseable/panel";
import { AdminList } from "../shared/admin-list";
import { Person } from "../shared/person";
import { platformName, platformOptions } from "../shared/platforms";
import { StatusTag, statusLabel } from "../shared/status-tag";

const STATUSES = ["draft", "pending_approval", "scheduled", "publishing", "published", "partially_published", "awaiting_share", "failed", "archived"];

export default function Posts() {
    return (
        <div className="space-y-6">
            <PageHeading title="Posts" description="Posts from every workspace." />
            <AdminList<AdminPost>
                label="Posts" endpoint="/admin/posts" searchPlaceholder="Search text, author or workspace" emptyText="No posts yet."
                filters={[{ name: "status", label: "All statuses", options: STATUSES.map((value) => ({ value, label: statusLabel(value) })), width: 190 }, { name: "platform", label: "All platforms", options: platformOptions }]}
                columns={[
                    { title: "Post", width: 340, render: (_, p) => <Link href={`/admin/posts/view/${p._id}`} className="line-clamp-2 max-w-xs whitespace-normal font-medium hover:text-primary">{p.baseContent}</Link> },
                    { title: "Author", render: (_, p) => <Person person={p.userId} /> },
                    { title: "Workspace", render: (_, p) => p.workspaceId?.name || "Removed workspace" },
                    { title: "Platforms", render: (_, p) => [...new Set(p.targets.map((t) => platformName(t.platform)))].join(", ") || "—" },
                    { title: "Status", render: (_, p) => <StatusTag status={p.status} /> },
                    { title: "Date", render: (_, p) => p.publishedAt ? dateTime(p.publishedAt) : p.scheduledAt ? `For ${dateTime(p.scheduledAt)}` : `Created ${dateTime(p.createdAt)}` },
                ]}
            />
        </div>
    );
}
