import type { NextConfig } from "next";

// Enable ignoring TypeScript and ESLint errors during development only
const isDev = process.env.NODE_ENV !== "production";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  typescript: {
    // In dev, do not block on type errors
    ignoreBuildErrors: isDev,
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      { protocol: "http", hostname: "localhost", port: "3001", pathname: "/uploads/**" },
      { protocol: "https", hostname: "healtara.onrender.com", pathname: "/uploads/**" },
      { protocol: "https", hostname: "*.onrender.com", pathname: "/uploads/**" },
    ],
  },
  async headers() {
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
      { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
    ];
    const cache = (value: string) => [{ key: "Cache-Control", value }];
    return [
      { source: "/:path*", headers: security },
      { source: "/logo.svg", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/logo-dark.svg", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/favicon.svg", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/favicon.ico", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/logo-192.png", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/logo-512.png", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/apple-touch-icon.png", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/og-logo.png", headers: cache("public, max-age=86400, stale-while-revalidate=604800") },
      { source: "/about", headers: cache("public, s-maxage=3600, stale-while-revalidate=86400") },
      { source: "/terms", headers: cache("public, s-maxage=3600, stale-while-revalidate=86400") },
      { source: "/privacy", headers: cache("public, s-maxage=3600, stale-while-revalidate=86400") },
      { source: "/doctors", headers: cache("public, s-maxage=60, stale-while-revalidate=300") },
      { source: "/hospitals", headers: cache("public, s-maxage=60, stale-while-revalidate=300") },
    ];
  },
  async rewrites() {
    // Proxy API routes using env var in production, localhost in dev
    const isProd = process.env.NODE_ENV === "production";
    const apiBase = process.env.NEXT_PUBLIC_API_URL;
    
    // IN PRODUCTION: Ensure we use a secure live URL
    if (isProd) {
      const prodApi = apiBase || 'https://healtara.onrender.com';
      return [
        {
          source: "/api/:path*",
          destination: `${prodApi}/api/:path*`,
        },
        {
          source: "/uploads/:path*",
          destination: `${prodApi}/uploads/:path*`,
        },
      ];
    }

    // IN DEVELOPMENT: Use localhost fallback if no env var is set
    const devApi = apiBase || "http://localhost:3001";
    return [
      {
        source: "/api/:path*",
        destination: `${devApi}/api/:path*`,
      },
      {
        // Allow frontend to access uploaded media served by API
        source: "/uploads/:path*",
        destination: `${devApi}/uploads/:path*`,
      },
    ];
  },
};

export default nextConfig;
