import "./globals.css";
import type { Metadata } from "next";

const productName = process.env.NEXT_PUBLIC_PRODUCT_NAME || "Companion";

export const metadata: Metadata = {
  title: `${productName} — for the day you got laid off`,
  description:
    "A calm, steady presence for the worst week. We never sell your story, and we never train outsiders on your worst day.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
