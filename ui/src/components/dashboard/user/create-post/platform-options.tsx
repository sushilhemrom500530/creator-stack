"use client";

import { Alert, Checkbox, Input, Radio, Select, Spin } from "antd";
import { useQuery } from "@/hooks/use-query";
import { socialAccountsApi, type PublishOptions } from "@/lib/api";
import { PLATFORM_LIMITS, type TargetOptions } from "./post-rules";

interface Props {
    accountId: string;
    platform: string;
    accountName: string;
    value: TargetOptions;
    onChange: (value: TargetOptions) => void;
}

export const PLATFORMS_WITH_OPTIONS = new Set(["youtube", "tiktok", "pinterest"]);
const LOADS_CHOICES = new Set(["tiktok", "pinterest"]);

const YOUTUBE_PRIVACY = [
    { value: "public", label: "Public" },
    { value: "unlisted", label: "Unlisted (only people with the link)" },
    { value: "private", label: "Private (only you)" },
];
const TIKTOK_PRIVACY: Record<string, string> = {
    PUBLIC_TO_EVERYONE: "Everyone",
    MUTUAL_FOLLOW_FRIENDS: "Friends",
    FOLLOWER_OF_CREATOR: "Followers",
    SELF_ONLY: "Only me",
};

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
    return (
        <div className="space-y-1.5">
            <label htmlFor={id} className="block text-xs font-semibold text-slate-600">{label}</label>
            {children}
        </div>
    );
}

/** What one account needs besides text and media: a title, an audience or a board. */
export default function PlatformOptions({ accountId, platform, accountName, value, onChange }: Props) {
    const choices = useQuery<PublishOptions>(accountId, () => (LOADS_CHOICES.has(platform) ? socialAccountsApi.getPublishOptions(accountId) : Promise.resolve({})));
    const set = (patch: TargetOptions) => onChange({ ...value, ...patch });
    const id = (name: string) => `${accountId}-${name}`;
    const label = PLATFORM_LIMITS[platform].label;

    const title = (
        <Field id={id("title")} label={platform === "youtube" ? "Video title" : "Title (optional)"}>
            <Input id={id("title")} value={value.title ?? ""} maxLength={100} showCount onChange={(e) => set({ title: e.target.value })} />
        </Field>
    );

    return (
        <section className="card p-6 space-y-4" aria-label={`${label} settings for ${accountName}`}>
            <h2 className="text-sm font-semibold text-slate-700">{label} settings <span className="font-normal text-slate-500">· {accountName}</span></h2>

            {choices.error ? (
                <Alert type="error" showIcon title={`Could not load the choices for ${accountName}`} description={choices.error} action={<button type="button" className="btn text-xs font-semibold underline" onClick={choices.reload}>Try again</button>} />
            ) : choices.loading ? (
                <div className="flex justify-center py-4"><Spin /></div>
            ) : platform === "youtube" ? (
                <>
                    {title}
                    <Field id={id("privacy")} label="Who can see it">
                        <Select id={id("privacy")} className="w-full" placeholder="Choose" options={YOUTUBE_PRIVACY} value={value.privacyStatus} onChange={(privacyStatus) => set({ privacyStatus })} />
                    </Field>
                    <fieldset className="space-y-1.5">
                        <legend className="text-xs font-semibold text-slate-600">Is this video made for kids? YouTube requires an answer.</legend>
                        <Radio.Group value={value.madeForKids} onChange={(e) => set({ madeForKids: e.target.value })} options={[{ value: true, label: "Yes" }, { value: false, label: "No" }]} />
                    </fieldset>
                    <Checkbox checked={value.containsSyntheticMedia === true} onChange={(e) => set({ containsSyntheticMedia: e.target.checked })}>It shows realistic content that was altered or made with AI</Checkbox>
                </>
            ) : platform === "tiktok" ? (
                <>
                    <Field id={id("privacy")} label="Who can see it">
                        <Select id={id("privacy")} className="w-full" placeholder="Choose" value={value.privacyLevel} onChange={(privacyLevel) => set({ privacyLevel })}
                            options={(choices.data?.privacyLevels ?? []).map((level) => ({ value: level, label: TIKTOK_PRIVACY[level] ?? level, disabled: level === "SELF_ONLY" && value.paidPartnership }))} />
                    </Field>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                        <Checkbox disabled={choices.data?.commentDisabled} checked={value.allowComment === true} onChange={(e) => set({ allowComment: e.target.checked })}>Allow comments</Checkbox>
                        <Checkbox disabled={choices.data?.duetDisabled} checked={value.allowDuet === true} onChange={(e) => set({ allowDuet: e.target.checked })}>Allow duets</Checkbox>
                        <Checkbox disabled={choices.data?.stitchDisabled} checked={value.allowStitch === true} onChange={(e) => set({ allowStitch: e.target.checked })}>Allow stitches</Checkbox>
                    </div>
                    <div className="flex flex-col gap-2">
                        <Checkbox checked={value.ownBrand === true} onChange={(e) => set({ ownBrand: e.target.checked })}>It promotes my own business</Checkbox>
                        <Checkbox checked={value.paidPartnership === true} onChange={(e) => set({ paidPartnership: e.target.checked, ...(e.target.checked && value.privacyLevel === "SELF_ONLY" ? { privacyLevel: undefined } : {}) })}>It is a paid partnership with another brand</Checkbox>
                        <Checkbox checked={value.aiGenerated === true} onChange={(e) => set({ aiGenerated: e.target.checked })}>It was made with AI</Checkbox>
                    </div>
                    <p className="text-xs text-slate-500">
                        {choices.data?.maxVideoSeconds ? `Videos can be up to ${Math.floor(choices.data.maxVideoSeconds / 60)} minutes long. ` : ""}
                        By posting, you agree to TikTok&apos;s <a className="text-primary underline" href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener noreferrer">Music Usage Confirmation</a>.
                    </p>
                </>
            ) : (
                <>
                    <Field id={id("board")} label="Board">
                        <Select id={id("board")} className="w-full" placeholder="Choose a board" showSearch={{ optionFilterProp: "label" }} value={value.boardId} onChange={(boardId) => set({ boardId })}
                            options={(choices.data?.boards ?? []).map((board) => ({ value: board.id, label: board.name }))} notFoundContent="No boards yet. Create one on Pinterest first." />
                    </Field>
                    {title}
                </>
            )}
        </section>
    );
}
