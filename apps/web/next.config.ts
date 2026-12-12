import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pachetul comun e TypeScript sursă, compilat de Next
  transpilePackages: ["@brand-fit/shared"],
  // altfel `next dev` generează AGENTS.md în apps/web
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
