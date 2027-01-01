"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { App, Spin } from "antd";
import {
    MessageCircle,
    Search,
    RefreshCw,
    ArrowDown,
    ArrowLeft,
    AlertTriangle,
    Clock,
    CloudDownload,
    FileText,
    Inbox as InboxIcon,
    SquarePen,
} from "lucide-react";

import {
    inboxApi,
    uploadsApi,
    watchInbox,
    ensureActiveWorkspaceId,
    InboxAccount,
    InboxConversation,
} from "@/lib/api";
import { Select } from "@/components/reuseable/form-controls";
import { ChannelIcon, channelOf } from "./channels";
import CommentsView from "./comments";
import Composer from "./composer";
import TemplateDialog from "./template-dialog";
import MessageList, { Avatar } from "./message-list";
import { UiMessage, attachmentKind, firstName, listTime, replyWindowLeft } from "./inbox-utils";

const LIST_POLL_MS = 15_000;
const THREAD_POLL_MS = 5_000;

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
    const [unreadOnly, setUnreadOnly] = useState(false);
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

    /** Messages being sent or that failed, for every conversation: they survive switching chats and polling. */
    const [outbox, setOutbox] = useState<UiMessage[]>([]);
    const outboxRef = useRef<UiMessage[]>([]);
    const sendQueue = useRef<Promise<void>>(Promise.resolve());
    const nextLocalId = useRef(0);
    const [live, setLive] = useState(false);
    const [awayFromLatest, setAwayFromLatest] = useState(false);
    const threadRequest = useRef(0);
    const loadedThread = useRef<string | null>(null);
    const drafts = useRef<Record<string, string>>({});

    const scrollRef = useRef<HTMLDivElement>(null);
    const stickToBottom = useRef(true);
    const listRequest = useRef(0);
    const currentThread = useRef(activeId);
    const selectedAccount = accounts.find((account) => account._id === accountFilter);
    const personal = selectedAccount?.connectionType === "profile";
    const showComments = searchParams.get("view") === "comments";
    /** Open template dialog: for a conversation, or for a new number when `null`. */
    const [templateFor, setTemplateFor] = useState<InboxConversation | null | undefined>(undefined);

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
                    unread: unreadOnly ? "true" : undefined,
                    page,
                    limit: 50,
                });
                if (requestId !== listRequest.current) return;
                setListError("");
                setConversations(res.data);
                setAccounts(res.accounts);
                setTotalPages(res.meta.totalPages);
                if (accountFilter !== "all" && !res.accounts.some((a) => a._id === accountFilter) && res.accounts.length) {
                    const usable = res.accounts.filter((a) => a.connectionType === "page");
                    setAccountFilter(currentThread.current || usable.length > 1 ? "all" : (usable[0] || res.accounts[0])._id);
                }
            } catch (error) {
                if (requestId === listRequest.current) setListError(error instanceof Error ? error.message : "Could not load conversations.");
            } finally {
                if (requestId === listRequest.current) setListLoading(false);
            }
        },
        [workspaceId, accountFilter, debouncedSearch, unreadOnly, page],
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
                    if (!silent) return res.data;
                    // Keep older pages already loaded; merge the newest page in.
                    const known = new Map(prev.map((m) => [m._id, m]));
                    res.data.forEach((m) => known.set(m._id, m));
                    return Array.from(known.values())
                        .filter((m) => m.conversationId === conversationId)
                        .sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime());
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
    }, [messages, outbox]);

    const onThreadScroll = () => {
        const el = scrollRef.current;
        if (!el) return;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        setAwayFromLatest(!stickToBottom.current);
    };

    const loadOlder = async () => {
        if (!activeId || messages.length === 0) return;
        const oldest = messages[0];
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

    const updateOutbox = (change: (prev: UiMessage[]) => UiMessage[]) => {
        outboxRef.current = change(outboxRef.current);
        setOutbox(outboxRef.current);
    };
    const patchOutbox = (id: string, patch: Partial<UiMessage>) => updateOutbox((prev) => prev.map((m) => (m._id === id ? { ...m, ...patch } : m)));

    const discard = (id: string) => {
        const item = outboxRef.current.find((m) => m._id === id);
        item?.attachments.forEach((a) => a.url?.startsWith("blob:") && URL.revokeObjectURL(a.url));
        updateOutbox((prev) => prev.filter((m) => m._id !== id));
    };

    const deliver = async (id: string) => {
        const item = outboxRef.current.find((m) => m._id === id);
        if (!item) return;
        const conversationId = item.conversationId;
        try {
            let mediaId = item.mediaId;
            if (item.file && !mediaId) {
                const media = await uploadsApi.upload(item.file, workspaceId, { onProgress: (progress) => patchOutbox(id, { progress }) });
                mediaId = media._id;
                patchOutbox(id, { mediaId });
            }
            const saved = await inboxApi.sendMessage(conversationId, mediaId ? { mediaId } : { text: item.text });
            if (currentThread.current === conversationId) {
                setMessages((prev) => (prev.some((m) => m._id === saved._id) ? prev : [...prev, saved]));
            }
            discard(id);
            void refreshList.current(true);
        } catch (error) {
            const reason = error instanceof Error && error.message ? error.message : "Message could not be sent.";
            patchOutbox(id, { pending: false, failed: reason });
            if (currentThread.current !== conversationId) message.error(`A message was not sent: ${reason}`);
            else if (/24 hours/i.test(reason)) setActiveConversation((c) => (c ? { ...c, canReply: false } : c));
        }
    };

    /** One at a time, so messages always arrive in the order they were written. */
    const enqueue = (id: string) => { sendQueue.current = sendQueue.current.then(() => deliver(id)); };

    const send = (text: string, files: File[]) => {
        if (!activeId || !canReply) return;
        const base = { conversationId: activeId, direction: "outbound" as const, status: "sent" as const, pending: true };
        const local = (extra: Pick<UiMessage, "text" | "attachments"> & { file?: File }): UiMessage => ({
            ...base, ...extra, _id: `local-${++nextLocalId.current}`, sentAt: new Date().toISOString(),
        });
        const items = files.map((file) => local({ text: "", file, attachments: [{ type: attachmentKind(file.type), url: URL.createObjectURL(file), name: file.name }] }));
        if (text) items.push(local({ text, attachments: [] }));
        stickToBottom.current = true;
        updateOutbox((prev) => [...prev, ...items]);
        items.forEach((m) => enqueue(m._id));
    };

    const retry = (id: string) => {
        patchOutbox(id, { pending: true, failed: undefined, sentAt: new Date().toISOString() });
        enqueue(id);
    };

    /** WhatsApp offers no history; the other platforms can hand over older conversations. */
    const canImport = (a: InboxAccount) => a.connectionType === "page" && channelOf(a.platform).history;
    const importHistory = async () => {
        const targets = accounts.filter((a) => canImport(a) && (accountFilter === "all" || a._id === accountFilter));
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
            message.success(imported > 0 ? `Imported ${imported} message${imported > 1 ? "s" : ""}` : "Inbox is up to date");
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

    const syncIds = accounts.filter((a) => canImport(a) && a.status === "active" && (accountFilter === "all" || a._id === accountFilter)).map((a) => a._id).join(",");
    const [syncError, setSyncError] = useState("");
    useEffect(() => {
        setSyncError("");
        if (!syncIds || !visible) return;
        let cancelled = false;
        let busy = false;
        const refreshPage = async () => {
            if (busy) return;
            busy = true;
            try {
                for (const id of syncIds.split(",")) await inboxApi.syncAccount(id);
                if (!cancelled) {
                    setSyncError("");
                    await refreshList.current(true);
                    if (currentThread.current) await loadThread(currentThread.current, true);
                }
            } catch (error) {
                if (!cancelled) setSyncError(error instanceof Error ? error.message : "Could not check for new messages.");
            } finally {
                busy = false;
            }
        };
        void refreshPage();
        const timer = setInterval(refreshPage, 60_000);
        return () => { cancelled = true; clearInterval(timer); };
    }, [syncIds, visible, loadThread]);

    const accountIssues = useMemo(() => accounts.filter((a) => a.connectionType === "page" && (!selectedAccount || selectedAccount._id === a._id) && (!a.messagingEnabled || a.messagingIssue)), [accounts, selectedAccount]);
    const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
    const windowLeft = replyWindowLeft(activeConversation?.lastInboundAt);
    const thread = [...messages, ...outbox.filter((m) => m.conversationId === activeId)];
    const pageName = accounts.find((a) => a._id === activeConversation?.socialAccountId)?.accountName;
    // The list already knows the channel while the conversation itself is still loading.
    const platform = activeConversation?.platform || conversations.find((c) => c._id === activeId)?.platform;
    const channel = channelOf(platform);
    const customer = activeConversation?.participantName || channel.person;
    const whatsappAccounts = accounts.filter((a) => a.platform === "whatsapp" && a.status === "active");
    const hasUsable = accounts.some((a) => a.connectionType === "page");

    // ── Render ──
    if (!showComments && !listLoading && !listError && accounts.length === 0) {
        return (
            <div className="card p-10 text-center space-y-3 max-w-xl mx-auto mt-6">
                <InboxIcon className="w-10 h-10 mx-auto text-primary" />
                <h1 className="text-lg font-bold text-slate-800 dark:text-zinc-100">Connect an account to use the Inbox</h1>
                <p className="text-sm text-slate-500 dark:text-zinc-400">Messages people send to your Facebook Page, Instagram or WhatsApp number will appear here, and you can reply without leaving the dashboard.</p>
                <Link href="/user/connected-accounts" className="btn inline-flex px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold">
                    Connect an account
                </Link>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className={`card p-5 ${(showComments ? searchParams.get("post") : activeId) ? "hidden md:flex" : "flex"} flex-col sm:flex-row sm:items-center sm:justify-between gap-3`}>
                <div>
                    <h1 className="text-xl font-bold text-slate-800 dark:text-zinc-100 flex items-center gap-2">
                        <InboxIcon className="w-6 h-6 text-primary" /> Inbox
                        {totalUnread > 0 && (
                            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-primary text-white">{totalUnread} unread</span>
                        )}
                    </h1>
                    <div role="group" aria-label="Inbox view" className="mt-2.5 inline-flex rounded-xl bg-slate-100 p-1 dark:bg-zinc-800">
                        {[{ label: "Messages", on: !showComments, href: "/user/inbox" }, { label: "Comments", on: showComments, href: "/user/inbox?view=comments" }].map((view) => (
                            <button key={view.label} type="button" aria-pressed={view.on} onClick={() => { if (view.on) return; currentThread.current = null; setActiveId(null); router.replace(view.href, { scroll: false }); }} className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold ${view.on ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-100" : "text-slate-600 dark:text-zinc-300"}`}>{view.label}</button>
                        ))}
                    </div>
                    <p hidden={showComments} role="status" className="text-xs text-slate-500 dark:text-zinc-400 mt-1 flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${live ? "bg-emerald-500" : "bg-amber-400"}`} />{live ? "Live updates connected" : "Connecting live updates; auto-refresh active"}</p>
                </div>
                {!showComments && <div className="flex flex-wrap items-center gap-2">
                    {whatsappAccounts.length > 0 && (
                        <button type="button" onClick={() => setTemplateFor(null)} className="btn flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white">
                            <SquarePen className="h-4 w-4" />New WhatsApp message
                        </button>
                    )}
                    {accounts.length > 0 && (
                        <Select
                            aria-label="Inbox account"
                            value={accountFilter}
                            onChange={(event) => {
                                listRequest.current++;
                                selectConversation(null);
                                setAccountFilter(event.target.value);
                                setSearch("");
                                setDebouncedSearch("");
                                setConversations([]);
                                setPage(1);
                            }}
                        >
                            {!accountFilter && <option value="">Choose an account</option>}
                            {(accounts.filter((a) => a.connectionType === "page").length > 1 || accountFilter === "all") && <option value="all">All accounts</option>}
                            {accounts.map((a) => <option key={a._id} value={a._id}>{a.accountName} · {a.connectionType === "profile" ? "Personal profile" : channelOf(a.platform).label}</option>)}
                        </Select>
                    )}
                    {!personal && accounts.some((a) => canImport(a) && (accountFilter === "all" || a._id === accountFilter)) && (
                        <button
                            onClick={importHistory}
                            disabled={syncing}
                            title="Import older conversations from Facebook and Instagram"
                            className="btn flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 text-xs font-semibold disabled:opacity-60"
                        >
                            {syncing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
                            Import older messages
                        </button>
                    )}
                </div>}
            </div>

            {templateFor !== undefined && (
                <TemplateDialog
                    accounts={templateFor ? whatsappAccounts.filter((a) => a._id === templateFor.socialAccountId) : whatsappAccounts}
                    conversation={templateFor && { _id: templateFor._id, name: templateFor.participantName || "this person" }}
                    onClose={() => setTemplateFor(undefined)}
                    onSent={(id) => {
                        setTemplateFor(undefined);
                        message.success("The message was sent.");
                        void refreshList.current(true);
                        if (id === activeId) void loadThread(id, true);
                        else selectConversation(id);
                    }}
                />
            )}
            {!showComments && (listError || syncError) && (
                <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    {listError || syncError} {listError && <button onClick={() => loadConversations()} className="underline">Try again</button>}
                </div>
            )}
            {!showComments && accountIssues.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                        <b>Real-time messages are not active for: {accountIssues.map((a) => a.accountName).join(", ")}.</b>{" "}
                        {accountIssues[0].messagingIssue || "Open Connected Accounts → Manage → Refresh Token to activate."}{" "}
                        <Link href="/user/connected-accounts" className="underline font-semibold">Fix in Connected Accounts</Link>
                    </div>
                </div>
            )}

            {showComments ? <CommentsView workspaceId={workspaceId} /> : personal ? (
                <div className="card flex flex-col items-center text-center gap-3 px-5 py-12">
                    <Avatar name={selectedAccount.accountName} url={selectedAccount.profilePictureUrl} size={56} />
                    <h2 className="font-semibold">{selectedAccount.accountName}</h2>
                    <p className="text-sm text-slate-600 dark:text-zinc-300 max-w-md">Read personal chats in Messenger. To receive and reply here, connect a Facebook Page you manage and grant messaging access.</p>
                    <a href="https://www.facebook.com/messages/" target="_blank" rel="noopener noreferrer" className="rounded-full bg-blue-600 px-5 py-2 text-sm font-semibold text-white">Open Messenger</a>
                    <Link href="/user/connected-accounts" className="text-sm text-blue-700 underline">Manage Facebook Pages</Link>
                </div>
            ) : (
            <div className={`card overflow-hidden grid grid-cols-1 md:grid-cols-[minmax(260px,32%)_minmax(0,1fr)] min-h-[420px] md:h-[calc(100dvh-250px)] ${activeId ? "h-[calc(100dvh-98px)]" : "h-[calc(100dvh-250px)]"}`}>
                {/* Conversation list */}
                <div className={`border-r border-slate-100 dark:border-zinc-800 flex flex-col min-h-0 ${activeId ? "hidden md:flex" : "flex"}`}>
                    <div className="p-3 border-b border-slate-100 dark:border-zinc-800">
                        <h2 className="mb-3 px-1 text-xl font-bold text-slate-900 dark:text-zinc-100">Chats</h2>
                        <div className="relative">
                            <Search className="w-4 h-4 text-slate-500 dark:text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                value={search}
                                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                                placeholder="Search conversations"
                                aria-label="Search conversations"
                                className="w-full rounded-full bg-slate-100 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-2 focus:outline-blue-500 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-400"
                            />
                        </div>
                        <div role="group" aria-label="Filter chats" className="mt-3 flex gap-1.5">
                            {[{ label: "All", value: false }, { label: "Unread", value: true }].map((f) => (
                                <button key={f.label} type="button" aria-pressed={unreadOnly === f.value} onClick={() => { setUnreadOnly(f.value); setPage(1); }} className={`cursor-pointer rounded-full px-3 py-1.5 text-sm font-semibold transition-colors ${unreadOnly === f.value ? "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" : "text-slate-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}>{f.label}</button>
                            ))}
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-1.5">
                        {listLoading ? (
                            <div className="p-8 flex justify-center"><Spin /></div>
                        ) : conversations.length === 0 ? (
                            <div className="p-8 text-center text-slate-500 dark:text-zinc-400 space-y-2">
                                <MessageCircle className="w-8 h-8 mx-auto text-slate-300" />
                                <p className="text-sm font-semibold text-slate-600 dark:text-zinc-300">{debouncedSearch ? "No matches" : unreadOnly ? "You're all caught up" : "No conversations yet"}</p>
                                {!debouncedSearch && !unreadOnly && (
                                    <p className="text-xs">{hasUsable ? "When someone writes to you, it shows up here." : "Connect an account to receive messages."}</p>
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
                                        className={`w-full text-left px-2.5 py-2.5 flex cursor-pointer items-center gap-3 rounded-xl transition-colors ${active ? "bg-blue-50 dark:bg-blue-500/15" : "hover:bg-slate-50 dark:hover:bg-zinc-800/60"}`}
                                    >
                                        <Avatar name={c.participantName} url={c.participantAvatarUrl} size={48} />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className={`text-sm truncate ${unread ? "font-bold text-slate-900 dark:text-zinc-100" : "font-medium text-slate-700 dark:text-zinc-200"}`}>
                                                    {c.participantName || channelOf(c.platform).person}
                                                </span>
                                                <span className="text-[11px] text-slate-500 dark:text-zinc-400 shrink-0">{listTime(c.lastMessageAt)}</span>
                                            </div>
                                            <div className="flex items-center justify-between gap-2 mt-0.5">
                                                <span className={`text-xs truncate ${unread ? "text-slate-800 dark:text-zinc-100 font-medium" : "text-slate-500 dark:text-zinc-400"}`}>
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
                                                <span className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400"><ChannelIcon platform={c.platform} className="h-3 w-3" /><span className="truncate">{c.account.accountName}</span></span>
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
                        <div className="flex-1 flex flex-col items-center justify-center text-slate-500 dark:text-zinc-400 gap-2 p-8 text-center">
                            <MessageCircle className="w-10 h-10 text-slate-300 dark:text-zinc-600" />
                            <p className="text-sm font-semibold text-slate-600 dark:text-zinc-300">Select a conversation</p>
                        </div>
                    ) : (
                        <>
                            <div className="px-4 py-3 border-b border-slate-100 dark:border-zinc-800 flex items-center gap-3">
                                <button onClick={() => selectConversation(null)} className="btn md:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800" aria-label="Back to conversations">
                                    <ArrowLeft className="h-5 w-5 text-slate-700 dark:text-zinc-200" />
                                </button>
                                <Avatar name={activeConversation?.participantName} url={activeConversation?.participantAvatarUrl} size={36} />
                                <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-800 dark:text-zinc-100 truncate">{customer}</p>
                                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                                        <ChannelIcon platform={platform} className="h-3 w-3" /> {channel.label}
                                        {activeConversation?.platform === "whatsapp" && /^\d+$/.test(activeConversation.participantId) && ` · +${activeConversation.participantId}`}
                                        {windowLeft && <span className="flex items-center gap-1 ml-2"><Clock className="w-3 h-3" />{windowLeft}</span>}
                                    </p>
                                </div>
                            </div>

                            <div className="relative flex min-h-0 flex-1 flex-col">
                                <div ref={scrollRef} onScroll={onThreadScroll} tabIndex={0} role="region" aria-label={`Conversation with ${customer}`} className="flex-1 overflow-y-auto px-4 pb-4 pt-2 outline-none">
                                    {threadLoading ? (
                                        <div className="flex justify-center py-10"><Spin /></div>
                                    ) : (
                                        <>
                                            {hasMore ? (
                                                <div className="flex justify-center py-2">
                                                    <button onClick={loadOlder} disabled={loadingOlder} className="cursor-pointer rounded-full border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">
                                                        {loadingOlder ? "Loading…" : "Load older messages"}
                                                    </button>
                                                </div>
                                            ) : activeConversation && (
                                                <div className="flex flex-col items-center gap-1 pb-2 pt-8 text-center">
                                                    <Avatar name={activeConversation.participantName} url={activeConversation.participantAvatarUrl} size={72} />
                                                    <p className="mt-2 font-semibold text-slate-900 dark:text-zinc-100">{customer}</p>
                                                    <p className="text-sm text-slate-500 dark:text-zinc-400">{thread.length ? `Messaging ${pageName || "you"} on ${channel.label}` : "No messages in this conversation yet."}</p>
                                                </div>
                                            )}
                                            <MessageList platform={activeConversation?.platform} messages={thread} participant={{ name: activeConversation?.participantName, url: activeConversation?.participantAvatarUrl }} onRetry={retry} onDiscard={discard} />
                                        </>
                                    )}
                                </div>
                                {awayFromLatest && (
                                    <button aria-label="Jump to latest messages" title="Jump to latest messages" className="absolute bottom-3 left-1/2 flex h-10 w-10 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-slate-200 bg-white text-blue-600 shadow-md dark:border-zinc-700 dark:bg-zinc-800 dark:text-blue-400" onClick={() => {
                                        stickToBottom.current = true;
                                        setAwayFromLatest(false);
                                        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
                                    }}><ArrowDown className="h-5 w-5" /></button>
                                )}
                            </div>
                            <div className="border-t border-slate-100 dark:border-zinc-800">
                                {!canReply && !threadLoading ? (
                                    <div className="m-3 flex items-start gap-2 rounded-xl bg-slate-100 p-3 text-sm text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">
                                        <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                                        <div>
                                            <p>{channel.windowClosed} You can write to {firstName(activeConversation?.participantName) || "them"} again as soon as they message you{activeConversation?.platform === "whatsapp" ? ", or send an approved template now" : ""}.</p>
                                            {activeConversation?.platform === "whatsapp" && whatsappAccounts.some((a) => a._id === activeConversation.socialAccountId) && (
                                                <button type="button" onClick={() => setTemplateFor(activeConversation)} className="mt-2 flex cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 font-semibold text-white"><FileText className="h-4 w-4" />Send a template</button>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <Composer
                                        key={activeId}
                                        platform={platform}
                                        loadDraft={() => drafts.current[activeId] || ""}
                                        participantName={activeConversation?.participantName}
                                        pageName={pageName}
                                        disabled={!canReply}
                                        onDraft={(text) => { drafts.current[activeId] = text; }}
                                        onSend={send}
                                        onTyping={(typing) => { void inboxApi.setTyping(activeId, typing).catch(() => {}); }}
                                    />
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
