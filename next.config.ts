import type { NextConfig } from "next";
import { readFileSync } from "node:fs";

let sourceSha = "unavailable";
try {
  sourceSha = JSON.parse(readFileSync("public/build-identity.json", "utf8")).sourceSha;
} catch {}

const DOC_WORKER_INCLUDES = [
  "./scripts/document-parser-worker.mjs",
  "./scripts/ocr-image-worker.mjs",
  "./node_modules/pdfjs-dist/legacy/build/**",
  "./node_modules/pdfjs-dist/cmaps/**",
  "./node_modules/pdfjs-dist/standard_fonts/**",
  "./node_modules/@napi-rs/canvas*/**",
];

const nextConfig: NextConfig = {
  // Keep ws and native PDF/canvas workers external to bundles.
  serverExternalPackages: ["@napi-rs/canvas", "pdfjs-dist", "ws"],
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "framer-motion",
      "date-fns",
      "@radix-ui/react-avatar",
      "@radix-ui/react-collapsible",
      "@radix-ui/react-dialog",
      "@radix-ui/react-progress",
      "@radix-ui/react-scroll-area",
      "@radix-ui/react-select",
      "@radix-ui/react-tabs",
      "@radix-ui/react-tooltip",
    ],
  },
  // Scope heavy native PDF/OCR worker traces strictly to routes that use them.
  outputFileTracingIncludes: {
    "/api/documents/**": DOC_WORKER_INCLUDES,
    "/api/internal/document-worker/**": DOC_WORKER_INCLUDES,
    "/api/jobs/**": DOC_WORKER_INCLUDES,
    "/api/build/**": ["./public/build-identity.json"],
  },
  env: { NEXT_PUBLIC_BUILD_SHA: sourceSha },
};

export default nextConfig;
