import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Header from "@/components/Header";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ToastProvider } from "@/components/Toast";
import { ThemeProvider, themeInitScript } from "@/contexts/ThemeContext";
import { I18nProvider } from "@/i18n/I18nProvider";
import { SkipLink } from "@/components/SkipLink";
import { ConvexClientProvider } from "@/components/ConvexClientProvider";

const geistSans = Geist({
  subsets: ["latin", "latin-ext"],
  variable: "--font-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin", "latin-ext"],
  variable: "--font-mono",
});

const defaultUrl = process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(defaultUrl),
  title: "Frends Documentation Generator",
  description:
    "Automate Frends process technical documentation generation using AI",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Frends Docs",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" }
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#EEF2F6" },
    { media: "(prefers-color-scheme: dark)", color: "#111821" },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <body className="min-h-screen">
        {/* Sets the theme class before first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <ConvexClientProvider>
          <I18nProvider>
            <ThemeProvider>
              <ErrorBoundary>
                <SkipLink />
                <div className="flex min-h-screen flex-col">
                  <Header />
                  <main id="main" className="flex-1">
                    {children}
                  </main>
                </div>
                <ToastProvider />
              </ErrorBoundary>
            </ThemeProvider>
          </I18nProvider>
        </ConvexClientProvider>

        {/* Service Worker Registration */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js')
                    .catch(function() {});
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
