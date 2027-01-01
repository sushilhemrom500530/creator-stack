"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { App, Modal, Spin } from "antd";
import { FaFacebook, FaGoogle } from "react-icons/fa6";
import { API_BASE_URL, authApi } from "@/lib/api";
import { homePathFor, safeRedirect, saveSession } from "@/lib/session";

const KEY = "cs_social_login";
const PROVIDERS = { google: { label: "Google", Icon: FaGoogle, color: "text-red-600" }, facebook: { label: "Facebook", Icon: FaFacebook, color: "text-blue-600" } } as const;
const PROBLEMS: Record<string, string> = {
    cancelled: "Sign-in was cancelled.",
    expired: "That sign-in took too long or was opened in another browser. Please try again.",
    no_email: "No email address was shared, and we need one for your account. Allow it, or register with your email.",
    use_password: "An account with this email already exists. Sign in with your email and password.",
    blocked: "This account is not active. Please contact support.",
    closed: "New sign-ups are closed right now.",
    failed: "Sign-in did not work. Please try again, or use your email.",
};

/** Buttons for the providers the server is set up for, and the return from them. Shows nothing when there are none. */
export default function SocialLogin({ divider }: { divider: string }) {
    const { message } = App.useApp();
    const router = useRouter();
    const [available, setAvailable] = useState<string[]>([]);
    const [finishing, setFinishing] = useState(false);
    const handled = useRef(false);

    useEffect(() => {
        authApi.socialProviders().then(setAvailable, () => setAvailable([]));
    }, []);

    useEffect(() => {
        if (handled.current) return;
        handled.current = true;
        const code = new URLSearchParams(window.location.hash.slice(1)).get("code");
        const query = new URLSearchParams(window.location.search);
        const problem = query.get("problem");
        if (!code && !problem) return;
        // Codes and problems belong to one visit, not to a bookmark or a reload.
        window.history.replaceState(null, "", window.location.pathname);
        let saved: { nonce?: string; redirect?: string } = {};
        try { saved = JSON.parse(sessionStorage.getItem(KEY) || "{}"); } catch { /* Handled as expired below. */ }
        sessionStorage.removeItem(KEY);
        if (!code || !saved.nonce) { message.error(PROBLEMS[code ? "expired" : problem!] || PROBLEMS.failed, 8); return; }
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is only readable after mounting
        setFinishing(true);
        authApi.completeSocialLogin({ code, nonce: saved.nonce }).then(({ accessToken, user }) => {
            saveSession(accessToken, user);
            router.push(safeRedirect(saved.redirect, homePathFor(user)));
        }, (error: Error) => { setFinishing(false); message.error(error.message, 8); });
    }, [message, router]);

    const start = (provider: string) => {
        const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
        sessionStorage.setItem(KEY, JSON.stringify({ nonce, redirect: new URLSearchParams(window.location.search).get("redirect") }));
        window.location.assign(`${API_BASE_URL}/auth/${provider}/start?nonce=${nonce}`);
    };

    const shown = Object.entries(PROVIDERS).filter(([key]) => available.includes(key));
    return <>
        <Modal open={finishing} footer={null} closable={false} centered width={320}><div role="status" className="space-y-3 py-6 text-center"><Spin /><p>Signing you in…</p></div></Modal>
        {shown.length > 0 && <>
            <div className={`grid gap-3 ${shown.length > 1 ? "grid-cols-2" : ""}`}>
                {shown.map(([key, { label, Icon, color }]) => (
                    <button key={key} type="button" onClick={() => start(key)} className="btn flex items-center justify-center gap-2.5 px-4 py-2.5 border border-slate-200 hover:border-slate-300 rounded-xl text-sm font-semibold text-slate-700 bg-white hover:bg-slate-50 transition shadow-sm cursor-pointer">
                        <Icon aria-hidden className={`w-4 h-4 ${color}`} /><span><span className="sr-only">Continue with </span>{label}</span>
                    </button>
                ))}
            </div>
            <div className="relative flex items-center justify-center">
                <div className="w-full border-t border-slate-200" />
                <span className="bg-white px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider absolute">{divider}</span>
            </div>
        </>}
    </>;
}
