import { defineConfig } from "vite";

// The demo page (demo/). `npm run demo` serves it, `npm run demo:build` writes demo-dist/.
export default defineConfig({
  root: "demo",
  base: "./",
  build: { outDir: "../demo-dist", emptyOutDir: true },
});
