import type { Plan } from "./platform-api";
import { number } from "./format";

const count = (value: number | null, one: string, many: string) => (value === null ? `Unlimited ${many}` : `${number(value)} ${value === 1 ? one : many}`);

/** The enforced limits first, so the page never promises something different, then the written features. */
export function planFeatures(plan: Pick<Plan, "limits" | "features">): string[] {
    const { workspaces, socialAccounts, membersPerWorkspace, aiTokensPerMonth } = plan.limits;
    return [
        count(socialAccounts, "connected account", "connected accounts"), count(workspaces, "workspace", "workspaces"),
        count(membersPerWorkspace, "member per workspace", "members per workspace"), count(aiTokensPerMonth, "AI token a month", "AI tokens a month"),
        ...plan.features,
    ];
}
