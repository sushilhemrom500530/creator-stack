"use client";

import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { Table, Input, Select, Tag, Popconfirm, App, Tooltip, Modal } from "antd";
import type { ColumnsType } from "antd/es/table";
import {
    ClipboardCheck,
    PenSquare,
    Search,
    Filter,
    Eye,
    Calendar,
    CheckCircle2,
    Clock,
    AlertCircle,
    AlertTriangle,
    Plus,
    Edit3,
    Trash2,
    RotateCcw,
    Image as ImageIcon,
    RefreshCw,
    Send,
} from "lucide-react";
import { FaTwitter, FaLinkedin, FaFacebook, FaInstagram, FaThreads, FaWhatsapp, FaYoutube, FaPinterest, FaTiktok } from "react-icons/fa6";
import { postsApi, publishingApi } from "@/lib/api";
import WorkspaceContent from "../shared/workspace-content";
import { platformName } from "../calender/calendar-utils";
import FacebookShareDialog, {
    toFacebookShareTarget,
    type FacebookShareTarget,
} from "@/components/dashboard/user/shared/facebook-share-dialog";

export interface PostTargetRecord {
    accountId: {
        _id: string;
        accountName: string;
        username?: string;
        platform: string;
        profilePictureUrl?: string;
    } | string;
    platform: string;
    platformContent?: string;
    mediaOverrides?: string[];
    status: 'pending' | 'processing' | 'published' | 'awaiting_share' | 'failed' | 'cancelled';
    options?: { linkUrl?: string } & Record<string, unknown>;
    externalPostId?: string;
    externalPostUrl?: string;
    errorMessage?: string;
    publishedAt?: string;
    retryCount?: number;
}

export interface PostRecord {
    _id: string;
    baseContent: string;
    mediaUrls: string[];
    targets: PostTargetRecord[];
    status: 'draft' | 'pending_approval' | 'scheduled' | 'publishing' | 'published' | 'partially_published' | 'awaiting_share' | 'failed' | 'archived';
    scheduledAt?: string;
    publishedAt?: string;
    createdAt: string;
    updatedAt?: string;
    workspaceId?: string;
    approval?: { state: 'pending' | 'approved' | 'rejected'; publishNow?: boolean; note?: string } | null;
    tags?: string[];
}

const channels = ["all", "facebook", "instagram", "linkedin", "threads", "x", "tiktok", "pinterest", "youtube"];

