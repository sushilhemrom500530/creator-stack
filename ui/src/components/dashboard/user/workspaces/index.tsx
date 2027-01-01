"use client";

import { useCallback, useEffect, useState } from "react";
import { App, Avatar, Button, Empty, Form, Input, Modal, Select, Skeleton, Switch, Tag } from "antd";
import { Plus, UserPlus } from "lucide-react";
import dayjs from "dayjs";
import { getActiveWorkspaceId, workspacesApi, type MyInvite, type Workspace, type WorkspaceInvite, type WorkspaceRole } from "@/lib/api";
import { canManage, roleIn, roleInfo } from "@/lib/workspace-roles";
import { useCurrentUser } from "@/providers/auth/current-user";
import { switchWorkspace, WORKSPACES_CHANGED } from "@/components/header/sidebar/workspace-switcher";
import { PageHeading, Panel } from "@/components/reuseable/panel";

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");
const announceChange = () => window.dispatchEvent(new Event(WORKSPACES_CHANGED));

export default function WorkspacesPage() {
    const { user } = useCurrentUser();
    const { message, modal } = App.useApp();
    const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
    const [selectedId, setSelectedId] = useState("");
    const [myInvites, setMyInvites] = useState<MyInvite[]>([]);
    const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
    const [loadError, setLoadError] = useState("");
    const [creating, setCreating] = useState(false);
    const [busy, setBusy] = useState("");
    const [createForm] = Form.useForm();
    const [inviteForm] = Form.useForm();

    const load = useCallback(async () => {
        try {
            const [rows, mine] = await Promise.all([workspacesApi.getWorkspaces(), workspacesApi.myInvites()]);
            setWorkspaces(rows);
            setMyInvites(mine);
            setSelectedId((id) => [id, getActiveWorkspaceId()].find((x) => rows.some((w) => w._id === x)) || rows[0]?._id || "");
            setLoadError("");
        } catch (error) { setLoadError(errorText(error)); }
    }, []);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from the API
    useEffect(() => { void load(); }, [load]);

    const selected = workspaces?.find((w) => w._id === selectedId);
    const role = roleIn(selected, user.id);
    const manager = canManage(role);

    const loadInvites = useCallback(async () => {
        if (!selectedId || !manager) { setInvites([]); return; }
        await workspacesApi.getInvites(selectedId).then(setInvites, () => setInvites([]));
    }, [selectedId, manager]);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- invitations belong to the selected workspace
    useEffect(() => { void loadInvites(); }, [loadInvites]);

    /** Runs one change, shows its outcome, then reloads what the server now has. */
    const run = async (key: string, action: () => Promise<unknown>, success: string) => {
        setBusy(key);
        try {
            await action();
            message.success(success);
            await Promise.all([load(), loadInvites()]);
            announceChange();
            return true;
        } catch (error) { message.error(errorText(error)); return false; } finally { setBusy(""); }
    };

    const confirm = (title: string, content: string, okText: string, action: () => Promise<unknown>) =>
        modal.confirm({ title, content, okText, okButtonProps: { danger: true }, onOk: action });

    if (loadError && !workspaces) {
        return <Panel title="Workspaces"><p className="mb-4 text-slate-600 dark:text-zinc-300">{loadError}</p><Button onClick={() => void load()}>Try again</Button></Panel>;
    }
    if (!workspaces) return <Panel title="Workspaces"><Skeleton active /></Panel>;

    const roleOptions = (["admin", "editor", "approver", "viewer"] as WorkspaceRole[])
        .filter((value) => value !== "admin" || role === "owner")
        .map((value) => ({ value, label: roleInfo[value].label }));

    return (
        <div className="space-y-6 max-w-5xl">
            <PageHeading title="Workspaces & team" description="Keep each brand or client separate, and choose who can work on it."
                actions={<Button type="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>New workspace</Button>} />

            {myInvites.map((invite) => (
                <div key={invite._id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
                    <p className="text-sm text-slate-700 dark:text-zinc-200">
                        {invite.invitedByName || "Someone"} invited you to <strong>{invite.workspaceName}</strong> as {roleInfo[invite.role].label.toLowerCase()}.
                    </p>
                    <div className="flex gap-2">
                        <Button disabled={!!busy} onClick={() => void run(`decline-${invite._id}`, () => workspacesApi.declineInvite(invite._id), "Invitation declined")}>Decline</Button>
                        <Button type="primary" loading={busy === `accept-${invite._id}`} onClick={() => void run(`accept-${invite._id}`, () => workspacesApi.acceptInvite(invite._id), `You joined ${invite.workspaceName}`)}>Accept</Button>
                    </div>
                </div>
            ))}

            <Panel title="Your workspaces">
                <ul className="grid gap-3 sm:grid-cols-2">
                    {workspaces.map((w) => (
                        <li key={w._id}>
                            <button type="button" aria-pressed={w._id === selectedId} onClick={() => setSelectedId(w._id)}
                                className={`btn w-full text-left rounded-xl border p-4 cursor-pointer transition-colors ${w._id === selectedId ? "border-primary bg-primary/5" : "border-slate-200 dark:border-zinc-800 hover:border-primary/40"}`}>
                                <span className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-900 dark:text-zinc-100 truncate">{w.name}</span>
                                    {w._id === getActiveWorkspaceId() && <Tag color="purple">Active</Tag>}
                                </span>
                                <span className="block text-xs text-slate-500 dark:text-zinc-400 mt-1">
                                    {roleInfo[roleIn(w, user.id) || "viewer"].label} · {w.members.length} {w.members.length === 1 ? "member" : "members"}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            </Panel>

            {selected && (
                <Panel title={selected.name} description={selected.description}
                    actions={selected._id !== getActiveWorkspaceId() && <Button onClick={() => switchWorkspace(selected._id)}>Switch to this workspace</Button>}>
                    <Form key={selected._id} layout="vertical" disabled={!manager} initialValues={{ name: selected.name, description: selected.description }}
                        onFinish={(values) => void run("save", () => workspacesApi.updateWorkspace(selected._id, values), "Workspace saved")}>
                        <div className="grid gap-x-4 sm:grid-cols-2">
                            <Form.Item name="name" label="Name" rules={[{ required: true, min: 2, max: 50, whitespace: true, message: "Use 2 to 50 characters" }]}><Input /></Form.Item>
                            <Form.Item name="description" label="Description" rules={[{ max: 255 }]}><Input /></Form.Item>
                        </div>
                        {manager && <Button htmlType="submit" loading={busy === "save"}>Save changes</Button>}
                    </Form>
                </Panel>
            )}

            {selected && (
                <Panel title="Post approval" description="When this is on, posts by editors wait until an owner, admin or approver approves them. Changing an approved post asks for approval again.">
                    <label className="flex items-center gap-3 text-sm font-medium">
                        <Switch checked={selected.settings?.requireApproval === true} disabled={!manager || !!busy} loading={busy === "approval"}
                            onChange={(requireApproval) => void run("approval", () => workspacesApi.updateWorkspace(selected._id, { requireApproval }), requireApproval ? "Editors' posts now need approval" : "Posts no longer need approval")} />
                        Editors need approval to publish
                    </label>
                </Panel>
            )}

            {selected && (
                <Panel title="Members" description="Everyone who can open this workspace.">
                    {manager && (
                        <Form form={inviteForm} layout="vertical" initialValues={{ role: "editor" }} className="grid gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-start"
                            onFinish={async (values) => {
                                if (await run("invite", () => workspacesApi.inviteMember(selected._id, values), `Invitation sent to ${values.email}`)) inviteForm.resetFields(["email"]);
                            }}>
                            <Form.Item name="email" label="Email" rules={[{ required: true, type: "email", message: "Enter a valid email address" }]}><Input placeholder="name@company.com" autoComplete="off" /></Form.Item>
                            <Form.Item name="role" label="Role"><Select options={roleOptions} optionRender={(o) => (
                                <span className="block"><span className="block">{o.label}</span><span className="block text-xs text-slate-500 whitespace-normal">{roleInfo[o.value as WorkspaceRole].description}</span></span>
                            )} popupMatchSelectWidth={280} /></Form.Item>
                            <Form.Item label=" " colon={false}><Button type="primary" htmlType="submit" loading={busy === "invite"} icon={<UserPlus size={16} />}>Invite</Button></Form.Item>
                        </Form>
                    )}
                    <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                        {selected.members.map((member) => {
                            const person = typeof member.userId === "object" ? member.userId : null;
                            const id = person?._id || String(member.userId);
                            const isOwner = id === selected.ownerId;
                            const isMe = id === user.id;
                            const removable = !isOwner && (isMe || role === "owner" || (role === "admin" && member.role !== "admin"));
                            return (
                                <li key={id} className="flex flex-wrap items-center gap-3 py-3">
                                    <Avatar src={person?.avatar || undefined}>{(person?.name || "?").charAt(0).toUpperCase()}</Avatar>
                                    <div className="flex-1 min-w-40">
                                        <p className="font-medium text-slate-900 dark:text-zinc-100">{person?.name || "Deleted user"}{isMe && " (you)"}</p>
                                        <p className="text-xs text-slate-500 dark:text-zinc-400 break-all">{person?.email}</p>
                                    </div>
                                    {role === "owner" && !isOwner ? (
                                        <Select aria-label={`Role of ${person?.name}`} value={member.role} options={roleOptions} disabled={!!busy} className="w-32"
                                            onChange={(value) => void run(`role-${id}`, () => workspacesApi.updateMemberRole(selected._id, id, value), "Role updated")} />
                                    ) : <Tag>{roleInfo[member.role].label}</Tag>}
                                    {removable && (
                                        <Button danger type="text" disabled={!!busy} onClick={() => confirm(
                                            isMe ? `Leave ${selected.name}?` : `Remove ${person?.name || "this member"}?`,
                                            "They lose access immediately. Posts they created stay in the workspace.", isMe ? "Leave" : "Remove",
                                            () => run(`remove-${id}`, () => workspacesApi.removeMember(selected._id, id), isMe ? "You left the workspace" : "Member removed"),
                                        )}>{isMe ? "Leave" : "Remove"}</Button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    {manager && invites.length > 0 && (
                        <div className="mt-6">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100 mb-2">Waiting for an answer</h3>
                            <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                                {invites.map((invite) => (
                                    <li key={invite._id} className="flex flex-wrap items-center gap-3 py-3">
                                        <span className="flex-1 min-w-40 text-sm text-slate-800 dark:text-zinc-200 break-all">{invite.email}</span>
                                        <span className="text-xs text-slate-500 dark:text-zinc-400">Expires {dayjs(invite.expiresAt).format("D MMM")}</span>
                                        <Tag>{roleInfo[invite.role].label}</Tag>
                                        <Button type="text" disabled={!!busy} onClick={() => void run(`cancel-${invite._id}`, () => workspacesApi.cancelInvite(selected._id, invite._id), "Invitation cancelled")}>Cancel</Button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </Panel>
            )}

            {selected && role === "owner" && (
                <Panel title="Delete workspace" description="Members lose access, and scheduled posts will not be published.">
                    <Button danger onClick={() => confirm(`Delete ${selected.name}?`, "This cannot be undone from here.", "Delete workspace",
                        () => run("delete", () => workspacesApi.deleteWorkspace(selected._id), "Workspace deleted"))}>Delete workspace</Button>
                </Panel>
            )}
            {workspaces.length === 0 && <Empty description="No workspaces yet" />}

            <Modal title="New workspace" open={creating} onCancel={() => setCreating(false)} okText="Create workspace" confirmLoading={busy === "create"} onOk={() => createForm.submit()} destroyOnHidden>
                <Form form={createForm} layout="vertical" preserve={false} onFinish={async (values) => {
                    if (await run("create", () => workspacesApi.createWorkspace(values), `${values.name} created`)) setCreating(false);
                }}>
                    <Form.Item name="name" label="Name" rules={[{ required: true, min: 2, max: 50, whitespace: true, message: "Use 2 to 50 characters" }]}><Input placeholder="Client or brand name" /></Form.Item>
                    <Form.Item name="description" label="Description (optional)" rules={[{ max: 255 }]}><Input.TextArea rows={3} /></Form.Item>
                </Form>
            </Modal>
        </div>
    );
}
