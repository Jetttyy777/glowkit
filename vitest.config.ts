import { defineConfig } from "vitest/config";

// Tests live in test/; keep the demo's Vite root out of the way.
export default defineConfig({
  test: { root: ".", include: ["test/**/*.test.ts"], environment: "node" },
});
