"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button, Spin } from "antd";
import { usersApi } from "@/lib/api";
import { getAuthToken, getStoredUser, isAdminUser, redirectToLogin, saveUser, SESSION_CHANGED, type SessionUser } from "@/lib/session";

interface CurrentUserValue {
    user: SessionUser;
    isAdmin: boolean;
    reload: () => Promise<void>;
}

const CurrentUserContext = createContext<CurrentUserValue | null>(null);

export function useCurrentUser(): CurrentUserValue {
    const value = useContext(CurrentUserContext);
    if (!value) throw new Error("useCurrentUser must be used inside the dashboard.");
    return value;
}

/** Loads the signed-in account from the API and keeps dashboard pages hidden until it is confirmed. */
export function CurrentUserProvider({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const adminArea = usePathname().startsWith("/admin");
    const [user, setUser] = useState<SessionUser | null>(null);
    const [failed, setFailed] = useState("");

    const reload = useCallback(async () => {
        const me = await usersApi.me();
        saveUser({ id: me._id, name: me.name, email: me.email, roles: me.roles, avatar: me.avatar, bio: me.bio });
    }, []);

    const load = useCallback(() => {
        if (!getAuthToken()) { redirectToLogin(); return; }
        reload().then(() => setFailed(""), (error) => setFailed(error instanceof Error && !(error instanceof TypeError) ? error.message : "We could not load your account. Check your connection and try again."));
    }, [reload]);

    useEffect(() => {
        const sync = () => setUser(getStoredUser());
        // Signing out (or in as someone else) in another tab applies here too.
        const onStorage = (event: StorageEvent) => {
            if (event.key === "user") { if (getStoredUser()) sync(); else redirectToLogin(); }
        };
        window.addEventListener(SESSION_CHANGED, sync);
        window.addEventListener("storage", onStorage);
        load();
        return () => {
            window.removeEventListener(SESSION_CHANGED, sync);
            window.removeEventListener("storage", onStorage);
        };
    }, [load]);

    const isAdmin = isAdminUser(user);
    const blocked = !!user && adminArea && !isAdmin;
    useEffect(() => { if (blocked) router.replace("/user/dashboard"); }, [blocked, router]);

    const value = useMemo(() => (user ? { user, isAdmin, reload } : null), [user, isAdmin, reload]);

    if (!value || blocked) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[#F4F5F8] dark:bg-[#09090B] text-slate-600 dark:text-zinc-300" role="status">
                {failed ? (
                    <>
                        <p>{failed}</p>
                        <Button type="primary" onClick={load}>Try again</Button>
                    </>
                ) : <Spin size="large" aria-label="Loading your account" />}
            </div>
        );
    }
    return <CurrentUserContext.Provider value={value}>{children}</CurrentUserContext.Provider>;
}
