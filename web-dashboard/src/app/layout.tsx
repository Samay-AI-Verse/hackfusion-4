import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { Providers } from "@/components/Providers";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-plus-jakarta-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "JanSparsh — Citizen Grievance & Governance Platform",
  description: "Multilingual AI-assisted civic grievance intake, policy-gated routing, and SLA governance.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={plusJakarta.variable} suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#f4f6f9] font-sans text-[#14161a] antialiased"
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
