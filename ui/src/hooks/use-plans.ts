"use client";

import { useRouter } from "next/navigation";
import { billingApi } from "@/lib/platform-api";
import { getAuthToken } from "@/lib/session";
import { useQuery } from "./use-query";

/** The plans on sale, and where to send a visitor who picks one. */
export function usePlans() {
    const router = useRouter();
    const query = useQuery("public-plans", billingApi.plans);
    return { ...query, choose: () => router.push(getAuthToken() ? "/user/billing" : "/auth/register") };
}
