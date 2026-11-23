import type { Metadata } from "next";
import OAuthComplete from "@/components/oauth/oauth-complete";

export const metadata: Metadata = {
    title: "Connecting account… | Creator Stack",
    robots: { index: false, follow: false },
};

export default function OAuthCompletePage() {
    return <OAuthComplete />;
}
