"use client";

import { useCallback, useEffect, useState } from "react";
import { App, Button, Form, Input, Skeleton, Tag } from "antd";
import { Monitor } from "lucide-react";
import dayjs from "dayjs";
import { authApi, usersApi, type DeviceSession } from "@/lib/api";
import { useCurrentUser } from "@/providers/auth/current-user";
import { PageHeading, Panel } from "@/components/reuseable/panel";

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");

export default function AccountSettings() {
    const { user, reload } = useCurrentUser();
    const { message } = App.useApp();
    const [passwordForm] = Form.useForm();
    const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
    const [sessionError, setSessionError] = useState("");
    const [busy, setBusy] = useState("");

    const loadSessions = useCallback(() => authApi.getSessions()
        .then((result) => { setSessions(result.sessions); setSessionError(""); }, (error) => setSessionError(errorText(error))), []);
    useEffect(() => { void loadSessions(); }, [loadSessions]);

    const run = async (key: string, action: () => Promise<unknown>, success: string) => {
        setBusy(key);
        try { await action(); message.success(success); return true; } catch (error) { message.error(errorText(error)); return false; } finally { setBusy(""); }
    };

    return (
        <div className="space-y-6 max-w-3xl">
            <PageHeading title="Settings" description="Your profile, password and signed-in devices." />

            <Panel title="Profile">
                <Form layout="vertical" initialValues={{ name: user.name, bio: user.bio, avatar: user.avatar }}
                    onFinish={(values) => void run("profile", async () => { await usersApi.updateMe(values); await reload(); }, "Profile saved")}>
                    <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, max: 100, message: "Enter your name" }]}><Input autoComplete="name" /></Form.Item>
                    <Form.Item label="Email" extra="Contact support to change your email address."><Input value={user.email} disabled /></Form.Item>
                    <Form.Item name="avatar" label="Photo link" rules={[{ type: "url", message: "Enter a full https:// link" }, { pattern: /^https:/, message: "The link must start with https://" }]}><Input placeholder="https://" /></Form.Item>
                    <Form.Item name="bio" label="Bio" rules={[{ max: 500 }]}><Input.TextArea rows={3} showCount maxLength={500} /></Form.Item>
                    <Button type="primary" htmlType="submit" loading={busy === "profile"}>Save profile</Button>
                </Form>
            </Panel>

            <Panel title="Password" description="Changing it logs you out on every other device.">
                <Form form={passwordForm} layout="vertical" onFinish={async ({ oldPassword, newPassword }) => {
                    if (await run("password", () => authApi.changePassword({ oldPassword, newPassword }), "Password changed")) {
                        passwordForm.resetFields();
                        void loadSessions();
                    }
                }}>
                    <Form.Item name="oldPassword" label="Current password" rules={[{ required: true, message: "Enter your current password" }]}><Input.Password autoComplete="current-password" /></Form.Item>
                    <Form.Item name="newPassword" label="New password" rules={[{ required: true, min: 8, message: "Use at least 8 characters" }]}><Input.Password autoComplete="new-password" /></Form.Item>
                    <Form.Item name="confirm" label="Repeat new password" dependencies={["newPassword"]} rules={[{ required: true, message: "Repeat the new password" }, ({ getFieldValue }) => ({
                        validator: (_, value) => (!value || value === getFieldValue("newPassword") ? Promise.resolve() : Promise.reject(new Error("The passwords do not match"))),
                    })]}><Input.Password autoComplete="new-password" /></Form.Item>
                    <Button type="primary" htmlType="submit" loading={busy === "password"}>Change password</Button>
                </Form>
            </Panel>

            <Panel title="Signed-in devices" description="Log out anything you do not recognise."
                actions={(sessions?.length || 0) > 1 && <Button danger loading={busy === "all"} onClick={async () => { if (await run("all", authApi.revokeOtherSessions, "Other devices logged out")) void loadSessions(); }}>Log out other devices</Button>}>
                {sessionError ? <div><p className="mb-3 text-slate-600 dark:text-zinc-300">{sessionError}</p><Button onClick={() => void loadSessions()}>Try again</Button></div> : !sessions ? <Skeleton active /> : (
                    <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                        {sessions.map((s) => (
                            <li key={s.sessionId} className="flex flex-wrap items-center gap-3 py-3">
                                <Monitor size={20} className="text-slate-400" aria-hidden />
                                <div className="flex-1 min-w-40">
                                    <p className="font-medium text-slate-900 dark:text-zinc-100">{[s.browser, s.os].filter(Boolean).join(" on ") || "Unknown device"}</p>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400">{[s.ip, s.lastActiveAt && `Last active ${dayjs(s.lastActiveAt).format("D MMM YYYY, HH:mm")}`].filter(Boolean).join(" · ")}</p>
                                </div>
                                {s.current ? <Tag color="green">This device</Tag> : (
                                    <Button type="text" danger loading={busy === s.sessionId} onClick={async () => { if (await run(s.sessionId, () => authApi.revokeSession(s.sessionId), "Device logged out")) void loadSessions(); }}>Log out</Button>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </div>
    );
}
