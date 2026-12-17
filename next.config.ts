import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Allow the production build to use a separate output directory so it never
  // collides with a running `next dev` server (both default to `.next`).
  // `npm run dev` uses `.next`; `npm run build` uses `.next-build`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
};

export default nextConfig;