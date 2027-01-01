"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Dropdown } from "antd";
import { Building2, Check, ChevronsUpDown, Settings2 } from "lucide-react";
import { getActiveWorkspaceId, workspacesApi, type Workspace } from "@/lib/api";

export const WORKSPACES_CHANGED = "cs-workspaces-changed";

/** Switching reloads the app so no page can keep showing the previous client's data. */
export function switchWorkspace(id: string) {
    workspacesApi.setActiveWorkspace(id);
    window.location.assign("/user/dashboard");
}

export default function WorkspaceSwitcher() {
    const router = useRouter();
    const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
    const [activeId, setActiveId] = useState("");

    useEffect(() => {
        let cancelled = false;
        const load = () => workspacesApi.getWorkspaces().then((rows) => {
            if (cancelled) return;
            const stored = getActiveWorkspaceId();
            const active = rows.find((w) => w._id === stored) || rows[0];
            // The saved workspace may have been deleted, or this person removed from it.
            if (active && active._id !== stored) workspacesApi.setActiveWorkspace(active._id);
            setWorkspaces(rows);
            setActiveId(active?._id || "");
        }).catch(() => undefined);
        void load();
        window.addEventListener(WORKSPACES_CHANGED, load);
        return () => { cancelled = true; window.removeEventListener(WORKSPACES_CHANGED, load); };
    }, []);

    const active = workspaces.find((w) => w._id === activeId);

    return (
        <div className="px-3 py-3 border-b border-[#E5E7EB] dark:border-zinc-800/80">
            <Dropdown
                trigger={["click"]}
                menu={{
                    items: [
                        ...workspaces.map((w) => ({
                            key: w._id,
                            label: <span className="block max-w-44 truncate">{w.name}</span>,
                            icon: w._id === activeId ? <Check size={16} /> : <Building2 size={16} />,
                        })),
                        { type: "divider" as const },
                        { key: "manage", label: "Manage workspaces", icon: <Settings2 size={16} /> },
                    ],
                    onClick: ({ key }) => {
                        if (key === "manage") router.push("/user/workspaces");
                        else if (key !== activeId) switchWorkspace(key);
                    },
                }}
            >
                <button type="button" aria-label="Switch workspace" className="btn w-full flex items-center gap-3 rounded-xl border border-slate-200 dark:border-zinc-800 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-zinc-800/50 cursor-pointer">
                    <Building2 size={18} className="text-primary shrink-0" />
                    <span className="flex-1 min-w-0 truncate text-sm font-semibold text-slate-800 dark:text-zinc-100">{active?.name || "Workspace"}</span>
                    <ChevronsUpDown size={16} className="text-slate-400 shrink-0" />
                </button>
            </Dropdown>
        </div>
    );
}
