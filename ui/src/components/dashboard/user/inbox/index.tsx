"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { App, Spin, Select } from "antd";
import {
    MessageCircle,
    Search,
    RefreshCw,
    Send,
    ArrowLeft,
    AlertTriangle,
    Clock,
    Paperclip,
    CloudDownload,
} from "lucide-react";
import { FaFacebookMessenger } from "react-icons/fa6";
import {
    inboxApi,
    watchInbox,
    ensureActiveWorkspaceId,
    InboxAccount,
    InboxConversation,
    InboxMessage,
} from "@/lib/api";

const LIST_POLL_MS = 15_000;
const THREAD_POLL_MS = 5_000;
const MAX_LENGTH = 2000;

type UiMessage = InboxMessage & { pending?: boolean };

function timeLabel(iso?: string | null) {
    if (!iso) return "";
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const diffDays = (now.getTime() - d.getTime()) / 86_400_000;
    if (diffDays < 7) return d.toLocaleDateString([], { weekday: "short" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function replyWindowLeft(lastInboundAt?: string | null): string | null {
    if (!lastInboundAt) return null;
    const ms = new Date(lastInboundAt).getTime() + 24 * 3_600_000 - Date.now();
    if (ms <= 0) return null;
    const h = Math.floor(ms / 3_600_000);
    return h >= 1 ? `${h}h left to reply` : `${Math.max(1, Math.floor(ms / 60_000))}m left to reply`;
}

function Avatar({ name, url, size = 40 }: { name?: string | null; url?: string | null; size?: number }) {
    if (url) {
        // eslint-disable-next-line @next/next/no-img-element
        return <img src={url} alt="" style={{ width: size, height: size }} className="rounded-full object-cover shrink-0" />;
    }
    return (
        <div
            style={{ width: size, height: size }}
            className="rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm shrink-0"
        >
            {(name || "?").charAt(0).toUpperCase()}
        </div>
    );
}

function useVisible() {
    const [visible, setVisible] = useState(true);
    useEffect(() => {
        const onChange = () => setVisible(document.visibilityState === "visible");
        document.addEventListener("visibilitychange", onChange);
        return () => document.removeEventListener("visibilitychange", onChange);
    }, []);
    return visible;
}

function InboxInner() {
    const { message } = App.useApp();
    const router = useRouter();
    const searchParams = useSearchParams();
    const visible = useVisible();

    const [workspaceId, setWorkspaceId] = useState("");
    const [accounts, setAccounts] = useState<InboxAccount[]>([]);
    const [accountFilter, setAccountFilter] = useState("");
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(0);
    const [listError, setListError] = useState("");
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [conversations, setConversations] = useState<InboxConversation[]>([]);
    const [listLoading, setListLoading] = useState(true);
    const [syncing, setSyncing] = useState(false);

    const [activeId, setActiveId] = useState<string | null>(searchParams.get("conversation"));
    const [activeConversation, setActiveConversation] = useState<InboxConversation | null>(null);
    const [messages, setMessages] = useState<UiMessage[]>([]);
    const [hasMore, setHasMore] = useState(false);
    const [threadLoading, setThreadLoading] = useState(false);
    const [loadingOlder, setLoadingOlder] = useState(false);

    const [draft, setDraft] = useState("");
    const [sending, setSending] = useState(false);
    const [live, setLive] = useState(false);
    const [awayFromLatest, setAwayFromLatest] = useState(false);
    const sendLock = useRef(false);
    const threadRequest = useRef(0);
    const loadedThread = useRef<string | null>(null);
    const drafts = useRef<Record<string, string>>({});

    const scrollRef = useRef<HTMLDivElement>(null);
    const stickToBottom = useRef(true);
    const listRequest = useRef(0);
    const currentThread = useRef(activeId);
    const selectedAccount = accounts.find((account) => account._id === accountFilter);
    const personal = selectedAccount?.connectionType === "profile";

    // Follow ?conversation= changes (e.g. clicking a notification while already on this page).
    const urlConversation = searchParams.get("conversation");
    useEffect(() => {
        if (urlConversation && urlConversation !== activeId) {
            currentThread.current = urlConversation;
            setAccountFilter("all");
            setActiveId(urlConversation);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [urlConversation]);

    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
        return () => clearTimeout(t);
    }, [search]);

    // ── Conversation list ──
    const loadConversations = useCallback(
        async (silent = false) => {
            const requestId = ++listRequest.current;
            if (!silent) setListLoading(true);
            try {
                const wsId = workspaceId || (await ensureActiveWorkspaceId());
                if (requestId !== listRequest.current) return;
                if (!wsId) throw new Error("Choose a workspace to open your inbox.");
                if (!workspaceId) setWorkspaceId(wsId);
                const res = await inboxApi.getConversations({
                    workspaceId: wsId,
                    accountId: accountFilter && accountFilter !== "all" ? accountFilter : undefined,
                    search: debouncedSearch || undefined,
                    page,
                    limit: 50,
                });
                if (requestId !== listRequest.current) return;
                setListError("");
                setConversations(res.data);
                setAccounts(res.accounts);
                setTotalPages(res.meta.totalPages);
                if (accountFilter !== "all" && !res.accounts.some((a) => a._id === accountFilter) && res.accounts.length) {
                    setAccountFilter(currentThread.current ? "all" : (res.accounts.find((a) => a.connectionType === "page") || res.accounts[0])._id);
                }
            } catch (error) {
                if (requestId === listRequest.current) setListError(error instanceof Error ? error.message : "Could not load conversations.");
            } finally {
                if (requestId === listRequest.current) setListLoading(false);
            }
        },
        [workspaceId, accountFilter, debouncedSearch, page],
    );

    useEffect(() => {
        loadConversations();
        return () => { listRequest.current++; };
    }, [loadConversations]);

    useEffect(() => {
        if (!visible) return;
        const id = setInterval(() => loadConversations(true), LIST_POLL_MS);
        return () => clearInterval(id);
    }, [visible, loadConversations]);

    // ── Active thread ──
    const loadThread = useCallback(
        async (conversationId: string, silent = false) => {
            const requestId = ++threadRequest.current;
            if (!silent) setThreadLoading(true);
            try {
                const res = await inboxApi.getMessages(conversationId, { limit: 50 });
                if (conversationId !== currentThread.current || requestId !== threadRequest.current) return;
                setActiveConversation(res.conversation);
                if (!silent || loadedThread.current !== conversationId) setHasMore(res.hasMore);
                loadedThread.current = conversationId;
                setMessages((prev) => {
                    const pending = prev.filter((m) => m.pending && m.conversationId === conversationId);
                    if (!silent) return [...res.data, ...pending];
                    // Keep older pages already loaded; merge the newest page in.
                    const known = new Map(prev.filter((m) => !m.pending).map((m) => [m._id, m]));
                    res.data.forEach((m) => known.set(m._id, m));
                    const merged = Array.from(known.values()).filter((m) => m.conversationId === conversationId);
                    merged.sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime());
                    return [...merged, ...pending];
                });

                if (res.conversation.unreadCount > 0 && document.visibilityState === "visible" && document.hasFocus()) {
                    await inboxApi.markAsRead(conversationId);
                    setConversations((prev) => prev.map((c) => (c._id === conversationId ? { ...c, unreadCount: 0 } : c)));
                }
            } catch (error: any) {
                if (!silent) message.error(`Could not load messages: ${error.message}`);
            } finally {
                if (!silent && currentThread.current === conversationId) setThreadLoading(false);
            }
        },
        [message],
    );

    useEffect(() => {
        currentThread.current = activeId;
        loadedThread.current = null;
        setActiveConversation(null);
        setHasMore(false);
        if (!activeId) {
            setMessages([]);
            return;
        }
        stickToBottom.current = true;
        setAwayFromLatest(false);
        setMessages([]);
        setDraft(drafts.current[activeId] || "");
        loadThread(activeId);
    }, [activeId, loadThread]);

    useEffect(() => {
        if (!activeId || !visible) return;
        const id = setInterval(() => loadThread(activeId, true), THREAD_POLL_MS);
        return () => clearInterval(id);
    }, [activeId, visible, loadThread]);

    // Auto-scroll to newest message unless the user scrolled up to read history.
    useEffect(() => {
        const el = scrollRef.current;
        if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
    }, [messages]);

    const onThreadScroll = () => {
        const el = scrollRef.current;
        if (!el) return;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        setAwayFromLatest(!stickToBottom.current);
    };

    const loadOlder = async () => {
        if (!activeId || messages.length === 0) return;
        const oldest = messages.find((m) => !m.pending);
        if (!oldest) return;
        setLoadingOlder(true);
        const el = scrollRef.current;
        const prevHeight = el?.scrollHeight || 0;
        try {
            const res = await inboxApi.getMessages(activeId, { before: oldest.sentAt, beforeId: oldest._id, limit: 50 });
            if (currentThread.current !== activeId) return;
            stickToBottom.current = false;
            setMessages((prev) => {
                const known = new Set(prev.map((m) => m._id));
                return [...res.data.filter((m) => !known.has(m._id)), ...prev];
            });
            setHasMore(res.hasMore);
            requestAnimationFrame(() => {
                if (el) el.scrollTop = el.scrollHeight - prevHeight;
            });
        } catch (error: any) {
            message.error(`Could not load older messages: ${error.message}`);
        } finally {
            setLoadingOlder(false);
        }
    };

    const selectConversation = (id: string | null) => {
        currentThread.current = id;
        setActiveId(id);
        const params = new URLSearchParams(searchParams.toString());
        if (id) params.set("conversation", id);
        else params.delete("conversation");
        router.replace(`/user/inbox${params.toString() ? `?${params}` : ""}`, { scroll: false });
    };

    // ── Sending ──
    const canReply = activeId === activeConversation?._id && activeConversation?.canReply;

    const send = async () => {
        const text = draft.trim();
        if (!activeId || !text || sendLock.current) return;
        if (!canReply) {
            message.warning("You can reply once this person messages your Page again (24-hour rule).");
            return;
        }

        sendLock.current = true;
        const tempId = `pending-${Date.now()}`;
        const optimistic: UiMessage = {
            _id: tempId,
            conversationId: activeId,
            direction: "outbound",
            text,
            attachments: [],
            status: "sent",
            sentAt: new Date().toISOString(),
            pending: true,
        };
        stickToBottom.current = true;
        setMessages((prev) => [...prev, optimistic]);
        setDraft("");
        drafts.current[activeId] = "";
        setSending(true);

        try {
            const saved = await inboxApi.sendMessage(activeId, text);
            if (currentThread.current !== activeId) return;
            setMessages((prev) => {
                const withoutTemp = prev.filter((m) => m._id !== tempId);
                return withoutTemp.some((m) => m._id === saved._id) ? withoutTemp : [...withoutTemp, saved];
            });
            setConversations((prev) =>
                prev.map((c) =>
                    c._id === activeId
                        ? { ...c, lastMessageText: text, lastMessageAt: saved.sentAt, lastMessageDirection: "outbound" }
                        : c,
                ),
            );
        } catch (error: any) {
            if (currentThread.current !== activeId) {
                drafts.current[activeId] = text + (drafts.current[activeId] ? "\n" + drafts.current[activeId] : "");
                message.error(error.message || "Message could not be sent. Your draft was saved.");
                return;
            }
            setMessages((prev) => prev.filter((m) => m._id !== tempId));
            const restored = text + (drafts.current[activeId] ? "\n" + drafts.current[activeId] : "");
            drafts.current[activeId] = restored;
            setDraft(restored);
            message.error(error.message || "Message could not be sent.");
            if (/24 hours/i.test(error.message || "")) {
                setActiveConversation((c) => (c ? { ...c, canReply: false } : c));
            }
        } finally {
            sendLock.current = false;
            setSending(false);
        }
    };

    const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
        }
    };

    const syncFromFacebook = async () => {
        const targets = accounts.filter((a) => a.connectionType === "page" && (accountFilter === "all" || a._id === accountFilter));
        if (targets.length === 0) return;
        setSyncing(true);
        try {
            let imported = 0;
            for (const acc of targets) {
                const seen = new Set<string>();
                let after: string | undefined;
                do {
                    const res = await inboxApi.syncAccount(acc._id, { after, includeHistory: true });
                    imported += res.messagesImported;
                    after = res.after;
                    if (after && seen.has(after)) break;
                    if (after) seen.add(after);
                } while (after);
            }
            message.success(imported > 0 ? `Imported ${imported} message${imported > 1 ? "s" : ""} from Facebook` : "Inbox is up to date");
            await refreshList.current(true);
            if (currentThread.current) await loadThread(currentThread.current, true);
        } catch (error: any) {
            message.error(error.message || "Sync failed.");
        } finally {
            setSyncing(false);
        }
    };

    const refreshList = useRef(loadConversations);
    useEffect(() => { refreshList.current = loadConversations; }, [loadConversations]);
    useEffect(() => {
        if (!workspaceId || !visible) return;
        const controller = new AbortController();
        let retry: ReturnType<typeof setTimeout>;
        let refreshTimer: ReturnType<typeof setTimeout>;
        let attempts = 0;
        const refresh = () => {
            clearTimeout(refreshTimer);
            refreshTimer = setTimeout(() => {
                void refreshList.current(true);
                if (currentThread.current) void loadThread(currentThread.current, true);
            }, 100);
        };
        const connect = async () => {
            try {
                await watchInbox(workspaceId, controller.signal, (event) => {
                    if (controller.signal.aborted) return;
                    if (event.type === 'ready') { setLive(true); attempts = 0; refresh(); }
                    if (event.type === 'change') refresh();
                });
            } catch { /* Regular polling remains available while reconnecting. */ }
            if (!controller.signal.aborted) {
                setLive(false);
                retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** attempts++));
            }
        };
        void connect();
        window.addEventListener('focus', refresh);
        window.addEventListener('online', refresh);
        return () => {
            controller.abort();
            clearTimeout(retry);
            clearTimeout(refreshTimer);
            setLive(false);
            window.removeEventListener('focus', refresh);
            window.removeEventListener('online', refresh);
        };
    }, [workspaceId, visible, loadThread]);

    const pageId = selectedAccount?.connectionType === "page" && selectedAccount.status === "active" ? selectedAccount._id : "";
    const [syncError, setSyncError] = useState("");
    useEffect(() => {
        setSyncError("");
        if (!pageId || !visible) return;
        let cancelled = false;
        let busy = false;
        const refreshPage = async () => {
            if (busy) return;
            busy = true;
            try {
                await inboxApi.syncAccount(pageId);
                if (!cancelled) {
                    setSyncError("");
                    await refreshList.current(true);
                    if (currentThread.current) await loadThread(currentThread.current, true);
                }
            } catch (error) {
                if (!cancelled) setSyncError(error instanceof Error ? error.message : "Could not sync Facebook messages.");
            } finally {
                busy = false;
            }
        };
        void refreshPage();
        const timer = setInterval(refreshPage, 60_000);
        return () => { cancelled = true; clearInterval(timer); };
    }, [pageId, visible, loadThread]);

    const accountIssues = useMemo(() => accounts.filter((a) => a.connectionType === "page" && (!selectedAccount || selectedAccount._id === a._id) && (!a.messagingEnabled || a.messagingIssue)), [accounts, selectedAccount]);
    const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
    const windowLeft = replyWindowLeft(activeConversation?.lastInboundAt);

    // ── Render ──
    if (!listLoading && !listError && accounts.length === 0) {
        return (
            <div className="card p-10 text-center space-y-3 max-w-xl mx-auto mt-6">
                <FaFacebookMessenger className="w-10 h-10 mx-auto text-blue-600" />
                <h1 className="text-lg font-bold text-slate-800">Connect a Facebook Page to use the Inbox</h1>
                <p className="text-sm text-slate-500">Messages people send to your Page on Messenger will appear here, and you can reply without leaving the dashboard.</p>
                <Link href="/user/connected-accounts" className="btn inline-flex px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold">
                    Connect Facebook Page
                </Link>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className="card p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                        <FaFacebookMessenger className="w-6 h-6 text-blue-600" /> Messenger inbox
                        {totalUnread > 0 && (
                            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-primary text-white">{totalUnread} unread</span>
                        )}
                    </h1>
                    <p className="text-slate-500 text-sm mt-0.5">Facebook Messenger conversations with your Pages</p>
                    <p role="status" className="text-xs text-slate-500 mt-1 flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${live ? "bg-emerald-500" : "bg-amber-400"}`} />{live ? "Live updates connected" : "Connecting live updates; auto-refresh active"}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {accounts.length > 0 && (
                        <Select
                            aria-label="Facebook inbox account"
                            value={accountFilter || undefined}
                            placeholder="Choose a Facebook account"
                            onChange={(id) => {
                                listRequest.current++;
                                selectConversation(null);
                                setAccountFilter(id);
                                setSearch("");
                                setDebouncedSearch("");
                                setConversations([]);
                                setPage(1);
                            }}
                            options={[
                                ...(accounts.filter((a) => a.connectionType === "page").length > 1 || accountFilter === "all" ? [{ value: "all", label: "All Pages" }] : []),
                                ...accounts.map((a) => ({ value: a._id, label: `${a.accountName} · ${a.connectionType === "profile" ? "Personal profile" : "Page"}` })),
                            ]}
                            className="min-w-44 max-w-full"
                        />
                    )}
                    {!personal && accounts.some((a) => a.connectionType === "page") && (
                        <button
                            onClick={syncFromFacebook}
                            disabled={syncing}
                            title="Import available conversation history from Facebook"
                            className="btn flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold disabled:opacity-60"
                        >
                            {syncing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
                            Sync from Facebook
                        </button>
                    )}
                </div>
            </div>

            {(listError || syncError) && (
                <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                    {listError || syncError} {listError && <button onClick={() => loadConversations()} className="underline">Try again</button>}
                </div>
            )}
            {accountIssues.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                        <b>Real-time messages are not active for: {accountIssues.map((a) => a.accountName).join(", ")}.</b>{" "}
                        {accountIssues[0].messagingIssue || "Open Connected Accounts → Manage → Refresh Token to activate."}{" "}
                        <Link href="/user/connected-accounts" className="underline font-semibold">Fix in Connected Accounts</Link>
                    </div>
                </div>
            )}

            {personal ? (
                <div className="card flex flex-col items-center text-center gap-3 px-5 py-12">
                    <Avatar name={selectedAccount.accountName} url={selectedAccount.profilePictureUrl} size={56} />
                    <h2 className="font-semibold">{selectedAccount.accountName}</h2>
                    <p className="text-sm text-slate-600 max-w-md">Read personal chats in Messenger. To receive and reply here, connect a Facebook Page you manage and grant messaging access.</p>
                    <a href="https://www.facebook.com/messages/" target="_blank" rel="noopener noreferrer" className="rounded-full bg-blue-600 px-5 py-2 text-sm font-semibold text-white">Open Messenger</a>
                    <Link href="/user/connected-accounts" className="text-sm text-blue-700 underline">Manage Facebook Pages</Link>
                </div>
            ) : (
            <div className="card overflow-hidden grid grid-cols-1 md:grid-cols-[minmax(260px,32%)_minmax(0,1fr)] h-[calc(100dvh-250px)] min-h-[460px]">
                {/* Conversation list */}
                <div className={`border-r border-slate-100 flex flex-col min-h-0 ${activeId ? "hidden md:flex" : "flex"}`}>
                    <div className="p-3 border-b border-slate-100">
                        <h2 className="mb-3 px-1 text-xl font-bold text-slate-900">Chats</h2>
                        <div className="relative">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                value={search}
                                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                                placeholder="Search conversations"
                                aria-label="Search conversations"
                                className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-primary"
                            />
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto">
                        {listLoading ? (
                            <div className="p-8 flex justify-center"><Spin /></div>
                        ) : conversations.length === 0 ? (
                            <div className="p-8 text-center text-slate-400 space-y-2">
                                <MessageCircle className="w-8 h-8 mx-auto text-slate-300" />
                                <p className="text-sm font-semibold text-slate-600">{debouncedSearch ? "No matches" : "No conversations yet"}</p>
                                {!debouncedSearch && (
                                    <p className="text-xs">When someone messages your Page, it shows up here. Use “Sync from Facebook” to import existing chats.</p>
                                )}
                            </div>
                        ) : (
                            conversations.map((c) => {
                                const active = c._id === activeId;
                                const unread = c.unreadCount > 0;
                                return (
                                    <button
                                        key={c._id}
                                        onClick={() => selectConversation(c._id)}
                                        aria-pressed={active}
                                        className={`w-full text-left px-3 py-3 flex items-start gap-3 rounded-xl transition ${active ? "bg-blue-50" : "hover:bg-slate-50"}`}
                                    >
                                        <Avatar name={c.participantName} url={c.participantAvatarUrl} />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className={`text-sm truncate ${unread ? "font-bold text-slate-900" : "font-medium text-slate-700"}`}>
                                                    {c.participantName || "Facebook user"}
                                                </span>
                                                <span className="text-[11px] text-slate-400 shrink-0">{timeLabel(c.lastMessageAt)}</span>
                                            </div>
                                            <div className="flex items-center justify-between gap-2 mt-0.5">
                                                <span className={`text-xs truncate ${unread ? "text-slate-800 font-medium" : "text-slate-500"}`}>
                                                    {c.lastMessageDirection === "outbound" ? "You: " : ""}
                                                    {c.lastMessageText || "…"}
                                                </span>
                                                {unread && (
                                                    <span className="text-[10px] font-bold min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-white flex items-center justify-center shrink-0">
                                                        {c.unreadCount > 99 ? "99+" : c.unreadCount}
                                                    </span>
                                                )}
                                            </div>
                                            {accounts.length > 1 && c.account && (
                                                <span className="text-[10px] text-slate-400 truncate block mt-0.5">via {c.account.accountName}</span>
                                            )}
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>
                    {totalPages > 1 && (
                        <div className="flex justify-between items-center px-3 py-2 border-t text-xs">
                            <button disabled={page === 1} onClick={() => setPage(page - 1)} className="text-blue-700 disabled:text-slate-400">Previous</button>
                            <span>{page} / {totalPages}</span>
                            <button disabled={page >= totalPages} onClick={() => setPage(page + 1)} className="text-blue-700 disabled:text-slate-400">Next</button>
                        </div>
                    )}
                </div>

                {/* Thread */}
                <div className={`flex flex-col min-h-0 ${activeId ? "flex" : "hidden md:flex"}`}>
                    {!activeId ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-slate-400 gap-2 p-8 text-center">
                            <FaFacebookMessenger className="w-10 h-10 text-slate-300" />
                            <p className="text-sm font-semibold text-slate-600">Select a conversation</p>
                            <p className="text-xs">Messages people send to your Facebook Page appear here.</p>
                        </div>
                    ) : (
                        <>
                            <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-3">
                                <button onClick={() => selectConversation(null)} className="btn md:hidden p-1.5 rounded-lg hover:bg-slate-100" aria-label="Back to conversations">
                                    <ArrowLeft className="w-4 h-4" />
                                </button>
                                <Avatar name={activeConversation?.participantName} url={activeConversation?.participantAvatarUrl} size={36} />
                                <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-800 truncate">{activeConversation?.participantName || "Facebook user"}</p>
                                    <p className="text-[11px] text-slate-400 flex items-center gap-1">
                                        <FaFacebookMessenger className="w-3 h-3" /> Messenger
                                        {windowLeft && <span className="flex items-center gap-1 ml-2"><Clock className="w-3 h-3" />{windowLeft}</span>}
                                    </p>
                                </div>
                            </div>

                            <div ref={scrollRef} onScroll={onThreadScroll} className="flex-1 overflow-y-auto px-4 py-4 space-y-2 bg-white">
                                {threadLoading ? (
                                    <div className="flex justify-center py-10"><Spin /></div>
                                ) : (
                                    <>
                                        {hasMore && (
                                            <div className="flex justify-center pb-2">
                                                <button
                                                    onClick={loadOlder}
                                                    disabled={loadingOlder}
                                                    className="btn text-xs font-semibold text-primary px-3 py-1 rounded-full bg-white border border-slate-200 hover:bg-slate-50"
                                                >
                                                    {loadingOlder ? "Loading…" : "Load older messages"}
                                                </button>
                                            </div>
                                        )}
                                        {messages.length === 0 && (
                                            <p className="text-center text-xs text-slate-400 py-10">No messages in this conversation yet.</p>
                                        )}
                                        {messages.map((m, index) => {
                                            const out = m.direction === "outbound";
                                            return (
                                                <div key={m._id}>
                                                    {(index === 0 || new Date(messages[index - 1].sentAt).toDateString() !== new Date(m.sentAt).toDateString()) && <p className="text-center text-[11px] text-slate-400 py-4">{new Date(m.sentAt).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</p>}
                                                <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
                                                    <div className={`max-w-[75%] ${out ? "items-end" : "items-start"} flex flex-col`}>
                                                        <div
                                                            className={`px-3.5 py-2 rounded-2xl text-sm whitespace-pre-wrap break-words ${out
                                                                ? "bg-blue-600 text-white rounded-br-md"
                                                                : "bg-slate-100 text-slate-900 rounded-bl-md"
                                                                } ${m.pending ? "opacity-60" : ""}`}
                                                        >
                                                            {m.text}
                                                            {m.attachments?.map((a, i) =>
                                                                a.type === "image" || a.type === "sticker" ? (
                                                                    // eslint-disable-next-line @next/next/no-img-element
                                                                    a.url ? <img key={i} src={a.url} alt={a.name || "attachment"} className="mt-1 rounded-lg max-h-60 object-contain" /> : null
                                                                ) : (
                                                                    <a
                                                                        key={i}
                                                                        href={a.url}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        className={`mt-1 flex items-center gap-1 underline text-xs ${out ? "text-white" : "text-primary"}`}
                                                                    >
                                                                        <Paperclip className="w-3 h-3" /> {a.name || a.type}
                                                                    </a>
                                                                )
                                                            )}
                                                        </div>
                                                        <span className="text-[10px] text-slate-400 mt-0.5 px-1">
                                                            {m.pending ? "Sending…" : new Date(m.sentAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                                            {out && !m.pending && <span className="ml-1"> / {m.status === "read" ? "Seen" : m.status === "delivered" ? "Delivered" : m.status === "failed" ? "Failed" : "Sent"}</span>}
                                                        </span>
                                                    </div>
                                                </div>
                                                </div>
                                            );
                                        })}
                                    </>
                                )}
                            </div>

                            {awayFromLatest && (
                                <button className="btn self-center my-2 rounded-full border border-blue-100 bg-blue-50 px-4 py-1.5 text-xs font-semibold text-blue-700" onClick={() => {
                                    stickToBottom.current = true;
                                    setAwayFromLatest(false);
                                    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
                                }}>Jump to latest messages</button>
                            )}
                            <div className="border-t border-slate-100 p-3 bg-white">
                                {!canReply && !threadLoading ? (
                                    <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-start gap-2">
                                        <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                                        <span>
                                            Facebook only allows Pages to reply within 24 hours of the person&apos;s last message.
                                            You&apos;ll be able to reply as soon as they message again.
                                        </span>
                                    </div>
                                ) : (
                                    <div className="flex items-end gap-2">
                                        <textarea
                                            value={draft}
                                            onChange={(e) => {
                                                const value = e.target.value.slice(0, MAX_LENGTH);
                                                setDraft(value);
                                                if (activeId) drafts.current[activeId] = value;
                                                e.target.style.height = "auto";
                                                e.target.style.height = `${Math.min(e.target.scrollHeight, 128)}px`;
                                            }}
                                            onKeyDown={onKeyDown}
                                            rows={1}
                                            placeholder="Write a reply…"
                                            aria-label="Reply message"
                                            className="flex-1 resize-none max-h-32 px-4 py-2.5 rounded-3xl bg-slate-100 text-sm focus:outline-blue-500"
                                        />
                                        <button
                                            onClick={send}
                                            disabled={!canReply || !draft.trim() || sending}
                                            aria-label="Send"
                                            className="btn p-3 rounded-full bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                                        >
                                            {sending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                                        </button>
                                    </div>
                                )}
                                {draft.length > MAX_LENGTH - 200 && (
                                    <p className="text-[11px] text-slate-400 text-right mt-1">{draft.length}/{MAX_LENGTH}</p>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>
            )}
        </div>
    );
}

export default function InboxComponent() {
    return (
        <Suspense fallback={<div className="p-8 text-center"><Spin size="large" /></div>}>
            <InboxInner />
        </Suspense>
    );
}
