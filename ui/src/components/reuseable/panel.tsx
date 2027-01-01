import type { ReactNode } from "react";

/** A titled card, the building block of settings-style pages. */
export function Panel({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }) {
    return (
        <section aria-label={title} className="bg-white dark:bg-[#121316] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
                <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">{title}</h2>
                    {description && <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">{description}</p>}
                </div>
                {actions}
            </div>
            {children}
        </section>
    );
}

export function PageHeading({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
    return (
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 className="text-2xl font-extrabold text-slate-900 dark:text-zinc-100">{title}</h1>
                {description && <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">{description}</p>}
            </div>
            {actions}
        </div>
    );
}
