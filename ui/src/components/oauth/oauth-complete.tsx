"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, XCircle, Info, Loader2 } from "lucide-react";
import { socialAccountsApi } from "@/lib/api";
import { getAuthToken } from "@/lib/session";
import { connectedMessage, platformName, publishOAuthResult, rememberOAuthResult, OAUTH_RESULT_MESSAGE_TYPE, type OAuthResult } from "@/lib/oauth-popup";

/**
 * The platform's answer arrives after the #, where no server or log sees it. The signed-in person
 * then finishes the connection; the API refuses if somebody else started it.
 */
async function finishConnection(params: URLSearchParams): Promise<OAuthResult> {
    const platform = params.get("platform") || "";
    const result = { type: OAUTH_RESULT_MESSAGE_TYPE, platform } as const;
    const code = params.get("code");
    const state = params.get("state");

    if (params.get("status") === "cancelled") return { ...result, status: "cancelled" };
    if (!code || !state) return { ...result, status: "error", message: `${platformName(platform)} did not allow the connection. Please try again.` };
    if (!getAuthToken()) return { ...result, status: "error", message: "You are signed out. Sign in, then connect the account again." };
    try {
        return { ...result, status: "success", ...(await socialAccountsApi.completeOAuth(platform, code, state)) };
    } catch (error) {
        return { ...result, status: "error", message: error instanceof Error ? error.message : undefined };
    }
}

export default function OAuthComplete() {
    const router = useRouter();
    const started = useRef(false);
    const [result, setResult] = useState<OAuthResult | null>(null);

    useEffect(() => {
        // A code works once, and React runs effects twice during development.
        if (started.current) return;
        started.current = true;
        const params = new URLSearchParams(window.location.hash.slice(1));
        // Keep the code out of the browser history.
        window.history.replaceState(null, "", window.location.pathname);

        void finishConnection(params).then((outcome) => {
            if (params.get("display") !== "popup") {
                rememberOAuthResult(outcome);
                router.replace("/user/connected-accounts");
                return;
            }
            publishOAuthResult(outcome);
            // The opener tab already has the result, so the popup just closes. If the browser refuses
            // (window not script-closable), show the outcome with a manual close instead.
            window.close();
            window.setTimeout(() => setResult(outcome), 500);
        });
    }, [router]);

    const label = platformName(result?.platform);
    const content = result && {
        success: {
            icon: <CheckCircle2 className="w-10 h-10 text-emerald-500" />,
            title: `${label} connected`,
            body: connectedMessage(label, result.accountName, result.connectionType, result.pagesConnected),
        },
        cancelled: {
            icon: <Info className="w-10 h-10 text-zinc-400" />,
            title: "Connection cancelled",
            body: "No changes were made.",
        },
        error: {
            icon: <XCircle className="w-10 h-10 text-red-500" />,
            title: `Couldn't connect ${label}`,
            body: result.message || "Something went wrong. Please try again.",
        },
    }[result.status];

    return (
        <main className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 p-6">
            <div className="w-full max-w-sm text-center bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-8 shadow-sm">
                {!content ? (
                    <div role="status">
                        <Loader2 className="w-8 h-8 mx-auto text-purple-600 animate-spin" />
                        <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">Finishing up…</p>
                    </div>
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
                            href="/user/connected-accounts"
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
