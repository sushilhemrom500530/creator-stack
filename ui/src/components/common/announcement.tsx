"use client";

import { Alert } from "antd";
import { settingsApi } from "@/lib/platform-api";
import { useQuery } from "@/hooks/use-query";

/** The platform-wide message set by administrators. */
export default function Announcement() {
    const { data } = useQuery("settings", settingsApi.get);
    if (!data?.announcement) return null;
    return <Alert type="info" showIcon className="mb-6!" title={data.announcement} />;
}
