"use client";

import { useEffect, useState, useCallback, useRef, Suspense } from "react";
import { Modal, Switch, Input, App, Popconfirm, Tag, Spin } from "antd";
import {
    Share2,
    CheckCircle2,
    XCircle,
    Plus,
    RefreshCw,
    Settings,
    ShieldCheck,
    Search,
    Zap,
    Users,
    Lock,
    Check,
    AlertCircle,
} from "lucide-react";
import { FaXTwitter, FaLinkedin, FaFacebook, FaInstagram, FaYoutube, FaTiktok, FaPinterest, FaThreads, FaWhatsapp } from "react-icons/fa6";
import { socialAccountsApi, workspacesApi, getActiveWorkspaceId } from "@/lib/api";
import WhatsAppConnect from "./whatsapp-connect";
import { connectedMessage, openCenteredPopup, listenForOAuthResult, takeOAuthResult, type OAuthResult } from "@/lib/oauth-popup";

const PLATFORM_LABELS: Record<string, string> = {
    facebook: "Facebook",
    instagram: "Instagram",
    threads: "Threads",
    whatsapp: "WhatsApp",
    x: "X",
    linkedin: "LinkedIn",
    youtube: "YouTube",
    tiktok: "TikTok",
    pinterest: "Pinterest",
};

/** Their access tokens last hours and are renewed before every post, so an expiry date would only confuse. */
const RENEWS_ITSELF = new Set(["x", "youtube", "tiktok", "pinterest"]);
const platformLabel = (p?: string | null) => (p && PLATFORM_LABELS[p]) || (p ? p.toUpperCase() : "Account");

export interface SocialAccountCard {
    id: string; // Database ID or platform key
    dbId?: string; // MongoDB _id
    platform: string; // 'facebook' | 'instagram' | 'threads' | 'x' | 'linkedin' | 'youtube' | 'tiktok' | 'whatsapp'
    name: string;
    handle: string;
    connected: boolean;
    icon: any;
    color: string;
    badgeColor: string;
    date: string;
    followers: string;
    postsCount: number;
    autoPublish: boolean;
    autoSyncAnalytics: boolean;
    notifyErrors: boolean;
    tokenExpiry: string;
    status: 'active' | 'expired' | 'revoked' | 'error' | 'needs_reauth' | 'disconnected';
    lastError?: string;
    needsReconnect?: boolean;
    avatarUrl?: string;
    metadata?: Record<string, any>;
    /** Facebook: Pages connected together with the main account (each is its own connection). */
    facebookPages?: FacebookPageConnection[];
}

interface FacebookPageConnection {
    dbId: string;
    name: string;
    avatarUrl?: string;
    status: string;
}

interface FacebookUserIdentity {
    id: string;
    name: string;
    pictureUrl?: string;
}

/** Personal profile that authorized a Facebook connection (display only — Meta never allows publishing to profiles). */
function getFacebookUser(acc?: SocialAccountCard | null): FacebookUserIdentity | null {
    const user = acc?.platform === "facebook" ? acc.metadata?.facebookUser : null;
    return user && typeof user.name === "string" ? user : null;
}

/** The person's own (main) Facebook account connection, as opposed to a Page connection. */
function isFacebookProfileOnly(acc?: SocialAccountCard | null): boolean {
    return acc?.platform === "facebook" && acc.metadata?.connectionType === "profile";
}

function Avatar({ src, name, size = "md" }: { src?: string; name: string; size?: "sm" | "md" }) {
    const [failed, setFailed] = useState(false);
    const dims = size === "sm" ? "w-5 h-5 text-[9px]" : "w-9 h-9 text-xs";
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
    if (src && !failed) {
        return (
            // eslint-disable-next-line @next/next/no-img-element
            <img
                src={src}
                alt=""
                referrerPolicy="no-referrer"
                onError={() => setFailed(true)}
                className={`${dims} rounded-full object-cover ring-1 ring-zinc-200 dark:ring-zinc-700 shrink-0`}
            />
        );
    }
    return (
        <span className={`${dims} rounded-full bg-zinc-200 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-200 font-semibold flex items-center justify-center shrink-0`}>
            {initials}
        </span>
    );
}

const RECONNECT_STATUSES = ['needs_reauth', 'expired', 'error', 'revoked'];

