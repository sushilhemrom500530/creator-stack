"use client";
import { useState } from "react";
import Header from "@/components/header";
import Sidebar from "@/components/header/sidebar";
import Announcement from "@/components/common/announcement";
import { CurrentUserProvider } from "@/providers/auth/current-user";
import { IDashboardLayoutProps } from "@/types";

export default function DashboardLayout({ children }: IDashboardLayoutProps) {
    const [navOpened, setNavOpened] = useState<boolean>(false);

    return (
        <CurrentUserProvider>
            <div className="flex min-h-screen h-full bg-[#F4F5F8] dark:bg-[#09090B] transition-colors duration-300">
                <Sidebar navOpened={navOpened} setNavOpened={setNavOpened} />
                <div className="flex flex-col flex-1 min-w-0 lg:ml-60 transition-all duration-300">
                    <Header navOpened={navOpened} setNavOpened={setNavOpened} />
                    <main className="app-surface overflow-y-auto overflow-x-hidden w-full min-h-[calc(100vh-178px)] h-full bg-[#F4F5F8] dark:bg-[#09090B] font-primary p-4 lg:p-6 transition-colors duration-300">
                        <Announcement />
                        {children}
                    </main>
                </div>
            </div>
        </CurrentUserProvider>
    );
}
