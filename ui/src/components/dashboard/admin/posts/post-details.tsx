"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { App, Button, Popconfirm } from "antd";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { adminApi } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { dateTime } from "@/lib/format";
import { PageHeading, Panel } from "@/components/reuseable/panel";
import { LoadState } from "../shared/load-state";
import { Person } from "../shared/person";
import { platformName } from "../shared/platforms";
import { StatusTag } from "../shared/status-tag";

const isVideo = (url: string) => /\.(mp4|mov|webm)(\?|$)|\/video\/upload\//i.test(url);

export default function AdminPostDetails({ id }: { id: string }) {
    const router = useRouter();
    const { message } = App.useApp();
    const query = useQuery(`post-${id}`, () => adminApi.post(id));
    const remove = async () => {
        try { await adminApi.deletePost(id); message.success("Post removed"); router.push("/admin/posts"); } catch (error) { message.error(errorText(error)); }
    };
    return (
        <div className="space-y-6">
            <Link href="/admin/posts" className="inline-flex items-center gap-2 text-sm text-slate-600 hover:text-primary dark:text-zinc-300"><ArrowLeft size={16} aria-hidden />All posts</Link>
            <PageHeading title="Post details" actions={
                <Popconfirm title="Remove this post?" description="It disappears from CreatorStack. Anything already on a social network stays there." okText="Remove" okButtonProps={{ danger: true }} onConfirm={remove}>
                    <Button danger disabled={!query.data}>Remove post</Button>
                </Popconfirm>
            } />
            <LoadState query={query}>{(post) => (
                <div className="grid gap-6 lg:grid-cols-3">
                    <div className="space-y-6 lg:col-span-2">
                        <Panel title="Content" actions={<StatusTag status={post.status} />}>
                            <p className="whitespace-pre-wrap wrap-break-word text-slate-800 dark:text-zinc-200">{post.baseContent}</p>
                            {post.mediaUrls.length > 0 && (
                                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                                    {post.mediaUrls.map((url) => isVideo(url)
                                        ? <video key={url} src={url} controls preload="metadata" className="aspect-square w-full rounded-xl bg-black object-contain" />
                                        // eslint-disable-next-line @next/next/no-img-element -- customer media comes from any host
                                        : <img key={url} src={url} alt="" loading="lazy" className="aspect-square w-full rounded-xl object-cover" />)}
                                </div>
                            )}
                        </Panel>
                        <Panel title="Delivery">
                            {!post.targets.length ? <p className="text-sm text-slate-500 dark:text-zinc-400">No accounts selected.</p> : (
                                <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                                    {post.targets.map((t, i) => (
                                        <li key={i} className="py-4 first:pt-0 last:pb-0">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <span className="font-medium">{platformName(t.platform)} · {t.accountId?.accountName || "Removed account"}</span>
                                                <span className="flex items-center gap-3">
                                                    {t.externalPostUrl && /^https:\/\//.test(t.externalPostUrl) && <a href={t.externalPostUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary">View <ExternalLink size={14} aria-hidden /></a>}
                                                    <StatusTag status={t.status} />
                                                </span>
                                            </div>
                                            {t.errorMessage && <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">{t.errorMessage}</p>}
                                            {t.platformContent && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-500 dark:text-zinc-400">{t.platformContent}</p>}
                                            <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{t.publishedAt ? `Published ${dateTime(t.publishedAt)}` : "Not published"}{t.retryCount ? ` · ${t.retryCount} retries` : ""}</p>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Panel>
                    </div>
                    <Panel title="About">
                        <dl className="space-y-4 text-sm">
                            {([["Author", <Person key="a" person={post.userId} />], ["Workspace", post.workspaceId?.name || "Removed workspace"], ["Created", dateTime(post.createdAt)], ["Scheduled for", dateTime(post.scheduledAt)], ["Published", dateTime(post.publishedAt)]] as const).map(([label, value]) => (
                                <div key={label}><dt className="text-slate-500 dark:text-zinc-400">{label}</dt><dd className="mt-0.5">{value}</dd></div>
                            ))}
                        </dl>
                    </Panel>
                </div>
            )}</LoadState>
        </div>
    );
}
