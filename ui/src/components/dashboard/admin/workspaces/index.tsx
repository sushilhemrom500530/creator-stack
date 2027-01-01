"use client";

import { useState } from "react";
import { App, Button, Drawer } from "antd";
import { adminApi, type AdminWorkspace } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { date, number, words } from "@/lib/format";
import { PageHeading } from "@/components/reuseable/panel";
import { AdminList } from "../shared/admin-list";
import { LoadState } from "../shared/load-state";
import { Person } from "../shared/person";
import { platformName } from "../shared/platforms";
import { StatusTag, statusLabel } from "../shared/status-tag";

export default function Workspaces() {
    const { message, modal } = App.useApp();
    const [version, setVersion] = useState(0);
    const [opened, setOpened] = useState<AdminWorkspace | null>(null);
    const setDeleted = async (w: AdminWorkspace, isDeleted: boolean) => {
        try { await adminApi.setWorkspaceDeleted(w._id, isDeleted); message.success(isDeleted ? "Workspace deleted" : "Workspace restored"); setVersion((v) => v + 1); } catch (error) { message.error(errorText(error)); }
    };
    return (
        <div className="space-y-6">
            <PageHeading title="Workspaces" description="Every brand or client space customers have made." />
            <AdminList<AdminWorkspace>
                label="Workspaces" endpoint="/admin/workspaces" version={version} searchPlaceholder="Search name or owner"
                filters={[{ name: "status", label: "Active", options: [{ value: "active", label: "Active" }, { value: "deleted", label: "Deleted" }] }]}
                columns={[
                    { title: "Workspace", render: (_, w) => <button type="button" className="cursor-pointer font-medium hover:underline" onClick={() => setOpened(w)}>{w.name}</button> },
                    { title: "Owner", render: (_, w) => <Person person={w.ownerId} /> },
                    { title: "Members", align: "right", render: (_, w) => number(w.memberCount) },
                    { title: "Accounts", align: "right", render: (_, w) => number(w.accountCount) },
                    { title: "Posts", align: "right", render: (_, w) => number(w.postCount) },
                    { title: "Created", render: (_, w) => date(w.createdAt) },
                    {
                        title: <span className="sr-only">Actions</span>, align: "right", render: (_, w) => w.isDeleted
                            ? <Button type="text" onClick={() => void setDeleted(w, false)}>Restore</Button>
                            : <Button type="text" danger onClick={() => modal.confirm({ title: `Delete ${w.name}?`, content: "Members lose access and scheduled posts will not be published. You can restore it later.", okText: "Delete", okButtonProps: { danger: true }, onOk: () => setDeleted(w, true) })}>Delete</Button>,
                    },
                ]}
            />
            <Drawer title={opened?.name} open={!!opened} onClose={() => setOpened(null)} size={480} destroyOnHidden>{opened && <WorkspaceDetails id={opened._id} />}</Drawer>
        </div>
    );
}

function WorkspaceDetails({ id }: { id: string }) {
    const query = useQuery(`workspace-${id}`, () => adminApi.workspace(id));
    const heading = "mb-2 text-sm font-semibold text-slate-900 dark:text-zinc-100";
    const list = "divide-y divide-slate-100 dark:divide-zinc-800 text-sm";
    return (
        <LoadState query={query}>{(w) => (
            <div className="space-y-6">
                <section><h3 className={heading}>Owner</h3><Person person={w.ownerId} /></section>
                <section><h3 className={heading}>Members</h3><ul className={list}>{w.members.map((m, i) => <li key={m.userId?._id || i} className="flex items-center justify-between gap-3 py-2"><Person person={m.userId} /><span>{words(m.role)}</span></li>)}</ul></section>
                <section><h3 className={heading}>Connected accounts</h3>{w.accounts.length ? <ul className={list}>{w.accounts.map((a) => <li key={a._id} className="flex items-center justify-between gap-3 py-2"><span>{platformName(a.platform)} · {a.accountName}</span><StatusTag status={a.status} /></li>)}</ul> : <p className="text-sm text-slate-500 dark:text-zinc-400">None</p>}</section>
                <section><h3 className={heading}>Posts</h3>{Object.keys(w.posts).length ? <ul className={list}>{Object.entries(w.posts).map(([status, count]) => <li key={status} className="flex justify-between py-2"><span>{statusLabel(status)}</span><span className="tabular-nums">{number(count)}</span></li>)}</ul> : <p className="text-sm text-slate-500 dark:text-zinc-400">None</p>}</section>
            </div>
        )}</LoadState>
    );
}
