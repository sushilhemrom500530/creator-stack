"use client";

import type { AdminTransaction } from "@/lib/platform-api";
import { dateTime, money, number } from "@/lib/format";
import { PageHeading } from "@/components/reuseable/panel";
import { AdminList } from "../shared/admin-list";
import { moneyList } from "../overview";
import { Person } from "../shared/person";
import { Stats } from "../shared/stats";
import { StatusTag } from "../shared/status-tag";

export default function Transactions() {
    return (
        <div className="space-y-6">
            <PageHeading title="Transactions" description="Payments reported by Stripe. Refunds are made in the Stripe dashboard." />
            <AdminList<AdminTransaction>
                label="Transactions" endpoint="/admin/transactions" searchPlaceholder="Search customer or invoice" emptyText="No payments yet."
                filters={[{ name: "status", label: "All statuses", options: [{ value: "paid", label: "Paid" }, { value: "failed", label: "Failed" }] }]}
                header={(meta) => <Stats items={[
                    { label: "Received in 30 days", value: moneyList(meta.revenue?.paidLast30Days || []) },
                    { label: "Monthly recurring revenue", value: moneyList(meta.revenue?.monthlyRecurring || []), note: "Estimate" },
                    { label: "Paying customers", value: number(meta.revenue?.subscribers || 0) },
                    { label: "Failed payments", value: number(meta.failed || 0) },
                ]} />}
                columns={[
                    { title: "Customer", render: (_, t) => <Person person={t.userId} /> },
                    { title: "Description", render: (_, t) => <span className="line-clamp-2 max-w-xs whitespace-normal">{t.description || "Subscription"}</span> },
                    { title: "Amount", align: "right", render: (_, t) => <span className="tabular-nums">{money(t.amount, t.currency)}</span> },
                    { title: "Status", render: (_, t) => <StatusTag status={t.status} /> },
                    { title: "Date", render: (_, t) => dateTime(t.issuedAt) },
                    { title: "Invoice", render: (_, t) => t.invoiceUrl ? <a href={t.invoiceUrl} target="_blank" rel="noopener noreferrer" className="text-primary">{t.number || "Open"}</a> : t.number || "—" },
                ]}
            />
        </div>
    );
}
