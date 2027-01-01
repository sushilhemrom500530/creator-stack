"use client";

import { useState } from "react";
import { Check, Sparkles, ArrowRight } from "lucide-react";
import { useTheme } from "@/providers/mode-theme";
import { Title } from "@/components/reuseable/title";
import { usePlans } from "@/hooks/use-plans";
import { money } from "@/lib/format";
import { planFeatures } from "@/lib/plan-features";
import "./index.css";

export default function PricingSection() {
    const { theme } = useTheme();
    const isLight = theme === "light";
    const themeClass = isLight ? "is-light" : "is-dark";
    const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly">("monthly");

    const isYearly = billingCycle === "yearly";

    const { data: plans, error, reload, choose } = usePlans();
    const saving = Math.max(0, ...(plans || []).filter((p) => p.monthlyPrice > 0).map((p) => Math.round((1 - p.yearlyPrice / (p.monthlyPrice * 12)) * 100)));

    return (
        <section className={`pricing-section ${themeClass}`}>
            {/* Background Glows */}
            <div className={`pricing-glow-top ${themeClass}`} />
            <div className={`pricing-glow-bottom ${themeClass}`} />

            <div className="relative z-10 flex flex-col items-center max-w-5xl w-full mx-auto px-4 lg:px-8">
                <Title
                    title="Flexible Plans for Every Team"
                    description="Simple, transparent pricing built to scale with your content ambition."
                />

                {/* Billing Cycle Toggle */}
                <div className={`pricing-toggle-container ${themeClass}`}>
                    <button
                        onClick={() => setBillingCycle("monthly")}
                        className={"btn " + (`pricing-toggle-btn ${billingCycle === "monthly" ? "is-active" : `is-inactive ${themeClass}`}`)}
                    >
                        Monthly
                    </button>
                    <button
                        onClick={() => setBillingCycle("yearly")}
                        className={"btn " + (`pricing-toggle-btn flex items-center gap-2 ${billingCycle === "yearly" ? "is-active" : `is-inactive ${themeClass}`}`)}
                    >
                        Annual
                        {saving > 0 && <span className="pricing-save-badge">Save up to {saving}%</span>}
                    </button>
                </div>

                {error && <div role="alert" className="text-center py-10"><p className="mb-4">We could not load the plans.</p><button type="button" className="btn underline" onClick={reload}>Try again</button></div>}
                {/* Pricing Grid */}
                <div className="pricing-grid">
                    {plans?.map((plan) => {
                        const featured = plan.isPopular;
                        const kind = featured ? "featured" : "standard";
                        const amount = isYearly ? Math.round(plan.yearlyPrice / 12) : plan.monthlyPrice;
                        return (
                            <div key={plan._id} className={`pricing-card pricing-card-${kind} ${themeClass}`}>
                                {featured && <div className={`pricing-card-featured-glow ${themeClass}`} />}
                                <div className="relative z-10">
                                    <div className="flex items-center justify-between mb-6">
                                        <h3 className={featured ? "text-[11px] font-bold font-mono tracking-[0.2em] uppercase text-violet-600 dark:text-violet-400" : `pricing-plan-title ${themeClass}`}>{plan.name}</h3>
                                        {featured && <span className="pricing-badge-popular"><Sparkles className="w-3 h-3 fill-current" /> Most Popular</span>}
                                    </div>
                                    <div className="flex items-baseline gap-1.5 mb-8">
                                        <span className={`pricing-price-text ${themeClass}`}>{money(amount, plan.currency)}</span>
                                        <span className={`pricing-price-period ${themeClass}`}>/month{isYearly && amount > 0 && ", billed yearly"}</span>
                                    </div>
                                    <ul className="flex flex-col gap-4 mb-8">
                                        {planFeatures(plan).map((feature) => (
                                            <li key={feature} className="flex items-center gap-3 text-sm">
                                                <div className={featured ? "pricing-check-featured" : `pricing-check-standard ${themeClass}`}><Check className="w-3.5 h-3.5 stroke-[2.5]" /></div>
                                                <span className={`pricing-feature-text-${kind} ${themeClass}`}>{feature}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                                <button type="button" onClick={choose} className={"btn " + (featured ? "pricing-btn-featured" : `pricing-btn-standard ${themeClass}`)}>
                                    {plan.isDefault ? "Get Started" : `Choose ${plan.name}`}
                                    {featured && <ArrowRight className="w-4 h-4" />}
                                </button>
                            </div>
                        );
                    })}
                </div>
            </div>
        </section>
    );
}
