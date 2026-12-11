"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

// Catches errors thrown by the root layout itself, which app/error.tsx (nested
// inside that layout) cannot. Renders without the layout, so no globals.css,
// fonts, or providers are available here: inline styles only.
//
// That also means no tokens: the :root palette cannot reach this file, so
// the literals below are hand-copied from it and must be kept in sync by hand.
// They are the only literal colours in the app that are allowed to be literal.
//   #fcfcfa --background · #1f2e27 --foreground · #4a5a51 --muted-foreground
//   #2f6b4f --accent      · #ffffff --accent-foreground
//
// The root layout's `viewport` export does not survive either: Next renders the
// viewport/metadata <meta> tags inside the boundary this component replaces, so
// they unmount with it, and a Client Component cannot export `viewport` itself.
// Hence the hand-written theme-color below, equal to the root's themeColor, so
// the browser chrome matches the page instead of falling back to the browser default.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <head>
        <meta name="theme-color" content="#fcfcfa" />
      </head>
      <body
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          padding: "4rem 1.5rem",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          color: "#1f2e27",
          background: "#fcfcfa",
        }}
      >
        <h1 style={{ fontSize: "2rem", fontWeight: 600 }}>
          Something went out of balance.
        </h1>
        <p style={{ marginTop: "1rem", maxWidth: "28rem", color: "#4a5a51" }}>
          An unexpected error occurred. Try again. If it keeps happening, we&apos;d
          love to hear about it.
        </p>
        <button
          onClick={reset}
          style={{
            marginTop: "2rem",
            height: "3rem",
            padding: "0 1.75rem",
            borderRadius: "9999px",
            border: "none",
            background: "#2f6b4f",
            color: "#ffffff",
            fontSize: "1rem",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
