"use client";

import { useState } from "react";
import { App, Button, Drawer, Dropdown, Form, Input, Modal, Select } from "antd";
import { MoreHorizontal, Plus } from "lucide-react";
import { adminApi, type AdminUser } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { useCurrentUser } from "@/providers/auth/current-user";
import { date, dateTime, number, words } from "@/lib/format";
import { PageHeading } from "@/components/reuseable/panel";
import { AdminList } from "../shared/admin-list";
import { LoadState } from "../shared/load-state";
import { Person } from "../shared/person";
import { Stats } from "../shared/stats";
import { StatusTag, statusLabel } from "../shared/status-tag";

const ROLES = ["user", "admin", "super_admin"];
const options = (values: string[]) => values.map((value) => ({ value, label: words(value) }));

export default function Users() {
    const { user: me } = useCurrentUser();
    const { message, modal } = App.useApp();
    const [version, setVersion] = useState(0);
    const [editing, setEditing] = useState<AdminUser | "new" | null>(null);
    const [opened, setOpened] = useState<AdminUser | null>(null);
    const counts = useQuery(`user-counts-${version}`, adminApi.userCounts);
    const isSuperAdmin = !!me.roles?.includes("super_admin");
    const refresh = () => setVersion((v) => v + 1);

    const confirm = (title: string, content: string, okText: string, action: () => Promise<unknown>, success: string) => modal.confirm({
        title, content, okText, okButtonProps: { danger: true },
        onOk: async () => { try { await action(); message.success(success); refresh(); } catch (error) { message.error(errorText(error)); } },
    });
    const activate = async (user: AdminUser) => {
        try { await adminApi.updateUser(user._id, { status: "active" }); message.success(`${user.name} can log in again`); refresh(); } catch (error) { message.error(errorText(error)); }
    };

    return (
        <div className="space-y-6">
            <PageHeading title="Users" description="Everyone with a CreatorStack account." actions={<Button type="primary" icon={<Plus size={16} />} onClick={() => setEditing("new")}>Add user</Button>} />
            <LoadState query={counts}>{(c) => <Stats items={[
                { label: "All users", value: number(c.total) }, { label: "Active", value: number(c.active) },
                { label: "Suspended", value: number(c.suspended) }, { label: "Inactive", value: number(c.inactive) },
            ]} />}</LoadState>
            <AdminList<AdminUser>
                label="Users" endpoint="/users/get-all" version={version} searchPlaceholder="Search name or email"
                filters={[{ name: "role", label: "All roles", options: options(ROLES) }, { name: "status", label: "All statuses", options: options(["active", "inactive", "suspended", "pending"]) }]}
                columns={[
                    { title: "User", render: (_, u) => <button type="button" className="cursor-pointer text-left hover:underline" onClick={() => setOpened(u)}><Person person={u} /></button> },
                    { title: "Role", render: (_, u) => u.roles.map(words).join(", ") },
                    { title: "Status", render: (_, u) => <StatusTag status={u.status} /> },
                    { title: "Joined", render: (_, u) => date(u.createdAt) },
                    { title: "Last login", render: (_, u) => dateTime(u.lastLoginAt) },
                    {
                        title: <span className="sr-only">Actions</span>, align: "right", render: (_, u) => {
                            const protectedUser = u._id === me.id || (u.roles.includes("super_admin") && !isSuperAdmin);
                            return (
                                <Dropdown trigger={["click"]} menu={{ items: [
                                    { key: "view", label: "View details", onClick: () => setOpened(u) },
                                    { key: "edit", label: "Edit", disabled: protectedUser, onClick: () => setEditing(u) },
                                    { key: "sessions", label: "Log out everywhere", disabled: protectedUser, onClick: () => confirm(`Log out ${u.name}?`, "They must log in again on every device.", "Log out", () => adminApi.endSessions(u._id), "Logged out everywhere") },
                                    u.status === "active"
                                        ? { key: "suspend", label: "Suspend", danger: true, disabled: protectedUser, onClick: () => confirm(`Suspend ${u.name}?`, "They are logged out and cannot log in until you activate them again.", "Suspend", () => adminApi.updateUser(u._id, { status: "suspended" }), "User suspended") }
                                        : { key: "activate", label: "Activate", disabled: protectedUser, onClick: () => void activate(u) },
                                    { key: "delete", label: "Delete", danger: true, disabled: protectedUser, onClick: () => confirm(`Delete ${u.name}?`, "They lose access immediately.", "Delete", () => adminApi.deleteUser(u._id), "User deleted") },
                                ] }}>
                                    <Button type="text" icon={<MoreHorizontal size={18} />} aria-label={`Actions for ${u.name}`} />
                                </Dropdown>
                            );
                        },
                    },
                ]}
            />
            {editing && <UserForm user={editing === "new" ? null : editing} canManageAdmins={isSuperAdmin} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
            <Drawer title="User details" open={!!opened} onClose={() => setOpened(null)} size={440} destroyOnHidden>{opened && <UserDetails user={opened} />}</Drawer>
        </div>
    );
}

function UserForm({ user, canManageAdmins, onClose, onSaved }: { user: AdminUser | null; canManageAdmins: boolean; onClose: () => void; onSaved: () => void }) {
    const [form] = Form.useForm();
    const { message } = App.useApp();
    const [saving, setSaving] = useState(false);
    const save = async ({ role, ...values }: { name: string; email: string; password: string; role: string }) => {
        setSaving(true);
        try {
            // Roles are only sent when changed, because changing them needs a higher permission.
            const roleChanged = role !== (user?.roles[0] || "user");
            if (user) await adminApi.updateUser(user._id, { name: values.name, email: values.email, ...(roleChanged ? { roles: [role] } : {}) });
            else await adminApi.createUser({ ...values, roles: [role] });
            message.success(user ? "Changes saved" : "User added");
            onSaved();
        } catch (error) { message.error(errorText(error)); setSaving(false); }
    };
    return (
        <Modal open title={user ? `Edit ${user.name}` : "Add user"} okText={user ? "Save" : "Add user"} confirmLoading={saving} onOk={() => form.submit()} onCancel={onClose}>
            <Form form={form} layout="vertical" className="pt-3" initialValues={{ name: user?.name, email: user?.email, role: user?.roles[0] || "user" }} onFinish={save}>
                <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: "Enter a name" }]}><Input /></Form.Item>
                <Form.Item name="email" label="Email" rules={[{ required: true, type: "email", message: "Enter a valid email" }]}><Input /></Form.Item>
                {!user && <Form.Item name="password" label="Temporary password" extra="Share it safely and ask them to change it in Settings." rules={[{ required: true, min: 8, message: "Use at least 8 characters" }]}><Input.Password autoComplete="new-password" /></Form.Item>}
                <Form.Item name="role" label="Role" extra={canManageAdmins ? undefined : "Only a super admin can add or change administrators."}><Select disabled={!canManageAdmins} options={options(ROLES)} /></Form.Item>
            </Form>
        </Modal>
    );
}

