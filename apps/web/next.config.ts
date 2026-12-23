import type { NextConfig } from "next";

export default {
  // The container image sets this; `next start` cannot serve a standalone build.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: new URL("../..", import.meta.url).pathname,
  transpilePackages: ["@graphanalysis/contract"],
  poweredByHeader: false,
  // Gzip would buffer the event stream.
  compress: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "content-security-policy", value: "frame-ancestors 'none'" },
        { key: "x-content-type-options", value: "nosniff" },
        { key: "referrer-policy", value: "no-referrer" },
      ],
    },
  ],
} satisfies NextConfig;
