"use client";

import { useState } from "react";
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Popconfirm, Switch, Tag } from "antd";
import { Plus } from "lucide-react";
import { adminApi, type Plan, type PlanLimits } from "@/lib/platform-api";
import { errorText, useQuery } from "@/hooks/use-query";
import { limitText, money } from "@/lib/format";
import { PageHeading } from "@/components/reuseable/panel";
import { LoadState } from "../shared/load-state";

const LIMITS: Array<{ key: keyof PlanLimits; label: string }> = [
    { key: "workspaces", label: "Workspaces" }, { key: "socialAccounts", label: "Connected accounts" },
    { key: "membersPerWorkspace", label: "Members per workspace" }, { key: "aiTokensPerMonth", label: "AI tokens per month" },
];

export default function SubscriptionPlans() {
    const { message } = App.useApp();
    const query = useQuery("plans", adminApi.plans);
    const [editing, setEditing] = useState<Plan | "new" | null>(null);
    const run = async (action: () => Promise<unknown>, success: string) => {
        try { await action(); message.success(success); query.reload(); } catch (error) { message.error(errorText(error)); }
    };
    return (
        <div className="space-y-6">
            <PageHeading title="Subscription plans" description="Prices and limits customers see. Changes apply to the pricing page immediately." actions={<Button type="primary" icon={<Plus size={16} />} onClick={() => setEditing("new")}>New plan</Button>} />
            <LoadState query={query}>{(plans) => (
                <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                    {plans.map((plan) => (
                        <article key={plan._id} aria-label={plan.name} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-6 dark:border-zinc-800 dark:bg-[#121316]">
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="mr-auto text-lg font-bold text-slate-900 dark:text-zinc-100">{plan.name}</h2>
                                {plan.isDefault && <Tag className="m-0!">Free plan</Tag>}
                                {plan.isPopular && <Tag color="purple" className="m-0!">Most popular</Tag>}
                                {plan.isActive === false && <Tag color="gold" className="m-0!">Hidden</Tag>}
                            </div>
                            <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">{plan.description}</p>
                            <p className="mt-4 text-2xl font-bold text-slate-900 dark:text-zinc-100">{money(plan.monthlyPrice, plan.currency)}<span className="text-sm font-normal text-slate-500 dark:text-zinc-400"> a month, or {money(plan.yearlyPrice, plan.currency)} a year</span></p>
                            {plan.trialDays > 0 && <p className="mt-1 text-sm">{plan.trialDays}-day free trial</p>}
                            <dl className="mt-5 flex-1 space-y-2 text-sm">{LIMITS.map(({ key, label }) => <div key={key} className="flex justify-between gap-3"><dt className="text-slate-500 dark:text-zinc-400">{label}</dt><dd className="font-medium">{limitText(plan.limits[key])}</dd></div>)}</dl>
                            <div className="mt-6 flex flex-wrap items-center gap-3">
                                <Button onClick={() => setEditing(plan)}>Edit</Button>
                                {!plan.isDefault && <>
                                    <label className="flex items-center gap-2 text-sm"><Switch size="small" checked={plan.isActive !== false} onChange={(isActive) => void run(() => adminApi.updatePlan(plan._id, { isActive }), isActive ? "Plan is visible" : "Plan is hidden")} />Visible</label>
                                    <Popconfirm title="Delete this plan?" description="Only possible while nobody is subscribed to it." okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => run(() => adminApi.deletePlan(plan._id), "Plan deleted")}><Button type="text" danger className="ml-auto">Delete</Button></Popconfirm>
                                </>}
                            </div>
                        </article>
                    ))}
                </div>
            )}</LoadState>
            {editing && <PlanForm plan={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); query.reload(); }} />}
        </div>
    );
}

interface PlanFormValues { name: string; description?: string; monthly: number; yearly: number; trialDays: number; features?: string; isPopular: boolean; limits: PlanLimits }

