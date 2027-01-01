"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { App, Progress, Spin } from "antd";
import {
    PenSquare,
    Image as ImageIcon,
    Sparkles,
    Send,
    CheckCircle2,
    Globe,
    X,
    AlertTriangle,
    ExternalLink,
    RefreshCw,
    Save,
    Plus,
    Film,
    RotateCcw,
    CalendarClock,
} from "lucide-react";
import { FaXTwitter, FaLinkedin, FaFacebook, FaInstagram, FaThreads, FaYoutube, FaTiktok, FaPinterest } from "react-icons/fa6";
import type { IconType } from "react-icons";
import {
    socialAccountsApi,
    postsApi,
    publishingApi,
    uploadsApi,
    aiApi,
    ensureActiveWorkspaceId,
} from "@/lib/api";
import FacebookShareDialog, {
    toFacebookShareTarget,
    type FacebookShareTarget,
} from "@/components/dashboard/user/shared/facebook-share-dialog";
import { COMPOSER_DRAFT } from "@/lib/session";
import PublishDialog, { type PublishChoice } from "./publish-dialog";
import PlatformOptions, { PLATFORMS_WITH_OPTIONS } from "./platform-options";
import {
    ACCEPT_ATTRIBUTE,
    PLATFORM_LIMITS,
    characterLimit,
    mediaKindOf,
    runWithConcurrency,
    textLength,
    validateComposer,
    validateFileForUpload,
    validateMediaSet,
    type MediaKind,
    type TargetOptions,
} from "./post-rules";

interface ConnectedAccount {
    _id: string;
    platform: string;
    accountName: string;
    username?: string;
    profilePictureUrl?: string;
    status: string;
    metadata?: { connectionType?: "page" | "profile"; canPublish?: boolean };
}

interface MediaItem {
    key: string;
    file: File;
    name: string;
    type: MediaKind;
    /** Local object URL so the preview shows instantly, before the upload finishes. */
    localUrl: string;
    status: "uploading" | "done" | "error";
    progress: number;
    /** Cloudinary HTTPS link used for publishing. */
    url?: string;
    thumbnailUrl?: string;
    error?: string;
    controller?: AbortController;
}

interface PublishTargetResult {
    accountId: string;
    platform: string;
    accountName: string;
    status: string;
    externalPostUrl?: string;
    errorMessage?: string;
    /** Ready-made input for the Facebook share dialog (awaiting_share targets only). */
    share?: FacebookShareTarget;
}

interface ApiPostTarget {
    accountId: string | { _id: string; accountName?: string; profilePictureUrl?: string } | null;
    platform: string;
    status: string;
    externalPostUrl?: string;
    errorMessage?: string;
    platformContent?: string;
    mediaOverrides?: string[];
    options?: { linkUrl?: string } & Record<string, unknown>;
}

/** Post as returned by the posts/publishing API. */
interface ApiPost {
    _id: string;
    status: string;
    baseContent?: string;
    mediaUrls?: string[];
    targets?: ApiPostTarget[];
}

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback;

/** Facebook personal accounts can't be posted to by apps: the user finishes the post in Facebook. */
const isAssistedAccount = (a: ConnectedAccount) => a.platform === "facebook" && a.metadata?.connectionType === "profile";

const PLATFORM_META: Record<string, { label: string; icon: IconType; color: string }> = {
    facebook: { label: "Facebook", icon: FaFacebook, color: "bg-blue-600" },
    instagram: { label: "Instagram", icon: FaInstagram, color: "bg-pink-600" },
    threads: { label: "Threads", icon: FaThreads, color: "bg-zinc-900" },
    x: { label: "X", icon: FaXTwitter, color: "bg-zinc-900" },
    linkedin: { label: "LinkedIn", icon: FaLinkedin, color: "bg-blue-700" },
    youtube: { label: "YouTube", icon: FaYoutube, color: "bg-red-600" },
    tiktok: { label: "TikTok", icon: FaTiktok, color: "bg-zinc-900" },
    pinterest: { label: "Pinterest", icon: FaPinterest, color: "bg-red-700" },
};

const BLOCKED_STATUSES = new Set(["needs_reauth", "revoked", "expired"]);
const UPLOAD_CONCURRENCY = 3;

let mediaKeySeq = 0;
const nextMediaKey = () => `m${Date.now().toString(36)}${(mediaKeySeq++).toString(36)}`;

