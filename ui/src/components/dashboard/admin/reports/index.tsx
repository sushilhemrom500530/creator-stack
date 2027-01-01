import { TicketQueue } from "../shared/ticket-queue";

export default function Reports() {
    return <TicketQueue type="abuse" title="Abuse reports" description="Spam, harassment and other misuse reported by customers. Suspend people in Users, or remove content in Posts." />;
}