const DEFAULT_PLATFORMS: SocialAccountCard[] = [
    {
        id: "facebook",
        platform: "facebook",
        name: "Facebook",
        handle: "Not connected",
        connected: false,
        icon: FaFacebook,
        color: "text-blue-600 bg-blue-50 border-blue-100",
        badgeColor: "border-blue-200 text-blue-600 bg-blue-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: true,
        autoSyncAnalytics: true,
        notifyErrors: true,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "instagram",
        platform: "instagram",
        name: "Instagram Professional",
        handle: "Not connected",
        connected: false,
        icon: FaInstagram,
        color: "text-pink-600 bg-pink-50 border-pink-100",
        badgeColor: "border-pink-200 text-pink-600 bg-pink-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: true,
        autoSyncAnalytics: true,
        notifyErrors: true,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "threads",
        platform: "threads",
        name: "Threads Profile",
        handle: "Not connected",
        connected: false,
        icon: FaThreads,
        color: "text-zinc-800 bg-zinc-100 border-zinc-200",
        badgeColor: "border-zinc-300 text-zinc-800 bg-zinc-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: true,
        autoSyncAnalytics: true,
        notifyErrors: true,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "whatsapp",
        platform: "whatsapp",
        name: "WhatsApp Business",
        handle: "Not connected",
        connected: false,
        icon: FaWhatsapp,
        color: "text-emerald-600 bg-emerald-50 border-emerald-100",
        badgeColor: "border-emerald-200 text-emerald-600 bg-emerald-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: true,
        autoSyncAnalytics: true,
        notifyErrors: true,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "x",
        platform: "x",
        name: "X",
        handle: "Not connected",
        connected: false,
        icon: FaXTwitter,
        color: "text-zinc-800 bg-zinc-100 border-zinc-200",
        badgeColor: "border-sky-200 text-sky-600 bg-sky-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: true,
        autoSyncAnalytics: true,
        notifyErrors: true,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "linkedin",
        platform: "linkedin",
        name: "LinkedIn Profile",
        handle: "Not connected",
        connected: false,
        icon: FaLinkedin,
        color: "text-blue-700 bg-blue-50 border-blue-100",
        badgeColor: "border-blue-200 text-blue-700 bg-blue-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: true,
        autoSyncAnalytics: true,
        notifyErrors: true,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "youtube",
        platform: "youtube",
        name: "YouTube Channel",
        handle: "Not connected",
        connected: false,
        icon: FaYoutube,
        color: "text-red-600 bg-red-50 border-red-100",
        badgeColor: "border-red-200 text-red-600 bg-red-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: false,
        autoSyncAnalytics: false,
        notifyErrors: false,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "tiktok",
        platform: "tiktok",
        name: "TikTok Creator",
        handle: "Not connected",
        connected: false,
        icon: FaTiktok,
        color: "text-slate-800 bg-slate-100 border-slate-200",
        badgeColor: "border-slate-200 text-slate-700 bg-slate-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: false,
        autoSyncAnalytics: false,
        notifyErrors: false,
        tokenExpiry: "Never",
        status: "disconnected",
    },
    {
        id: "pinterest",
        platform: "pinterest",
        name: "Pinterest",
        handle: "Not connected",
        connected: false,
        icon: FaPinterest,
        color: "text-red-700 bg-red-50 border-red-100",
        badgeColor: "border-red-200 text-red-700 bg-red-50",
        date: "Not connected",
        followers: "0",
        postsCount: 0,
        autoPublish: false,
        autoSyncAnalytics: false,
        notifyErrors: false,
        tokenExpiry: "Never",
        status: "disconnected",
    },
];

