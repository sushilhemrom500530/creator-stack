"use client";

import { useState } from "react";
import { Input } from "@/components/reuseable/form-controls";
import { socialAccountsApi } from "@/lib/api";

const FIELDS = [
    { name: "phoneNumberId", label: "Phone number ID", help: "In the Meta app, open WhatsApp > API Setup. This is an ID, not the phone number.", type: "text", inputMode: "numeric" },
    { name: "businessAccountId", label: "WhatsApp Business Account ID", help: "Shown next to the phone number ID.", type: "text", inputMode: "numeric" },
    { name: "accessToken", label: "Access token", help: "Create a permanent token for a system user in Meta Business Settings, with whatsapp_business_messaging and whatsapp_business_management. The token on the API Setup page stops working after a day.", type: "password", inputMode: "text" },
] as const;

/** WhatsApp numbers are connected with a token instead of a login window. */
export default function WhatsAppConnect({ getWorkspaceId, onCancel, onConnected }: {
    getWorkspaceId: () => Promise<string>;
    onCancel: () => void;
    onConnected: (name: string, warning?: string | null) => void;
}) {
    const [values, setValues] = useState({ phoneNumberId: "", businessAccountId: "", accessToken: "" });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        setError("");
        try {
            const account = await socialAccountsApi.connectWhatsApp({ workspaceId: await getWorkspaceId(), ...values });
            onConnected(account.accountName, account.metadata?.webhookError);
        } catch (e) {
            setError(e instanceof Error ? e.message : "The number could not be connected.");
            setSaving(false);
        }
    };

    return (
        <form onSubmit={submit} autoComplete="off" className="space-y-4 py-3 text-sm text-slate-700 dark:text-zinc-200">
            <p>Connect a number from the WhatsApp Business Platform. Messages people send to it will arrive in your Inbox.</p>
            {FIELDS.map((f) => (
                <div key={f.name} className="space-y-1">
                    <label htmlFor={`wa-${f.name}`} className="block font-medium">{f.label}</label>
                    <Input id={`wa-${f.name}`} className="w-full" required type={f.type} inputMode={f.inputMode} autoComplete={f.type === "password" ? "new-password" : "off"} value={values[f.name]} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} aria-describedby={`wa-${f.name}-help`} />
                    <p id={`wa-${f.name}-help`} className="text-xs text-slate-500 dark:text-zinc-400">{f.help}</p>
                </div>
            ))}
            {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={onCancel} className="btn rounded-xl px-4 py-2 font-medium text-slate-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800">Cancel</button>
                <button type="submit" disabled={saving} className="btn rounded-xl bg-primary px-5 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Checking with WhatsApp…" : "Connect number"}</button>
            </div>
        </form>
    );
}
