import type { Metadata } from "next";
import { Geist, Newsreader } from "next/font/google";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const newsreader = Newsreader({ subsets: ["latin"], style: ["normal", "italic"], axes: ["opsz"], variable: "--font-newsreader" });

export const metadata: Metadata = {
  title: "JobReach",
  description: "JobReach: active jobs where the person hiring shared their email, with a ready, honest first email.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`h-full ${geist.variable} ${newsreader.variable}`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
