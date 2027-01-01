"use client";

import { useEffect, useId, useState } from "react";
import { Modal, Spin } from "antd";
import { inboxApi, InboxAccount, WhatsAppTemplate } from "@/lib/api";
import { Input, Select } from "@/components/reuseable/form-controls";

const keyOf = (t: WhatsAppTemplate) => `${t.name}|${t.language}`;
const fill = (text: string, names: string[], values: Record<string, string>, prefix: string) =>
    text.replace(/\{\{\s*(\w+)\s*\}\}/g, (blank, name) => (names.includes(name) && values[prefix + name]?.trim()) || blank);

/** Sends an approved WhatsApp template to a conversation, or to a phone number when there is none yet. */
export default function TemplateDialog({ accounts, conversation, onClose, onSent }: {
    accounts: InboxAccount[];
    conversation?: { _id: string; name: string } | null;
    onClose: () => void;
    onSent: (conversationId: string) => void;
}) {
    const id = useId();
    const [accountId, setAccountId] = useState(accounts[0]?._id || "");
    const [templates, setTemplates] = useState<WhatsAppTemplate[] | null>(null);
    const [selected, setSelected] = useState("");
    const [to, setTo] = useState("");
    const [values, setValues] = useState<Record<string, string>>({});
    const [sending, setSending] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        inboxApi.getTemplates(accountId)
            .then((list) => { if (active) { setTemplates(list); setSelected((list.find((t) => !t.unsupported) && keyOf(list.find((t) => !t.unsupported)!)) || ""); } })
            .catch((e: Error) => { if (active) { setTemplates([]); setError(e.message); } });
        return () => { active = false; };
    }, [accountId]);

    const template = templates?.find((t) => keyOf(t) === selected);
    const blanks = template ? [...template.headerVariables.map((n) => ({ key: `h${n}`, name: n, where: "Title" })), ...template.bodyVariables.map((n) => ({ key: `b${n}`, name: n, where: "Text" }))] : [];
    const ready = !!template && blanks.every((b) => values[b.key]?.trim()) && (!!conversation || to.replace(/\D/g, "").length >= 7);

    const send = async () => {
        if (!template || !ready || sending) return;
        setSending(true);
        setError("");
        try {
            const result = await inboxApi.sendTemplate(accountId, {
                ...(conversation ? { conversationId: conversation._id } : { to }),
                name: template.name, language: template.language,
                header: template.headerVariables.map((n) => values[`h${n}`].trim()), body: template.bodyVariables.map((n) => values[`b${n}`].trim()),
            });
            onSent(result.conversationId);
        } catch (e) {
            setError(e instanceof Error ? e.message : "The message could not be sent.");
            setSending(false);
        }
    };

    return (
        <Modal open centered title={conversation ? `Send a template to ${conversation.name}` : "New WhatsApp message"} onCancel={onClose} onOk={send} okText={sending ? "Sending…" : "Send"} okButtonProps={{ disabled: !ready || sending }}>
            <div className="space-y-4 py-2 text-sm text-slate-700 dark:text-zinc-200">
                <p>WhatsApp requires an approved template when you write first, or more than 24 hours after someone&apos;s last message. Meta may charge for it. Only write to people who agreed to hear from you.</p>
                {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
                {accounts.length > 1 && (
                    <label className="block space-y-1"><span className="font-medium">Send from</span>
                        <Select className="w-full" value={accountId} onChange={(e) => { setTemplates(null); setSelected(""); setValues({}); setError(""); setAccountId(e.target.value); }}>{accounts.map((a) => <option key={a._id} value={a._id}>{a.accountName}</option>)}</Select>
                    </label>
                )}
                {!conversation && (
                    <label className="block space-y-1"><span className="font-medium">Phone number</span>
                        <Input className="w-full" type="tel" value={to} onChange={(e) => setTo(e.target.value)} placeholder="+1 555 010 9999" aria-describedby={`${id}-phone`} />
                        <span id={`${id}-phone`} className="block text-xs text-slate-500 dark:text-zinc-400">Include the country code.</span>
                    </label>
                )}
                {!templates ? <div className="flex justify-center py-4"><Spin /></div> : templates.length === 0 ? (
                    !error && <p>This number has no approved templates yet. Create one in WhatsApp Manager; it appears here once Meta approves it.</p>
                ) : (
                    <label className="block space-y-1"><span className="font-medium">Template</span>
                        <Select className="w-full" value={selected} onChange={(e) => { setSelected(e.target.value); setValues({}); }}>
                            {!selected && <option value="">Choose a template</option>}
                            {templates.map((t) => <option key={keyOf(t)} value={keyOf(t)} disabled={!!t.unsupported}>{t.name.replace(/_/g, " ")} ({t.language}){t.unsupported ? " – not supported here" : ""}</option>)}
                        </Select>
                    </label>
                )}
                {blanks.map((b) => (
                    <label key={b.key} className="block space-y-1"><span className="font-medium">{/^\d+$/.test(b.name) ? `${b.where} blank ${b.name}` : b.name.replace(/_/g, " ")}</span>
                        <Input className="w-full" value={values[b.key] || ""} maxLength={b.key[0] === "h" ? 60 : 1000} onChange={(e) => setValues((v) => ({ ...v, [b.key]: e.target.value }))} />
                    </label>
                ))}
                {template && (
                    <div aria-label="Preview" role="group" className="space-y-1 rounded-2xl bg-emerald-50 p-3.5 dark:bg-emerald-500/10">
                        {template.header && <p className="font-semibold">{fill(template.header, template.headerVariables, values, "h")}</p>}
                        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{fill(template.body, template.bodyVariables, values, "b")}</p>
                        {template.footer && <p className="text-xs text-slate-500 dark:text-zinc-400">{template.footer}</p>}
                        {template.buttons.length > 0 && <p className="pt-1 text-xs font-medium text-emerald-800 dark:text-emerald-300">Buttons: {template.buttons.join(", ")}</p>}
                    </div>
                )}
            </div>
        </Modal>
    );
}
