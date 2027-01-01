"use client";

import { useState } from "react";
import { Table } from "antd";
import { adminApi } from "@/lib/platform-api";
import { useQuery } from "@/hooks/use-query";
import { dateTime, number, words } from "@/lib/format";
import { PageHeading, Panel } from "@/components/reuseable/panel";
import { BarList, TrendChart } from "../shared/charts";
import { LoadState } from "../shared/load-state";
import { Person } from "../shared/person";
import { PeriodSelect } from "../shared/period-select";
import { Stats } from "../shared/stats";

export default function AiManagement() {
    const [days, setDays] = useState(30);
    const query = useQuery(`ai-${days}`, () => adminApi.ai(days));
    return (
        <div className="space-y-6">
            <PageHeading title="AI usage" description="Tokens used by the AI assistant. Turn it on or off in Settings, and set monthly limits in Subscription plans." actions={<PeriodSelect value={days} onChange={setDays} />} />
            <LoadState query={query}>{(data) => (
                <div className="space-y-6">
                    <Stats items={[
                        { label: `Tokens in ${data.days} days`, value: number(data.totals.tokens) },
                        { label: "Requests", value: number(data.totals.requests) },
                        { label: "Average per request", value: data.totals.requests ? number(Math.round(data.totals.tokens / data.totals.requests)) : "—", note: "tokens" },
                        { label: "Tokens this month", value: number(data.tokensThisMonth), note: "Counts towards plan limits" },
                    ]} />
                    <TrendChart title="Tokens per day" dates={data.dates} series={[{ name: "Tokens", data: data.series }]} />
                    <div className="grid gap-6 lg:grid-cols-3">
                        <BarList title="By feature" unit="tokens" rows={data.features.map((f) => ({ key: f.name, label: words(f.name), value: f.tokens, note: `${number(f.requests)} requests` }))} />
                        <BarList title="By model" unit="tokens" rows={data.models.map((m) => ({ key: m.name, label: m.name, value: m.tokens, note: `${number(m.requests)} requests` }))} />
                        <BarList title="By workspace" unit="tokens" rows={data.topWorkspaces.map((w) => ({ key: w._id, label: w.name, value: w.value }))} />
                    </div>
                    <Panel title="Latest requests" description="What people wrote stays private.">
                        <Table rowKey="_id" size="middle" pagination={false} scroll={{ x: "max-content" }} dataSource={data.recent} locale={{ emptyText: "No requests yet." }} columns={[
                            { title: "User", render: (_, r) => <Person person={r.userId} /> },
                            { title: "Workspace", render: (_, r) => r.workspaceId?.name || "Removed workspace" },
                            { title: "Feature", render: (_, r) => words(r.feature) },
                            { title: "Model", dataIndex: "aiModel" },
                            { title: "Tokens", align: "right", render: (_, r) => number(r.totalTokens) },
                            { title: "When", render: (_, r) => dateTime(r.createdAt) },
                        ]} />
                    </Panel>
                </div>
            )}</LoadState>
        </div>
    );
}
