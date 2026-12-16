import formatCode from "@lakeql/helpers/format-code"
import { describe, expect, it } from "vitest"

import { generateCode } from "../src"
import { generateConfig } from "../src/config"

describe("config file generator", () => {
  it("config file w/o mutation", async () => {
    const generatedFactoryCode = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
    })

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_config.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export const sourceConfig = {
        dataSource: "test",
        adapter: "trino",
        catalog: "vitest_catalog",
        schema: "vitest_schema",
        tableName: "vitest_table",
      } as const

      export const docsConfig = {
        query: true,
        mutation: false,
        queryName: "vitest_query_name",
        mutationName: null,
      }
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
    expect(generatedCodeFromFactory.fileName).toBe("vitest_config.ts")
  })

  it("config file w/ mutation", async () => {
    const generatedFactoryCode = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      mutationName: ["vitest_mutation_name"],
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
    })

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_config.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export const sourceConfig = {
        dataSource: "test",
        adapter: "trino",
        catalog: "vitest_catalog",
        schema: "vitest_schema",
        tableName: "vitest_table",
      } as const

      export const docsConfig = {
        query: true,
        mutation: true,
        queryName: "vitest_query_name",
        mutationName: ["vitest_mutation_name"],
      }
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
    expect(generatedCodeFromFactory.fileName).toBe("vitest_config.ts")
  })

  it("config file w/ empty mutation list", async () => {
    const generatedFactoryCode = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      mutationName: [],
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
    })

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_config.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export const sourceConfig = {
        dataSource: "test",
        adapter: "trino",
        catalog: "vitest_catalog",
        schema: "vitest_schema",
        tableName: "vitest_table",
      } as const

      export const docsConfig = {
        query: true,
        mutation: false,
        queryName: "vitest_query_name",
        mutationName: null,
      }
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
    expect(generatedCodeFromFactory.fileName).toBe("vitest_config.ts")
  })

  it("config file w/ storageConfig autoFill partition segments", async () => {
    const generatedFactoryCode = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      mutationName: ["vitest_mutation_name"],
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
      storageConfig: {
        writeMethod: "storage",
        loadStrategy: "full_load_append",
        basePath: "data/events",
        partitioning: [
          { column: "Load-Timestamp", component: "year" },
          { column: "Load-Timestamp", component: "month" },
        ],
        autoFillFields: [{ name: "Load-Timestamp", kind: "write_timestamp" }],
      },
    })

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_config.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export const sourceConfig = {
        dataSource: "test",
        adapter: "trino",
        catalog: "vitest_catalog",
        schema: "vitest_schema",
        tableName: "vitest_table",
      } as const

      export const docsConfig = {
        query: true,
        mutation: true,
        queryName: "vitest_query_name",
        mutationName: ["vitest_mutation_name"],
      }

      export const storageConfig = {
        writeMethod: "storage",
        loadStrategy: "full_load_append",
        basePath: "data/events",
        partitioning: [
          { column: "Load-Timestamp", component: "year" },
          { column: "Load-Timestamp", component: "month" },
        ],
        autoFillFields: [{ name: "Load-Timestamp", kind: "write_timestamp" }],
      } as const
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
  })

  it("config file w/ storageConfig partitioning: false", async () => {
    const generatedFactoryCode = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      mutationName: ["vitest_mutation_name"],
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
      storageConfig: {
        writeMethod: "storage",
        loadStrategy: "append",
        basePath: "data/events",
        partitioning: false,
      },
    })

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_config.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export const sourceConfig = {
        dataSource: "test",
        adapter: "trino",
        catalog: "vitest_catalog",
        schema: "vitest_schema",
        tableName: "vitest_table",
      } as const

      export const docsConfig = {
        query: true,
        mutation: true,
        queryName: "vitest_query_name",
        mutationName: ["vitest_mutation_name"],
      }

      export const storageConfig = {
        writeMethod: "storage",
        loadStrategy: "append",
        basePath: "data/events",
        partitioning: false,
      } as const
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
  })

  it("config file w/ storageConfig partitioning: bare column segment", async () => {
    const generatedFactoryCode = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      mutationName: ["vitest_mutation_name"],
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
      storageConfig: {
        writeMethod: "storage",
        loadStrategy: "append",
        basePath: "data/events",
        partitioning: [{ column: "Event Date" }],
      },
    })

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_config.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export const sourceConfig = {
        dataSource: "test",
        adapter: "trino",
        catalog: "vitest_catalog",
        schema: "vitest_schema",
        tableName: "vitest_table",
      } as const

      export const docsConfig = {
        query: true,
        mutation: true,
        queryName: "vitest_query_name",
        mutationName: ["vitest_mutation_name"],
      }

      export const storageConfig = {
        writeMethod: "storage",
        loadStrategy: "append",
        basePath: "data/events",
        partitioning: [{ column: "Event Date" }],
      } as const
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
  })

  it("config file w/ storageConfig full_load_append partitioning", async () => {
    const generatedFactoryCode = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      mutationName: ["vitest_mutation_name"],
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
      storageConfig: {
        writeMethod: "storage",
        loadStrategy: "full_load_append",
        basePath: "data/events",
        partitioning: [{ column: "Event Date" }],
      },
    })

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_config.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export const sourceConfig = {
        dataSource: "test",
        adapter: "trino",
        catalog: "vitest_catalog",
        schema: "vitest_schema",
        tableName: "vitest_table",
      } as const

      export const docsConfig = {
        query: true,
        mutation: true,
        queryName: "vitest_query_name",
        mutationName: ["vitest_mutation_name"],
      }

      export const storageConfig = {
        writeMethod: "storage",
        loadStrategy: "full_load_append",
        basePath: "data/events",
        partitioning: [{ column: "Event Date" }],
      } as const
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
  })

  it("omits basePath, partitioning and autoFillFields for the insert method", async () => {
    const nodes = generateConfig({
      adapter: "trino",
      dataSourceName: "test",
      catalog: "vitest_catalog",
      mutationName: ["vitest_mutation_name"],
      queryName: "vitest_query_name",
      schema: "vitest_schema",
      tableName: "vitest_table",
      storageConfig: { writeMethod: "insert", loadStrategy: "append" },
    })
    const generated = await generateCode({
      fileName: "vitest_config.ts",
      nodes,
    })

    expect(generated.text).toContain('writeMethod: "insert"')
    expect(generated.text).toContain('loadStrategy: "append"')
    expect(generated.text).not.toContain("basePath")
    expect(generated.text).not.toContain("partitioning")
    expect(generated.text).not.toContain("autoFillFields")
  })
})
describe("maxDecimalPrecision export", () => {
  const props = {
    adapter: "trino",
    dataSourceName: "test",
    catalog: "c",
    schema: "s",
    tableName: "t",
    queryName: "q",
  } as const

  it("is exported only when it has a value", async () => {
    const withValue = await generateCode({
      fileName: "config.ts",
      nodes: generateConfig({ ...props, maxDecimalPrecision: 38 }),
    })
    const without = await generateCode({
      fileName: "config.ts",
      nodes: generateConfig(props),
    })
    expect(withValue.text).toContain("export const maxDecimalPrecision = 38")
    expect(without.text).not.toContain("maxDecimalPrecision")
  })
})
