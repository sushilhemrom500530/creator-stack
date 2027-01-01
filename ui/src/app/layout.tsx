import type { Metadata } from "next";
import { connection } from "next/server";
import { Geist, Geist_Mono } from "next/font/google";
import "../styles/style.globals.css";
import AntdStyleLayer from "@/providers/antd-theme/style-layer";
import { ThemeProvider } from "@/providers/mode-theme";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});


export const metadata: Metadata = {
  title: "Creator Stack - track all social media in one place",
  description:
    "Track all your social media in one place. Creator Stack is a social media management tool that helps you track all your social media in one place.",
  keywords: [
    "social media management",
    "social media tracking",
    "social media analytics",
    "social media scheduling",
    "social media posting",
    "social media engagement",
    "social media growth",
    "social media marketing",
    "social media strategy",
    "social media tools",
  ],
  icons: {
    icon: "/logo.png",
    shortcut: "/logo.png",
    apple: "/logo.png",
  },
};


export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Pages are made per visit: the security policy in proxy.ts gives every one its own script nonce.
  await connection();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider>
          <AntdStyleLayer>{children}</AntdStyleLayer>
        </ThemeProvider>
      </body>
    </html>
  );
}

