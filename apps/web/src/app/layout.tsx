import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteAnalytics } from "@/components/SiteAnalytics";
import { AnalyticsConsent } from "@/components/AnalyticsConsent";
import { UpdateNotice } from "@/components/UpdateNotice";
import { siteUrl } from "@/lib/site-url";
import { THEME_SCRIPT } from "@/lib/theme";
import { Providers } from "@/lib/trpc";
import "./globals.css";

const description =
  "Listen to shortwave and ham radio through public KiwiSDR receivers around the world, right in your browser.";

export const metadata: Metadata = {
  // Link previews need absolute URLs (siteUrl: the production domain on Vercel).
  metadataBase: siteUrl(),
  title: "skywave: listen to shortwave radio in your browser",
  description,
  openGraph: { title: "skywave", description, type: "website", siteName: "skywave" },
  twitter: { card: "summary_large_image", title: "skywave", description },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The head script sets data-theme before React hydrates, so the attribute differs from the server's HTML on purpose.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* First, so a saved Light or Dark applies before the first paint (#227). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:wght@400;700&family=Barlow+Condensed:wght@500;600&display=swap"
        />
      </head>
      <body>
        <Providers>{children}</Providers>
        <SiteAnalytics />
        {/* One fixed stack at the bottom, so the update bar and the cookie bar never overlap (#225). */}
        <div className="bottom-notices">
          <UpdateNotice />
          <AnalyticsConsent />
        </div>
      </body>
    </html>
  );
}
