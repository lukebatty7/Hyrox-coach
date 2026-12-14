import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const pkg = (name: string) => fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@hyrox-coach/engine": pkg("engine"),
      "@hyrox-coach/coros": pkg("coros"),
      "@hyrox-coach/intervals": pkg("intervals"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
  },
});
