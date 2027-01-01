import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext"; // Import the provider
import { MobileProvider } from "@/context/MobileContext"; // Import mobile provider
import AppShell from "@/components/AppShell"; // App shell handles header visibility
import { RealtimeProvider } from "@/context/RealtimeContext";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "HealTara — Find Doctors & Hospitals, Book Appointments",
  description: "Search doctors and hospitals near you, check timings and fees, and book an appointment online with HealTara.",
  openGraph: {
    title: "HealTara — Find Doctors & Hospitals, Book Appointments",
    description: "Search doctors and hospitals near you, check timings and fees, and book an appointment online.",
    type: "website",
    siteName: "HealTara",
    images: [{ url: "/og-logo.png", width: 1200, height: 630, alt: "HealTara" }],
  },
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }, { url: "/favicon.ico" }, { url: "/logo-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  twitter: { card: "summary_large_image", title: "HealTara", description: "Find doctors and hospitals near you and book appointments online.", images: ["/og-logo.png"] },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="overflow-x-hidden">
      <head>
        <link rel="preconnect" href="https://healtara.onrender.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://healtara.onrender.com" />
      </head>
      <body className={`${inter.className} overflow-x-hidden`}>
        <AuthProvider>
          <MobileProvider>
            <RealtimeProvider>
              <AppShell>{children}</AppShell>
            </RealtimeProvider>
          </MobileProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
