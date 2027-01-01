"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { App, Button, DatePicker, Modal, Spin } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { postsApi, type CalendarEntry } from "@/lib/api";
import type { PostRecord } from "../posts";
import { isValidHttpUrl } from "../create-post/post-rules";
import { canMove, reschedule } from "./reschedule";
import { platformName, statuses } from "./calendar-utils";

type Detail = PostRecord & { userId?: { name?: string } | null };

export default function PostPreview({ id, accountId, platform, entry, onMoved, onClose }: { onMoved: () => void; id: string; accountId?: string; platform?: string; entry?: CalendarEntry; onClose: () => void }) {
    const [post, setPost] = useState<Detail | null>(null);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const { message } = App.useApp();
    const [when, setWhen] = useState<Dayjs | null>(null);
    const [moving, setMoving] = useState(false);
    const move = async () => {
        if (!post || !when) return;
        setMoving(true);
        try { message.success(await reschedule(id, post.status, when.second(0).millisecond(0).toDate())); onMoved(); }
        catch (err) { message.error(err instanceof Error ? err.message : "The post could not be moved."); setMoving(false); }
    };
    useEffect(() => {
        let active = true;
        postsApi.getPost(id).then((value: Detail) => { if (active) setPost(value); })
            .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : "Could not load this post."); });
        return () => { active = false; };
    }, [id, attempt]);
    const scoped = Boolean(accountId || platform);
    const targets = (post?.targets || []).filter((t) => {
        const id = typeof t.accountId === "object" ? t.accountId?._id : t.accountId;
        return (!platform || t.platform === platform) && (!accountId || id === accountId) && (!scoped || !entry || entry.accountIds.includes(id || ""));
    });
    const media = [...new Set(targets.flatMap((t) => t.mediaOverrides?.length ? t.mediaOverrides : post?.mediaUrls || []))];
    const content = scoped && targets.length === 1 ? targets[0].platformContent || post?.baseContent : post?.baseContent;

    return (
        <Modal open title="Post details" onCancel={onClose} footer={null} width={560}>
            {error ? <div role="alert">{error} <button className="btn underline" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Retry</button></div>
                : !post ? <div className="py-8 text-center"><Spin /></div>
                : <div className="space-y-4">
                    <div className="flex gap-2 items-center flex-wrap">
                        {scoped && entry && <span className={`rounded-md px-2 py-1 text-xs font-semibold ${statuses[entry.status].color}`}>Selected targets: {statuses[entry.status].label} · {new Date(entry.calendarAt).toLocaleString()}</span>}
                        {!scoped && <span className={`rounded-md px-2 py-1 text-xs font-semibold ${statuses[post.status].color}`}>{statuses[post.status].label}</span>}
                        {post.userId?.name && <span className="text-sm">{post.userId.name}</span>}
                    </div>
                    <p className="whitespace-pre-wrap break-words max-h-56 overflow-y-auto">{content}</p>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                        {([["Created", post.createdAt], ["Scheduled", scoped ? entry?.status === "scheduled" ? entry.calendarAt : null : post.scheduledAt], ["Published", scoped ? entry?.status === "published" ? entry.calendarAt : null : post.publishedAt]] as const).map(([label, at]) => at && (
                            <div key={label} className="contents"><dt>{label}</dt><dd><time dateTime={at}>{new Date(at).toLocaleString()}</time></dd></div>
                        ))}
                    </dl>
                    {canMove(post) && post.scheduledAt && <div className="flex flex-wrap items-center gap-2">
                        <DatePicker aria-label="New date and time" showTime={{ format: "h:mm A", minuteStep: 5, use12Hours: true }} format="MMM D, YYYY h:mm A" allowClear={false} showNow={false} value={when || dayjs(post.scheduledAt)} onChange={setWhen} disabledDate={(d) => d.isBefore(dayjs().startOf("day"))} />
                        <Button disabled={!when} loading={moving} onClick={() => void move()}>Change time</Button>
                    </div>}
                    <Link href={`/user/posts/view/${post._id}`} className="inline-block text-sm font-semibold text-primary">{post.status === "pending_approval" ? "Open to review" : "Open post"}</Link>
                    {media.length > 0 && <div className="flex flex-wrap gap-3">{media.map((url, i) => isValidHttpUrl(url) &&
                        <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="text-primary underline">Attachment {i + 1}</a>)}</div>}
                    <ul className="divide-y divide-slate-200 dark:divide-zinc-800">
                        {targets.map((t, index) => (
                            <li key={index} className="py-2 text-sm">
                                {scoped && (!platform || t.platform === platform) && (!accountId || (typeof t.accountId === "object" ? t.accountId?._id : t.accountId) === accountId) && <p className="text-xs font-semibold text-primary">Selected target</p>}
                                <div className="flex justify-between gap-3">
                                    <span>{platformName(t.platform)}{typeof t.accountId === "object" && t.accountId?.accountName && ` · ${t.accountId.accountName}`}</span>
                                    <span className="capitalize">{t.status.replaceAll("_", " ")}</span>
                                </div>
                                {t.errorMessage && <p className="text-rose-600 text-xs mt-1">{t.errorMessage}</p>}
                                {scoped && (!platform || t.platform === platform) && (!accountId || (typeof t.accountId === "object" ? t.accountId?._id : t.accountId) === accountId) && t.platformContent && <p className="mt-1 whitespace-pre-wrap break-words">{t.platformContent}</p>}
                                {t.externalPostUrl && isValidHttpUrl(t.externalPostUrl) && <a href={t.externalPostUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">View published post</a>}
                            </li>
                        ))}
                    </ul>
                    {targets.some((t) => t.status === "awaiting_share") && <Link className="text-primary font-semibold" href={`/user/posts?share=${post._id}`}>Finish sharing on Facebook</Link>}
                </div>}
        </Modal>
    );
}
