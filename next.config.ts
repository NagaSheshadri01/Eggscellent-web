import type { NextConfig } from "next";

const isDev = process.env.APP_ENV === "development";

function supabaseStorageOrigins(): string[] {
  const origins = new Set<string>(["https://*.supabase.co"]);
  const raw = process.env.SUPABASE_URL;
  if (raw) {
    try {
      const o = new URL(raw).origin;
      if (o !== "null") origins.add(o);
    } catch {
      // invalid SUPABASE_URL: fall back to wildcard origin only
    }
  }
  if (isDev) {
    origins.add("http://127.0.0.1:54321");
    origins.add("http://localhost:54321");
  }
  return [...origins];
}

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://media.eggscellent.in https://tiles.openfreemap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com ${supabaseStorageOrigins().join(" ")}`,
  "connect-src 'self' https://challenges.cloudflare.com https://tiles.openfreemap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com",
  "worker-src 'self' blob:",
  "frame-src https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Content-Security-Policy-Report-Only", value: csp },
        ],
      },
    ];
  },
};

export default nextConfig;
