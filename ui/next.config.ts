import type { NextConfig } from "next";

/** The Content-Security-Policy needs a fresh value per page, so it is set in src/proxy.ts. */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
  // Browsers ignore this over plain http, so local work is not affected.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: {
    unoptimized: true
  },
  headers: async () => [
    { source: "/:path*", headers: securityHeaders },
    // Other sites cannot hold on to our windows. The sign-in popup's last page must still reach the page that opened it.
    { source: "/((?!oauth/complete).*)", headers: [{ key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" }] },
  ],
};

export default nextConfig;
