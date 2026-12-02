"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { notificationsApi } from "@/lib/api";

export default function NotificationBell() {
    const pathname = usePathname();
    const [count, setCount] = useState(0);
    useEffect(() => {
        let active = true;
        let version = 0;
        const refresh = async () => {
            if (document.visibilityState !== "visible") return;
            const current = ++version;
            try {
                const result = await notificationsApi.getUnreadCount();
                if (active && current === version) setCount(result.unreadCount);
            } catch { /* Retain the last confirmed count during temporary connection failures. */ }
        };
        const receiveCount = (event: Event) => {
            ++version;
            setCount((event as CustomEvent<number>).detail);
        };
        void refresh();
        const timer = window.setInterval(refresh, 15000);
        window.addEventListener("notifications:count", receiveCount);
        window.addEventListener("notifications:changed", refresh);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            active = false;
            clearInterval(timer);
            window.removeEventListener("notifications:count", receiveCount);
            window.removeEventListener("notifications:changed", refresh);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, []);
    return <Link href={pathname.startsWith("/admin") ? "/admin/notifications" : "/user/notifications"} aria-label={`Notifications, ${count} unread`} className="btn relative rounded-lg p-2 !text-slate-800 dark:!text-zinc-200 hover:bg-primary/10">
        <Bell size={22} />
        {count > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-white">{count > 99 ? "99+" : count}</span>}
    </Link>;
}
