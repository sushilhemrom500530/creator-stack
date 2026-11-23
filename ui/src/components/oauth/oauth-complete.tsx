"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle, Info, Loader2 } from "lucide-react";
import { connectedMessage, publishOAuthResult, OAUTH_RESULT_MESSAGE_TYPE, type OAuthResultStatus } from "@/lib/oauth-popup";

const PLATFORM_LABELS: Record<string, string> = {
    facebook: "Facebook",
    instagram: "Instagram",
    threads: "Threads",
    linkedin: "LinkedIn",
    x: "X",
    youtube: "YouTube",
    tiktok: "TikTok",
    whatsapp: "WhatsApp",
};

function OAuthCompleteInner() {
    const params = useSearchParams();
    const [stillOpen, setStillOpen] = useState(false);

    const rawStatus = params.get("status");
    const status: OAuthResultStatus =
        rawStatus === "success" || rawStatus === "cancelled" ? rawStatus : "error";
    const platform = params.get("platform") || "";
    const message = params.get("message") || undefined;
    const accountName = params.get("accountName") || undefined;
    const label = PLATFORM_LABELS[platform] || "Account";

    useEffect(() => {
        publishOAuthResult({
            type: OAUTH_RESULT_MESSAGE_TYPE,
            status,
            platform,
            message,
            accountId: params.get("accountId") || undefined,
            accountName,
            connectionType: params.get("connectionType") || undefined,
            pagesConnected: Number(params.get("pagesConnected") || 0),
        });

        // The opener tab already has the result, so the popup just closes. If the browser refuses
        // (window not script-closable), show the outcome with a manual close instead.
        window.close();
        const fallback = window.setTimeout(() => setStillOpen(true), 500);
        return () => window.clearTimeout(fallback);
    }, [status, platform, message, accountName, params]);

    // Used only if the original tab is gone: lets the user finish in this window.
    const fullPageUrl = `/user/connected-accounts?${new URLSearchParams(
        Object.fromEntries([...params.entries()].filter(([k]) => ["status", "platform", "message", "accountName", "connectionType", "pagesConnected"].includes(k)))
    ).toString()}`;

    const content = {
        success: {
            icon: <CheckCircle2 className="w-10 h-10 text-emerald-500" />,
            title: `${label} connected`,
            body: connectedMessage(
                label,
                accountName,
                params.get("connectionType") || undefined,
                Number(params.get("pagesConnected") || 0),
            ),
        },
        cancelled: {
            icon: <Info className="w-10 h-10 text-zinc-400" />,
            title: "Connection cancelled",
            body: "No changes were made.",
        },
        error: {
            icon: <XCircle className="w-10 h-10 text-red-500" />,
            title: `Couldn't connect ${label}`,
            body: message || "Something went wrong. Please try again.",
        },
    }[status];

    return (
        <main className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 p-6">
            <div className="w-full max-w-sm text-center bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-8 shadow-sm">
                {!stillOpen ? (
                    <>
                        <Loader2 className="w-8 h-8 mx-auto text-purple-600 animate-spin" />
                        <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">Finishing up…</p>
                    </>
                ) : (
                    <>
                        <div className="flex justify-center">{content.icon}</div>
                        <h1 className="mt-4 text-base font-semibold text-zinc-900 dark:text-zinc-100">{content.title}</h1>
                        <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400 break-words">{content.body}</p>
                        <button
                            type="button"
                            onClick={() => window.close()}
                            className="btn mt-6 w-full py-2.5 px-4 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-xl transition-colors"
                        >
                            Close this window
                        </button>
                        <a
                            href={fullPageUrl}
                            className="mt-3 inline-block text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 underline underline-offset-2"
                        >
                            Open Connected Accounts here instead
                        </a>
                    </>
                )}
            </div>
        </main>
    );
}

export default function OAuthComplete() {
    return (
        <Suspense fallback={null}>
            <OAuthCompleteInner />
        </Suspense>
    );
}