export default function CreatePostComponent() {
    const { message } = App.useApp();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [workspaceId, setWorkspaceId] = useState("");
    const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
    const [isLoadingAccounts, setIsLoadingAccounts] = useState(true);
    const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);

    const [content, setContent] = useState("");
    const [media, setMedia] = useState<MediaItem[]>([]);
    const [isDragging, setIsDragging] = useState(false);
    const [showLink, setShowLink] = useState(false);
    const [linkUrl, setLinkUrl] = useState("");
    const [targetOptions, setTargetOptions] = useState<Record<string, TargetOptions>>({});

    const [isGenerating, setIsGenerating] = useState(false);
    const [publishDialogOpen, setPublishDialogOpen] = useState(false);
    const [submitting, setSubmitting] = useState<null | "post" | "draft">(null);
    const [result, setResult] = useState<{ postId: string; status: string; targets: PublishTargetResult[] } | null>(null);
    const [scheduledNotice, setScheduledNotice] = useState<{ at: Date; accounts: number } | null>(null);
    const [retrying, setRetrying] = useState<string | null>(null);
    const [shareTarget, setShareTarget] = useState<FacebookShareTarget | null>(null);

    // Object URLs and in-flight uploads are released when the page unmounts.
    const mediaRef = useRef<MediaItem[]>([]);
    useEffect(() => {
        mediaRef.current = media;
    }, [media]);
    useEffect(
        () => () => {
            for (const m of mediaRef.current) {
                m.controller?.abort();
                URL.revokeObjectURL(m.localUrl);
            }
        },
        [],
    );

    // Text sent here by the AI assistant. Read after the first render, because the server has no session storage.
    useEffect(() => {
        const draft = sessionStorage.getItem(COMPOSER_DRAFT);
        if (!draft) return;
        sessionStorage.removeItem(COMPOSER_DRAFT);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setContent(draft);
    }, []);

    // Runs once on mount (isLoadingAccounts starts true).
    const loadAccounts = useCallback(async () => {
        try {
            const wsId = await ensureActiveWorkspaceId();
            setWorkspaceId(wsId);
            const list = await socialAccountsApi.getAccounts(wsId);
            const supported = (list || []).filter((a: ConnectedAccount) => PLATFORM_META[a.platform] &&
                a.platform !== "whatsapp" && !(a.platform === "facebook" && a.metadata?.connectionType === "page" && a.metadata.canPublish === false));
            setAccounts(supported);
            // Pre-select the main Facebook account (falling back to active Facebook Pages) so the common flow is one click.
            setSelectedAccountIds((prev) => {
                if (prev.length > 0) return prev;
                const activeFacebook = supported.filter((a: ConnectedAccount) => a.platform === "facebook" && a.status === "active");
                const main = activeFacebook.filter(isAssistedAccount);
                return (main.length > 0 ? main : activeFacebook).map((a: ConnectedAccount) => a._id);
            });
        } catch (error) {
            message.error(`Could not load your connected accounts: ${errorText(error, "please try again.")}`);
        } finally {
            setIsLoadingAccounts(false);
        }
    }, [message]);

    useEffect(() => {
        loadAccounts();
    }, [loadAccounts]);

    const selectedAccounts = useMemo(
        () => accounts.filter((a) => selectedAccountIds.includes(a._id)),
        [accounts, selectedAccountIds],
    );
    const selectedPlatforms = useMemo(() => selectedAccounts.map((a) => a.platform), [selectedAccounts]);
    const hasFacebook = selectedPlatforms.includes("facebook");
    const hasAssisted = selectedAccounts.some(isAssistedAccount);
    const { limit: charLimit, platform: limitingPlatform } = characterLimit(selectedPlatforms);
    const contentLength = textLength(limitingPlatform, content);
    const overLimit = contentLength > charLimit;
    const previewAccount = selectedAccounts.find((a) => a.platform === "facebook") || selectedAccounts[0];

    const uploadingCount = media.filter((m) => m.status === "uploading").length;
    const failedCount = media.filter((m) => m.status === "error").length;
    const readyMedia = media.filter((m) => m.status === "done" && m.url);

    const validationError = useMemo(
        () =>
            validateComposer({
                platforms: selectedPlatforms,
                content,
                mediaKinds: media.map((m) => m.type),
                linkUrl,
                uploading: uploadingCount,
                failedUploads: failedCount,
                options: selectedAccounts.map((a) => targetOptions[a._id]),
            }),
        [selectedPlatforms, selectedAccounts, targetOptions, content, media, linkUrl, uploadingCount, failedCount],
    );

    const toggleAccount = (account: ConnectedAccount) => {
        if (BLOCKED_STATUSES.has(account.status)) {
            message.warning(`${account.accountName} needs to be reconnected before you can post to it.`);
            return;
        }
        setSelectedAccountIds((prev) =>
            prev.includes(account._id) ? prev.filter((id) => id !== account._id) : [...prev, account._id],
        );
    };

    // ---- Media upload (Cloudinary via the API) ----

    const patchMedia = useCallback(
        (key: string, patch: Partial<MediaItem>) =>
            setMedia((prev) => prev.map((m) => (m.key === key ? { ...m, ...patch } : m))),
        [],
    );

    const uploadItem = useCallback(
        async (item: MediaItem) => {
            const controller = new AbortController();
            patchMedia(item.key, { status: "uploading", progress: 0, error: undefined, controller });
            try {
                const uploaded = await uploadsApi.upload(item.file, workspaceId, {
                    signal: controller.signal,
                    onProgress: (progress) => patchMedia(item.key, { progress }),
                });
                patchMedia(item.key, {
                    status: "done",
                    progress: 100,
                    url: uploaded.secureUrl || uploaded.url,
                    thumbnailUrl: uploaded.thumbnailUrl,
                    controller: undefined,
                });
            } catch (error) {
                if ((error as { name?: string } | null)?.name === "AbortError") return; // removed by the user
                patchMedia(item.key, { status: "error", error: errorText(error, "Upload failed."), controller: undefined });
            }
        },
        [workspaceId, patchMedia],
    );

    const addFiles = async (fileList: FileList | File[] | null) => {
        const files = Array.from(fileList || []);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (files.length === 0) return;
        if (!workspaceId) {
            message.error("No workspace found. Please reload the page.");
            return;
        }

        const accepted: File[] = [];
        for (const file of files) {
            const problem = validateFileForUpload(file);
            if (problem) message.error(problem);
            else accepted.push(file);
        }
        if (accepted.length === 0) return;

        const kinds = [...media.map((m) => m.type), ...accepted.map((f) => mediaKindOf(f) as MediaKind)];
        const setError = validateMediaSet(kinds, selectedPlatforms);
        if (setError) {
            message.warning(setError);
            return;
        }

        const items: MediaItem[] = accepted.map((file) => ({
            key: nextMediaKey(),
            file,
            name: file.name,
            type: mediaKindOf(file) as MediaKind,
            localUrl: URL.createObjectURL(file),
            status: "uploading",
            progress: 0,
        }));
        setMedia((prev) => [...prev, ...items]);
        await runWithConcurrency(items, UPLOAD_CONCURRENCY, uploadItem);
    };

    const removeMedia = (key: string) => {
        setMedia((prev) => {
            const item = prev.find((m) => m.key === key);
            if (item) {
                item.controller?.abort();
                URL.revokeObjectURL(item.localUrl);
            }
            return prev.filter((m) => m.key !== key);
        });
    };

    // ---- AI ----

    const handleAiGenerate = async () => {
        if (!workspaceId) return;
        const topic = content.trim() || "an update for our audience";
        setIsGenerating(true);
        try {
            const res = await aiApi.generateCaption({
                workspaceId,
                topic,
                platform: previewAccount?.platform || "facebook",
                includeEmojis: true,
                includeHashtags: true,
            });
            if (res?.caption) setContent(res.caption);
        } catch (error) {
            message.error(`AI generation failed: ${errorText(error, "please try again.")}`);
        } finally {
            setIsGenerating(false);
        }
    };

    // ---- Submit ----

    const buildPayload = (extra: Record<string, unknown>) => ({
        workspaceId,
        baseContent: content.trim(),
        mediaUrls: readyMedia.map((m) => m.url as string),
        targets: selectedAccounts.map((a) => ({
            accountId: a._id,
            platform: a.platform,
            options: {
                ...targetOptions[a._id],
                ...(linkUrl.trim() && a.platform !== "instagram" ? { linkUrl: linkUrl.trim() } : {}),
                ...(a.platform === "facebook" && readyMedia.some((m) => m.type === "video") ? { isVideo: true } : {}),
            },
        })),
        ...extra,
    });

    const toResult = (post: ApiPost): { postId: string; status: string; targets: PublishTargetResult[] } => ({
        postId: post?._id,
        status: post?.status,
        targets: (post?.targets || []).map((t) => {
            const id = (t.accountId && typeof t.accountId === "object" ? t.accountId._id : t.accountId) || "";
            const acc = accounts.find((a) => a._id === id);
            const accountName = acc?.accountName || (t.accountId && typeof t.accountId === "object" ? t.accountId.accountName : "") || t.platform;
            return {
                accountId: id,
                platform: t.platform,
                accountName,
                status: t.status,
                externalPostUrl: t.externalPostUrl,
                errorMessage: t.errorMessage,
                share: t.status === "awaiting_share" ? toFacebookShareTarget(post, t, accountName) : undefined,
            };
        }),
    });

    const resetComposer = () => {
        for (const m of media) URL.revokeObjectURL(m.localUrl);
        setContent("");
        setMedia([]);
        setLinkUrl("");
        setShowLink(false);
        setTargetOptions({});
    };

    const sentForApproval = () => {
        message.success("Sent for approval. It goes out once a reviewer approves it.", 6);
        resetComposer();
    };

    const openPublishDialog = () => {
        if (validationError) {
            message.warning(validationError);
            return;
        }
        setPublishDialogOpen(true);
    };

    const handleConfirmPublish = async (choice: PublishChoice) => {
        if (validationError) {
            message.warning(validationError);
            return;
        }
        setSubmitting("post");
        setResult(null);
        setScheduledNotice(null);
        try {
            if (choice.mode === "schedule") {
                const created = await postsApi.createPost(buildPayload({ scheduledAt: choice.at.toISOString() }));
                setPublishDialogOpen(false);
                if (created.status === "pending_approval") return sentForApproval();
                setScheduledNotice({ at: choice.at, accounts: selectedAccounts.length });
                message.success(`Scheduled for ${choice.at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`);
                resetComposer();
                return;
            }

            // One request: the API creates the post and publishes it, returning each platform's outcome.
            const published = await postsApi.createPost(buildPayload({ publishNow: true }));
            setPublishDialogOpen(false);
            if (published.status === "pending_approval") return sentForApproval();
            const outcome = toResult(published);
            setResult(outcome);
            const awaiting = outcome.targets.find((t) => t.share);

            if (outcome.status === "published") {
                message.success("Your post is live! 🎉");
                resetComposer();
            } else if (outcome.status === "awaiting_share") {
                message.info("Almost done — finish your post on Facebook.");
                resetComposer();
                if (awaiting?.share) setShareTarget(awaiting.share);
            } else if (outcome.status === "partially_published") {
                message.warning("Published to some accounts. Check the details below.");
                if (awaiting?.share) setShareTarget(awaiting.share);
            } else {
                message.error("Publishing failed. See the details below — you can retry.");
            }
        } catch (error) {
            message.error(errorText(error, "Could not create the post."));
        } finally {
            setSubmitting(null);
        }
    };

    const handleSaveDraft = async () => {
        if (selectedAccounts.length === 0) return message.warning("Select at least one account.");
        if (!content.trim()) return message.warning("Write something before saving a draft.");
        if (uploadingCount > 0) return message.warning("Wait for your media to finish uploading.");
        setSubmitting("draft");
        try {
            await postsApi.createPost(buildPayload({ status: "draft" }));
            message.success("Draft saved");
            resetComposer();
        } catch (error) {
            message.error(errorText(error, "Could not save draft."));
        } finally {
            setSubmitting(null);
        }
    };

    const handleRetry = async (accountId: string) => {
        if (!result?.postId) return;
        setRetrying(accountId);
        try {
            const updated = await publishingApi.retryTarget(result.postId, accountId);
            const outcome = toResult(updated);
            setResult(outcome);
            const target = outcome.targets.find((t) => t.accountId === accountId);
            if (target?.status === "published") message.success(`Published to ${target.accountName}`);
            else if (target?.share) setShareTarget(target.share);
            else message.error(target?.errorMessage || "Retry failed.");
        } catch (error) {
            message.error(errorText(error, "Retry failed."));
        } finally {
            setRetrying(null);
        }
    };

    const busy = submitting !== null;
    const previewMedia = media.slice(0, 4);

    return (
        <div className="p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 card p-6">
                <div>
                    <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                        <PenSquare className="w-7 h-7 text-primary" /> Create New Post
                    </h1>
                    <p className="text-slate-500 text-sm mt-1">Write once, then publish now or schedule it for later</p>
                </div>
                <button
                    onClick={handleAiGenerate}
                    disabled={isGenerating || !workspaceId}
                    className="btn flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-white font-medium text-sm shadow-md hover:opacity-90 transition disabled:opacity-50 cursor-pointer"
                >
                    <Sparkles className="w-4 h-4" />
                    {isGenerating ? "Generating..." : "Generate with AI"}
                </button>
            </div>

            {/* Scheduled confirmation */}
            {scheduledNotice && (
                <div className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-emerald-200 bg-emerald-50/60" role="status" aria-live="polite">
                    <div className="flex items-start gap-3">
                        <CalendarClock className="w-5 h-5 mt-0.5 text-emerald-600 shrink-0" />
                        <div>
                            <p className="text-sm font-semibold text-slate-800">
                                Scheduled for {scheduledNotice.at.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}
                            </p>
                            <p className="text-xs text-slate-600 mt-0.5">
                                It will be published automatically to {scheduledNotice.accounts} account{scheduledNotice.accounts === 1 ? "" : "s"}. You can edit or cancel it from Posts.
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <Link href="/user/posts" className="btn px-3 py-1.5 rounded-lg bg-white border border-emerald-200 text-emerald-700 text-xs font-semibold hover:bg-emerald-50">
                            View scheduled posts
                        </Link>
                        <button onClick={() => setScheduledNotice(null)} className="btn p-1 rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Dismiss">
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                </div>
            )}

            {/* Publish outcome */}
            {result && (
                <div className="card p-5 space-y-3" role="status" aria-live="polite">
                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-slate-700">Publishing result</h2>
                        <button onClick={() => setResult(null)} className="btn p-1 rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Dismiss">
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                    {result.targets.map((t) => {
                        const Meta = PLATFORM_META[t.platform];
                        const Icon = Meta?.icon || Globe;
                        const ok = t.status === "published";
                        if (t.share) {
                            const share = t.share;
                            return (
                                <div
                                    key={t.accountId}
                                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border border-blue-200 bg-blue-50/60"
                                >
                                    <div className="flex items-start gap-3 min-w-0">
                                        <Icon className="w-5 h-5 mt-0.5 shrink-0 text-blue-600" />
                                        <div className="min-w-0">
                                            <p className="text-sm font-semibold text-slate-800 truncate">{t.accountName} · Ready to share</p>
                                            <p className="text-xs text-slate-600 mt-0.5">Finish it in Facebook — your caption and media are prepared.</p>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => setShareTarget(share)}
                                        className="btn flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold shrink-0"
                                    >
                                        <FaFacebook className="w-3.5 h-3.5" /> Share on Facebook
                                    </button>
                                </div>
                            );
                        }
                        return (
                            <div
                                key={t.accountId}
                                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border ${ok ? "border-emerald-200 bg-emerald-50/60" : "border-rose-200 bg-rose-50/60"}`}
                            >
                                <div className="flex items-start gap-3 min-w-0">
                                    <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${ok ? "text-emerald-600" : "text-rose-600"}`} />
                                    <div className="min-w-0">
                                        <p className="text-sm font-semibold text-slate-800 truncate">
                                            {t.accountName} · {ok ? "Published" : "Failed"}
                                        </p>
                                        {!ok && t.errorMessage && <p className="text-xs text-rose-700 mt-0.5 break-words">{t.errorMessage}</p>}
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    {ok && t.externalPostUrl && (
                                        <a
                                            href={t.externalPostUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="btn flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-200 text-emerald-700 text-xs font-semibold hover:bg-emerald-50"
                                        >
                                            View on {Meta?.label || t.platform} <ExternalLink className="w-3.5 h-3.5" />
                                        </a>
                                    )}
                                    {!ok && /reconnect|connect your personal/i.test(t.errorMessage || "") && (
                                        <Link
                                            href="/user/connected-accounts"
                                            className="btn px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50"
                                        >
                                            Reconnect
                                        </Link>
                                    )}
                                    {!ok && (
                                        <button
                                            onClick={() => handleRetry(t.accountId)}
                                            disabled={retrying === t.accountId}
                                            className="btn flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60"
                                        >
                                            <RefreshCw className={`w-3.5 h-3.5 ${retrying === t.accountId ? "animate-spin" : ""}`} />
                                            Retry
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                    {/* Account Selector */}
                    <div className="p-6 card space-y-3">
                        <div className="flex items-center justify-between">
                            <label className="text-sm font-semibold text-slate-700 block">Post to</label>
                            <Link href="/user/connected-accounts" className="text-xs font-semibold text-primary hover:underline flex items-center gap-1">
                                <Plus className="w-3.5 h-3.5" /> Connect account
                            </Link>
                        </div>

                        {isLoadingAccounts ? (
                            <div className="py-4 flex justify-center"><Spin /></div>
                        ) : accounts.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-slate-300 p-5 text-center space-y-2">
                                <FaFacebook className="w-7 h-7 mx-auto text-blue-600" />
                                <p className="text-sm font-semibold text-slate-700">No connected accounts yet</p>
                                <p className="text-xs text-slate-500">Connect a social account to start posting.</p>
                                <Link
                                    href="/user/connected-accounts"
                                    className="btn inline-flex items-center gap-1.5 mt-1 px-4 py-2 rounded-xl bg-primary text-white text-xs font-semibold"
                                >
                                    Connect an account
                                </Link>
                            </div>
                        ) : (
                            <div className="flex flex-wrap gap-3">
                                {accounts.map((a) => {
                                    const meta = PLATFORM_META[a.platform];
                                    const Icon = meta.icon;
                                    const isSelected = selectedAccountIds.includes(a._id);
                                    const blocked = BLOCKED_STATUSES.has(a.status);
                                    return (
                                        <button
                                            key={a._id}
                                            type="button"
                                            onClick={() => toggleAccount(a)}
                                            aria-pressed={isSelected}
                                            title={blocked ? "Reconnect this account to post" : a.accountName}
                                            className={"btn " + (`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all ${blocked
                                                ? "bg-amber-50 text-amber-700 border border-amber-200 cursor-not-allowed"
                                                : isSelected
                                                    ? `${meta.color} text-white shadow-sm ring-2 ring-offset-1 ring-slate-300`
                                                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                                }`)}
                                        >
                                            {blocked ? <AlertTriangle className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                                            <span className="max-w-[160px] truncate">{a.accountName}</span>
                                            {a.platform === "facebook" && (
                                                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${isSelected ? "bg-white/20" : "bg-slate-200 text-slate-500"}`}>
                                                    {isAssistedAccount(a) ? "Main account" : "Page"}
                                                </span>
                                            )}
                                            {isSelected && !blocked && <CheckCircle2 className="w-3.5 h-3.5" />}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                        {accounts.some((a) => BLOCKED_STATUSES.has(a.status)) && (
                            <p className="text-xs text-amber-700 flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Some accounts need to be reconnected.{" "}
                                <Link href="/user/connected-accounts" className="font-semibold underline">Fix now</Link>
                            </p>
                        )}
                    </div>

                    {/* Content Input */}
                    <div
                        className={`card p-6 space-y-4 transition-colors ${isDragging ? "ring-2 ring-primary/40 bg-primary/5" : ""}`}
                        onDragOver={(e) => {
                            if (Array.from(e.dataTransfer.types).includes("Files")) {
                                e.preventDefault();
                                setIsDragging(true);
                            }
                        }}
                        onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragging(false);
                        }}
                        onDrop={(e) => {
                            e.preventDefault();
                            setIsDragging(false);
                            addFiles(e.dataTransfer.files);
                        }}
                    >
                        <div className="flex items-center justify-between">
                            <label htmlFor="post-content" className="text-sm font-semibold text-slate-700">Post Content</label>
                            <span className={`text-xs ${overLimit ? "text-rose-600 font-semibold" : "text-slate-400"}`}>
                                {contentLength.toLocaleString()} / {charLimit.toLocaleString()}
                                {limitingPlatform && selectedAccounts.length > 1 ? ` (${PLATFORM_LIMITS[limitingPlatform].label} limit)` : ""}
                            </span>
                        </div>
                        <textarea
                            id="post-content"
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            placeholder="What would you like to share today?"
                            rows={6}
                            className={`w-full p-4 rounded-xl border focus:outline-none focus:ring-2 focus:ring-primary/20 text-slate-800 text-sm placeholder:text-slate-400 resize-y ${overLimit ? "border-rose-300" : "border-slate-200 focus:border-primary"}`}
                        />

                        {/* Media previews with upload state */}
                        {media.length > 0 && (
                            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                                {media.map((m) => (
                                    <div
                                        key={m.key}
                                        className={`relative aspect-square rounded-lg overflow-hidden border bg-slate-100 ${m.status === "error" ? "border-rose-300" : "border-slate-200"}`}
                                    >
                                        {m.type === "video" ? (
                                            <video src={m.localUrl} muted playsInline preload="metadata" className="w-full h-full object-cover" />
                                        ) : (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img src={m.localUrl} alt={m.name} className="w-full h-full object-cover" />
                                        )}
                                        {m.type === "video" && m.status === "done" && (
                                            <span className="absolute bottom-1 left-1 p-0.5 rounded bg-black/60 text-white"><Film className="w-3 h-3" /></span>
                                        )}
                                        {m.status === "uploading" && (
                                            <div className="absolute inset-0 bg-white/70 flex flex-col items-center justify-center gap-1">
                                                <Progress type="circle" percent={m.progress} size={40} />
                                                <span className="text-[10px] text-slate-600">Uploading</span>
                                            </div>
                                        )}
                                        {m.status === "error" && (
                                            <div className="absolute inset-0 bg-rose-50/90 flex flex-col items-center justify-center gap-1 p-1 text-center" title={m.error}>
                                                <AlertTriangle className="w-4 h-4 text-rose-600" />
                                                <span className="text-[10px] text-rose-700 line-clamp-2">{m.error}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => uploadItem(m)}
                                                    className="btn inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 underline"
                                                >
                                                    <RotateCcw className="w-3 h-3" /> Retry
                                                </button>
                                            </div>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => removeMedia(m.key)}
                                            disabled={busy}
                                            className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white opacity-90 hover:opacity-100 disabled:opacity-40"
                                            aria-label={m.status === "uploading" ? `Cancel upload of ${m.name}` : `Remove ${m.name}`}
                                        >
                                            <X className="w-3 h-3" />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}

                        {showLink && (
                            <div className="flex items-center gap-2">
                                <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                                <input
                                    type="url"
                                    value={linkUrl}
                                    onChange={(e) => setLinkUrl(e.target.value)}
                                    placeholder="https://your-link.com (Instagram posts cannot include links)"
                                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:border-primary"
                                />
                                <button
                                    type="button"
                                    onClick={() => { setShowLink(false); setLinkUrl(""); }}
                                    className="btn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
                                    aria-label="Remove link"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
                            <div className="flex items-center gap-2">
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept={ACCEPT_ATTRIBUTE}
                                    multiple
                                    hidden
                                    onChange={(e) => addFiles(e.target.files)}
                                />
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    disabled={!workspaceId || busy}
                                    className="btn flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 text-xs font-medium transition cursor-pointer disabled:opacity-60"
                                >
                                    {uploadingCount > 0 ? <Spin size="small" /> : <ImageIcon className="w-4 h-4 text-slate-500" />}
                                    {uploadingCount > 0 ? `Uploading ${uploadingCount}…` : "Add Media"}
                                </button>
                                {!showLink && (
                                    <button
                                        type="button"
                                        onClick={() => setShowLink(true)}
                                        className="btn flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 text-xs font-medium transition cursor-pointer"
                                    >
                                        <Globe className="w-4 h-4 text-slate-500" />
                                        Add Link
                                    </button>
                                )}
                            </div>
                            <span className="text-[11px] text-slate-400">Photos & videos up to 100 MB · drag & drop supported</span>
                        </div>
                    </div>

                    {selectedAccounts.filter((a) => PLATFORMS_WITH_OPTIONS.has(a.platform)).map((a) => (
                        <PlatformOptions
                            key={a._id}
                            accountId={a._id}
                            platform={a.platform}
                            accountName={a.accountName}
                            value={targetOptions[a._id] ?? {}}
                            onChange={(value) => setTargetOptions((prev) => ({ ...prev, [a._id]: value }))}
                        />
                    ))}

                    {validationError && (selectedAccounts.length > 0 || content.length > 0 || media.length > 0) && (
                        <p className="text-xs text-amber-700 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5" /> {validationError}
                        </p>
                    )}

                    {/* Submit Actions */}
                    <div className="flex flex-wrap items-center justify-end gap-3">
                        <button
                            onClick={handleSaveDraft}
                            disabled={busy || uploadingCount > 0}
                            className="btn flex items-center gap-2 px-4 py-2.5 rounded-xl text-slate-600 font-medium text-sm hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
                        >
                            <Save className="w-4 h-4" />
                            {submitting === "draft" ? "Saving..." : "Save Draft"}
                        </button>
                        <button
                            onClick={openPublishDialog}
                            disabled={busy || !!validationError}
                            title={validationError || undefined}
                            className="btn flex items-center gap-2 px-6 py-2.5 rounded-xl bg-primary text-white font-medium text-sm hover:bg-primary/90 transition cursor-pointer disabled:opacity-50"
                        >
                            <Send className="w-4 h-4" />
                            Post
                        </button>
                    </div>
                </div>

                {/* Live Preview */}
                <div className="space-y-6">
                    <div className="space-y-6 sticky top-6">
                        <div className="bg-white p-6 rounded-2xl border border-slate-200/80 space-y-4">
                            <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                                <CheckCircle2 className="w-4 h-4 text-emerald-500" /> Live Preview
                                {previewAccount && (
                                    <span className="text-xs font-normal text-slate-400">· {PLATFORM_META[previewAccount.platform].label}</span>
                                )}
                            </h2>

                            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3">
                                <div className="flex items-center gap-3">
                                    {previewAccount?.profilePictureUrl ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={previewAccount.profilePictureUrl} alt="" referrerPolicy="no-referrer" className="w-9 h-9 rounded-full object-cover" />
                                    ) : (
                                        <div className="w-9 h-9 rounded-full bg-primary/20 text-primary flex items-center justify-center font-bold text-sm">
                                            {(previewAccount?.accountName || "Y").charAt(0).toUpperCase()}
                                        </div>
                                    )}
                                    <div>
                                        <h4 className="text-sm font-bold text-slate-800">{previewAccount?.accountName || "Your account"}</h4>
                                        <p className="text-xs text-slate-400">Just now · 🌐</p>
                                    </div>
                                </div>
                                <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed min-h-[60px] break-words">
                                    {content || "Your post content preview will appear here..."}
                                </p>
                                {previewMedia.length > 0 && previewMedia[0].type === "image" && (
                                    <div className={`grid gap-1 ${previewMedia.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                                        {previewMedia.map((m) => (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img key={m.key} src={m.localUrl} alt="" className="w-full aspect-video object-cover rounded-md" />
                                        ))}
                                    </div>
                                )}
                                {previewMedia.length > 0 && previewMedia[0].type === "video" && (
                                    <video src={previewMedia[0].localUrl} controls muted playsInline preload="metadata" className="w-full aspect-video rounded-md bg-black" />
                                )}
                                {linkUrl && media.length === 0 && (
                                    <div className="rounded-md border border-slate-200 bg-white p-2 text-xs text-slate-500 truncate">
                                        🔗 {linkUrl}
                                    </div>
                                )}
                            </div>
                        </div>

                        {hasFacebook && (
                            <div className="bg-blue-50 border border-blue-100 rounded-2xl p-4 text-xs text-blue-900 space-y-1.5">
                                <p className="font-semibold flex items-center gap-1.5"><FaFacebook className="w-4 h-4" /> Facebook tips</p>
                                <p>• Up to 10 photos, or one video per post.</p>
                                <p>• Links show a preview card when no media is attached.</p>
                                {hasAssisted && <p>• Facebook requires you to confirm posts to personal accounts — we prepare everything for a one-click share.</p>}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <PublishDialog
                open={publishDialogOpen}
                submitting={submitting === "post"}
                accountCount={selectedAccounts.length}
                hasAssistedTargets={hasAssisted}
                onCancel={() => setPublishDialogOpen(false)}
                onConfirm={handleConfirmPublish}
            />

            <FacebookShareDialog
                target={shareTarget}
                onClose={() => setShareTarget(null)}
                onShared={(updated) => {
                    setShareTarget(null);
                    setResult(toResult(updated as ApiPost));
                }}
            />
        </div>
    );
}
