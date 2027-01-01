"use client";

import { useEffect, useState } from "react";
import { App, Button, Input, Modal } from "antd";
import { ClipboardCheck } from "lucide-react";
import { postsApi, workspacesApi } from "@/lib/api";
import { canApprove, roleIn } from "@/lib/workspace-roles";
import { useCurrentUser } from "@/providers/auth/current-user";
import type { PostRecord } from "./index";

/** Shown while a post waits for review, and to its author after it was sent back. */
export default function ReviewPanel({ post, onDecided }: { post: PostRecord; onDecided: () => void }) {
    const { message } = App.useApp();
    const { user } = useCurrentUser();
    const [reviewer, setReviewer] = useState(false);
    const [busy, setBusy] = useState("");
    const [note, setNote] = useState<string | null>(null);
    const waiting = post.status === "pending_approval";
    const late = !post.approval?.publishNow && !!post.scheduledAt && new Date(post.scheduledAt) < new Date();

    useEffect(() => {
        if (!waiting || !post.workspaceId) return;
        let active = true;
        workspacesApi.getWorkspaces().then((rows) => { if (active) setReviewer(canApprove(roleIn(rows.find((w) => w._id === post.workspaceId), user.id))); }, () => undefined);
        return () => { active = false; };
    }, [waiting, post.workspaceId, user.id]);

    const decide = async (key: string, action: () => Promise<PostRecord>, done: (post: PostRecord) => string) => {
        setBusy(key);
        try {
            const result = await action();
            if (result.status === "failed" || result.status === "partially_published") message.warning(done(result)); else message.success(done(result));
            setNote(null);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "That did not work. Please try again.", 6);
        } finally {
            setBusy("");
            // Also after an error: the post may have been changed or decided by someone else.
            onDecided();
        }
    };
    const approve = (publishNow?: boolean) => decide("approve", () => postsApi.approve(post._id, post.updatedAt!, publishNow), (result) =>
        result.status === "scheduled" ? "Approved and scheduled." : result.status === "published" ? "Approved and published." : result.status === "awaiting_share" ? "Approved. The author can now share it on Facebook." : "Approved, but some destinations failed. See below.");

    if (post.status === "draft" && post.approval?.state === "rejected") {
        return <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            <h2 className="font-bold">Changes requested</h2><p className="mt-1 whitespace-pre-wrap break-words">{post.approval.note}</p>
        </section>;
    }
    if (!waiting) return null;
    return <section aria-label="Review" className="flex flex-wrap items-center gap-4 rounded-2xl border border-primary/30 bg-primary/5 p-5 text-sm">
        <ClipboardCheck className="shrink-0 text-primary" />
        <div className="min-w-48 flex-1">
            <h2 className="font-bold">{reviewer ? "This post needs your decision" : "Waiting for approval"}</h2>
            <p className="mt-1 text-slate-600 dark:text-zinc-300">{post.approval?.publishNow || !post.scheduledAt ? "It goes out as soon as it is approved." : late ? "Its planned time has passed. Publish it now, or send it back for a new time." : `It goes out on ${new Date(post.scheduledAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} once approved.`}</p>
        </div>
        {reviewer && <div className="flex flex-wrap gap-2">
            <Button disabled={!!busy} onClick={() => setNote("")}>Request changes</Button>
            <Button type="primary" loading={busy === "approve"} disabled={!!busy} onClick={() => void approve(late || undefined)}>{late ? "Approve and publish now" : "Approve"}</Button>
        </div>}
        <Modal open={note !== null} title="Request changes" okText="Send back" confirmLoading={busy === "reject"} okButtonProps={{ disabled: !note?.trim() }} onCancel={() => setNote(null)}
            onOk={() => void decide("reject", () => postsApi.reject(post._id, post.updatedAt!, note!.trim()), () => "Sent back to the author.")}>
            <label htmlFor="review-note" className="mb-1 block text-sm font-medium">What should change?</label>
            <Input.TextArea id="review-note" rows={4} maxLength={500} showCount value={note ?? ""} onChange={(e) => setNote(e.target.value)} />
        </Modal>
    </section>;
}
