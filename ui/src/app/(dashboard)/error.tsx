"use client";

import { useEffect } from "react";
import { Button } from "antd";

/** One broken page keeps the menu and the rest of the dashboard usable. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => { console.error(error); }, [error]);
    return (
        <div role="alert" className="card m-4 space-y-3 p-12 text-center">
            <h1 className="text-xl font-semibold">This page ran into a problem</h1>
            <p className="text-sm text-slate-500 dark:text-zinc-400">Your data is safe. Try again, or choose another page from the menu.</p>
            <Button type="primary" onClick={reset}>Try again</Button>
        </div>
    );
}
