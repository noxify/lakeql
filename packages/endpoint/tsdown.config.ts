import { defineConfig } from "tsdown"

export default defineConfig({
  deps: {
    neverBundle: true,
  },
  dts: true,
  entry: ["src/index.ts", "src/print.ts"],
  minify: true,
})
