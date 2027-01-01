import type { ReactNode } from "react";
import { Button, Skeleton } from "antd";

/** Shows a skeleton, then the content; or the error with a way to try again. */
export function LoadState<T>({ query, children }: { query: { data?: T; error?: string; loading: boolean; reload: () => void }; children: (data: T) => ReactNode }) {
    if (query.data !== undefined && !query.error) return <div aria-busy={query.loading} className={query.loading ? "opacity-60 transition-opacity" : ""}>{children(query.data)}</div>;
    if (query.error) {
        return (
            <div role="alert" className="card p-8 text-center dark:bg-[#121316]">
                <p className="mb-4 text-slate-600 dark:text-zinc-300">{query.error}</p>
                <Button type="primary" onClick={query.reload}>Try again</Button>
            </div>
        );
    }
    return <div className="card p-6 dark:bg-[#121316]"><Skeleton active paragraph={{ rows: 6 }} /></div>;
}
