"use client";

import { useState } from "react";
import { Alert, App, Button, Form, Input, Switch } from "antd";
import { settingsApi, type PlatformSettings } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { PageHeading, Panel } from "@/components/reuseable/panel";
import { LoadState } from "../shared/load-state";

const SWITCHES: Array<{ key: "registrationsEnabled" | "aiEnabled" | "maintenanceMode"; label: string; help: string }> = [
    { key: "registrationsEnabled", label: "New sign-ups", help: "When off, nobody can create an account. You can still add people in Users." },
    { key: "aiEnabled", label: "AI assistant", help: "When off, no AI requests are sent for any customer." },
    { key: "maintenanceMode", label: "Maintenance mode", help: "When on, only administrators can use CreatorStack. Scheduled posts are still published." },
];

export default function Settings() {
    const { message, modal } = App.useApp();
    const query = useQuery("settings", settingsApi.get);
    const [saving, setSaving] = useState(false);
    const save = async (values: Partial<PlatformSettings>) => {
        setSaving(true);
        try { await settingsApi.update(values); message.success("Settings saved"); query.reload(); } catch (error) { message.error(errorText(error)); } finally { setSaving(false); }
    };
    const toggle = (key: (typeof SWITCHES)[number]["key"], value: boolean) => {
        if (key === "maintenanceMode" && value) {
            modal.confirm({ title: "Turn on maintenance mode?", content: "Customers cannot use CreatorStack until you turn it off.", okText: "Turn on", okButtonProps: { danger: true }, onOk: () => save({ maintenanceMode: true }) });
        } else void save({ [key]: value });
    };
    return (
        <div className="max-w-3xl space-y-6">
            <PageHeading title="Settings" description="Settings for the whole platform. Changes reach everyone within a few seconds." />
            <LoadState query={query}>{(settings) => (
                <div className="space-y-6">
                    {settings.maintenanceMode && <Alert type="warning" showIcon title="Maintenance mode is on. Customers cannot use CreatorStack." />}
                    <Panel title="General">
                        <Form layout="vertical" initialValues={settings} onFinish={save}>
                            <Form.Item name="siteName" label="Site name" rules={[{ required: true, whitespace: true, message: "Enter a name" }]}><Input maxLength={60} /></Form.Item>
                            <Form.Item name="supportEmail" label="Support email" extra="Shown to people who need help." rules={[{ type: "email", message: "Enter a valid email" }]}><Input /></Form.Item>
                            <Form.Item name="announcement" label="Announcement" extra="Shown at the top of every page after login. Leave it empty to hide it."><Input.TextArea rows={2} maxLength={300} showCount /></Form.Item>
                            <Button type="primary" htmlType="submit" loading={saving}>Save settings</Button>
                        </Form>
                    </Panel>
                    <Panel title="Access">
                        <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                            {SWITCHES.map(({ key, label, help }) => (
                                <li key={key} className="flex items-center justify-between gap-6 py-4 first:pt-0 last:pb-0">
                                    <div><p id={`setting-${key}`} className="font-medium">{label}</p><p className="text-sm text-slate-500 dark:text-zinc-400">{help}</p></div>
                                    <Switch aria-labelledby={`setting-${key}`} checked={settings[key]} disabled={saving} onChange={(value) => toggle(key, value)} />
                                </li>
                            ))}
                        </ul>
                    </Panel>
                </div>
            )}</LoadState>
        </div>
    );
}
