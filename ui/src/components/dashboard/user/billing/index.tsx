"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, App, Button, Segmented, Tag } from "antd";
import { Check } from "lucide-react";
import { billingApi, type BillingInterval, type BillingOverview, type Plan } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { date, limitText, money, number } from "@/lib/format";
import { planFeatures } from "@/lib/plan-features";
import { PageHeading, Panel } from "@/components/reuseable/panel";
import { LoadState } from "@/components/dashboard/admin/shared/load-state";
import { StatusTag } from "@/components/dashboard/admin/shared/status-tag";

const ENTITLED = ["active", "trialing", "past_due"];

export default function Billing() {
    const router = useRouter();
    const checkout = useSearchParams().get("checkout");
    const { message, modal } = App.useApp();
    const overview = useQuery("billing", billingApi.overview);
    const plans = useQuery("public-plans", billingApi.plans);
    const [interval, setBillingInterval] = useState<BillingInterval>("month");
    const [busy, setBusy] = useState("");

    // Stripe confirms payment to the server separately, usually a few seconds after the customer returns.
    const confirmed = overview.data?.subscription?.source === "stripe" && ENTITLED.includes(overview.data.subscription.status);
    const waiting = checkout === "success" && !confirmed;
    const { reload } = overview;
    const checks = useRef(0);
    useEffect(() => {
        if (!waiting) return;
        const timer = setInterval(() => { if (++checks.current > 15) clearInterval(timer); else reload(); }, 2000);
        return () => clearInterval(timer);
    }, [waiting, reload]);

    const run = async (key: string, action: () => Promise<{ url?: string; message?: string }>) => {
        setBusy(key);
        try {
            const result = await action();
            if (result.url) { window.location.assign(result.url); return; }
            message.success(result.message || "Done");
            reload();
        } catch (error) { message.error(errorText(error)); }
        setBusy("");
    };
    const choose = (plan: Plan, data: BillingOverview) => {
        const start = () => run(plan._id, () => billingApi.checkout(plan._id, interval));
        if (!confirmed) { void start(); return; }
        modal.confirm({
            title: `Change to ${plan.name}?`, okText: "Change plan", onOk: start,
            content: `You leave ${data.planName} now. Your saved card is charged, or your account credited, for the difference in the current period.`,
        });
    };

    return (
        <div className="space-y-6">
            <PageHeading title="Billing" description="Your plan covers every workspace you own." />
            {checkout === "cancelled" && <Alert type="info" showIcon closable title="Payment cancelled. You were not charged." onClose={() => router.replace("/user/billing")} />}
            {waiting && <Alert type="info" showIcon title="Confirming your payment. This usually takes a few seconds; if it takes longer, refresh this page." />}
            {checkout === "success" && confirmed && <Alert type="success" showIcon closable title={`Thank you! You are now on ${overview.data?.planName}.`} onClose={() => router.replace("/user/billing")} />}
            <LoadState query={overview}>{(data) => {
                const sub = data.subscription;
                const usage: Array<{ label: string; used?: number; limit: number | null }> = [
                    { label: "Workspaces", used: data.usage.workspaces, limit: data.limits.workspaces },
                    { label: "Connected accounts", used: data.usage.socialAccounts, limit: data.limits.socialAccounts },
                    { label: "AI tokens this month", used: data.usage.aiTokensPerMonth, limit: data.limits.aiTokensPerMonth },
                    { label: "Members per workspace", limit: data.limits.membersPerWorkspace },
                ];
                return (
                    <div className="space-y-6">
                        {sub?.status === "past_due" && <Alert type="warning" showIcon title="Your last payment failed. Update your card to keep your plan." />}
                        <Panel title={`${data.planName} plan`} description={
                            sub?.source === "manual" && sub.status === "active" ? "Provided by CreatorStack at no charge."
                                : confirmed && sub?.currentPeriodEnd ? `${sub.cancelAtPeriodEnd ? "Ends" : sub.status === "trialing" ? "Trial ends" : "Renews"} on ${date(sub.currentPeriodEnd)}.` : undefined
                        } actions={(confirmed || data.invoices.length > 0) && <Button loading={busy === "portal"} onClick={() => void run("portal", billingApi.portal)}>Manage card and subscription</Button>}>
                            <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                                {usage.map(({ label, used, limit }) => (
                                    <div key={label}>
                                        <dt className="text-sm text-slate-500 dark:text-zinc-400">{label}</dt>
                                        <dd className="mt-1 font-semibold">{used === undefined ? limitText(limit) : `${number(used)} of ${limitText(limit).toLowerCase()}`}</dd>
                                        {used !== undefined && limit !== null && <dd aria-hidden className="mt-2 h-2 rounded bg-slate-100 dark:bg-zinc-800"><div className={`h-2 rounded ${used >= limit ? "bg-amber-600" : "bg-[#7C3AED]"}`} style={{ width: `${limit ? Math.min(100, (used / limit) * 100) : 100}%` }} /></dd>}
                                    </div>
                                ))}
                            </dl>
                        </Panel>
                        <section aria-label="Plans" className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">Plans</h2>
                                <Segmented<BillingInterval> aria-label="Billing period" value={interval} onChange={setBillingInterval} options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly" }]} />
                            </div>
                            {!data.paymentsEnabled && <Alert className="mb-4!" type="info" showIcon title="Online payment is not available yet. Contact support to change your plan." />}
                            <LoadState query={plans}>{(list) => (
                                <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                                    {list.map((plan) => {
                                        const current = data.planName === plan.name && (plan.isDefault || sub?.source === "manual" || sub?.interval === interval);
                                        return (
                                            <article key={plan._id} aria-label={plan.name} className={`flex flex-col rounded-2xl border bg-white p-6 dark:bg-[#121316] ${plan.isPopular ? "border-[#7C3AED]" : "border-slate-200 dark:border-zinc-800"}`}>
                                                <div className="flex items-center justify-between gap-2"><h3 className="text-lg font-bold">{plan.name}</h3>{plan.isPopular && <Tag color="purple" className="m-0!">Most popular</Tag>}</div>
                                                <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">{plan.description}</p>
                                                <p className="mt-4 text-3xl font-bold">{money(interval === "year" ? plan.yearlyPrice : plan.monthlyPrice, plan.currency)}<span className="text-sm font-normal text-slate-500 dark:text-zinc-400"> a {interval}</span></p>
                                                <ul className="mt-5 flex-1 space-y-2 text-sm">{planFeatures(plan).map((f) => <li key={f} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[#7C3AED] dark:text-[#8B5CF6]" aria-hidden />{f}</li>)}</ul>
                                                <div className="mt-6">
                                                    {current && !sub?.cancelAtPeriodEnd ? <Button block disabled>Current plan</Button>
                                                        : plan.isDefault ? <p className="text-center text-sm text-slate-500 dark:text-zinc-400">{confirmed ? "Cancel your subscription to move here." : "Included for everyone"}</p>
                                                            : <Button block type="primary" disabled={!data.paymentsEnabled || waiting} loading={busy === plan._id} onClick={() => choose(plan, data)}>{current ? "Keep this plan" : plan.trialDays && !sub?.trialUsed && !confirmed ? `Try free for ${plan.trialDays} days` : `Choose ${plan.name}`}</Button>}
                                                </div>
                                            </article>
                                        );
                                    })}
                                </div>
                            )}</LoadState>
                        </section>
                        <Panel title="Invoices">
                            {!data.invoices.length ? <p className="text-sm text-slate-500 dark:text-zinc-400">No invoices yet.</p> : (
                                <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                                    {data.invoices.map((i) => (
                                        <li key={i._id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3 text-sm">
                                            <span className="w-28">{date(i.issuedAt)}</span><span className="min-w-40 flex-1">{i.description || "Subscription"}</span>
                                            <span className="font-semibold tabular-nums">{money(i.amount, i.currency)}</span><StatusTag status={i.status} />
                                            {i.invoiceUrl && <a href={i.invoiceUrl} target="_blank" rel="noopener noreferrer" className="text-primary">View invoice</a>}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Panel>
                    </div>
                );
            }}</LoadState>
        </div>
    );
}
