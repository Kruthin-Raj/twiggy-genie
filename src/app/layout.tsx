import type { Metadata } from "next";
import { Baloo_2, Mukta } from "next/font/google";
import "./globals.css";

const display = Baloo_2({ subsets: ["latin"], weight: ["600", "700"], variable: "--display" });
const body = Mukta({ subsets: ["latin"], weight: ["400", "600"], variable: "--body" });

export const metadata: Metadata = { title: "Genie by Twiggy", description: "Order food by chatting. Your diet and allergies are always respected." };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en-IN" className={`${display.variable} ${body.variable}`}><body>{children}</body></html>;
}