function UserPostsInner({ workspaceId }: { workspaceId: string }) {
    const { message } = App.useApp();
    const [result, setResult] = useState<{ key: string; posts: PostRecord[]; total: number; error?: string } | null>(null);
    const [counts, setCounts] = useState<{ channel: string; values: Awaited<ReturnType<typeof postsApi.getSummary>> } | null>(null);
    const [revision, setRevision] = useState(0);
    const loadPosts = () => setRevision((value) => value + 1);
    const [searchTerm, setSearchTerm] = useState("");
    const searchParams = useSearchParams();
    const router = useRouter();
    const pathname = usePathname();
    const selectedChannel = searchParams.get("platform") || "all";
    const channelFilter = channels.includes(selectedChannel) ? selectedChannel : "all";
    const setChannelFilter = (value: string) => {
        setPage(1);
        router.replace(value === "all" ? pathname : `${pathname}?platform=${value}`, { scroll: false });
    };
    const [statusFilter, setStatusFilter] = useState("all");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);

    // Edit modal state
    const [editingPost, setEditingPost] = useState<PostRecord | null>(null);
    const [editContent, setEditContent] = useState("");
    const [isSavingEdit, setIsSavingEdit] = useState(false);
    const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
    const [shareTarget, setShareTarget] = useState<FacebookShareTarget | null>(null);

    const [query, setQuery] = useState("");
    const key = JSON.stringify([workspaceId, statusFilter, channelFilter, query, page, pageSize, revision]);
    const isLoading = result?.key !== key;
    const posts = result?.key === key ? result.posts : [];
    const totalItems = result?.key === key ? result.total : 0;
    const loadError = result?.key === key ? result.error : undefined;
    const summary = counts?.channel === channelFilter ? counts.values : null;
    useEffect(() => {
        const timer = setTimeout(() => setQuery(searchTerm.trim()), 250);
        return () => clearTimeout(timer);
    }, [searchTerm]);
    useEffect(() => {
        let current = true;
        postsApi.getPosts({
            workspaceId, status: statusFilter === "all" ? undefined : statusFilter,
            platform: channelFilter === "all" ? undefined : channelFilter,
            search: query || undefined, page, limit: pageSize,
        }).then(({ data, meta }) => {
            if (!current) return;
            setResult({ key, posts: data, total: meta.total });
            if (page > Math.max(1, meta.totalPages)) setPage(Math.max(1, meta.totalPages));
        }).catch((error: unknown) => {
            if (!current) return;
            setResult({ key, posts: [], total: 0, error: error instanceof Error ? error.message : "Could not load posts." });
        });
        return () => { current = false; };
    }, [workspaceId, statusFilter, channelFilter, query, page, pageSize, key]);

    useEffect(() => {
        let current = true;
        postsApi.getSummary(workspaceId, channelFilter === "all" ? undefined : channelFilter)
            .then((values) => { if (current) setCounts({ channel: channelFilter, values }); })
            .catch(() => { if (current) setCounts(null); });
        return () => { current = false; };
    }, [workspaceId, channelFilter, revision]);

    // Deep link from the "Ready to share on Facebook" notification: /user/posts?share=<postId>
    const sharePostId = searchParams.get("share");
    useEffect(() => {
        if (!sharePostId) return;
        let cancelled = false;
        postsApi
            .getPost(sharePostId)
            .then((post) => {
                if (cancelled) return;
                const awaiting = (post?.targets || []).find((t: PostTargetRecord) => t.status === "awaiting_share" && t.accountId);
                if (awaiting) setShareTarget(toFacebookShareTarget(post, awaiting));
                else message.info("This post has already been shared.");
            })
            .catch((error: unknown) => message.error(`Couldn't open the post: ${error instanceof Error ? error.message : 'unknown error'}`))
            .finally(() => { if (!cancelled) router.replace(pathname, { scroll: false }); });
        return () => {
            cancelled = true;
        };
    }, [sharePostId, message, router, pathname]);

    // Instant Publish Now handler
    const handlePublishNow = async (postId: string) => {
        setActionLoadingId(postId);
        try {
            message.loading("Dispatching post across selected social networks...", 1.5);
            const published = await publishingApi.publishNow(postId);
            const awaiting = (published?.targets || []).find((t: PostTargetRecord) => t.status === "awaiting_share");
            if (published.status === "pending_approval") {
                message.success("Sent for approval. It goes out once a reviewer approves it.");
            } else if (awaiting) {
                message.info("Almost done — finish your post on Facebook.");
                setShareTarget(toFacebookShareTarget(published, awaiting));
            } else if (published.status === "published") {
                message.success("Post published.");
            } else {
                message.warning("Some destinations could not be published. Open the post for details.");
            }
            loadPosts();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "Publishing failed.");
        } finally {
            setActionLoadingId(null);
        }
    };

    // Retry specific failed target
    const handleRetryTarget = async (postId: string, accountId: string, platform: string) => {
        setActionLoadingId(`${postId}-${accountId}`);
        try {
            message.loading(`Retrying publish on ${platform.toUpperCase()}...`, 1.5);
            const updated = await publishingApi.retryTarget(postId, accountId) as PostRecord;
            const target = updated.targets.find((t) => (typeof t.accountId === "string" ? t.accountId : t.accountId?._id) === accountId);
            if (updated.status === "pending_approval") message.success("Sent for approval first.");
            else if (target?.status === "published") message.success(`Published to ${platformName(platform)}.`);
            else if (target?.status === "awaiting_share") setShareTarget(toFacebookShareTarget(updated, target));
            else message.error(target?.errorMessage || "Publishing did not complete.");
            loadPosts();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "Retry failed.");
        } finally {
            setActionLoadingId(null);
        }
    };

    // Delete post handler
    const handleDelete = async (id: string) => {
        try {
            await postsApi.deletePost(id);
            message.success("Post deleted successfully");
            loadPosts();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "Could not delete the post.");
        }
    };

    // Open edit modal
    const handleOpenEdit = (post: PostRecord) => {
        setEditingPost(post);
        setEditContent(post.baseContent);
    };

    // Save edit
    const handleSaveEdit = async () => {
        if (!editingPost) return;
        setIsSavingEdit(true);
        try {
            await postsApi.updatePost(editingPost._id, { baseContent: editContent });
            message.success("Post updated successfully");
            setEditingPost(null);
            loadPosts();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "Could not update the post.");
        } finally {
            setIsSavingEdit(false);
        }
    };

    const resetFilters = () => {
        setSearchTerm("");
        setChannelFilter("all");
        setStatusFilter("all");
        setPage(1);
    };

    const renderPlatformBadge = (target: PostTargetRecord, record: PostRecord) => {
        const platform = target.platform?.toLowerCase();
        const accountId = typeof target.accountId === 'string' ? target.accountId : target.accountId?._id;

        let Icon = FaFacebook;
        let colorClasses = "border-blue-200 text-blue-600 bg-blue-50";

        if (platform === "x" || platform === "twitter") {
            Icon = FaTwitter;
            colorClasses = "border-sky-200 text-sky-600 bg-sky-50";
        } else if (platform === "linkedin") {
            Icon = FaLinkedin;
            colorClasses = "border-blue-200 text-blue-700 bg-blue-50";
        } else if (platform === "instagram") {
            Icon = FaInstagram;
            colorClasses = "border-pink-200 text-pink-600 bg-pink-50";
        } else if (platform === "threads") {
            Icon = FaThreads;
            colorClasses = "border-zinc-300 text-zinc-800 bg-zinc-50";
        } else if (platform === "whatsapp") {
            Icon = FaWhatsapp;
            colorClasses = "border-emerald-200 text-emerald-600 bg-emerald-50";
        } else if (platform === "youtube" || platform === "pinterest") {
            Icon = platform === "youtube" ? FaYoutube : FaPinterest;
            colorClasses = "border-rose-200 text-rose-700 bg-rose-50";
        } else if (platform === "tiktok") {
            Icon = FaTiktok;
            colorClasses = "border-zinc-300 text-zinc-800 bg-zinc-50";
        }

        // Target Status Indicators
        let statusDot = <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />;
        let statusTooltip = "Pending Dispatch";

        if (target.status === "published") {
            statusDot = <span className="w-2 h-2 rounded-full bg-emerald-500" />;
            statusTooltip = `Published successfully ${target.publishedAt ? `at ${new Date(target.publishedAt).toLocaleTimeString()}` : ''}`;
        } else if (target.status === "failed") {
            statusDot = <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />;
            statusTooltip = `Failed: ${target.errorMessage || 'Platform rejected post'}. Click to retry.`;
        } else if (target.status === "processing") {
            statusDot = <span className="w-2 h-2 rounded-full bg-blue-500 animate-ping" />;
            statusTooltip = "Currently Publishing...";
        } else if (target.status === "awaiting_share") {
            statusDot = <span className="w-2 h-2 rounded-full bg-blue-500" />;
            statusTooltip = "Ready to share — finish this post in Facebook.";
        }

        return (
            <Tooltip key={accountId || target.platform} title={statusTooltip}>
                <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border shadow-xs ${colorClasses}`}>
                    <button onClick={() => setChannelFilter(platform)} aria-label={`Filter by ${platformName(platform)}`} className="inline-flex items-center gap-1.5">
                        <Icon className="w-3.5 h-3.5" />
                        {platformName(platform)}
                    </button>
                    {statusDot}
                    {accountId && target.status === "awaiting_share" && (
                        <button
                            onClick={() => setShareTarget(toFacebookShareTarget(record, target))}
                            className="btn ml-1 px-1.5 py-0.5 rounded bg-[#1877F2] hover:bg-[#166FE5] text-white text-[10px] font-bold transition-all"
                        >
                            Share
                        </button>
                    )}
                    {accountId && target.status === "failed" && (
                        <button
                            onClick={() => handleRetryTarget(record._id, accountId, target.platform)}
                            disabled={actionLoadingId === `${record._id}-${accountId}`}
                            className="btn ml-1 px-1.5 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-700 text-[10px] font-bold transition-all"
                        >
                            Retry
                        </button>
                    )}
                </div>
            </Tooltip>
        );
    };

    const renderStatusTag = (status: PostRecord["status"]) => {
        switch (status) {
            case "published":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border-emerald-200">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Published
                    </Tag>
                );
            case "partially_published":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border-amber-200">
                        <AlertTriangle className="w-3.5 h-3.5" /> Partial Failure
                    </Tag>
                );
            case "awaiting_share":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200">
                        <FaFacebook className="w-3.5 h-3.5" /> Ready to share
                    </Tag>
                );
            case "pending_approval":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-orange-50 text-orange-800 border-orange-200">
                        <ClipboardCheck className="w-3.5 h-3.5" /> Needs approval
                    </Tag>
                );
            case "scheduled":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200">
                        <Clock className="w-3.5 h-3.5" /> Scheduled
                    </Tag>
                );
            case "publishing":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border-purple-200">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Publishing...
                    </Tag>
                );
            case "draft":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border-slate-200">
                        <PenSquare className="w-3.5 h-3.5" /> Draft
                    </Tag>
                );
            case "failed":
                return (
                    <Tag className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border-rose-200">
                        <AlertCircle className="w-3.5 h-3.5" /> Failed
                    </Tag>
                );
            case "archived":
                return <Tag>Archived</Tag>;
            default:
                return null;
        }
    };

    const columns: ColumnsType<PostRecord> = [
        {
            title: "Thumbnail",
            dataIndex: "mediaUrls",
            key: "mediaUrls",
            width: "100px",
            render: (mediaUrls: string[]) => {
                const thumb = mediaUrls && mediaUrls.length > 0 ? mediaUrls[0] : null;
                return (
                    <div className="w-14 h-11 rounded-xl bg-slate-900 border border-slate-700/80 overflow-hidden flex items-center justify-center shadow-inner group relative shrink-0">
                        {thumb ? (
                            <Image unoptimized width={56} height={44}
                                src={thumb}
                                alt="Thumbnail"
                                className="w-full h-full object-cover group-hover:scale-110 transition duration-300"
                            />
                        ) : (
                            <div className="w-full h-full bg-slate-800/90 flex items-center justify-center text-slate-500">
                                <ImageIcon className="w-4 h-4 text-slate-400" />
                            </div>
                        )}
                    </div>
                );
            },
        },
        {
            title: "Caption",
            dataIndex: "baseContent",
            key: "baseContent",
            width: "35%",
            render: (content: string, record) => (
                <div className="space-y-1">
                    <Link href={`/user/posts/view/${record._id}`} className="text-sm font-bold text-slate-800 line-clamp-2 hover:text-purple-600">
                        {content}
                    </Link>
                    <div className="flex items-center gap-2">
                        <p className="text-slate-400 font-mono text-[11px] tracking-wide">
                            ID: {record._id.slice(-6).toUpperCase()}
                        </p>
                        {record.tags && record.tags.length > 0 && (
                            <div className="flex gap-1">
                                {record.tags.slice(0, 2).map((t, idx) => (
                                    <span key={idx} className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.2 rounded font-mono">
                                        #{t}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            ),
        },
        {
            title: "Target Channels & Health",
            dataIndex: "targets",
            key: "targets",
            width: "25%",
            render: (targets: PostTargetRecord[], record) => (
                <div className="flex flex-wrap gap-1.5">
                    {targets && targets.length > 0 ? (
                        targets.map((target) => renderPlatformBadge(target, record))
                    ) : (
                        <span className="text-xs text-slate-400">No targets</span>
                    )}
                </div>
            ),
        },
        {
            title: "Status",
            dataIndex: "status",
            key: "status",
            width: "14%",
            render: (status: PostRecord["status"]) => renderStatusTag(status),
        },
        {
            title: "Schedule / Date",
            key: "date",
            width: "14%",
            render: (_, record) => {
                const date = record.publishedAt || record.scheduledAt || record.createdAt;
                return (
                    <span className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {date ? new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Draft'}
                    </span>
                );
            },
        },
        {
            title: "Actions",
            key: "action",
            align: "right",
            width: "12%",
            render: (_, record) => (
                <div className="flex items-center justify-end gap-1.5">
                    <Tooltip title="View post"><Link href={`/user/posts/view/${record._id}`} aria-label="View post" className="btn rounded-lg bg-slate-100 p-2 text-slate-700"><Eye size={16} /></Link></Tooltip>
                    {/* Instant Publish / Retry All button */}
                    {(record.status === "draft" || record.status === "scheduled" || record.status === "failed" || record.status === "partially_published") && (
                        <Tooltip title={record.status === "failed" ? "Retry Publishing" : "Publish Now"}>
                            <button aria-label="Publish now"
                                onClick={() => handlePublishNow(record._id)}
                                disabled={actionLoadingId === record._id}
                                className="btn p-2 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-600 transition cursor-pointer"
                            >
                                <Send className={`w-4 h-4 ${actionLoadingId === record._id ? 'animate-spin' : ''}`} />
                            </button>
                        </Tooltip>
                    )}

                    {/* Edit button */}
                    {record.status !== "published" && record.status !== "publishing" && (
                        <Tooltip title="Edit Post">
                            <button aria-label="Edit post"
                                onClick={() => handleOpenEdit(record)}
                                className="btn p-2 rounded-lg bg-slate-100 hover:bg-amber-50 text-slate-600 hover:text-amber-600 transition cursor-pointer"
                            >
                                <Edit3 className="w-4 h-4" />
                            </button>
                        </Tooltip>
                    )}

                    {/* Delete button */}
                    <Tooltip title="Delete Post">
                        <Popconfirm
                            title="Delete this post?"
                            description="Remove this post from your workspace? Copies already published on social platforms stay live."
                            onConfirm={() => handleDelete(record._id)}
                            okText="Yes, Delete"
                            cancelText="Cancel"
                            okButtonProps={{ danger: true }}
                        >
                            <button aria-label="Delete post" className="btn p-2 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-600 transition cursor-pointer">
                                <Trash2 className="w-4 h-4" />
                            </button>
                        </Popconfirm>
                    </Tooltip>
                </div>
            ),
        },
    ];

    return (
        <div className="p-6 space-y-6 max-w-7xl mx-auto">
            {/* Header Section */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 card p-6">
                <div>
                    <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                        <PenSquare className="w-7 h-7 text-purple-600" /> Posts
                    </h1>
                    <p className="text-slate-500 text-sm mt-1">
                        Manage your workspace posts and track publishing by account.
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    <button
                        onClick={loadPosts}
                        disabled={isLoading}
                        className="btn flex items-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-medium transition-all"
                    >
                        <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                        Refresh
                    </button>
                    <Link
                        href="/user/create-post"
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-medium text-sm transition-all shadow-md active:scale-95"
                    >
                        <Plus className="w-4 h-4" /> Create New Post
                    </Link>
                </div>
            </div>

            {/* Quick Metrics Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="card p-5 flex items-center justify-between hover:-translate-y-1 transition-all">
                    <div>
                        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Posts</p>
                        <h3 className="text-2xl font-bold text-slate-800 mt-1">{summary?.total ?? "—"}</h3>
                    </div>
                    <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold">
                        <PenSquare className="w-5 h-5" />
                    </div>
                </div>

                <div className="card p-5 flex items-center justify-between hover:-translate-y-1 transition-all">
                    <div>
                        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Published</p>
                        <h3 className="text-2xl font-bold text-emerald-600 mt-1">{summary?.published ?? "—"}</h3>
                    </div>
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                        <CheckCircle2 className="w-5 h-5" />
                    </div>
                </div>

                <div className="card p-5 flex items-center justify-between hover:-translate-y-1 transition-all">
                    <div>
                        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Scheduled</p>
                        <h3 className="text-2xl font-bold text-blue-600 mt-1">{summary?.scheduled ?? "—"}</h3>
                    </div>
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
                        <Clock className="w-5 h-5" />
                    </div>
                </div>

                <div className="card p-5 flex items-center justify-between hover:-translate-y-1 transition-all">
                    <div>
                        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Failed / Issues</p>
                        <h3 className="text-2xl font-bold text-rose-600 mt-1">{summary ? summary.failed + (summary.partiallyPublished ?? 0) : "—"}</h3>
                    </div>
                    <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center font-bold">
                        <AlertCircle className="w-5 h-5" />
                    </div>
                </div>
            </div>

            {/* Assisted publishing: posts waiting for the user to share on Facebook */}
            {Boolean(summary?.awaitingShare) && summary && statusFilter !== "awaiting_share" && (
                <div className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-blue-200 bg-blue-50/60">
                    <div className="flex items-center gap-3">
                        <span className="w-9 h-9 rounded-xl bg-[#1877F2] text-white flex items-center justify-center shrink-0">
                            <FaFacebook className="w-5 h-5" />
                        </span>
                        <div>
                            <p className="text-sm font-semibold text-slate-800">
                                {summary.awaitingShare} {summary.awaitingShare === 1 ? "post is" : "posts are"} ready to share on Facebook
                            </p>
                            <p className="text-xs text-slate-600">Facebook needs you to confirm posts to your personal account — it takes a few seconds each.</p>
                        </div>
                    </div>
                    <button
                        onClick={() => { setStatusFilter("awaiting_share"); setPage(1); }}
                        className="btn px-4 py-2 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold shrink-0"
                    >
                        Review now
                    </button>
                </div>
            )}

            {Boolean(summary?.pendingApproval) && summary && statusFilter !== "pending_approval" && (
                <div className="card flex flex-wrap items-center justify-between gap-3 border border-orange-200 p-4 dark:border-orange-500/30">
                    <p className="flex items-center gap-3 text-sm font-semibold"><ClipboardCheck className="text-orange-700 dark:text-orange-300" />{summary.pendingApproval} {summary.pendingApproval === 1 ? "post is" : "posts are"} waiting for approval</p>
                    <button onClick={() => { setStatusFilter("pending_approval"); setPage(1); }} className="btn rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white">Show them</button>
                </div>
            )}

            {/* Filter Section */}
            <div className="card p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                        <Filter className="w-4 h-4 text-purple-600" />
                        <h3 className="text-sm font-bold text-slate-800">Filter & Search</h3>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600">
                            {isLoading ? "Loading…" : loadError ? "Unavailable" : `${totalItems} total posts`}
                        </span>
                    </div>

                    {(searchTerm || channelFilter !== "all" || statusFilter !== "all") && (
                        <button
                            onClick={resetFilters}
                            className="btn inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700 transition cursor-pointer"
                        >
                            <RotateCcw className="w-3.5 h-3.5" /> Reset Filters
                        </button>
                    )}
                </div>

                <nav aria-label="Filter posts by platform" className="flex flex-wrap gap-2">
                    {channels.map((value) => <button key={value}
                        aria-pressed={channelFilter === value}
                        onClick={() => setChannelFilter(value)}
                        className={`rounded-full px-3 py-1.5 text-sm font-medium ${channelFilter === value ? "bg-purple-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
                        {value === "all" ? "All posts" : platformName(value)}
                    </button>)}
                </nav>
                <div className="flex flex-col md:flex-row items-center justify-between gap-4">
                    <Input
                        prefix={<Search className="w-4 h-4 text-slate-400 mr-2" />}
                        placeholder="Search posts by content or keyword..."
                        value={searchTerm}
                        aria-label="Search posts"
                        onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                        className="w-full md:!w-96 h-10 rounded-xl border-slate-200 shadow-xs"
                        allowClear
                    />

                    <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                        <Select
                            value={statusFilter}
                            aria-label="Post status"
                            onChange={(value) => { setStatusFilter(value); setPage(1); }}
                            className="w-44 h-10"
                            options={[
                                { value: "all", label: "⚡ All Statuses" },
                                { value: "published", label: "✅ Published" },
                                { value: "awaiting_share", label: "📣 Ready to share" },
                                { value: "partially_published", label: "⚠️ Partial Delivery" },
                                { value: "pending_approval", label: "📝 Needs approval" },
                                { value: "scheduled", label: "🕒 Scheduled" },
                                { value: "publishing", label: "🔄 Publishing" },
                                { value: "draft", label: "📝 Draft" },
                                { value: "failed", label: "❌ Failed" },
                                { value: "archived", label: "Archived" },
                            ]}
                        />
                    </div>
                </div>
            </div>

            {/* Ant Design Table */}
            <div className="card overflow-hidden">
                {loadError && <div role="alert" className="p-4 text-rose-700">{loadError} <button onClick={loadPosts} className="underline">Retry</button></div>}
                <Table
                    scroll={{ x: 900 }}
                    locale={{ emptyText: loadError ? "Posts could not be loaded." : "No posts match this selection." }}
                    columns={columns}
                    dataSource={posts}
                    rowKey="_id"
                    loading={isLoading}
                    pagination={{
                        current: page,
                        pageSize: pageSize,
                        total: totalItems,
                        showSizeChanger: true,
                        pageSizeOptions: ["5", "10", "20", "50"],
                        onChange: (newPage, newPageSize) => {
                            setPage(newPage);
                            setPageSize(newPageSize);
                        },
                    }}
                    className="custom-antd-table"
                />
            </div>

            <FacebookShareDialog
                target={shareTarget}
                onClose={() => setShareTarget(null)}
                onShared={() => {
                    setShareTarget(null);
                    loadPosts();
                }}
            />

            {/* Edit Modal */}
            <Modal
                title="Edit Post Content"
                open={!!editingPost}
                onOk={handleSaveEdit}
                confirmLoading={isSavingEdit}
                onCancel={() => setEditingPost(null)}
                okText="Save Changes"
                cancelText="Cancel"
            >
                <div className="py-4 space-y-3">
                    <label className="text-xs font-semibold text-slate-600">Base Post Text</label>
                    <textarea
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        rows={5}
                        className="w-full p-3 rounded-xl border border-slate-200 focus:outline-none focus:border-purple-600 text-sm"
                    />
                </div>
            </Modal>
        </div>
    );
}

export default function UserPosts() {
    return (
        <Suspense fallback={<div className="p-8 text-center" />}>
            <WorkspaceContent>{(id) => <UserPostsInner key={id} workspaceId={id} />}</WorkspaceContent>
        </Suspense>
    );
}
