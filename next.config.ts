import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Node-only libraries used by the agents: load them from node_modules at runtime instead of bundling.
  serverExternalPackages: ["playwright", "playwright-core", "pdfjs-dist", "mammoth", "xlsx"],
};

export default nextConfig;
