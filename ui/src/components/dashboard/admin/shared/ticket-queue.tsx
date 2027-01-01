"use client";

import { useState } from "react";
import { App, Button, Checkbox, Drawer, Input, Select } from "antd";
import { adminApi, type Person as PersonData, type Ticket, type TicketPriority } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { useCurrentUser } from "@/providers/auth/current-user";
import { dateTime, number, words } from "@/lib/format";
import { Conversation } from "@/components/common/tickets/conversation";
import { PageHeading } from "@/components/reuseable/panel";
import { AdminList } from "./admin-list";
import { LoadState } from "./load-state";
import { Person } from "./person";
import { Stats } from "./stats";
import { StatusTag } from "./status-tag";

type AdminTicket = Ticket<PersonData | null>;
const PRIORITIES: TicketPriority[] = ["low", "normal", "high", "urgent"];
const choices = (values: string[]) => values.map((value) => ({ value, label: words(value) }));
export const TICKET_STATUS: Record<string, string> = { open: "Waiting for us", pending: "Waiting for customer", closed: "Closed" };

export function TicketQueue({ type, title, description }: { type: "support" | "abuse"; title: string; description: string }) {
    const [version, setVersion] = useState(0);
    const [openId, setOpenId] = useState<string | null>(null);
    return (
        <div className="space-y-6">
            <PageHeading title={title} description={description} />
            <AdminList<AdminTicket>
                label={title} endpoint="/admin/tickets" params={{ type }} version={version} searchPlaceholder="Search number or subject" emptyText={type === "abuse" ? "No reports. Nice." : "No tickets yet."}
                filters={[{ name: "status", label: "All statuses", options: Object.entries(TICKET_STATUS).map(([value, label]) => ({ value, label })), width: 200 }, { name: "priority", label: "All priorities", options: choices(PRIORITIES) }]}
                header={({ counts = {} }) => <Stats items={Object.entries(TICKET_STATUS).map(([key, label]) => ({ label, value: number(counts[key] || 0) }))} />}
                columns={[
                    { title: "Subject", render: (_, t) => <button type="button" className="max-w-sm cursor-pointer whitespace-normal text-left font-medium hover:underline" onClick={() => setOpenId(t._id)}>{t.subject}<span className="block text-xs font-normal text-slate-500 dark:text-zinc-400">{t.number} · {words(t.category)}</span></button> },
                    { title: "From", render: (_, t) => <Person person={t.userId} /> },
                    ...(type === "abuse" ? [{ title: "About", render: (_: unknown, t: AdminTicket) => <span className="line-clamp-2 max-w-xs whitespace-normal break-all">{t.reportedSubject || "—"}</span> }] : []),
                    { title: "Priority", render: (_, t) => <StatusTag status={t.priority} /> },
                    { title: "Status", render: (_, t) => TICKET_STATUS[t.status] },
                    { title: "Assigned to", render: (_, t) => t.assignedTo?.name || "Nobody" },
                    { title: "Last message", render: (_, t) => dateTime(t.lastMessageAt) },
                ]}
            />
            <Drawer title="Ticket" open={!!openId} onClose={() => setOpenId(null)} size={600} destroyOnHidden>{openId && <TicketDetails id={openId} onChanged={() => setVersion((v) => v + 1)} />}</Drawer>
        </div>
    );
}

function TicketDetails({ id, onChanged }: { id: string; onChanged: () => void }) {
    const { user } = useCurrentUser();
    const { message } = App.useApp();
    const query = useQuery(`ticket-${id}`, () => adminApi.ticket(id));
    const [text, setText] = useState("");
    const [internal, setInternal] = useState(false);
    const [busy, setBusy] = useState(false);
    const run = async (action: () => Promise<unknown>, success: string) => {
        setBusy(true);
        try { await action(); message.success(success); query.reload(); onChanged(); return true; } catch (error) { message.error(errorText(error)); return false; } finally { setBusy(false); }
    };
    return (
        <LoadState query={query}>{(t) => (
            <div className="space-y-6">
                <div>
                    <h2 className="text-lg font-bold">{t.subject}</h2>
                    <p className="text-sm text-slate-500 dark:text-zinc-400">{t.number} · {words(t.category)}</p>
                    <div className="mt-3"><Person person={t.userId} /></div>
                    {t.reportedSubject && <p className="mt-3 break-all text-sm"><strong>Reported:</strong> {t.reportedSubject}</p>}
                </div>
                <div className="flex flex-wrap gap-3">
                    <Select aria-label="Status" value={t.status} disabled={busy} style={{ width: 200 }} options={Object.entries(TICKET_STATUS).map(([value, label]) => ({ value, label }))} onChange={(status) => void run(() => adminApi.updateTicket(id, { status }), "Status updated")} />
                    <Select aria-label="Priority" value={t.priority} disabled={busy} style={{ width: 130 }} options={choices(PRIORITIES)} onChange={(priority) => void run(() => adminApi.updateTicket(id, { priority }), "Priority updated")} />
                    {t.assignedTo?._id === user.id
                        ? <Button disabled={busy} onClick={() => void run(() => adminApi.updateTicket(id, { assignToMe: false }), "Unassigned")}>Unassign me</Button>
                        : <Button disabled={busy} onClick={() => void run(() => adminApi.updateTicket(id, { assignToMe: true }), "Assigned to you")}>Assign to me</Button>}
                </div>
                <Conversation messages={t.messages || []} viewer="staff" />
                <form className="space-y-3" onSubmit={async (e) => {
                    e.preventDefault();
                    if (text.trim() && await run(() => adminApi.replyToTicket(id, text.trim(), internal), internal ? "Note added" : "Reply sent")) setText("");
                }}>
                    <Input.TextArea rows={4} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} aria-label={internal ? "Internal note" : "Reply"} placeholder={internal ? "Only staff can read this" : "Write a reply to the customer"} />
                    <div className="flex items-center justify-between gap-3">
                        <Checkbox checked={internal} onChange={(e) => setInternal(e.target.checked)}>Internal note</Checkbox>
                        <Button type="primary" htmlType="submit" loading={busy} disabled={!text.trim()}>{internal ? "Add note" : "Send reply"}</Button>
                    </div>
                </form>
            </div>
        )}</LoadState>
    );
}
