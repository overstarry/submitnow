import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverActions: {
      // A legitimate 10,000-URL IndexNow batch can exceed Next.js's 1 MB default.
      bodySizeLimit: "4mb",
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: SECURITY_HEADERS,
      },
    ];
  },
  async rewrites() {
    // Empty wildcard captures leave a trailing slash on Vercel's RSC rewrites.
    // Match index pages exactly and require a nonempty path for detail pages.
    const defaultLocaleRoutes = [
      "/",
      "/about",
      "/blog",
      "/blog/:path+",
      "/compare",
      "/docs",
      "/docs/:path+",
      "/pricing",
      "/privacy-policy",
      "/terms-of-service",
      "/tools",
      "/tools/:path+",
      "/unsubscribe",
    ];

    return {
      afterFiles: defaultLocaleRoutes.map((source) => ({
        source,
        destination: source === "/" ? "/en" : `/en${source}`,
      })),
    };
  },
  images: {
    remotePatterns: [
      ...(process.env.R2_PUBLIC_URL
        ? [
            {
              hostname: process.env.R2_PUBLIC_URL.replace("https://", ""),
            },
          ]
        : []),
    ],
  },
  compiler: {
    removeConsole:
      process.env.NODE_ENV === "production"
        ? {
            exclude: ["error"],
          }
        : false,
  },
};

export default withNextIntl(nextConfig);
