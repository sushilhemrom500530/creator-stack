"use client";

import { useState, type FormEvent } from "react";
import { newsletterApi } from "@/lib/api";

interface NewsletterFormProps {
    className: string;
    inputClassName: string;
    buttonClassName: string;
    placeholder: string;
}

export default function NewsletterForm({ className, inputClassName, buttonClassName, placeholder }: NewsletterFormProps) {
    const [email, setEmail] = useState("");
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

    const subscribe = async (event: FormEvent) => {
        event.preventDefault();
        setSending(true);
        setResult(null);
        try {
            const { message } = await newsletterApi.subscribe(email.trim());
            setResult({ ok: true, text: message });
            setEmail("");
        } catch (error) {
            // A TypeError is the browser's own wording for a lost connection.
            setResult({ ok: false, text: error instanceof Error && !(error instanceof TypeError) ? error.message : "We could not reach the server. Please try again." });
        } finally {
            setSending(false);
        }
    };

    return (
        <div className="mb-6">
            <form className={className} onSubmit={subscribe}>
                <input type="email" aria-label="Email address" autoComplete="email" maxLength={254} required placeholder={placeholder} className={inputClassName} value={email} onChange={(e) => setEmail(e.target.value)} />
                <button type="submit" disabled={sending} className={`btn ${buttonClassName}`}>{sending ? "Subscribing…" : "Subscribe"}</button>
            </form>
            {result && <p role={result.ok ? "status" : "alert"} className={`mt-3 text-sm ${result.ok ? "text-emerald-500" : "text-red-500"}`}>{result.text}</p>}
        </div>
    );
}
