"use client";
import Link from "next/link";
import { Avatar } from "antd";
import { useCurrentUser } from "@/providers/auth/current-user";
import type { INavItemProps } from "@/types";
import { IoMdMenu } from "react-icons/io";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/providers/mode-theme";
import NotificationBell from "@/components/common/notifications/bell";

export default function Header({ navOpened, setNavOpened }: Pick<INavItemProps, "setNavOpened"> & { navOpened: boolean }) {
    const { theme, toggleTheme } = useTheme();
    const { user } = useCurrentUser();
    const isLight = theme === "light";
    return (
        <div className="sticky inset-y-0 left-0 z-10 w-full border-b border-b-[#E5E7EB] dark:border-b-zinc-800/80 h-[66px] bg-[#FFFFFF] dark:bg-[#121316] transition-colors duration-300">
            <header className="flex items-center justify-between px-4 h-[66px]">
                {/* left side  */}
                <div className="flex items-center justify-between w-full">
                    <div
                        onClick={() => setNavOpened((prev: boolean) => !prev)}
                        className="lg:hidden flex items-center justify-center cursor-pointer"
                    >
                        <IoMdMenu className=" w-10 h-10 rounded-full bg-primary/10 text-primary [transition:0.3s] hover:bg-primary hover:text-white text-center p-2" />
                    </div>
                    <div />

                    <div className="flex items-center justify-center gap-x-5">
                        <NotificationBell />
                        <button
                            onClick={toggleTheme}
                            aria-label="Toggle Light and Dark Mode"
                            className={"btn " + (`cursor-pointer flex items-center justify-center`)}
                        >
                            {isLight ? (
                                <Moon size={22} className="text-slate-800 dark:text-zinc-200 transition-transform duration-300 hover:rotate-12 " />
                            ) : (
                                <Sun size={22} className="text-amber-300 transition-transform duration-300 hover:rotate-45" />
                            )}
                        </button>
                        <div
                            onClick={() => setNavOpened(!navOpened)}
                            className="hidden lg:hidden md:flex items-center justify-center cursor-pointer"
                        >
                            <IoMdMenu className=" w-10 h-10 rounded-full bg-yellow-50 [transition:0.3s] hover:bg-yellow-100 text-center p-1" />
                        </div>
                        <Link href="/user/settings" className="flex flex-1 items-center gap-2" aria-label="Your profile">
                            <Avatar src={user.avatar || undefined} size={36} className="bg-primary! shrink-0">{user.name.charAt(0).toUpperCase()}</Avatar>
                            <span className="text-lg text-slate-800 dark:text-zinc-100 font-medium hidden xl:block">{user.name}</span>
                        </Link>
                    </div>
                </div>
            </header>
        </div>
    );
}
