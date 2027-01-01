import { Tag } from "antd";
import { words } from "@/lib/format";

const COLORS: Record<string, string> = {
    active: "green", published: "green", paid: "green", closed: "default", trialing: "blue", scheduled: "blue", publishing: "blue", processing: "blue", open: "blue",
    pending: "gold", pending_approval: "gold", past_due: "gold", partially_published: "gold", awaiting_share: "gold", needs_reauth: "gold", expired: "gold", inactive: "default",
    failed: "red", suspended: "red", error: "red", revoked: "red", unpaid: "red", urgent: "red", high: "orange",
};
const LABELS: Record<string, string> = { needs_reauth: "Reconnect needed", canceled: "Cancelled", awaiting_share: "Waiting to be shared", pending_approval: "Waiting for approval" };

export const statusLabel = (status: string) => LABELS[status] || words(status);
export function StatusTag({ status }: { status: string }) {
    return <Tag color={COLORS[status] || "default"} className="m-0!">{statusLabel(status)}</Tag>;
}
