"use client";

import PricingCompareSection from "@/components/pricing/compare";
import { useTheme } from "@/providers/mode-theme";
import { usePlans } from "@/hooks/use-plans";
import { money } from "@/lib/format";
import { planFeatures } from "@/lib/plan-features";
import "./index.css";

export default function Pricing() {
    const { theme } = useTheme();
    const isLight = theme === "light";
    const themeClass = isLight ? "is-light" : "is-dark";
    const { data: plans, error, reload, choose } = usePlans();

    return (
        <main className={`pricing-page-main ${themeClass}`}>
            {/* Banner Section */}
            <section className="pricing-banner-section">
                <div className="relative z-10 w-full max-w-4xl mx-auto">
                    {/* Ambient Background Glows */}
                    <div className={`pricing-banner-glow-center ${themeClass}`} />
                    <div className={`pricing-banner-glow-right ${themeClass}`} />

                    <div className="relative z-10 flex flex-col items-center mt-8">
                        {/* Tagline */}
                        <div className={`pricing-tagline-badge ${themeClass}`}>
                            <span className="pricing-tagline-dot" />
                            <span className={`pricing-tagline-text ${themeClass}`}>
                                Transparent Pricing
                            </span>
                        </div>

                        {/* Heading */}
                        <h1 className={`pricing-page-heading ${themeClass}`}>
                            Simple, Scalable <span className={`pricing-page-gradient-text ${themeClass}`}>Pricing</span>
                        </h1>

                        {/* Description */}
                        <p className={`pricing-page-desc ${themeClass}`}>
                            Start for free and upgrade when you need more accounts, workspaces or AI.
                        </p>
                    </div>
                </div>
            </section>

            {/* Pricing Tiers */}
            <section className="pricing-tiers-section">
                {error && <div role="alert" className="text-center py-10"><p className="mb-4">We could not load the plans.</p><button type="button" className="btn underline" onClick={reload}>Try again</button></div>}
                {!plans && !error && <p role="status" className="text-center py-10">Loading plans…</p>}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-center">

                    {plans?.map((plan) => {
                        const isFeatured = plan.isPopular;
                        const cardTypeClass = isFeatured
                            ? "pricing-tier-card-featured"
                            : `pricing-tier-card-standard ${plan.isDefault ? 'is-starter' : 'is-enterprise'}`;

                        return (
                            <div key={plan._id} className={`${cardTypeClass} ${themeClass}`}>
                                {isFeatured && (
                                    <>
                                        <div className={`pricing-tier-featured-glow ${themeClass}`} />
                                        <div className="pricing-tier-featured-topbar" />
                                    </>
                                )}

                                <div className="flex flex-col mb-8 relative">
                                    <div className="flex items-center justify-between mb-2">
                                        <h3 className={`pricing-tier-title ${themeClass}`}>{plan.name}</h3>
                                        {isFeatured && (
                                            <span className={`pricing-tier-badge ${themeClass}`}>
                                                Most popular
                                            </span>
                                        )}
                                    </div>
                                    <p className={`pricing-tier-tagline ${isFeatured ? 'is-featured' : 'is-standard'} ${themeClass}`}>
                                        {plan.description}
                                    </p>
                                </div>

                                <div className="mb-8 flex items-baseline gap-1 relative">
                                    <span className={`pricing-tier-price ${isFeatured ? 'is-featured' : 'is-standard'}`}>
                                        {money(plan.monthlyPrice, plan.currency)}
                                    </span>
                                    <span className={`pricing-tier-price-period ${themeClass}`}>/mo</span>
                                </div>

                                <ul className="flex flex-col gap-5 mb-10 flex-1 relative">
                                    {planFeatures(plan).map((item, i) => (
                                        <li key={i} className="flex items-start gap-3">
                                            <svg className={`pricing-tier-check-icon ${isFeatured ? 'is-featured' : 'is-standard'} ${themeClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                            </svg>
                                            <span className={`pricing-tier-feature-text ${isFeatured ? 'is-featured' : 'is-standard'} ${themeClass}`}>
                                                {item}
                                            </span>
                                        </li>
                                    ))}
                                </ul>

                                <button type="button" onClick={choose} className={"btn " + (`${isFeatured ? 'pricing-tier-btn-featured' : 'pricing-tier-btn-standard'} ${themeClass}`)}>
                                    {plan.isDefault ? "Start for free" : plan.trialDays ? `Try free for ${plan.trialDays} days` : `Choose ${plan.name}`}
                                </button>
                            </div>
                        );
                    })}

                </div>
            </section>
            {plans && <PricingCompareSection plans={plans} />}
        </main>
    );
}
