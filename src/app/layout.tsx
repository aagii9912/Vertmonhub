import type { Metadata, Viewport } from "next";
import { Rubik } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/contexts/AuthContext";
import { ServiceWorkerRegistration } from "@/components/ServiceWorkerRegistration";
import { QueryProvider } from "@/components/providers/QueryProvider";
import { AnalyticsScripts } from "@/components/marketing/AnalyticsScripts";
import { MarketingAttribution } from "@/components/marketing/MarketingAttribution";
import { Toaster, ConfirmDialogHost } from '@/components/ui/Toast';

// Дизайн 2.0: нэг фонт — Rubik (variable). Кирилл Ө Ү, ₮ тэмдэгттэй, багананд эгнэх (tabular) тоотой.
const rubik = Rubik({
  variable: "--font-sans-google",
  subsets: ["latin", "latin-ext", "cyrillic", "cyrillic-ext"],
  display: "swap",
});

export const viewport: Viewport = {
  // Дизайн 2.0: цайвар тема үндсэн; бараан нь хэрэглэгчийн сонголт.
  themeColor: '#F4F6F3',
  width: "device-width",
  initialScale: 1,
  // Хүртээмж: томруулахыг хориглохгүй (maximumScale/userScalable хасав — WCAG 1.4.4)
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: "Vertmon Hub - Үл хөдлөхийн борлуулалтын CRM",
  description: "Moncon Construction Group-ийн үл хөдлөх хөрөнгийн борлуулалт, CRM, маркетингийн платформ.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Vertmon Hub",
  },
  // /favicon.ico comes from src/app/favicon.ico (file convention); the SVG serves modern browsers.
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: "/apple-touch-icon.png",
  },
  other: {
    'mobile-web-app-capable': 'yes',
    'color-scheme': 'light dark',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="mn" data-theme="light" className={rubik.variable} suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="antialiased"
      >
        {/* Theme-ийг будахаас өмнө тавьж flash-аас сэргийлнэ: цайвар нь үндсэн, бараан нь хэрэглэгчийн сонголт (useTheme-тэй ижил түлхүүр). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var d=document.documentElement;try{var t=localStorage.getItem('vh-theme-2')==='dark'?'dark':'light';d.setAttribute('data-theme',t);if(localStorage.getItem('vertmonhub_sidebar_collapsed')==='1')d.setAttribute('data-sidebar','collapsed');}catch(e){d.setAttribute('data-theme','light');}})();`,
          }}
        />
        <AnalyticsScripts />
        <MarketingAttribution />
        <ServiceWorkerRegistration />
        <QueryProvider>
          <AuthProvider>
            {children}
            <Toaster />
            <ConfirmDialogHost />
          </AuthProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
