"use client";

import { useState } from "react";
import NavItem from "../nav-menu";
import logoutIcon from "@/assets/dashboard/logout.svg";
import Link from "next/link";
import { adminMenuData, userMenuData } from "@/data";
import type { MenuProps } from 'antd';
import { Dropdown } from 'antd';
import Logo from "@/components/reuseable/logo";
import { LayoutDashboard, Settings, ChevronUp } from "lucide-react";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/hooks";
import { useCurrentUser } from "@/providers/auth/current-user";
import type { INavItemProps } from "@/types";
import WorkspaceSwitcher from "./workspace-switcher";

export default function Sidebar({ navOpened, setNavOpened }: Pick<INavItemProps, "setNavOpened"> & { navOpened: boolean }) {
    const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
    const { logout } = useAuth();

    const { user, isAdmin } = useCurrentUser();
    const adminArea = usePathname().startsWith("/admin");
    const homePath = adminArea ? "/admin/dashboard" : "/user/dashboard";
    const menuLinks = (adminArea ? adminMenuData : userMenuData).linkData;

    const closeAllSubmenus = (): void => {
        setOpenSubmenu(null);
    };

    const handleSubmenuToggle = (label: string): void => {
        setOpenSubmenu((prev) => (prev === label ? null : label));
    };

    const router = useRouter();
    // The menu item has the keyboard focus, not the link inside it, so Enter must follow the link here.
    const followOnEnter = (href: string): NonNullable<MenuProps['onClick']> => ({ domEvent }) => { if (domEvent.type === "keydown") router.push(href); };
    const dashboardHref = isAdmin && !adminArea ? "/admin/dashboard" : "/user/dashboard";
    const settingsHref = adminArea ? "/admin/settings" : "/user/settings";

    const profileMenuItems: MenuProps['items'] = [
        {
            key: '1',
            onClick: followOnEnter(dashboardHref),
            label: (
                <Link href={dashboardHref} className="flex items-center gap-3 px-1 py-1 text-sm font-medium text-[#43464A] hover:text-primary transition-colors">
                    <LayoutDashboard className="w-4 h-4" />
                    {isAdmin && !adminArea ? "Admin panel" : "My dashboard"}
                </Link>
            ),
        },
        {
            key: '2',
            onClick: followOnEnter(settingsHref),
            label: (
                <Link href={settingsHref} className="flex items-center gap-3 px-1 py-1 text-sm font-medium text-[#43464A] hover:text-primary transition-colors">
                    <Settings className="w-4 h-4" />
                    Settings
                </Link>
            ),
        },
        {
            type: 'divider',
        },
        {
            key: '3',
            onClick: () => void logout(),
            label: (
                <div
                    className="flex items-center gap-3 px-1 py-1 text-sm font-medium text-red-600 hover:text-red-700 transition-colors w-full text-left cursor-pointer"
                >
                    <Image src={logoutIcon} alt="logout" width={16} height={16} />
                    Log Out
                </div>
            ),
        },
    ];

    return (
        <>
            {/* Backdrop for mobile */}
            <div
                className={`fixed inset-0 bg-black/50 z-20 lg:hidden transition-opacity ${navOpened ? "opacity-100 block" : "opacity-0 hidden"
                    }`}
                onClick={() => setNavOpened(false)}
            ></div>

            {/* Sidebar */}
            <div
                className={`
          fixed top-0 left-0 z-30 h-screen w-72 lg:w-60 flex flex-col transition-transform duration-300 border-e border-e-[#E5E7EB] dark:border-e-zinc-800/80 bg-white dark:bg-[#121316]
          ${navOpened ? "translate-x-0" : "-translate-x-full "}
          lg:translate-x-0  
        `}
            >
                <div className={`flex flex-col h-full`}>
                    <div className="h-[66px] flex items-center justify-center border-b border-b-[#E5E7EB] dark:border-b-zinc-800/80">
                        <Link href={homePath} className="flex items-center justify-center gap-2 group w-full h-full">
                            <Logo className="h-[66px] scale-150 w-52 mx-auto lg:w-full" />
                        </Link>
                    </div>
                    {!adminArea && <WorkspaceSwitcher />}
                    <div className="flex-1 overflow-y-auto custom-scrollbar">
                        <nav>
                            {menuLinks?.map((section, sIndex) => (
                                <div key={sIndex} className="space-y-1.5 mb-2">
                                    {section?.menu?.map((item, index) => (
                                        <NavItem
                                            key={index}
                                            href={item?.href || "#"}
                                            icon={item?.icon}
                                            label={item?.label}
                                            submenu={item?.submenu}
                                            openSubmenu={openSubmenu}
                                            handleSubmenuToggle={handleSubmenuToggle}
                                            setNavOpened={setNavOpened}
                                            closeAllSubmenus={closeAllSubmenus}
                                        />
                                    ))}
                                </div>
                            ))}
                        </nav>
                    </div>

                    <div className="mt-auto border-t border-[#E5E7EB] dark:border-t-zinc-800/80 shrink-0 bg-white dark:bg-[#121316]">
                        <Dropdown menu={{ items: profileMenuItems }} trigger={['click']} placement="topLeft">
                            <button className="btn w-full flex items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer">
                                <div className="flex items-center gap-3 overflow-hidden">
                                    <div className="w-10 h-10 rounded-full bg-primary/10 flex flex-shrink-0 items-center justify-center text-primary font-bold text-lg">
                                        {user?.name?.charAt(0) || "U"}
                                    </div>
                                    <div className="flex flex-col items-start truncate overflow-hidden">
                                        <span className="text-sm font-semibold text-[#1A1D1F] dark:text-zinc-100 truncate text-left block w-full">{user?.name}</span>
                                        <span className="text-xs text-[#6F767E] dark:text-zinc-400 truncate text-left block w-full">{user?.email}</span>
                                    </div>
                                </div>
                                <ChevronUp className="w-4 h-4 flex-shrink-0 text-[#6F767E] dark:text-zinc-400" />
                            </button>
                        </Dropdown>
                    </div>
                </div>
            </div>
        </>
    );
}