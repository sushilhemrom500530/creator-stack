"use client";

import dynamic from "next/dynamic";
import dayjs from "dayjs";
import type { ApexOptions } from "apexcharts";
import { useTheme } from "@/providers/mode-theme";
import { number } from "@/lib/format";
import { Panel } from "@/components/reuseable/panel";

const ApexChart = dynamic(() => import("react-apexcharts"), { ssr: false });
// Checked for contrast and color blindness on both card backgrounds.
const COLORS = { light: ["#7C3AED", "#D97706"], dark: ["#8B5CF6", "#D97706"] };

export function TrendChart({ title, description, dates, series, dateLabels = 6 }: { title: string; /** Fewer for narrow charts. */ dateLabels?: number; description?: string; dates: string[]; series: Array<{ name: string; data: (number | null)[] }> }) {
    const { theme } = useTheme();
    const isDark = theme === "dark";
    const ink = isDark ? "#A1A1AA" : "#64748B";
    const line = isDark ? "#27272A" : "#E2E8F0";
    const empty = series.every((s) => s.data.every((value) => !value));
    // A single known day has no line to draw, so it needs a dot.
    const sparse = series.some((s) => s.data.filter((value) => value !== null).length < 3);
    const options: ApexOptions = {
        chart: { type: "area", toolbar: { show: false }, zoom: { enabled: false }, background: "transparent", fontFamily: "inherit", animations: { enabled: false } },
        theme: { mode: isDark ? "dark" : "light" },
        colors: COLORS[theme],
        stroke: { width: 2, curve: "straight", lineCap: "round" },
        fill: { type: "solid", opacity: 0.1 },
        dataLabels: { enabled: false },
        markers: { size: sparse ? 4 : 0, hover: { size: 5 } },
        grid: { borderColor: line, strokeDashArray: 0, padding: { left: 8, right: 8 } },
        legend: { show: series.length > 1, position: "top", horizontalAlign: "left", labels: { colors: ink } },
        xaxis: {
            type: "category", categories: dates.map((d) => dayjs(d).format("D MMM")), tickAmount: Math.min(dateLabels, dates.length - 1),
            labels: { rotate: 0, hideOverlappingLabels: true, style: { colors: ink } }, axisBorder: { color: line }, axisTicks: { show: false }, tooltip: { enabled: false },
        },
        yaxis: { min: 0, forceNiceScale: true, labels: { style: { colors: ink }, formatter: (v) => (v >= 10_000 ? Intl.NumberFormat("en", { notation: "compact" }).format(v) : number(Math.round(v))) } },
        tooltip: { shared: true, intersect: false, y: { formatter: (v) => (v == null ? "No data" : number(v)) } },
    };
    return (
        <Panel title={title} description={description}>
            {empty ? <p className="py-16 text-center text-sm text-slate-500 dark:text-zinc-400">Nothing in this period yet.</p> : (
                <>
                    <ApexChart type="area" height={260} options={options} series={series} />
                    <details className="mt-2 text-sm">
                        <summary className="cursor-pointer text-slate-500 dark:text-zinc-400">Show as table</summary>
                        <div className="mt-3 max-h-64 overflow-auto">
                            <table className="w-full text-left tabular-nums">
                                <thead><tr className="text-slate-500 dark:text-zinc-400"><th scope="col" className="py-1 font-medium">Date</th>{series.map((s) => <th scope="col" key={s.name} className="py-1 font-medium">{s.name}</th>)}</tr></thead>
                                <tbody>{dates.map((d, i) => <tr key={d} className="border-t border-slate-100 dark:border-zinc-800"><th scope="row" className="py-1 font-normal">{dayjs(d).format("D MMM YYYY")}</th>{series.map((s) => <td key={s.name}>{s.data[i] === null ? "—" : number(s.data[i])}</td>)}</tr>)}</tbody>
                            </table>
                        </div>
                    </details>
                </>
            )}
        </Panel>
    );
}

/** Ranked amounts, readable without hovering. */
export function BarList({ title, description, rows, unit }: { title: string; description?: string; unit?: string; rows: Array<{ key: string; label: string; value: number; note?: string }> }) {
    const max = Math.max(1, ...rows.map((row) => row.value));
    return (
        <Panel title={title} description={description}>
            {!rows.length ? <p className="py-8 text-center text-sm text-slate-500 dark:text-zinc-400">Nothing in this period yet.</p> : (
                <ul className="space-y-4">
                    {rows.map((row) => (
                        <li key={row.key}>
                            <div className="flex justify-between gap-4 text-sm">
                                <span className="truncate text-slate-700 dark:text-zinc-200">{row.label}{row.note && <span className="ml-2 text-xs text-slate-500 dark:text-zinc-400">{row.note}</span>}</span>
                                <span className="font-semibold tabular-nums text-slate-900 dark:text-zinc-100">{number(row.value)}{unit && <span className="sr-only"> {unit}</span>}</span>
                            </div>
                            <div className="mt-1.5 h-2" aria-hidden><div className="h-2 min-w-0.5 rounded-r bg-[#7C3AED] dark:bg-[#8B5CF6]" style={{ width: `${(row.value / max) * 100}%` }} /></div>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    );
}
