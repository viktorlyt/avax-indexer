import type { Metadata } from "next";
import type { ReactNode } from "react";
import { GITHUB_URL, getMetadataBase } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: getMetadataBase(),
  title: "avax-indexer demo",
  description:
    "Live Avalanche C-Chain and Fuji event demo for a self-hosted, config-only indexer.",
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico" }],
  },
  openGraph: {
    title: "avax-indexer demo",
    description:
      "Decode recent Avalanche ERC-20 events in the browser. No wallet, database, or API keys.",
    url: "/",
    siteName: "avax-indexer",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "avax-indexer demo preview" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "avax-indexer demo",
    description:
      "Decode recent Avalanche ERC-20 events in the browser. No wallet, database, or API keys.",
    images: ["/og.png"],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-w-0 bg-[#0b1220] text-[#f4f7fb]">
        <div className="mx-auto flex min-h-screen w-full max-w-6xl min-w-0 flex-col px-4 py-6 sm:px-6">
          <header className="mb-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium tracking-wide text-[#ffb4b4]">Avalanche event demo</p>
              <h1 className="text-2xl font-semibold sm:text-3xl">avax-indexer</h1>
            </div>
            <a
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#2b3b57] bg-[#121a2b] px-4 py-2 text-sm font-medium text-[#f4f7fb] no-underline"
              href={GITHUB_URL}
              rel="noreferrer"
              target="_blank"
            >
              GitHub
            </a>
          </header>
          <main className="min-w-0 flex-1">{children}</main>
          <footer className="mt-8 min-w-0 border-t border-[#2b3b57] pt-4 text-sm text-[#c9d4e5]">
            <p className="max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]">
              Self-hosted indexer proof of concept. Source:{" "}
              <a href={GITHUB_URL} rel="noreferrer" target="_blank">
                github.com/viktorlyt/avax-indexer
              </a>
            </p>
          </footer>
        </div>
      </body>
    </html>
  );
}
