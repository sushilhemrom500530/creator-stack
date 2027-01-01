import { Segmented } from "antd";

export function PeriodSelect({ value, onChange }: { value: number; onChange: (days: number) => void }) {
    return <Segmented aria-label="Period" value={value} onChange={(v) => onChange(Number(v))} options={[7, 30, 90].map((days) => ({ value: days, label: `${days} days` }))} />;
}
