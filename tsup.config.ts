import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/audio/index.ts", "src/styles/*.ts"],
  format: ["esm"],
  dts: true,
  target: "es2020",
  splitting: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
});
