import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Document exporters rely on Node APIs and font/data assets; load them from
  // node_modules at runtime instead of bundling them into route handlers.
  serverExternalPackages: ["pdfkit", "exceljs", "pptxgenjs"],
  // Tree-shake large icon/date barrels so pages only ship what they import.
  experimental: {
    optimizePackageImports: ["lucide-react", "date-fns"],
  },
  compiler: {
    removeConsole:
      process.env.NODE_ENV === "production" ? { exclude: ["error", "warn"] } : false,
  },
  // Allow the production build to use a separate output directory so it never
  // collides with a running `next dev` server (both default to `.next`).
  // `npm run dev` uses `.next`; `npm run build` uses `.next-build`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  async headers() {
    return [
      {
        source: "/widget.js",
        // Always revalidate the embed script (cheap 304s via ETag) so visitors
        // never stay stuck on a cached older widget after an update.
        headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }],
      },
    ];
  },
};

export default nextConfig;