"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { copy } from "~/data/copy";
import { useLanguage } from "~/hooks/use-language";
import { jetBrainsMono } from "~/styles/font";
import "~/styles/globals.css";

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const language = useLanguage();
  const text = copy[language];
  const digest =
    error &&
    typeof error === "object" &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : undefined;
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang={language}>
      <head>
        <title>{`${text.errorTitle} (sota.llc)`}</title>
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        <meta name="theme-color" content="#0a0a0a" />
      </head>
      <body className={`${jetBrainsMono.variable} font-mono antialiased`}>
        <main className="p-safe-4 grid min-h-dvh place-items-center">
          <div className="grid w-full max-w-lg gap-4 text-center">
            <h1 className="text-2xl text-balance text-white">{text.error}</h1>
            <p className="text-white/80">{text.errorReport}</p>
            {digest ? (
              <p className="text-sm text-white/70">
                {text.errorId}: {digest}
              </p>
            ) : null}
            <div>
              <button type="button" onClick={retry} className="recovery-action">
                {text.retry}
              </button>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
