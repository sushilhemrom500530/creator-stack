"use client";

import { useCallback } from "react";
import { authApi } from "@/lib/api";
import { clearSession } from "@/lib/session";

export function useAuth() {
  const logout = useCallback(async () => {
    // The local session ends even if the server cannot be reached or does not answer.
    await Promise.race([authApi.logout().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3000))]);
    clearSession();
    // A full load drops every cached page and open stream of the previous user.
    window.location.href = "/auth/login";
  }, []);

  return { logout };
}
