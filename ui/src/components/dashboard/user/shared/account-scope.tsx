"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { socialAccountsApi } from "@/lib/api";
import { Select } from "@/components/reuseable/form-controls";
import { platformName } from "../calender/calendar-utils";

export interface ConnectedAccount {
    _id: string; accountName: string; platform: string; username?: string; status: string;
    metadata?: { connectionType?: string };
}
type Selection = { platform: string; accountId: string };
const empty: Selection = { platform: "", accountId: "" };
const eventName = "workspace-account-selection";

export function accountType(account: ConnectedAccount) {
    if (account.platform === "facebook") return account.metadata?.connectionType === "profile" ? "Personal profile" : "Page";
    if (account.platform === "instagram") return "Professional account";
    return "Account";
}

/** The selection is local to a workspace and shared only by these four views. */
export function useAccountScope(workspaceId: string) {
    const storageKey = `workspace-account-scope:${workspaceId}`;
    const [selection, setSelection] = useState<Selection>(empty);
    const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [revision, setRevision] = useState(0);
    const currentSelection = useRef<Selection>(empty);
    const currentAccounts = useRef<ConnectedAccount[] | null>(null);
    const refresh = useCallback(() => setRevision((r) => r + 1), []);
    const persist = useCallback((value: Selection) => {
        currentSelection.current = value;
        setSelection(value);
        try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* Selection still works without storage. */ }
        window.dispatchEvent(new CustomEvent(eventName, { detail: storageKey }));
    }, [storageKey]);

    const reconcile = useCallback((value: Selection, rows: ConnectedAccount[] | null) => {
        const account = rows?.find((a) => a._id === value.accountId);
        if (rows && ((value.accountId && !account) || (value.platform && !rows.some((a) => a.platform === value.platform)) || (account && value.platform && account.platform !== value.platform))) {
            setNotice("Your previous account selection is no longer available. Showing all workspace accounts.");
            persist(empty);
        } else {
            currentSelection.current = value;
            setSelection(value);
        }
    }, [persist]);

    useEffect(() => {
        const read = () => {
            try {
                const value = JSON.parse(localStorage.getItem(storageKey) || "null");
                reconcile(value && typeof value.platform === "string" && typeof value.accountId === "string" ? value : empty, currentAccounts.current);
            } catch { reconcile(empty, currentAccounts.current); }
        };
        read();
        const storage = (event: StorageEvent) => { if (event.key === storageKey || event.key === null) read(); };
        const changed = (event: Event) => { if ((event as CustomEvent).detail === storageKey) read(); };
        window.addEventListener("storage", storage);
        window.addEventListener(eventName, changed);
        return () => { window.removeEventListener("storage", storage); window.removeEventListener(eventName, changed); };
    }, [storageKey, reconcile]);

    useEffect(() => {
        let active = true, pending = false;
        async function load() {
            if (pending) return;
            pending = true;
            try {
                // WhatsApp is for conversations: it has no posts or reports to filter.
                const rows = (await socialAccountsApi.getAccounts(workspaceId) as ConnectedAccount[]).filter((a) => a.platform !== "whatsapp");
                if (active) {
                    currentAccounts.current = rows;
                    reconcile(currentSelection.current, rows);
                    setAccounts(rows); setReady(true); setError("");
                }
            } catch (err) { if (active) setError(err instanceof Error ? err.message : "Could not load connected accounts."); }
            finally { pending = false; }
        }
        void load();
        const visible = () => { if (!document.hidden) void load(); };
        const timer = setInterval(visible, 60_000);
        window.addEventListener("focus", visible);
        document.addEventListener("visibilitychange", visible);
        return () => { active = false; clearInterval(timer); window.removeEventListener("focus", visible); document.removeEventListener("visibilitychange", visible); };
    }, [workspaceId, revision, reconcile]);

    const selectedAccount = accounts.find((a) => a._id === selection.accountId);
    const invalid = ready && ((!!selection.accountId && !selectedAccount) || (!!selection.platform && !accounts.some((a) => a.platform === selection.platform)) || (!!selectedAccount && !!selection.platform && selectedAccount.platform !== selection.platform));
    const change = (value: Selection) => { setNotice(""); persist(value); };
    return {
        ...selection, accounts, selectedAccount, ready: ready && !invalid, error, notice, refresh,
        platforms: [...new Set(accounts.map((a) => a.platform))].sort(),
        setPlatform: (platform: string) => change({ platform, accountId: "" }),
        setAccountId: (accountId: string) => change({ platform: selection.platform, accountId }),
        clear: () => change(empty),
        label: selectedAccount?.accountName || (selection.platform ? `${platformName(selection.platform)} accounts` : "All workspace accounts"),
    };
}

