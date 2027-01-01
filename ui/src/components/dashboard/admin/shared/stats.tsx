import type { ReactNode } from "react";
import Link from "next/link";

export interface Stat { label: string; value: ReactNode; note?: ReactNode; href?: string }

export function Stats({ items }: { items: Stat[] }) {
    return (
        <dl className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
            {items.map(({ label, value, note, href }) => (
                <div key={label} className="relative rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-[#121316]">
                    <dt className="text-sm text-slate-500 dark:text-zinc-400">
                        {href ? <Link href={href} className="after:absolute after:inset-0 after:rounded-2xl hover:text-primary focus-visible:text-primary">{label}</Link> : label}
                    </dt>
                    <dd className="mt-1 text-2xl font-bold text-slate-900 dark:text-zinc-100">{value}</dd>
                    {note && <dd className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{note}</dd>}
                </div>
            ))}
        </dl>
    );
}
