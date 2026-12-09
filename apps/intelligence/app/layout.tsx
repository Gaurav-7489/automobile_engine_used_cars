import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./globals.css";
import "./design.css";
import { MotionRoot } from "@/components/motion/motion";
import { DesignEffects } from "@/components/design-effects";
import { MOTION_INIT_SCRIPT, THEME_INIT_SCRIPT } from "@/lib/init-scripts";

export const metadata: Metadata = {
  title: { default: "VandLabs Automotive Intelligence", template: "%s | VandLabs" },
  description: "Market evidence, inventory operations and vehicle-specific advertising for Indian dealerships, in one workspace.",
  robots: { index: true, follow: true },
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "VandLabs Auto", statusBarStyle: "default" },
  icons: { apple: "/app-icons/icon-192.png" },
  // Google Search Console HTML tag verification (renders <meta name="google-site-verification">).
  verification: { google: "pjgSEHgsf5uEnH2AX0XONUZrZ-yBMC_SNSma8vl1xrc" },
};

export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#000000" }, { media: "(prefers-color-scheme: light)", color: "#fafafa" }], width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The per-request nonce from middleware: without it the Content Security Policy would block this inline script.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <head><script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT + MOTION_INIT_SCRIPT }} /></head>
      <body>
        <div className="ambient" aria-hidden="true"><i /><i /><i /></div>
        <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}><defs><filter id="goo" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur" /><feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" result="goo" /><feComposite in="SourceGraphic" in2="goo" operator="atop" /></filter></defs></svg>
        <MotionRoot />
        <DesignEffects />
        <a className="skip-link" href="#content">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
