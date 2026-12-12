import { join } from "node:path";
import type { NextConfig } from "next";

// infra/deploy.sh: un build care merge singur pe server, separat de .next ca să nu strice `next dev`
const standalone = !!process.env.NEXT_STANDALONE;

const nextConfig: NextConfig = {
  // pachetul comun e TypeScript sursă, compilat de Next
  transpilePackages: ["@brand-fit/shared"],
  // altfel `next dev` generează AGENTS.md în apps/web
  agentRules: false,
  // API-ul, prin același port ca site-ul: un telefon din rețea are nevoie de o singură adresă (NEXT_PUBLIC_GRAPHQL_URL=/graphql)
  rewrites: async () => {
    const api = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";
    return [
      { source: "/graphql", destination: `${api}/graphql` },
      { source: "/media/:path*", destination: `${api}/media/:path*` },
    ];
  },
  ...(standalone && { output: "standalone" as const, distDir: ".next-deploy", outputFileTracingRoot: join(__dirname, "../..") }),
  devIndicators: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
