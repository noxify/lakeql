import { defineConfig } from "tsdown"

export default defineConfig({
  deps: {
    neverBundle: true,
  },
  dts: false,
  // lakeql.config.ts is built too, so dist/ holds everything the server loads
  // at startup. With the project root as `root`, dist/ mirrors the source
  // layout: dist/lakeql.config.mjs and dist/src/**.
  entry: ["src/**/*.ts", "!src/**/interface.ts", "lakeql.config.ts"],
  root: ".",
  minify: true,
  tsconfig: "./tsconfig.json",
})
