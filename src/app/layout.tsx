import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { copy } from "~/data/copy";
import { jetBrainsMono } from "~/styles/font";
import "~/styles/globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://sota.llc"),
  description: copy.en.tagline,
  icons: {
    icon: [{ url: "/favicon.ico" }],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    url: "/",
    siteName: "SOTA",
    type: "website",
    locale: "en_US",
    images: [{ url: "/opengraph-image.png", width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0a0a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${jetBrainsMono.variable} font-mono antialiased`}>
        {children}
      </body>
    </html>
  );
}
