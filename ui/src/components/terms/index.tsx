"use client";

import Link from "next/link";
import { useTheme } from "@/providers/mode-theme";

const SECTIONS: Array<{ title: string; text: string[] }> = [
    { title: "Using CreatorStack", text: [
        "CreatorStack lets you connect social media accounts, create and schedule posts, answer messages and view results in one place. By creating an account or using the service, you agree to these terms.",
        "If you use CreatorStack for a company or client, you confirm that you are allowed to accept these terms for them.",
    ] },
    { title: "Your account", text: [
        "Give accurate details, keep your password private and tell us if you think someone else has used your account. You are responsible for what happens in your account and for the people you invite to your workspaces.",
    ] },
    { title: "Your content", text: [
        "You keep all rights to the content you create or upload. You allow us to store, process and send it to the platforms you choose, only as needed to provide the service.",
        "You confirm that you have the rights to publish your content and that it does not break the law or the rights of others.",
    ] },
    { title: "Connected platforms", text: [
        "Facebook, Instagram, Threads, WhatsApp and other platforms have their own terms, which also apply to you. They can change, limit or stop their services, and this can affect CreatorStack.",
        "You can disconnect an account at any time under Connected Accounts.",
    ] },
    { title: "What is not allowed", text: [
        "Do not use CreatorStack for spam, fraud, harassment, malware or illegal content. Do not try to get around limits, access other people's data or disturb the service.",
    ] },
    { title: "AI features", text: [
        "AI suggestions can be wrong or similar to other content. Check them before you publish: you decide what is posted and are responsible for it.",
    ] },
    { title: "Plans and payments", text: [
        "Paid plans renew automatically until you cancel. You can cancel under Billing, and your plan then stays active until the end of the period you have paid for. Prices and limits are shown on the pricing page.",
    ] },
    { title: "Ending the service", text: [
        "You can stop using CreatorStack at any time. We may suspend an account that breaks these terms or puts the service or other people at risk.",
    ] },
    { title: "Availability and responsibility", text: [
        "We work to keep CreatorStack running, but cannot promise that it is always available or free of errors, or that every post is published at the exact time. Nothing in these terms limits rights that the law gives you.",
    ] },
    { title: "Changes to these terms", text: [
        "We may update these terms. The date at the top shows the latest version.",
    ] },
];

export default function Terms() {
    const isLight = useTheme().theme === "light";
    const heading = isLight ? "text-slate-900" : "text-white";
    const link = `font-medium hover:underline ${isLight ? "text-violet-600" : "text-violet-400"}`;

    return (
        <main className={`min-h-screen pt-24 pb-20 transition-colors duration-200 ${isLight ? "bg-[#fbfbfd] text-slate-700" : "bg-[#0b0a10] text-slate-300"}`}>
            <div className="max-w-3xl mx-auto px-6 py-12 md:py-16">
                <h1 className={`text-3xl md:text-5xl font-bold tracking-tight mb-4 ${heading}`}>Terms of Service</h1>
                <p className={`text-sm mb-12 ${isLight ? "text-slate-500" : "text-slate-400"}`}>Last updated: January 1, 2027</p>
                <div className="space-y-10 leading-relaxed">
                    {SECTIONS.map(({ title, text }, index) => (
                        <section key={title} className="space-y-3">
                            <h2 className={`text-xl font-bold ${heading}`}>{index + 1}. {title}</h2>
                            {text.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                        </section>
                    ))}
                    <section className="space-y-3">
                        <h2 className={`text-xl font-bold ${heading}`}>{SECTIONS.length + 1}. Contact</h2>
                        <p>Questions? Write to <a href="mailto:support@creatorstack.io" className={link}>support@creatorstack.io</a>. How we handle personal data is explained in our <Link href="/privacy-policy" className={link}>Privacy Policy</Link>.</p>
                    </section>
                </div>
            </div>
        </main>
    );
}
