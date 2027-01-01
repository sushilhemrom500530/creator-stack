"use client";

import { useState } from "react";
import { adminApi } from "@/lib/platform-api";
import { useQuery } from "@/hooks/use-query";
import { PageHeading } from "@/components/reuseable/panel";
import { BarList, TrendChart } from "../shared/charts";
import { LoadState } from "../shared/load-state";
import { PeriodSelect } from "../shared/period-select";
import { platformName } from "../shared/platforms";
import { Stats } from "../shared/stats";
import { statusLabel } from "../shared/status-tag";
import { number } from "@/lib/format";

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

export default function Analytics() {
    const [days, setDays] = useState(30);
    const query = useQuery(`analytics-${days}`, () => adminApi.analytics(days));
    return (
        <div className="space-y-6">
            <PageHeading title="Analytics" description="Growth and publishing across every workspace. Days are in UTC." actions={<PeriodSelect value={days} onChange={setDays} />} />
            <LoadState query={query}>{(data) => {
                const published = total(data.series.published);
                const attempts = data.platforms.reduce((sum, p) => sum + p.published + p.failed, 0);
                const delivered = data.platforms.reduce((sum, p) => sum + p.published, 0);
                return (
                    <div className="space-y-6">
                        <Stats items={[
                            { label: "New users", value: number(total(data.series.signups)) },
                            { label: "Posts published", value: number(published) },
                            { label: "Posts failed", value: number(total(data.series.failed)) },
                            { label: "Delivered to platforms", value: attempts ? `${((delivered / attempts) * 100).toFixed(1)}%` : "—", note: `${number(delivered)} of ${number(attempts)} deliveries` },
                        ]} />
                        <TrendChart title="Publishing" description="Posts published and failed each day." dates={data.dates} series={[{ name: "Published", data: data.series.published }, { name: "Failed", data: data.series.failed }]} />
                        <TrendChart title="New users" description="People who signed up each day." dates={data.dates} series={[{ name: "New users", data: data.series.signups }]} />
                        <div className="grid gap-6 lg:grid-cols-3">
                            <BarList title="Deliveries by platform" rows={data.platforms.map((p) => ({ key: p.platform, label: platformName(p.platform), value: p.published, note: p.failed ? `${p.failed} failed` : undefined }))} />
                            <BarList title="Posts created, by status" rows={Object.entries(data.statuses).sort((a, b) => b[1] - a[1]).map(([status, value]) => ({ key: status, label: statusLabel(status), value }))} />
                            <BarList title="Most active workspaces" rows={data.topWorkspaces.map((w) => ({ key: w._id, label: w.name, value: w.value }))} unit="posts" />
                        </div>
                    </div>
                );
            }}</LoadState>
        </div>
    );
}
