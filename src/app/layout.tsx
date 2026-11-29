import type { Metadata, Viewport } from "next";
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import AppShell from "@/components/AppShell";
import ThemeInitScript from "@/components/ThemeInitScript";
import ThemeProvider from "@/components/ThemeProvider";
import { isDataProvisional, loadDashboardData } from "@/lib/datasource";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  axes: ["opsz"],
});

export const metadata: Metadata = {
  title: {
    default: "Abia State Dashboard",
    template: "%s · Abia State Dashboard",
  },
  description:
    "Executive performance dashboard for Abia State — sectors, MDAs, entities, LGAs and indicators tracked against national benchmarks and global targets.",
};

/**
 * Every page reads the database when it is requested. Without this, pages
 * with no per-request input would be prerendered at build time and keep
 * showing whatever the database held (or its absence) on the day of the build.
 */
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  themeColor: "#18181b",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const data = await loadDashboardData();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full">
        <ThemeInitScript />
        <ThemeProvider>
          <AppShell dataAvailable={data.available} provisional={isDataProvisional()}>
            {children}
          </AppShell>
        </ThemeProvider>
      </body>
    </html>
  );
}
