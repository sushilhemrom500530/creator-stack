"use client";

import { useTheme } from '@/providers/mode-theme';
import type { Plan, PlanLimits } from '@/lib/platform-api';
import { limitText, money } from '@/lib/format';
import "./index.css";

const LIMITS: Array<{ key: keyof PlanLimits; label: string }> = [
    { key: 'socialAccounts', label: 'Connected accounts' },
    { key: 'workspaces', label: 'Workspaces' },
    { key: 'membersPerWorkspace', label: 'Members per workspace' },
    { key: 'aiTokensPerMonth', label: 'AI tokens per month' },
];

const FAQS = [
    {
        question: 'Can I upgrade or downgrade anytime?',
        answer: 'Yes, from Billing in your dashboard. A change applies immediately, and the price difference for the current period is charged or credited. If you cancel, you keep your plan until the period you paid for ends.'
    },
    {
        question: 'Do you offer discounts for non-profits?',
        answer: 'Absolutely. We support open-source and non-profit initiatives with a flat 40% discount on all our annual plans. Please contact our support team with your documentation.'
    }
];

export default function PricingCompareSection({ plans }: { plans: Plan[] }) {
    const { theme } = useTheme();
    const isLight = theme === "light";
    const themeClass = isLight ? "is-light" : "is-dark";

    const columns = { gridTemplateColumns: `repeat(${plans.length + 1}, minmax(0, 1fr))` };
    const rows = [
        ...LIMITS.map(({ key, label }) => ({ label, values: plans.map((plan) => limitText(plan.limits[key])) })),
        { label: 'Yearly price', values: plans.map((plan) => money(plan.yearlyPrice, plan.currency)) },
    ];

    return (
        <section className="pricing-compare-section">

            <div className="pricing-compare-header">
                <h2 className={`pricing-compare-title ${themeClass}`}>
                    Compare Features
                </h2>
                <p className={`pricing-compare-desc ${themeClass}`}>
                    Deep dive into our comprehensive feature set.
                </p>
            </div>

            {/* Comparison Table */}
            <div className={`pricing-compare-table-container ${themeClass}`}>
                <div className="pricing-compare-table-wrapper">
                    {/* Header Row */}
                    <div className={`pricing-compare-header-row ${themeClass}`} style={columns}>
                        <div className={`pricing-compare-th ${themeClass}`}>Features</div>
                        {plans.map((plan) => <div key={plan._id} className={`${plan.isPopular ? 'pricing-compare-th-business' : 'pricing-compare-th-col'} ${themeClass}`}>{plan.name}</div>)}
                    </div>

                    {/* Data Rows */}
                    {rows.map((row, index) => {
                        const hasBorder = index !== rows.length - 1;
                        return (
                            <div
                                key={row.label}
                                style={columns}
                                className={`pricing-compare-data-row ${hasBorder ? `has-border ${themeClass}` : ''}`}
                            >
                                <div className={`pricing-compare-feature-cell ${themeClass}`}>{row.label}</div>
                                {row.values.map((value, i) => <div key={plans[i]._id} className={`pricing-compare-value-cell ${plans[i].isPopular ? 'is-featured' : 'is-normal'} ${themeClass}`}>{value}</div>)}
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* FAQs Layout */}
            <div className="pricing-compare-faq-grid">
                {FAQS.map((faq, index) => (
                    <div key={index} className={`pricing-compare-faq-card ${themeClass}`}>
                        <h4 className={`pricing-compare-faq-question ${themeClass}`}>{faq.question}</h4>
                        <p className={`pricing-compare-faq-answer ${themeClass}`}>{faq.answer}</p>
                    </div>
                ))}
            </div>

        </section>
    );
}