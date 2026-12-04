"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Spin } from "antd";
import { ensureActiveWorkspaceId } from "@/lib/api";

export default function WorkspaceContent({ children }: { children: (id: string) => ReactNode }) {
    const [workspace, setWorkspace] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        let revision = 0;
        const resolve = async () => {
            const request = ++revision;
            try {
                const id = await ensureActiveWorkspaceId();
                if (request === revision) { setWorkspace(id); setError(""); }
            } catch (err) {
                if (request === revision) { setWorkspace(null); setError(err instanceof Error ? err.message : "Could not load your workspace."); }
            }
        };
        const storageChanged = (e: StorageEvent) => {
            if (!e.key || ["active_workspace_id", "activeWorkspaceId"].includes(e.key)) void resolve();
        };
        void resolve();
        window.addEventListener("storage", storageChanged);
        window.addEventListener("active-workspace-changed", resolve);
        return () => { revision++; window.removeEventListener("storage", storageChanged); window.removeEventListener("active-workspace-changed", resolve); };
    }, [retry]);
    if (error) return <div role="alert" className="card p-5">{error} <button className="btn underline" onClick={() => setRetry(retry + 1)}>Retry</button></div>;
    if (workspace === null) return <div role="status" className="py-12 text-center"><Spin /> <span className="sr-only">Loading workspace</span></div>;
    if (!workspace) return <div className="card p-5">Choose a workspace to see its posts.</div>;
    return children(workspace);
}