function PlanForm({ plan, onClose, onSaved }: { plan: Plan | null; onClose: () => void; onSaved: () => void }) {
    const [form] = Form.useForm<PlanFormValues>();
    const { message } = App.useApp();
    const [saving, setSaving] = useState(false);
    const save = async (v: PlanFormValues) => {
        setSaving(true);
        const dto = {
            name: v.name.trim(), description: v.description || "", monthlyPrice: Math.round(v.monthly * 100), yearlyPrice: Math.round(v.yearly * 100), currency: plan?.currency || "usd",
            trialDays: v.trialDays || 0, isPopular: !!v.isPopular, limits: v.limits, features: (v.features || "").split("\n").map((f) => f.trim()).filter(Boolean),
        };
        try {
            if (plan) await adminApi.updatePlan(plan._id, dto); else await adminApi.createPlan(dto);
            message.success(plan ? "Plan saved" : "Plan added");
            onSaved();
        } catch (error) { message.error(errorText(error)); setSaving(false); }
    };
    const free = !!plan?.isDefault;
    return (
        <Modal open title={plan ? `Edit ${plan.name}` : "New plan"} okText="Save plan" width={640} confirmLoading={saving} onOk={() => form.submit()} onCancel={onClose}>
            <Form form={form} layout="vertical" className="pt-3" onFinish={save} initialValues={plan
                ? { ...plan, monthly: plan.monthlyPrice / 100, yearly: plan.yearlyPrice / 100, features: plan.features.join("\n") }
                : { trialDays: 0, limits: { workspaces: 3, socialAccounts: 10, membersPerWorkspace: 5, aiTokensPerMonth: 500000 } }}>
                <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: "Enter a name" }]}><Input maxLength={60} /></Form.Item>
                <Form.Item name="description" label="Description"><Input maxLength={300} /></Form.Item>
                <div className="grid gap-x-4 sm:grid-cols-3">
                    <Form.Item name="monthly" label="Monthly price (USD)" rules={[{ required: true, message: "Enter a price" }]}><InputNumber min={free ? 0 : 1} max={999999} precision={2} disabled={free} className="w-full!" /></Form.Item>
                    <Form.Item name="yearly" label="Yearly price (USD)" rules={[{ required: true, message: "Enter a price" }]}><InputNumber min={free ? 0 : 1} max={999999} precision={2} disabled={free} className="w-full!" /></Form.Item>
                    <Form.Item name="trialDays" label="Trial days"><InputNumber min={0} max={90} precision={0} disabled={free} className="w-full!" /></Form.Item>
                </div>
                {plan && !free && <p className="mb-4 text-sm text-slate-500 dark:text-zinc-400">A new price applies to new subscriptions. Current customers keep theirs.</p>}
                <div className="grid gap-x-4 sm:grid-cols-2">{LIMITS.map(({ key, label }) => <Form.Item key={key} name={["limits", key]} label={label}><LimitInput label={label} /></Form.Item>)}</div>
                <Form.Item name="features" label="Feature list" extra="One per line. The limits above are listed automatically."><Input.TextArea rows={4} /></Form.Item>
                <Form.Item name="isPopular" valuePropName="checked" className="mb-0!"><Checkbox>Mark as most popular</Checkbox></Form.Item>
            </Form>
        </Modal>
    );
}

/** A number, or unlimited (`null`). */
function LimitInput({ id, value, onChange, label }: { id?: string; value?: number | null; onChange?: (value: number | null) => void; label: string }) {
    const unlimited = value === null;
    return (
        <span className="flex items-center gap-3">
            <InputNumber id={id} min={0} precision={0} disabled={unlimited} value={value} onChange={(v) => onChange?.(v ?? 0)} className="w-full!" />
            <Checkbox aria-label={`${label}: unlimited`} checked={unlimited} onChange={(e) => onChange?.(e.target.checked ? null : 1)}>Unlimited</Checkbox>
        </span>
    );
}
