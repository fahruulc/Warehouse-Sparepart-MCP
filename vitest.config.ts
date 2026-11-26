import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    alias: {
      "cloudflare:workers": path.resolve(import.meta.dirname, "tests/mocks/cloudflare-workers.ts"),
    },
  },
});
