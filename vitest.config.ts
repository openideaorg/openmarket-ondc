import { defineConfig } from "vitest/config";
import path from "node:path";

// Minimal vitest setup for unit tests of the ONDC server-only modules.
//
// Two aliases are required:
//   - `server-only` → an empty stub. The real package throws on import outside
//     an RSC bundle; without this, importing idempotency.ts / config.ts / etc.
//     fails at module load in a Node test env.
//   - `@` → src, matching the tsconfig path mapping the routes/libs use.
export default defineConfig({
  resolve: {
    alias: {
      "server-only": path.resolve(__dirname, "src/test/empty-module.ts"),
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "node",
    // ONDC + logistics unit tests.
    include: [
      "src/lib/ondc/**/*.test.ts",
      "src/lib/logistics/**/*.test.ts",
      "src/lib/shop/**/*.test.ts",
      "src/proxy.test.ts",
    ],
    exclude: ["node_modules/**"],
  },
});
