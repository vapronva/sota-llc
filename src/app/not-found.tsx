"use client";

import Link from "next/link";

import { copy } from "~/data/copy";
import { useLanguage } from "~/hooks/use-language";

export default function NotFound() {
  const text = copy[useLanguage()];
  return (
    <main className="grain-overlay bg-background p-safe-4 grid min-h-dvh place-items-center">
      <title>{text.notFound}</title>
      <div className="grid w-full max-w-lg gap-4 text-center">
        <h1 className="text-2xl text-balance text-white">{text.notFound}</h1>
        <div>
          <Link href="/" className="recovery-action">
            {text.home}
          </Link>
        </div>
      </div>
    </main>
  );
}
