import type { NextConfig } from "next";
import path from "node:path";

// Transitional phase of the frontend/backend repository split:
// - The sibling `desknaija-backend` repo owns the API, auth, data and service layer.
// - This frontend proxies `/api/*` to the backend process.
// - Server components still import the backend data layer directly (via the
//   `@/lib/*` tsconfig path) until they are migrated to API calls in later phases.
const backendRoot = path.resolve(__dirname, "..", "desknaija-backend");
const backendUrl = process.env.BACKEND_URL ?? "http://127.0.0.1:4100";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Allow resolving the sibling backend source during the transition.
  turbopack: {
    root: path.resolve(__dirname, ".."),
  },
  // Tree-shake large icon/date barrels so pages only ship what they import.
  experimental: {
    externalDir: true,
    optimizePackageImports: ["@phosphor-icons/react/ssr", "date-fns"],
  },
  webpack(config) {
    config.resolve.alias = {
      ...(config.resolve.alias ?? {}),
      "@/lib": path.join(backendRoot, "src", "lib"),
    };
    return config;
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
    ];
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