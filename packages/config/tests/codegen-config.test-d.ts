import type { MapFormat } from "@lakeql/datasource"
import { describe, expectTypeOf, it } from "vitest"

import type {
  AdapterDefinition,
  CodegenConfig,
  CodegenDefaults,
  LoadedLakeQLConfig,
  RuntimeDataSourceDefinition,
  TypedLakeQLConfig,
} from "../src/index"

describe("codegen config types", () => {
  it("limits mapFormat to entries and object", () => {
    expectTypeOf<CodegenConfig["mapFormat"]>().toEqualTypeOf<
      MapFormat | undefined
    >()
    expectTypeOf<MapFormat>().toEqualTypeOf<"entries" | "object">()
    expectTypeOf<CodegenDefaults>().toEqualTypeOf<CodegenConfig>()
  })

  it("adds an optional codegenDefaults to an adapter definition", () => {
    expectTypeOf<
      AdapterDefinition<"a", unknown>["codegenDefaults"]
    >().toEqualTypeOf<CodegenDefaults | undefined>()
  })

  it("carries codegen on the global config and the resolved source", () => {
    expectTypeOf<TypedLakeQLConfig<[]>["codegen"]>().toEqualTypeOf<
      CodegenConfig | undefined
    >()
    expectTypeOf<LoadedLakeQLConfig["codegen"]>().toEqualTypeOf<
      CodegenConfig | undefined
    >()
    expectTypeOf<RuntimeDataSourceDefinition["codegen"]>().toEqualTypeOf<
      CodegenConfig | undefined
    >()
  })
})