export type AccountScope = ReturnType<typeof useAccountScope>;

export default function AccountScopePicker({ scope }: { scope: AccountScope }) {
    const visible = scope.accounts.filter((a) => !scope.platform || a.platform === scope.platform);
    return <section aria-label="Account filters" className="card space-y-4 p-4 sm:p-5 dark:bg-[#1A1D21]">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Account view</p><p className="mt-1 font-semibold">{scope.label}</p></div>
            <Link href="/user/connected-accounts" className="text-sm font-semibold text-primary">Manage connections</Link>
        </div>
        <div role="group" aria-label="Platform category" className="flex flex-wrap gap-2">
            {["", ...scope.platforms].map((platform) => <button key={platform} type="button" aria-pressed={scope.platform === platform} onClick={() => scope.setPlatform(platform)} className={`btn rounded-lg border px-3 py-2 text-sm font-medium ${scope.platform === platform ? "border-primary bg-primary/10 text-primary" : "border-slate-200 dark:border-zinc-700"}`}>{platform ? platformName(platform) : "All platforms"}<span className="ml-2 text-xs opacity-70">{platform ? scope.accounts.filter((a) => a.platform === platform).length : scope.accounts.length}</span></button>)}
        </div>
        <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-w-0 flex-1 flex-wrap items-center gap-3 text-sm font-medium">Connected account
                <Select aria-label="Connected account" disabled={!scope.ready} value={scope.accountId} onChange={(event) => scope.setAccountId(event.target.value)} className="min-w-0 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 sm:w-auto sm:min-w-64 dark:border-zinc-700 dark:bg-zinc-900">
                    <option value="">{scope.platform ? `All ${platformName(scope.platform)} accounts` : "All workspace accounts"}</option>
                    {scope.platforms.filter((p) => !scope.platform || p === scope.platform).map((p) => <optgroup key={p} label={platformName(p)}>{visible.filter((a) => a.platform === p).map((a) => <option key={a._id} value={a._id}>{a.accountName}{a.username ? ` (@${a.username})` : visible.some((other) => other._id !== a._id && other.platform === a.platform && other.accountName === a.accountName) ? ` · ${a._id.slice(-6)}` : ""} · {accountType(a)}{a.status !== "active" ? " · Reconnect needed" : ""}</option>)}</optgroup>)}
                </Select>
            </label>
            <button type="button" aria-label="Refresh connected accounts" onClick={scope.refresh} className="btn rounded-lg border border-slate-200 p-2.5 dark:border-zinc-700"><RefreshCw size={16} /></button>
        </div>
        {scope.selectedAccount && <p className="text-xs text-slate-500 dark:text-zinc-400">{platformName(scope.selectedAccount.platform)} · {accountType(scope.selectedAccount)} · {scope.selectedAccount.status === "active" ? "Connected" : "Reconnect needed"}</p>}
        {!scope.ready && !scope.error && <p role="status" className="text-sm text-slate-500">Loading connected accounts…</p>}
        {scope.ready && !scope.accounts.length && <p className="text-sm text-slate-500">Connect a social account to organize your content and see its performance.</p>}
        {scope.notice && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">{scope.notice}</p>}
        {scope.error && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{scope.error} <button className="btn underline" onClick={scope.refresh}>Retry accounts</button></p>}
    </section>;
}
