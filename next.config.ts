import type { NextConfig } from "next";
import { execSync } from "node:child_process";

/**
 * Version of this build: the git commit (deploy.sh builds right after pulling). Open pages compare it
 * with the server's and reload themselves after a deploy; client navigation does a full load on a mismatch.
 */
function appVersion() {
  if (process.env.APP_VERSION) return process.env.APP_VERSION;
  try {
    return execSync("git rev-parse --short=12 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || "dev";
  } catch {
    return "dev";
  }
}
const version = appVersion();

// The server works in East Africa Time (dates such as "today" and times on documents).
process.env.TZ = "Africa/Dar_es_Salaam";

// Security headers on every page and file.
const securityHeaders = [
  // Pages cannot be shown inside another site (clickjacking).
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
  // Always HTTPS once visited (this site only, not the other subdomains).
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Links to other sites do not carry the page address (approval links hold a personal code).
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=()" },
];

const nextConfig: NextConfig = {
  // Only for builds: in development the browser could keep an older id from the dev cache, so image
  // addresses rendered on the server and in the browser would differ.
  deploymentId: process.env.NODE_ENV === "production" ? version : undefined,
  // The server builds into a second folder while the running one keeps serving (scripts/deploy.sh).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  env: { NEXT_PUBLIC_APP_VERSION: version },
  // Every page is per-user and permission-aware, so render dynamically; no cache components.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: {
    // Keep visited pages in the browser for 5 minutes so going back to a tab opens it instantly.
    // Saves call revalidatePath or router.refresh, which clears this cache, so data never goes stale after an edit.
    staleTimes: { dynamic: 300, static: 300 },
    // Import only what is used from these packages.
    optimizePackageImports: ["recharts", "date-fns", "radix-ui", "@tanstack/react-table"],
  },
  // Images are the app's own files only: the image service does not fetch other websites.
  headers: async () => [
    { source: "/:path*", headers: securityHeaders },
    {
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        { key: "Service-Worker-Allowed", value: "/" },
      ],
    },
  ],
};

export default nextConfig;
