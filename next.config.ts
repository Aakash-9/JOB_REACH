import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page is per-user and reads the session cookie, so the default (dynamic) rendering model is used.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: {
    serverActions: { bodySizeLimit: "6mb" }, // resume uploads are capped at 5 MB in code
  },
};

export default nextConfig;
