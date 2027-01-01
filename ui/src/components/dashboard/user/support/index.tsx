"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { App, Button, Form, Input, Modal, Select } from "antd";
import { ArrowLeft, Plus } from "lucide-react";
import { settingsApi, supportApi, type TicketCategory } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { dateTime } from "@/lib/format";
import { Conversation } from "@/components/common/tickets/conversation";
import { PageHeading, Panel } from "@/components/reuseable/panel";
import { LoadState } from "@/components/dashboard/admin/shared/load-state";

const CATEGORIES: Array<{ value: TicketCategory; label: string }> = [
    { value: "question", label: "Question" }, { value: "bug", label: "Something is not working" },
    { value: "billing", label: "Billing" }, { value: "abuse", label: "Report spam or abuse" },
];
const STATUS = { open: "Waiting for support", pending: "Waiting for you", closed: "Closed" };

export default function HelpAndSupport() {
    const router = useRouter();
    const ticketId = useSearchParams().get("ticket");
    const open = (id?: string) => router.push(`/user/support${id ? `?ticket=${id}` : ""}`);
    return ticketId ? <TicketPage key={ticketId} id={ticketId} onBack={() => open()} /> : <TicketList onOpen={open} />;
}

function TicketList({ onOpen }: { onOpen: (id: string) => void }) {
    const tickets = useQuery("my-tickets", supportApi.list);
    const settings = useQuery("settings", settingsApi.get);
    const [creating, setCreating] = useState(false);
    return (
        <div className="max-w-4xl space-y-6">
            <PageHeading title="Help & support" description={settings.data?.supportEmail ? `You can also write to ${settings.data.supportEmail}.` : "Ask a question or report a problem."} actions={<Button type="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>New request</Button>} />
            <LoadState query={tickets}>{(list) => (
                <Panel title="Your requests">
                    {!list.length ? <p className="text-sm text-slate-500 dark:text-zinc-400">You have not asked for help yet.</p> : (
                        <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                            {list.map((t) => (
                                <li key={t._id}>
                                    <button type="button" onClick={() => onOpen(t._id)} className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 py-4 text-left hover:text-primary">
                                        <span><span className="block font-medium">{t.subject}</span><span className="text-xs text-slate-500 dark:text-zinc-400">{t.number} · {dateTime(t.lastMessageAt)}</span></span>
                                        <span className={`text-sm ${t.status === "pending" ? "font-semibold text-[#7C3AED] dark:text-[#A78BFA]" : "text-slate-500 dark:text-zinc-400"}`}>{STATUS[t.status]}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            )}</LoadState>
            {creating && <NewTicket onClose={() => setCreating(false)} onCreated={onOpen} />}
        </div>
    );
}

function NewTicket({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
    const [form] = Form.useForm();
    const { message } = App.useApp();
    const category = Form.useWatch("category", form);
    const [saving, setSaving] = useState(false);
    return (
        <Modal open title="New request" okText="Send" confirmLoading={saving} onOk={() => form.submit()} onCancel={onClose}>
            <Form form={form} layout="vertical" className="pt-3" initialValues={{ category: "question" }} onFinish={async (values) => {
                setSaving(true);
                try { onCreated((await supportApi.create(values))._id); message.success("Sent. We will reply here and by email."); } catch (error) { message.error(errorText(error)); setSaving(false); }
            }}>
                <Form.Item name="category" label="What is it about?"><Select options={CATEGORIES} /></Form.Item>
                {category === "abuse" && <Form.Item name="reportedSubject" label="Who or what are you reporting?" extra="A link, name or email address."><Input maxLength={500} /></Form.Item>}
                <Form.Item name="subject" label="Subject" rules={[{ required: true, whitespace: true, message: "Enter a subject" }]}><Input maxLength={150} /></Form.Item>
                <Form.Item name="message" label="Message" extra="Never include passwords." rules={[{ required: true, whitespace: true, message: "Write a message" }]}><Input.TextArea rows={5} maxLength={5000} /></Form.Item>
            </Form>
        </Modal>
    );
}

function TicketPage({ id, onBack }: { id: string; onBack: () => void }) {
    const { message } = App.useApp();
    const query = useQuery(`my-ticket-${id}`, () => supportApi.get(id));
    const [text, setText] = useState("");
    const [sending, setSending] = useState(false);
    return (
        <div className="max-w-3xl space-y-6">
            <Button type="text" icon={<ArrowLeft size={16} />} onClick={onBack}>All requests</Button>
            <LoadState query={query}>{(t) => (
                <Panel title={t.subject} description={`${t.number} · ${STATUS[t.status]}`}>
                    <Conversation messages={t.messages || []} viewer="customer" />
                    <form className="mt-6 space-y-3" onSubmit={async (e) => {
                        e.preventDefault();
                        if (!text.trim()) return;
                        setSending(true);
                        try { await supportApi.reply(id, text.trim()); setText(""); query.reload(); } catch (error) { message.error(errorText(error)); } finally { setSending(false); }
                    }}>
                        <Input.TextArea rows={4} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Reply" placeholder={t.status === "closed" ? "Reply to open this request again" : "Write a reply"} />
                        <div className="text-right"><Button type="primary" htmlType="submit" loading={sending} disabled={!text.trim()}>Send reply</Button></div>
                    </form>
                </Panel>
            )}</LoadState>
        </div>
    );
}