function ConnectedAccountsInner() {
    const { message } = App.useApp();
    const [accounts, setAccounts] = useState<SocialAccountCard[]>(DEFAULT_PLATFORMS);
    const [isLoading, setIsLoading] = useState(false);
    /** Platforms this installation has credentials for; undefined until known. */
    const [available, setAvailable] = useState<Set<string>>();
    const [searchTerm, setSearchTerm] = useState("");
    const [filterTab, setFilterTab] = useState<"all" | "connected" | "disconnected">("all");

    // Modal state for Connect Account
    const [connectModalAccount, setConnectModalAccount] = useState<SocialAccountCard | null>(null);
    const [isConnecting, setIsConnecting] = useState(false);

    // Modal state for Manage Account
    const [manageModalAccount, setManageModalAccount] = useState<SocialAccountCard | null>(null);
    const [isRefreshingToken, setIsRefreshingToken] = useState(false);

    const [currentWorkspaceId, setCurrentWorkspaceId] = useState<string>(getActiveWorkspaceId());

    const getOrFetchWorkspaceId = useCallback(async () => {
        let wsId = getActiveWorkspaceId();
        if (!wsId || wsId === "default-workspace" || wsId === "[object Object]") {
            try {
                const workspaces = await workspacesApi.getWorkspaces();
                if (workspaces && workspaces.length > 0) {
                    const first = workspaces[0];
                    const id = typeof first === "object" ? first._id : first;
                    if (typeof id === "string" && id.length === 24) {
                        wsId = id;
                        setCurrentWorkspaceId(wsId);
                        localStorage.setItem("active_workspace_id", wsId);
                        localStorage.setItem("activeWorkspaceId", wsId);
                    }
                }
            } catch (err) {
                console.log("Could not auto-fetch workspaces:", err);
            }
        }
        return typeof wsId === "string" && wsId !== "[object Object]" ? wsId : "";
    }, []);

    // Fetch accounts from Backend API
    const loadAccounts = useCallback(async () => {
        setIsLoading(true);
        try {
            const wsId = await getOrFetchWorkspaceId();
            const [liveAccounts, platforms] = await Promise.all([socialAccountsApi.getAccounts(wsId), socialAccountsApi.getPlatforms()]);
            setAvailable(new Set(platforms.filter((p) => p.available).map((p) => p.platform)));

            setAccounts(() => {
                return DEFAULT_PLATFORMS.flatMap((template) => {
                    const matches = liveAccounts.filter(
                        (a) => a.platform?.toLowerCase() === template.platform.toLowerCase()
                    );
                    // Facebook: the card is the person's main account; Pages connected with it are listed under it.
                    const isFbPage = (a: { metadata?: { connectionType?: string } }) =>
                        template.platform === "facebook" && a.metadata?.connectionType !== "profile";
                    const primaryCandidates = template.platform === "facebook" && matches.some((a) => !isFbPage(a))
                        ? matches.filter((a) => !isFbPage(a))
                        : matches;
                    // Prefer a healthy connection when several exist for the platform.
                    const match = primaryCandidates.find((a) => a.status === "active") || primaryCandidates[0];
                    const facebookPages: FacebookPageConnection[] = template.platform === "facebook"
                        ? matches
                            .filter((a) => isFbPage(a) && a._id !== match?._id)
                            .map((a) => ({ dbId: a._id, name: a.accountName, avatarUrl: a.profilePictureUrl, status: a.status }))
                        : [];

                    // Every other account of the platform gets its own card (Facebook Pages are listed under the main account).
                    const shown = !match ? [] : template.platform === "facebook" ? [match] : [match, ...matches.filter((a) => a._id !== match._id)];
                    if (shown.length) {
                        return shown.map((match, index) => ({
                            ...template,
                            id: index ? match._id : template.id,
                            dbId: match._id,
                            handle: match.username
                                ? template.platform === "whatsapp" ? `${match.accountName} · ${match.username}` : `@${match.username}`
                                : (template.platform === "facebook" && match.metadata?.facebookUser?.name) || match.accountName,
                            connected: match.status === "active",
                            followers: match.followersCount ? `${match.followersCount.toLocaleString()}` : "0",
                            postsCount: match.postsCount || 0,
                            autoPublish: match.autoPublish ?? true,
                            autoSyncAnalytics: match.autoSyncAnalytics ?? true,
                            notifyErrors: match.notifyErrors ?? true,
                            tokenExpiry: RENEWS_ITSELF.has(template.platform)
                                ? "Renews itself"
                                : match.tokenExpiresAt
                                ? `${Math.max(0, Math.ceil((new Date(match.tokenExpiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))} days remaining`
                                : "Permanent",
                            status: match.status,
                            date: `Connected ${new Date(match.createdAt || Date.now()).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`,
                            lastError: match.lastError,
                            needsReconnect: RECONNECT_STATUSES.includes(match.status),
                            avatarUrl: match.profilePictureUrl,
                            metadata: match.metadata,
                            facebookPages,
                        }));
                    }
                    return [template];
                });
            });
        } catch (error: any) {
            message.error(`Could not load your connected accounts: ${error.message}`);
        } finally {
            setIsLoading(false);
        }
    }, [getOrFetchWorkspaceId, message]);

    useEffect(() => {
        loadAccounts();
    }, [loadAccounts]);

    // Open Connect Modal
    const handleOpenConnect = (acc: SocialAccountCard) => {
        setConnectModalAccount(acc);
    };

    // Popup OAuth session: listener for the current attempt + watcher for the popup being closed.
    const oauthSessionRef = useRef<{ unsubscribe: () => void; watcher?: number; popup?: Window } | null>(null);
    const [awaitingPopup, setAwaitingPopup] = useState(false);

    const endOAuthSession = useCallback(() => {
        const session = oauthSessionRef.current;
        if (!session) return;
        session.unsubscribe();
        if (session.watcher) window.clearInterval(session.watcher);
        oauthSessionRef.current = null;
        setAwaitingPopup(false);
    }, []);

    useEffect(() => endOAuthSession, [endOAuthSession]);

    const handleOAuthResult = useCallback((result: OAuthResult) => {
        endOAuthSession();
        setIsConnecting(false);
        const label = platformLabel(result.platform);

        if (result.status === "success") {
            setConnectModalAccount(null);
            message.success({
                content: connectedMessage(label, result.accountName, result.connectionType, result.pagesConnected || 0),
                duration: 6,
            });
            loadAccounts();
        } else if (result.status === "cancelled") {
            message.info("Connection cancelled. No changes were made.");
        } else {
            message.error({ content: `Connection failed: ${result.message || "Please try again."}`, duration: 8 });
        }
    }, [endOAuthSession, loadAccounts, message]);

    // Result of a connection made without a popup, in this same tab.
    useEffect(() => {
        const result = takeOAuthResult();
        if (result) handleOAuthResult(result);
    }, [handleOAuthResult]);

    // Start OAuth: compact popup when allowed, full-page redirect as a fallback.
    const handleConfirmConnect = async () => {
        if (!connectModalAccount) return;
        const platform = connectModalAccount.platform;
        endOAuthSession();
        setIsConnecting(true);

        // Must open synchronously inside the click handler, before any await, or browsers block it.
        const popup = openCenteredPopup("creator-stack-oauth");

        try {
            const wsId = await getOrFetchWorkspaceId();
            const frontendUrl = typeof window !== "undefined" ? window.location.origin : undefined;
            const data = await socialAccountsApi.getOAuthUrl(platform, wsId, frontendUrl, popup ? "popup" : "page");
            if (!data?.authUrl) throw new Error("No authorization URL returned by server.");

            if (!popup) {
                // Popup blocked: classic full-page redirect; the result comes back through /oauth/complete.
                message.loading(`Redirecting to ${platformLabel(platform)}…`, 1.5);
                window.location.href = data.authUrl;
                return;
            }
            if (popup.closed) {
                // User closed the window while we were preparing the URL.
                setIsConnecting(false);
                return;
            }

            const unsubscribe = listenForOAuthResult(handleOAuthResult);
            popup.location.href = data.authUrl;
            popup.focus();

            // Re-enable the button when the window is closed without finishing. The listener stays
            // active: some providers isolate the popup (COOP), which makes `closed` read true early.
            const watcher = window.setInterval(() => {
                if (popup.closed) {
                    window.clearInterval(watcher);
                    setIsConnecting(false);
                    setAwaitingPopup(false);
                }
            }, 600);
            oauthSessionRef.current = { unsubscribe, watcher, popup };
            setAwaitingPopup(true);
        } catch (error: any) {
            popup?.close();
            message.error(`OAuth initialization failed: ${error.message}`);
            setIsConnecting(false);
        }
    };

    const handleFocusPopup = () => {
        const popup = oauthSessionRef.current?.popup;
        if (popup && !popup.closed) popup.focus();
    };

    // Toggle setting in Manage modal
    const handleToggleSetting = async (field: "autoPublish" | "autoSyncAnalytics" | "notifyErrors", val: boolean) => {
        if (!manageModalAccount) return;
        const updated = { ...manageModalAccount, [field]: val };
        setManageModalAccount(updated);
        setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));

        if (manageModalAccount.dbId) {
            try {
                await socialAccountsApi.updateAccount(manageModalAccount.dbId, { [field]: val });
                message.success("Account preferences updated successfully");
            } catch (error: any) {
                message.error(`Failed to update setting: ${error.message}`);
            }
        } else {
            message.success("Settings updated");
        }
    };

    // Refresh OAuth Token
    const handleRefreshToken = async () => {
        if (!manageModalAccount?.dbId) {
            message.info("Account is not connected to a live backend database.");
            return;
        }

        setIsRefreshingToken(true);
        try {
            const refreshed = await socialAccountsApi.refreshToken(manageModalAccount.dbId);
            setManageModalAccount((prev) =>
                prev ? { ...prev, metadata: refreshed?.metadata ?? prev.metadata, status: "active", connected: true, needsReconnect: false } : prev
            );
            message.success("OAuth Token refreshed & verified with platform!");
            loadAccounts();
        } catch (error: any) {
            message.error(`Token refresh failed: ${error.message}`);
        } finally {
            setIsRefreshingToken(false);
        }
    };

    // Disconnect one Facebook Page (the main Facebook account stays connected)
    const handleDisconnectPage = async (page: FacebookPageConnection) => {
        try {
            await socialAccountsApi.disconnectAccount(page.dbId);
            message.info(`${page.name} disconnected`);
            setManageModalAccount((prev) =>
                prev ? { ...prev, facebookPages: (prev.facebookPages || []).filter((p) => p.dbId !== page.dbId) } : prev,
            );
            loadAccounts();
        } catch (error: any) {
            message.error(`Failed to disconnect ${page.name}: ${error.message}`);
        }
    };

    // Disconnect Account
    const handleDisconnect = async (acc: SocialAccountCard) => {
        if (acc.dbId) {
            try {
                await socialAccountsApi.disconnectAccount(acc.dbId);
                message.info(`${acc.name} disconnected successfully`);
                loadAccounts();
            } catch (error: any) {
                message.error(`Failed to disconnect: ${error.message}`);
            }
        } else {
            setAccounts((prev) =>
                prev.map((item) =>
                    item.id === acc.id
                        ? {
                            ...item,
                            connected: false,
                            date: "Not connected",
                            followers: "0",
                            postsCount: 0,
                            tokenExpiry: "Never",
                            status: "disconnected",
                        }
                        : item
                )
            );
            message.info(`${acc.name} has been disconnected`);
        }

        if (manageModalAccount?.id === acc.id) {
            setManageModalAccount(null);
        }
    };

    // Filtered list
    const filteredAccounts = accounts.filter((acc) => {
        const matchesSearch =
            acc.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
            acc.handle.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesTab =
            filterTab === "all" ||
            (filterTab === "connected" && acc.connected) ||
            (filterTab === "disconnected" && !acc.connected);
        return matchesSearch && matchesTab;
    });

    const activeCount = accounts.filter((a) => a.connected).length;
    const platformCount = new Set(accounts.filter((a) => a.connected).map((a) => a.platform)).size;
    const attentionCount = accounts.filter((a) => a.needsReconnect).length;

    const metricsData = [
        {
            title: "Platforms",
            value: `${platformCount} / ${DEFAULT_PLATFORMS.length}`,
            subtitle: "With a connected account",
            icon: Share2,
            iconColor: "text-purple-600 bg-purple-50",
        },
        {
            title: "Active accounts",
            value: `${activeCount}`,
            subtitle: "Connected and working",
            icon: Zap,
            iconColor: "text-emerald-600 bg-emerald-50",
        },
        {
            title: "Need attention",
            value: `${attentionCount}`,
            subtitle: attentionCount ? "Reconnect to keep posting" : "Every connection is working",
            icon: ShieldCheck,
            iconColor: "text-blue-600 bg-blue-50",
        },
        {
            title: "Access keys",
            value: "Encrypted",
            subtitle: "Stored encrypted, never shown",
            icon: Lock,
            iconColor: "text-amber-600 bg-amber-50",
        },
    ];

    return (
        <div className="space-y-6">
            {/* Top Banner */}
            <div className="bg-gradient-to-r from-purple-900 via-indigo-900 to-slate-900 rounded-2xl p-6 md:p-8 text-white shadow-xl flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                <div>
                    <div className="flex items-center gap-2 mb-2">
                        <span className="px-3 py-1 text-xs font-semibold uppercase tracking-wider bg-purple-500/30 text-purple-300 rounded-full border border-purple-400/30">
                            Connections
                        </span>
                    </div>
                    <h1 className="text-2xl md:text-3xl font-bold">Connected accounts</h1>
                    <p className="text-purple-200/80 text-sm mt-1 max-w-xl">
                        Connect your social accounts once, then write, schedule and publish to all of them from one place.
                    </p>
                </div>
                <button
                    onClick={loadAccounts}
                    disabled={isLoading}
                    className="btn flex items-center gap-2 px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-sm font-medium transition-all backdrop-blur-sm border border-white/10 active:scale-95"
                >
                    <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                    Sync Status
                </button>
            </div>

            {/* Metrics Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {metricsData.map((metric, i) => {
                    const Icon = metric.icon;
                    return (
                        <div key={i} className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
                            <div className="flex items-center justify-between">
                                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                                    {metric.title}
                                </span>
                                <div className={`p-2 rounded-xl ${metric.iconColor}`}>
                                    <Icon className="w-5 h-5" />
                                </div>
                            </div>
                            <div className="mt-3">
                                <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">{metric.value}</div>
                                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">{metric.subtitle}</p>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Search & Filter Bar */}
            <div className="flex flex-col sm:flex-row justify-between items-center gap-4 bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-zinc-200/80 dark:border-zinc-800">
                <div className="relative w-full sm:w-80">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
                    <Input
                        placeholder="Search connected accounts..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-9 bg-zinc-50 dark:bg-zinc-800/50 border-zinc-200 dark:border-zinc-700 rounded-xl"
                    />
                </div>

                <div className="flex items-center gap-1.5 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-xl w-full sm:w-auto">
                    {(["all", "connected", "disconnected"] as const).map((tab) => (
                        <button
                            key={tab}
                            onClick={() => setFilterTab(tab)}
                            className={"btn " + (`flex-1 sm:flex-none px-4 py-1.5 text-xs font-medium rounded-lg transition-all capitalize ${filterTab === tab
                                ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-sm font-semibold"
                                : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                                }`)}
                        >
                            {tab}
                        </button>
                    ))}
                </div>
            </div>

            {/* Grid of Accounts */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {filteredAccounts.map((account) => {
                    const Icon = account.icon;
                    return (
                        <div
                            key={account.id}
                            className={`relative bg-white dark:bg-zinc-900 border rounded-2xl p-5 flex flex-col justify-between transition-all duration-200 hover:shadow-lg ${account.connected
                                ? "border-zinc-200/80 dark:border-zinc-800"
                                : "border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/50 dark:bg-zinc-900/40"
                                }`}
                        >
                            {/* Card Header */}
                            <div>
                                <div className="flex items-start justify-between">
                                    <div className={`p-3 rounded-2xl ${account.color}`}>
                                        <Icon className="w-6 h-6" />
                                    </div>
                                    <Tag
                                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium border ${account.connected
                                            ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800"
                                            : account.needsReconnect
                                                ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800"
                                                : "bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700"
                                            }`}
                                    >
                                        {account.connected ? "Active" : account.needsReconnect ? "Reconnect needed" : "Not Linked"}
                                    </Tag>
                                </div>

                                <div className="mt-4">
                                    <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{account.name}</h3>
                                    <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-0.5 truncate">
                                        {account.handle}
                                    </p>
                                    {account.connected && account.platform === "facebook" && (() => {
                                        // Facebook connects the person's own account: show who is connected, nothing else.
                                        const fbUser = getFacebookUser(account);
                                        if (!fbUser) return null;
                                        const pageCount = account.facebookPages?.length || 0;
                                        return (
                                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                                <span className="inline-flex items-center gap-1.5 max-w-full pl-0.5 pr-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-[11px] text-zinc-600 dark:text-zinc-300">
                                                    <Avatar src={fbUser.pictureUrl} name={fbUser.name} size="sm" />
                                                    <span className="truncate">Main account</span>
                                                </span>
                                                {pageCount > 0 && (
                                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                                                        + {pageCount} Page{pageCount === 1 ? "" : "s"}
                                                    </span>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </div>

                                {/* Stats & Info */}
                                {account.connected ? (
                                    <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800/80 grid grid-cols-2 gap-2 text-left">
                                        <div>
                                            {account.platform === "whatsapp" ? (
                                                <>
                                                    <span className="text-[10px] uppercase text-zinc-400 font-semibold tracking-wider">Used for</span>
                                                    <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Inbox</p>
                                                </>
                                            ) : isFacebookProfileOnly(account) ? (
                                                <>
                                                    <span className="text-[10px] uppercase text-zinc-400 font-semibold tracking-wider">Account</span>
                                                    <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Personal</p>
                                                </>
                                            ) : (
                                                <>
                                                    <span className="text-[10px] uppercase text-zinc-400 font-semibold tracking-wider">Followers</span>
                                                    <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100">{account.followers}</p>
                                                </>
                                            )}
                                        </div>
                                        <div>
                                            <span className="text-[10px] uppercase text-zinc-400 font-semibold tracking-wider">Token Expiry</span>
                                            <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{account.tokenExpiry}</p>
                                        </div>
                                    </div>
                                ) : account.needsReconnect ? (
                                    <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800/80 flex items-start gap-1.5">
                                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 mt-0.5 shrink-0" />
                                        <p className="text-xs text-amber-700 dark:text-amber-400 line-clamp-3">
                                            {account.lastError || "The platform revoked access. Reconnect to keep publishing."}
                                        </p>
                                    </div>
                                ) : (
                                    <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800/80">
                                        <p className="text-xs text-zinc-400 dark:text-zinc-500">
                                            {available && !available.has(account.platform)
                                                ? "Not available yet. The site owner has to set this platform up first."
                                                : account.platform === "whatsapp" ? "Connect a number to answer messages in the Inbox." : "Connect this account to publish to it."}
                                        </p>
                                    </div>
                                )}
                            </div>

                            {/* Card Actions */}
                            <div className="mt-5 pt-3 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center gap-2">
                                {account.connected ? (
                                    <>
                                        <button
                                            onClick={() => setManageModalAccount(account)}
                                            className="btn flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium rounded-xl transition-colors"
                                        >
                                            <Settings className="w-3.5 h-3.5" />
                                            Manage
                                        </button>
                                        <Popconfirm
                                            title="Disconnect Account"
                                            description={`Are you sure you want to disconnect ${account.name}?`}
                                            onConfirm={() => handleDisconnect(account)}
                                            okText="Yes, Disconnect"
                                            cancelText="Cancel"
                                            okButtonProps={{ danger: true }}
                                        >
                                            <button aria-label={`Disconnect ${account.name}`} className="btn p-2 text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-xl transition-colors">
                                                <XCircle className="w-4 h-4" />
                                            </button>
                                        </Popconfirm>
                                    </>
                                ) : (
                                    <button
                                        onClick={() => handleOpenConnect(account)}
                                        disabled={!available?.has(account.platform)}
                                        className="btn disabled:opacity-50 disabled:cursor-not-allowed w-full flex items-center justify-center gap-1.5 py-2 px-4 bg-purple-600 hover:bg-purple-700 text-white text-xs font-medium rounded-xl transition-colors shadow-sm active:scale-95"
                                    >
                                        {account.needsReconnect ? <RefreshCw className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                                        {account.needsReconnect ? "Reconnect" : "Connect"} {platformLabel(account.platform)}
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Connect Modal */}
            <Modal
                title={
                    <div className="flex items-center gap-2">
                        {connectModalAccount && (
                            <div className={`p-2 rounded-lg ${connectModalAccount.color}`}>
                                <connectModalAccount.icon className="w-5 h-5" />
                            </div>
                        )}
                        <span>Connect {connectModalAccount?.name}</span>
                    </div>
                }
                open={!!connectModalAccount}
                onCancel={() => setConnectModalAccount(null)}
                footer={null}
                centered
                destroyOnHidden
            >
                {connectModalAccount?.platform === "whatsapp" ? (
                    <WhatsAppConnect
                        getWorkspaceId={getOrFetchWorkspaceId}
                        onCancel={() => setConnectModalAccount(null)}
                        onConnected={(name, warning) => {
                            setConnectModalAccount(null);
                            if (warning) message.warning({ content: `${name} is connected, but messages cannot arrive yet: ${warning}`, duration: 10 });
                            else message.success(`${name} is connected. New messages will appear in your Inbox.`);
                            loadAccounts();
                        }}
                    />
                ) : <div className="space-y-4 py-3">
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">
                        A secure {platformLabel(connectModalAccount?.platform)} window will open. If you&apos;re already signed in to{" "}
                        {connectModalAccount?.platform === "facebook" || connectModalAccount?.platform === "instagram" ? "Facebook" : "the platform"} in this
                        browser, you&apos;ll just confirm with one click. We request permissions to publish content and sync analytics.
                    </p>

                    {connectModalAccount?.platform === "facebook" && (
                        <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900 rounded-xl p-3.5 text-xs text-blue-900 dark:text-blue-200 space-y-1.5">
                            <span className="font-semibold block">How it works:</span>
                            <p>1. Continue as <b>your main Facebook account</b> — this is always connected.</p>
                            <p>2. Optional: tick any <b>Pages</b> you manage. They are connected too and posted to automatically.</p>
                            <p>3. You can remove Pages or disconnect at any time from this page.</p>
                        </div>
                    )}

                    <div className="bg-purple-50 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-900 rounded-xl p-3.5 flex items-start gap-3">
                        <ShieldCheck className="w-5 h-5 text-purple-600 mt-0.5 shrink-0" />
                        <div className="text-xs text-purple-900 dark:text-purple-200">
                            <span className="font-semibold block">Your password stays with the platform</span>
                            We only receive an access key, store it encrypted, and you can disconnect at any time.
                        </div>
                    </div>

                    {isConnecting && awaitingPopup && (
                        <div className="flex items-center gap-3 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/50">
                            <RefreshCw className="w-4 h-4 text-purple-600 animate-spin shrink-0" />
                            <div className="flex-1 text-xs text-zinc-700 dark:text-zinc-300">
                                <span className="font-semibold block">Waiting for you to finish in the {platformLabel(connectModalAccount?.platform)} window…</span>
                                <span className="text-zinc-500">Can&apos;t see it? It may be behind this window.</span>
                            </div>
                            <button
                                onClick={handleFocusPopup}
                                className="btn px-3 py-1.5 text-xs font-medium bg-white dark:bg-zinc-700 border border-zinc-300 dark:border-zinc-600 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-600"
                            >
                                Show window
                            </button>
                        </div>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                        <button
                            onClick={() => setConnectModalAccount(null)}
                            className="btn px-4 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-xl transition-colors"
                        >
                            Cancel
                        </button>
                        <button
                            onClick={handleConfirmConnect}
                            disabled={isConnecting}
                            className="btn flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-50"
                        >
                            {isConnecting ? (
                                <>
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                    Connecting...
                                </>
                            ) : (
                                <>
                                    {connectModalAccount?.platform === "facebook" ? <FaFacebook className="w-3.5 h-3.5" /> : <Zap className="w-3.5 h-3.5" />}
                                    {connectModalAccount?.platform === "facebook" ? "Continue with Facebook" : "Authorize & Connect"}
                                </>
                            )}
                        </button>
                    </div>
                </div>}
            </Modal>

            {/* Manage Modal */}
            <Modal
                title={
                    <div className="flex items-center gap-2">
                        {manageModalAccount && (
                            <div className={`p-2 rounded-lg ${manageModalAccount.color}`}>
                                <manageModalAccount.icon className="w-5 h-5" />
                            </div>
                        )}
                        <span>Manage {manageModalAccount?.name}</span>
                    </div>
                }
                open={!!manageModalAccount}
                onCancel={() => setManageModalAccount(null)}
                footer={null}
                centered
            >
                {manageModalAccount && (
                    <div className="space-y-4 py-3">
                        {/* Account Overview */}
                        {(() => {
                            const fbUser = getFacebookUser(manageModalAccount);
                            if (!fbUser) {
                                return (
                                    <div className="bg-zinc-50 dark:bg-zinc-800/50 p-4 rounded-xl border border-zinc-200 dark:border-zinc-700 flex items-center justify-between">
                                        <div>
                                            <h4 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">{manageModalAccount.name}</h4>
                                            <p className="text-xs text-zinc-500 font-mono">{manageModalAccount.handle}</p>
                                        </div>
                                        <Tag color="green" className="rounded-full px-2.5">Active</Tag>
                                    </div>
                                );
                            }

                            const profileOnly = isFacebookProfileOnly(manageModalAccount);
                            const pages = manageModalAccount.facebookPages || [];
                            const discovered: { id?: string; name?: string; connected?: boolean }[] =
                                manageModalAccount.metadata?.discoveredPages || [];
                            const notPostable = discovered.filter((p) => p?.name && p.connected === false);
                            const reconnect = () => {
                                const acc = manageModalAccount;
                                setManageModalAccount(null);
                                handleOpenConnect(acc);
                            };

                            return (
                                <div className="rounded-xl border border-zinc-200 dark:border-zinc-700 overflow-hidden">
                                    <div className="flex items-center gap-3 p-3.5 bg-zinc-50 dark:bg-zinc-800/50">
                                        <Avatar src={fbUser.pictureUrl} name={fbUser.name} />
                                        <div className="min-w-0 flex-1">
                                            <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400 block">Main Facebook account</span>
                                            <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate block">{fbUser.name}</span>
                                        </div>
                                        <Tag color={profileOnly ? "green" : "orange"} className="rounded-full px-2.5 m-0">
                                            {profileOnly ? "Connected" : "Reconnect needed"}
                                        </Tag>
                                    </div>
                                    <div className="px-3.5 py-2.5 border-t border-zinc-200 dark:border-zinc-700 text-[11px] text-zinc-500 dark:text-zinc-400">
                                        {profileOnly
                                            ? "Posts to your main account are prepared here and confirmed by you in Facebook with one click (Facebook doesn't let apps post to personal accounts automatically)."
                                            : "This is an older Page-only connection. Reconnect Facebook to add your main account."}
                                    </div>

                                    <div className="border-t border-zinc-200 dark:border-zinc-700">
                                        <div className="flex items-center justify-between px-3.5 pt-3 pb-1.5">
                                            <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
                                                Pages · published automatically
                                            </span>
                                            <button
                                                type="button"
                                                onClick={reconnect}
                                                className="btn text-[11px] font-semibold text-blue-600 hover:underline"
                                            >
                                                {pages.length > 0 ? "Add or change Pages" : "Add Pages"}
                                            </button>
                                        </div>
                                        {pages.length === 0 ? (
                                            <p className="px-3.5 pb-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                                                No Pages connected. Click &ldquo;Add Pages&rdquo; and tick the Pages you manage in Facebook&apos;s dialog.
                                            </p>
                                        ) : (
                                            <ul className="pb-1.5">
                                                {pages.map((p) => (
                                                    <li key={p.dbId} className="flex items-center gap-3 px-3.5 py-2">
                                                        <Avatar src={p.avatarUrl} name={p.name} size="sm" />
                                                        <span className="text-sm text-zinc-800 dark:text-zinc-200 truncate flex-1">{p.name}</span>
                                                        {RECONNECT_STATUSES.includes(p.status) ? (
                                                            <Tag color="orange" className="rounded-full m-0">Reconnect</Tag>
                                                        ) : (
                                                            <Tag color="green" className="rounded-full m-0">Active</Tag>
                                                        )}
                                                        <Popconfirm
                                                            title={`Disconnect ${p.name}?`}
                                                            description="Scheduled posts to this Page won't be published."
                                                            okText="Disconnect"
                                                            okButtonProps={{ danger: true }}
                                                            onConfirm={() => handleDisconnectPage(p)}
                                                        >
                                                            <button type="button" className="btn text-[11px] text-red-600 hover:underline">Remove</button>
                                                        </Popconfirm>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                        {notPostable.length > 0 && (
                                            <p className="px-3.5 pb-3 text-[11px] text-amber-700 dark:text-amber-400">
                                                Not connected (you can&apos;t create posts there): {notPostable.map((p) => p.name).join(", ")}.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Token Health */}
                        {manageModalAccount.platform !== "whatsapp" && <div className="flex items-center justify-between p-3.5 bg-zinc-50 dark:bg-zinc-800/50 rounded-xl border border-zinc-200 dark:border-zinc-700">
                            <div>
                                <span className="text-xs font-semibold block text-zinc-800 dark:text-zinc-200">OAuth Access Token</span>
                                <span className="text-[11px] text-zinc-500">{manageModalAccount.tokenExpiry}</span>
                            </div>
                            <button
                                onClick={handleRefreshToken}
                                disabled={isRefreshingToken}
                                className="btn flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-600 text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-600 rounded-lg text-xs font-medium transition-all"
                            >
                                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingToken ? 'animate-spin' : ''}`} />
                                Refresh Token
                            </button>
                        </div>}

                        {/* Inbox / webhook health. Instagram takes part once messaging is switched on for this installation. */}
                        {((manageModalAccount.platform === "facebook" && !isFacebookProfileOnly(manageModalAccount)) || manageModalAccount.platform === "whatsapp"
                            || (manageModalAccount.platform === "instagram" && manageModalAccount.metadata?.webhooksSubscribed !== undefined)) && (() => {
                            const meta = manageModalAccount.metadata || {};
                            const missing: string[] = Array.isArray(meta.missingMessagingPermissions) ? meta.missingMessagingPermissions : [];
                            const enabled = meta.webhooksSubscribed === true && missing.length === 0;
                            return (
                                <div className={`p-3.5 rounded-xl border ${enabled
                                    ? "bg-emerald-50 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900"
                                    : "bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-900"}`}
                                >
                                    <span className="text-xs font-semibold block text-zinc-800 dark:text-zinc-200">
                                        Inbox & notifications: {enabled ? "Active" : "Not active"}
                                    </span>
                                    <span className="text-[11px] text-zinc-600 dark:text-zinc-400 block mt-0.5">
                                        {enabled
                                            ? "New messages arrive in your Inbox and notifications in real time."
                                            : manageModalAccount.platform === "whatsapp" ? meta.webhookError
                                            : missing.length > 0
                                                ? `Missing permissions: ${missing.join(", ")}. Disconnect and reconnect, keeping all permissions on.`
                                                : meta.webhookError
                                                    ? `${meta.webhookError} Click "Refresh Token" to retry.`
                                                    : "Click \"Refresh Token\" to activate."}
                                    </span>
                                </div>
                            );
                        })()}

                        {/* Settings Toggles */}
                        <div className="space-y-3 pt-2">
                            <h5 className="text-xs font-bold uppercase tracking-wider text-zinc-400">{manageModalAccount.platform === "whatsapp" ? "Alerts" : "Analytics & alerts"}</h5>

                            {manageModalAccount.platform !== "whatsapp" && <>
                            <div className="flex items-center justify-between py-1">
                                <div>
                                    <span className="text-xs font-medium block text-zinc-800 dark:text-zinc-200">Auto Sync Analytics</span>
                                    <span className="text-[11px] text-zinc-400">Save followers, views and engagement every day for your history charts</span>
                                </div>
                                <Switch
                                    checked={manageModalAccount.autoSyncAnalytics}
                                    onChange={(v) => handleToggleSetting("autoSyncAnalytics", v)}
                                />
                            </div></>}

                            <div className="flex items-center justify-between py-1">
                                <div>
                                    <span className="text-xs font-medium block text-zinc-800 dark:text-zinc-200">Failure & Disconnect Alerts</span>
                                    <span className="text-[11px] text-zinc-400">Send in-app notifications if token expires</span>
                                </div>
                                <Switch
                                    checked={manageModalAccount.notifyErrors}
                                    onChange={(v) => handleToggleSetting("notifyErrors", v)}
                                />
                            </div>
                        </div>

                        {/* Footer Disconnect Button */}
                        <div className="pt-4 border-t border-zinc-100 dark:border-zinc-700/80 flex justify-between items-center">
                            <Popconfirm
                                title="Disconnect Account"
                                description="Are you sure you want to disconnect this platform?"
                                onConfirm={() => handleDisconnect(manageModalAccount)}
                                okText="Yes, Disconnect"
                                cancelText="Cancel"
                                okButtonProps={{ danger: true }}
                            >
                                <button className="btn text-xs text-red-600 hover:text-red-700 font-semibold">
                                    Disconnect Account
                                </button>
                            </Popconfirm>
                            <button
                                onClick={() => { const another = manageModalAccount; setManageModalAccount(null); handleOpenConnect(another); }}
                                className="btn ml-auto mr-3 text-xs font-semibold text-primary"
                            >
                                Connect another {platformLabel(manageModalAccount.platform)} account
                            </button>
                            <button
                                onClick={() => setManageModalAccount(null)}
                                className="btn px-4 py-1.5 text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 rounded-xl"
                            >
                                Done
                            </button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    );
}

export default function ConnectedAccountsComponent() {
    return (
        <Suspense fallback={<div className="p-8 text-center"><Spin size="large" /></div>}>
            <ConnectedAccountsInner />
        </Suspense>
    );
}