function UserDetails({ user }: { user: AdminUser }) {
    const { message } = App.useApp();
    const details = useQuery(`user-${user._id}`, () => adminApi.userDetails(user._id));
    const plans = useQuery("plans", adminApi.plans);
    const [saving, setSaving] = useState(false);
    const grant = async (planId: string | null) => {
        setSaving(true);
        try { await adminApi.grantPlan(user._id, planId); message.success(planId ? "Plan granted" : "Granted plan removed"); details.reload(); } catch (error) { message.error(errorText(error)); } finally { setSaving(false); }
    };
    return (
        <div className="space-y-6">
            <Person person={user} />
            <LoadState query={details}>{(d) => {
                const sub = d.subscription;
                const entitled = !!sub && ["active", "trialing", "past_due"].includes(sub.status);
                const pays = entitled && sub.source === "stripe";
                return (
                    <dl className="space-y-5 text-sm">
                        <div><dt className="text-slate-500 dark:text-zinc-400">Plan</dt>
                            <dd className="mt-1 space-y-2">
                                <p className="font-medium">{entitled ? `${sub.planId?.name || "Removed plan"} (${pays ? statusLabel(sub.status) : "granted by an admin"})` : "Free plan"}</p>
                                {pays ? <p className="text-slate-500 dark:text-zinc-400">This customer pays through Stripe. Change the subscription there.</p> : (
                                    <Select className="w-full" allowClear loading={saving} disabled={saving} aria-label="Give a plan for free" placeholder="Give a plan for free" value={entitled ? sub.planId?._id : undefined}
                                        onChange={(value) => void grant(value || null)} options={plans.data?.filter((p) => !p.isDefault).map((p) => ({ value: p._id, label: p.name }))} />
                                )}
                            </dd></div>
                        <div><dt className="text-slate-500 dark:text-zinc-400">Workspaces</dt><dd className="mt-1">{d.workspaces.length ? <ul>{d.workspaces.map((w) => <li key={w._id}>{w.name}{w.isOwner && " (owner)"}</li>)}</ul> : "None"}</dd></div>
                        <div><dt className="text-slate-500 dark:text-zinc-400">Posts</dt><dd className="mt-1">{number(d.posts)}</dd></div>
                        <div><dt className="text-slate-500 dark:text-zinc-400">Open tickets</dt><dd className="mt-1">{number(d.openTickets)}</dd></div>
                    </dl>
                );
            }}</LoadState>
        </div>
    );
}
