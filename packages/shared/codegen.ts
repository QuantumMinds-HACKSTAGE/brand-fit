import type { CodegenConfig } from "@graphql-codegen/cli";

// Rulează din rădăcină: `pnpm codegen`. Fișierele generate intră în git (07-plan-echipa.md).
const config: CodegenConfig = {
  schema: "graphql/schema.graphql",
  generates: {
    // Site-ul: documente tipizate din apps/web/graphql/*.graphql
    "../../apps/web/gql/": {
      documents: ["../../apps/web/graphql/**/*.graphql"],
      preset: "client",
      presetConfig: { fragmentMasking: false },
      config: {
        scalars: { DateTime: "string", JSON: "unknown" },
        enumsAsTypes: true,
        useTypeImports: true,
      },
    },
    // Schema în format introspection, folosită de mock-urile site-ului (apps/web/mocks)
    "../../apps/web/gql/introspection.json": {
      plugins: ["introspection"],
      config: { minify: true },
    },
    // TODO (Graf): tipurile resolverelor API-ului, de exemplu
    // "src/generated/resolvers.ts": { plugins: ["typescript", "typescript-resolvers"] },
  },
};

export default config;
