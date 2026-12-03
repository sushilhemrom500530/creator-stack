"use client";

/**
 * Asked when the user clicks "Post": publish right away, or pick a date & time to schedule it.
 */

import { useMemo, useState } from "react";
import { DatePicker, Modal } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { CalendarClock, Check, Send } from "lucide-react";
import { MAX_SCHEDULE_AHEAD_MS, defaultScheduleTime, validateScheduleTime } from "./post-rules";

export type PublishChoice = { mode: "now" } | { mode: "schedule"; at: Date };

interface Props {
    open: boolean;
    submitting: boolean;
    accountCount: number;
    /** Some targets (Facebook personal accounts) are finished by the user in Facebook. */
    hasAssistedTargets: boolean;
    onCancel: () => void;
    onConfirm: (choice: PublishChoice) => void;
}

const range = (start: number, end: number) => Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);

function timeZoneLabel(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "your local time";
    } catch {
        return "your local time";
    }
}

export default function PublishDialog(props: Props) {
    if (!props.open) return null;
    // Mounted per opening so each starts fresh (mode, suggested time).
    return <PublishDialogBody {...props} />;
}

function PublishDialogBody({ submitting, accountCount, hasAssistedTargets, onCancel, onConfirm }: Props) {
    const [requestedDate] = useState(() => {
        const value = new URLSearchParams(window.location.search).get("date");
        if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
        const parsed = dayjs(`${value}T09:00:00`);
        return parsed.isValid() && parsed.format("YYYY-MM-DD") === value ? parsed : null;
    });
    const [mode, setMode] = useState<"now" | "schedule">(requestedDate ? "schedule" : "now");
    const [when, setWhen] = useState<Dayjs | null>(() => requestedDate || dayjs(defaultScheduleTime()));
    const [touched, setTouched] = useState(false);

    const scheduleError = mode === "schedule" ? validateScheduleTime(when?.toDate() ?? null) : null;
    const zone = useMemo(() => timeZoneLabel(), []);

    const presets = useMemo(() => {
        const now = dayjs();
        const tomorrow9 = now.add(1, "day").hour(9).minute(0).second(0).millisecond(0);
        const nextMonday9 = now.add(((8 - now.day()) % 7) || 7, "day").hour(9).minute(0).second(0).millisecond(0);
        return [
            { label: "In 1 hour", value: now.add(1, "hour").second(0).millisecond(0) },
            { label: "Tomorrow, 9:00 AM", value: tomorrow9 },
            { label: "Next Monday, 9:00 AM", value: nextMonday9 },
        ];
    }, []);

    const disabledDate = (d: Dayjs) =>
        d.isBefore(dayjs().startOf("day")) || d.isAfter(dayjs().add(MAX_SCHEDULE_AHEAD_MS, "millisecond"));

    const disabledTime = (d: Dayjs | null) => {
        const now = dayjs();
        if (!d || !d.isSame(now, "day")) return {};
        return {
            disabledHours: () => range(0, now.hour()),
            disabledMinutes: (hour: number) => (hour === now.hour() ? range(0, now.minute() + 2) : []),
        };
    };

    const confirm = () => {
        setTouched(true);
        if (mode === "now") return onConfirm({ mode: "now" });
        if (scheduleError || !when) return;
        onConfirm({ mode: "schedule", at: when.second(0).millisecond(0).toDate() });
    };

    const target = `${accountCount} account${accountCount === 1 ? "" : "s"}`;
    const optionClass = (active: boolean) =>
        `btn w-full text-left flex items-start gap-3 p-4 rounded-xl border transition-colors ${active
            ? "border-primary bg-primary/5 ring-2 ring-primary/20"
            : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
        }`;

    return (
        <Modal
            open
            centered
            width={520}
            onCancel={submitting ? undefined : onCancel}
            mask={{ closable: !submitting }}
            closable={!submitting}
            title={<span className="text-base font-semibold">When should this go out?</span>}
            footer={
                <div className="flex items-center justify-end gap-2">
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={submitting}
                        className="btn px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={confirm}
                        disabled={submitting || (mode === "schedule" && !!scheduleError)}
                        className="btn inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold text-white bg-primary hover:bg-primary/90 disabled:opacity-50"
                    >
                        {mode === "now" ? <Send className="w-4 h-4" /> : <CalendarClock className="w-4 h-4" />}
                        {submitting
                            ? mode === "now" ? "Publishing…" : "Scheduling…"
                            : mode === "now" ? "Publish now" : "Schedule post"}
                    </button>
                </div>
            }
        >
            <div className="space-y-3 pt-1" role="radiogroup" aria-label="Publishing time">
                <button
                    type="button"
                    role="radio"
                    aria-checked={mode === "now"}
                    disabled={submitting}
                    onClick={() => setMode("now")}
                    className={optionClass(mode === "now")}
                >
                    <span className="p-2 rounded-lg bg-primary/10 text-primary shrink-0"><Send className="w-4 h-4" /></span>
                    <span className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-slate-800">Publish now</span>
                        <span className="block text-xs text-slate-500 mt-0.5">Goes live on {target} right away.</span>
                    </span>
                    {mode === "now" && <Check className="w-4 h-4 text-primary shrink-0 mt-1" />}
                </button>

                <button
                    type="button"
                    role="radio"
                    aria-checked={mode === "schedule"}
                    disabled={submitting}
                    onClick={() => setMode("schedule")}
                    className={optionClass(mode === "schedule")}
                >
                    <span className="p-2 rounded-lg bg-amber-100 text-amber-700 shrink-0"><CalendarClock className="w-4 h-4" /></span>
                    <span className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-slate-800">Schedule for later</span>
                        <span className="block text-xs text-slate-500 mt-0.5">We publish it automatically at the time you pick.</span>
                    </span>
                    {mode === "schedule" && <Check className="w-4 h-4 text-primary shrink-0 mt-1" />}
                </button>

                {mode === "schedule" && (
                    <div className="space-y-1.5 pl-1">
                        <label htmlFor="schedule-at" className="text-xs font-semibold text-slate-700">Date &amp; time</label>
                        <DatePicker
                            id="schedule-at"
                            value={when}
                            onChange={(v) => { setWhen(v); setTouched(true); }}
                            showTime={{ format: "h:mm A", minuteStep: 5, use12Hours: true }}
                            format="ddd, MMM D, YYYY · h:mm A"
                            presets={presets}
                            disabledDate={disabledDate}
                            disabledTime={disabledTime}
                            showNow={false}
                            allowClear={false}
                            disabled={submitting}
                            className="w-full"
                            status={touched && scheduleError ? "error" : undefined}
                            getPopupContainer={(node) => node.parentElement || document.body}
                        />
                        <p className={`text-xs ${touched && scheduleError ? "text-rose-600" : "text-slate-500"}`}>
                            {touched && scheduleError ? scheduleError : `Times are in ${zone}.`}
                        </p>
                    </div>
                )}

                {hasAssistedTargets && (
                    <p className="text-xs text-slate-600 bg-blue-50 border border-blue-100 rounded-lg p-2.5">
                        Facebook doesn&apos;t let apps post to personal accounts automatically.{" "}
                        {mode === "now"
                            ? "Right after this, you'll confirm the post in Facebook with one click."
                            : "At the scheduled time we'll notify you to confirm it in Facebook with one click."}
                    </p>
                )}
            </div>
        </Modal>
    );
}
