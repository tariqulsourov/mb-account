import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "My Account | Modern Beauty BD",
  description: "Sign in to your Modern Beauty BD account.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
