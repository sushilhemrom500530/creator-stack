"use client";

import { useQuery } from "@/hooks/use-query";
import { adminApi, type AdminSubscriber } from "@/lib/platform-api";
import { date, money, number } from "@/lib/format";
import { PageHeading } from "@/components/reuseable/panel";
import { AdminList } from "../shared/admin-list";
import { Person } from "../shared/person";
import { Stats } from "../shared/stats";
import { StatusTag, statusLabel } from "../shared/status-tag";

export default function Subscribers() {
    const plans = useQuery("plans", adminApi.plans);
    return (
        <div className="space-y-6">
            <PageHeading title="Subscribers" description="Customers on a paid or granted plan. To give someone a plan for free, open them in Users." />
            <AdminList<AdminSubscriber>
                label="Subscribers" endpoint="/admin/subscribers" searchPlaceholder="Search name or email" emptyText="No subscribers yet."
                filters={[
                    { name: "status", label: "All statuses", options: ["active", "trialing", "past_due", "canceled", "unpaid", "incomplete"].map((value) => ({ value, label: statusLabel(value) })) },
                    { name: "planId", label: "All plans", options: (plans.data || []).filter((p) => !p.isDefault).map((p) => ({ value: p._id, label: p.name })) },
                ]}
                header={(meta) => <Stats items={[["active", "Active"], ["trialing", "On trial"], ["past_due", "Payment overdue"], ["canceled", "Cancelled"]].map(([key, label]) => ({ label, value: number(meta.counts?.[key] || 0) }))} />}
                columns={[
                    { title: "Customer", render: (_, s) => <Person person={s.userId} /> },
                    { title: "Plan", render: (_, s) => s.planId?.name || "Removed plan" },
                    { title: "Price", render: (_, s) => s.source === "manual" ? "Granted, no charge" : s.planId ? `${money(s.interval === "year" ? s.planId.yearlyPrice : s.planId.monthlyPrice, s.planId.currency)} a ${s.interval}` : "—" },
                    { title: "Status", render: (_, s) => <StatusTag status={s.status} /> },
                    { title: "Renews", render: (_, s) => !s.currentPeriodEnd || s.status === "canceled" ? "—" : s.cancelAtPeriodEnd ? `Ends ${date(s.currentPeriodEnd)}` : date(s.currentPeriodEnd) },
                    { title: "Customer since", render: (_, s) => date(s.createdAt) },
                ]}
            />
        </div>
    );
}
