import type {
  AdapterName,
  DataSource,
  DataSourceReadInput,
  ResolveAuth,
} from "@lakeql/datasource"
import { DataSourceValidationError } from "@lakeql/datasource"
import { calculatePageInfo } from "@lakeql/helpers/calculate-page-info"
import type {
  ResponseNormalizationInput,
  ResponseNormalizer,
} from "@lakeql/response-transformer"
import { describe, expect, vi, it } from "vitest"

import {
  createSqlReadStrategy,
  SqlReadStrategyConfigurationError,
} from "../src/index"
import { createMockDialect } from "./test-helpers"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ADAPTER = "test-adapter"

async function* noopStream() {
  /* yields nothing */
}

function fakeDataSource(adapter: AdapterName): DataSource {
  return {
    adapter,
    capabilities: {
      query: true,
      stream: false,
      metadata: {
        catalogs: false,
        schemas: false,
        tables: false,
        views: false,
        columns: false,
      },
      write: { supported: false, modes: [] },
      ddl: { createTable: false, dropTable: false },
    },
    typeMapper: {
      parseColumnType: () => ({ kind: "primitive", type: "String" }),
    },
    query: () => Promise.resolve([]),
    stream: () => Promise.resolve(noopStream()),
    catalogs: () => Promise.resolve([]),
    schemas: () => Promise.resolve([]),
    tables: () => Promise.resolve([]),
    views: () => Promise.resolve([]),
    columns: () => Promise.resolve([]),
    createTable: () => Promise.resolve(),
    dropTable: () => Promise.resolve(),
    qualifiedTableName: (c) => `${c.catalog}.${c.schema}.${c.tableName}`,
    close: () => Promise.resolve(),
  }
}

function fakeNormalizer(
  adapterName: AdapterName,
  output?: { totalCount: number; data: unknown[] }
): ResponseNormalizer {
  const resolved = output ?? { totalCount: 0, data: [] as unknown[] }
  return {
    adapterName,
    normalize: <T>() => resolved as { totalCount: number; data: T[] },
  }
}

const noopResolveAuth: ResolveAuth = () => Promise.resolve({})

function validInput(adapter = ADAPTER): DataSourceReadInput {
  return {
    sourceConfig: {
      dataSource: "ds",
      adapter,
      catalog: "cat",
      schema: "sch",
      tableName: "tbl",
    },
    selectFields: ["id"],
    filter: {},
    paging: { page: 1, perPage: 10 },
    sorting: [{ field: "id", direction: "asc" }],
    fields: [
      { column: "id", name: "id", type: "Integer" },
      { column: "name", name: "name", type: "String" },
      { column: "created", name: "created", type: "DateTime" },
    ],
    schema: {},
    context: {},
  }
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

describe(createSqlReadStrategy, () => {
  it("throws when adapter names do not all match", () => {
    expect(() =>
      createSqlReadStrategy({
        dataSource: fakeDataSource("trino"),
        resolveAuth: noopResolveAuth,
        dialect: createMockDialect("fabric"),
        normalizer: fakeNormalizer("trino"),
      })
    ).toThrow(SqlReadStrategyConfigurationError)
  })

  it("error exposes all three mismatched adapter names", () => {
    let caught: unknown
    try {
      createSqlReadStrategy({
        dataSource: fakeDataSource("a"),
        resolveAuth: noopResolveAuth,
        dialect: createMockDialect("b"),
        normalizer: fakeNormalizer("c"),
      })
    } catch (error) {
      caught = error
    }

    const e = caught as SqlReadStrategyConfigurationError
    expect(e).toBeInstanceOf(SqlReadStrategyConfigurationError)
    expect(e.dataSourceAdapter).toBe("a")
    expect(e.dialectAdapter).toBe("b")
    expect(e.normalizerAdapter).toBe("c")
  })

  it("returns a strategy when all adapter names match", () => {
    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    expect(strategy).toBeDefined()
    expect(strategy.read).toBeTypeOf("function")
  })
})

function createWith(extra: {
  defaultPerPage?: number
  readValidation?: { maxPerPage?: number }
}) {
  return () =>
    createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
      ...extra,
    })
}

describe("paging limit configuration", () => {
  it.each([0, -5, 1.5, Number.NaN, Infinity, 2 ** 53])(
    "rejects defaultPerPage %s at creation",
    (defaultPerPage) => {
      expect(createWith({ defaultPerPage })).toThrow(RangeError)
    }
  )

  it.each([0, -5, 1.5, Number.NaN, Infinity, 2 ** 53])(
    "rejects maxPerPage %s at creation",
    (maxPerPage) => {
      expect(createWith({ readValidation: { maxPerPage } })).toThrow(RangeError)
    }
  )

  it("rejects a defaultPerPage above maxPerPage at creation", () => {
    expect(
      createWith({ defaultPerPage: 100, readValidation: { maxPerPage: 50 } })
    ).toThrow(RangeError)
  })

  it("accepts a defaultPerPage equal to maxPerPage", () => {
    expect(
      createWith({ defaultPerPage: 50, readValidation: { maxPerPage: 50 } })
    ).not.toThrow()
  })

  it("accepts maxPerPage without defaultPerPage", () => {
    expect(createWith({ readValidation: { maxPerPage: 50 } })).not.toThrow()
  })

  it("accepts valid limits", () => {
    expect(
      createWith({ defaultPerPage: 20, readValidation: { maxPerPage: 50 } })
    ).not.toThrow()
  })
})
describe("normalizer totalCount", () => {
  it.each([Number.NaN, -1, 7.5, 2 ** 53, 1e300])(
    "rejects totalCount %s without returning a result",
    async (totalCount) => {
      const strategy = createSqlReadStrategy({
        dataSource: fakeDataSource(ADAPTER),
        resolveAuth: noopResolveAuth,
        dialect: createMockDialect(ADAPTER),
        normalizer: fakeNormalizer(ADAPTER, { totalCount, data: [] }),
      })
      const error = await strategy
        .read(validInput())
        .catch((error_: unknown) => error_)
      expect(error).toBeInstanceOf(RangeError)
      expect(error).not.toBeInstanceOf(DataSourceValidationError)
    }
  )
})
// ---------------------------------------------------------------------------
// Read-time adapter mismatch
// ---------------------------------------------------------------------------

function strategyWithQuerySpy() {
  const queries: string[] = []
  const ds = fakeDataSource(ADAPTER)
  ds.query = (props) => {
    queries.push((props as { sql: string }).sql)
    return Promise.resolve([])
  }
  const strategy = createSqlReadStrategy({
    dataSource: ds,
    resolveAuth: noopResolveAuth,
    dialect: createMockDialect(ADAPTER),
    normalizer: fakeNormalizer(ADAPTER),
  })
  return { queries, strategy }
}

async function rejection(input: DataSourceReadInput) {
  const { queries, strategy } = strategyWithQuerySpy()
  const error = await strategy.read(input).catch((error_: unknown) => error_)
  expect(queries).toHaveLength(0)
  return error as DataSourceValidationError
}

describe("read-time validation", () => {
  it("rejects when sourceConfig.adapter differs from bound adapter", async () => {
    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    const input = validInput("wrong-adapter")
    const error = await strategy.read(input).catch((error_: unknown) => error_)
    // A server wiring error, so not a DataSourceValidationError for the caller.
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(DataSourceValidationError)
    expect((error as Error).message).toMatch(/does not match/u)
  })

  it("rejects invalid paging before calling any downstream dependency", async () => {
    let queryCalled = false

    const ds = fakeDataSource(ADAPTER)
    ds.query = () => {
      queryCalled = true
      return Promise.resolve([])
    }

    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    const input = validInput()
    input.paging = { page: 0, perPage: 10 }

    await expect(strategy.read(input)).rejects.toThrow(
      DataSourceValidationError
    )
    expect(queryCalled).toBeFalsy()
  })

  describe("sorting is required", () => {
    it("rejects an empty sorting with a field error", async () => {
      const input = { ...validInput(), sorting: [] }
      const error = await rejection(input)
      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect(error.field).toBe("sorting")
      expect(error.message).toMatch(/sorting/u)
    })

    it("rejects an undefined sorting with a field error", async () => {
      const input = {
        ...validInput(),
        sorting: undefined,
      } as unknown as DataSourceReadInput
      const error = await rejection(input)
      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect(error.field).toBe("sorting")
    })

    it("still reports a bad page before the missing sorting", async () => {
      const input = { ...validInput(), paging: { page: 0, perPage: 10 } }
      const error = await rejection(input)
      expect(error.field).toBe("page")
    })

    it("runs the query for a non-empty sorting, on page 1 and later", async () => {
      const { queries, strategy } = strategyWithQuerySpy()
      await strategy.read(validInput())
      await strategy.read({
        ...validInput(),
        paging: { page: 3, perPage: 10 },
      })
      expect(queries).toHaveLength(2)
      for (const text of queries) {
        expect(text).toMatch(/order by "id" asc/iu)
      }
    })
  })

  it("rejects perPage above the default maxPerPage", async () => {
    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    const input = validInput()
    input.paging = { page: 1, perPage: 10_001 }

    await expect(strategy.read(input)).rejects.toThrow(
      DataSourceValidationError
    )
  })

  it("rejects perPage above a configured maxPerPage", async () => {
    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
      readValidation: { maxPerPage: 100 },
    })

    const input = validInput()
    input.paging = { page: 1, perPage: 101 }

    await expect(strategy.read(input)).rejects.toThrow(
      DataSourceValidationError
    )
  })

  it("applies the injected defaultPerPage when perPage is omitted", async () => {
    const data = [{ id: 1 }]
    const totalCount = 50

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER, { totalCount, data }),
      defaultPerPage: 25,
    })

    const input = validInput()
    input.paging = { page: 1 }

    const result = await strategy.read(input)

    const expected = calculatePageInfo({ totalCount, page: 1, perPage: 25 })
    expect(result.pageInfo.maxPages).toBe(expected.maxPages)
  })

  it("falls back to the strategy default (100) when no perPage or defaultPerPage is given", async () => {
    const data = [{ id: 1 }]
    const totalCount = 250

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER, { totalCount, data }),
    })

    const input = validInput()
    input.paging = { page: 1 }

    const result = await strategy.read(input)

    const expected = calculatePageInfo({ totalCount, page: 1, perPage: 100 })
    expect(result.pageInfo.maxPages).toBe(expected.maxPages)
  })

  it("allows perPage equal to the configured maxPerPage", async () => {
    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
      readValidation: { maxPerPage: 100 },
    })

    const input = validInput()
    input.paging = { page: 1, perPage: 100 }

    await expect(strategy.read(input)).resolves.toBeDefined()
  })

  it("warns about an unexpected filter shape before the query builder rejects it", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    const input = validInput()
    input.filter = "not-an-object" as unknown as Record<string, unknown>

    // The shape check only warns; the unknown "field" names then fail the
    // field map lookup of the query builder.
    await expect(strategy.read(input)).rejects.toThrow("Unknown field")
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Unexpected filter shape")
    )

    warnSpy.mockRestore()
  })
})

// ---------------------------------------------------------------------------
// Orchestration chain
// ---------------------------------------------------------------------------

describe("orchestration", () => {
  it("calls resolveAuth with the correct dataSource name and context", async () => {
    const authCalls: { name: string; context: unknown }[] = []

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: (name, ctx) => {
        authCalls.push({ name, context: ctx })
        return Promise.resolve({})
      },
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    const ctx = { user: "test" }
    const input = validInput()
    input.context = ctx

    await strategy.read(input)

    expect(authCalls).toHaveLength(1)
    expect(authCalls[0]?.name).toBe("ds")
    expect(authCalls[0]?.context).toBe(ctx)
  })

  it("passes a non-empty SQL string and resolved auth to dataSource.query", async () => {
    const queryCalls: {
      sql: string
      requestAuth: unknown
      options: unknown
    }[] = []

    const ds = fakeDataSource(ADAPTER)
    ds.query = (props) => {
      queryCalls.push({
        sql: (props as { sql: string }).sql,
        requestAuth: (props as { requestAuth?: unknown }).requestAuth,
        options: (props as { options?: unknown }).options,
      })
      return Promise.resolve([])
    }

    const fixedAuth = { type: "bearer" as const, token: "tok" }
    const fixedOptions = { key: "val" }

    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: () =>
        Promise.resolve({ requestAuth: fixedAuth, options: fixedOptions }),
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    await strategy.read(validInput())

    expect(queryCalls).toHaveLength(1)
    expect(queryCalls[0]?.sql).toBeTypeOf("string")
    expect(queryCalls[0]?.sql?.length ?? 0).toBeGreaterThan(0)
    expect(queryCalls[0]?.requestAuth).toStrictEqual(fixedAuth)
    expect(queryCalls[0]?.options).toStrictEqual(fixedOptions)
  })

  it("forwards the abort signal to dataSource.query", async () => {
    const calls: Parameters<DataSource["query"]>[0][] = []
    const ds = fakeDataSource(ADAPTER)
    ds.query = (props) => {
      calls.push(props)
      return Promise.resolve([])
    }
    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })
    const controller = new AbortController()
    await strategy.read({ ...validInput(), signal: controller.signal })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.signal).toBe(controller.signal)
  })

  it("leaves the signal key out of the query call when none is given", async () => {
    const calls: Parameters<DataSource["query"]>[0][] = []
    const ds = fakeDataSource(ADAPTER)
    ds.query = (props) => {
      calls.push(props)
      return Promise.resolve([])
    }
    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })
    await strategy.read(validInput())
    expect(calls).toHaveLength(1)
    expect(calls[0]).not.toHaveProperty("signal")
  })

  it("forwards filter values as bind parameters, not in the SQL text", async () => {
    const calls: { sql: string; parameters?: readonly unknown[] }[] = []
    const ds = fakeDataSource(ADAPTER)
    ds.query = (props) => {
      calls.push({ sql: props.sql, parameters: props.parameters })
      return Promise.resolve([])
    }
    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    await strategy.read({
      ...validInput(),
      filter: { name: { eq: "x' OR 1=1 --" } },
    })

    expect(calls).toHaveLength(1)
    // Count CTE and records CTE each carry the filter once.
    expect(calls[0]?.parameters).toStrictEqual(["x' OR 1=1 --", "x' OR 1=1 --"])
    expect(calls[0]?.sql).not.toContain("OR 1=1")
  })

  it("omits parameters when the query has none", async () => {
    let received: { parameters?: readonly unknown[] } | undefined
    const ds = fakeDataSource(ADAPTER)
    ds.query = (props) => {
      received = props
      return Promise.resolve([])
    }
    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    await strategy.read(validInput())

    expect(received).toBeDefined()
    expect(received).not.toHaveProperty("parameters")
  })

  it("passes raw query rows and input metadata to normalizer", async () => {
    const normCalls: ResponseNormalizationInput[] = []
    const rows = [{ id: 1 }, { id: 2 }]

    const ds = fakeDataSource(ADAPTER)
    ds.query = <TRow>() => Promise.resolve(rows as TRow[])

    const normalizer: ResponseNormalizer = {
      adapterName: ADAPTER,
      normalize: <T>(input: ResponseNormalizationInput) => {
        normCalls.push(input)
        return { totalCount: 2, data: rows as T[] }
      },
    }

    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer,
    })

    const readInput = validInput()
    readInput.selectFields = ["id", "name"]

    await strategy.read(readInput)

    expect(normCalls).toHaveLength(1)
    expect(normCalls[0]?.response).toBe(rows)
    expect(normCalls[0]?.selectFields).toBe(readInput.selectFields)
    expect(normCalls[0]?.fields).toBe(readInput.fields)
  })
})

// ---------------------------------------------------------------------------
// Error propagation
// ---------------------------------------------------------------------------

describe("error propagation", () => {
  it("query errors propagate with reference identity", async () => {
    const original = new Error("query boom")
    const ds = fakeDataSource(ADAPTER)
    ds.query = () => Promise.reject(original)

    const strategy = createSqlReadStrategy({
      dataSource: ds,
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    await expect(strategy.read(validInput())).rejects.toBe(original)
  })

  it("normalizer errors propagate with reference identity", async () => {
    const original = new Error("normalize boom")
    const normalizer: ResponseNormalizer = {
      adapterName: ADAPTER,
      normalize: () => {
        throw original
      },
    }

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer,
    })

    await expect(strategy.read(validInput())).rejects.toBe(original)
  })

  it("resolveAuth errors propagate with reference identity", async () => {
    const original = new Error("auth boom")

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: () => Promise.reject(original),
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    await expect(strategy.read(validInput())).rejects.toBe(original)
  })
})

// ---------------------------------------------------------------------------
// Result construction
// ---------------------------------------------------------------------------

describe("result construction", () => {
  it("maps normalizer output to DataSourceReadResult with correct pageInfo", async () => {
    const data = [{ id: 1 }, { id: 2 }, { id: 3 }]
    const totalCount = 25

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER, { totalCount, data }),
    })

    const page = 2
    const perPage = 10
    const input = validInput()
    input.paging = { page, perPage }
    // Declare the fields in the schema so the schema-aware transformer
    // surfaces them (the transformer only emits schema-declared fields).
    input.schema = { type: "object", properties: { id: { type: "number" } } }

    const result = await strategy.read(input)

    const expected = calculatePageInfo({ totalCount, page, perPage })

    expect(result.nodes).toStrictEqual(data)
    expect(result.totalCount).toBe(totalCount)
    expect(result.pageInfo).toStrictEqual({
      maxPages: expected.maxPages,
      hasNext: expected.hasNext,
      hasPrevious: expected.hasPrevious,
      currentPage: expected.currentPage,
      nextPage: expected.nextPage,
      previousPage: expected.previousPage,
    })
  })

  it("applies schema-aware transformation to normalized records", async () => {
    // Normalizer returns raw keyed records including a field not in the schema.
    const data = [{ id: 1, secret: "drop-me", nested: { keep: "v", junk: 9 } }]

    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER, { totalCount: 1, data }),
    })

    const input = validInput()
    input.fields = [
      { column: "id", name: "id", type: "Integer" },
      {
        children: [{ column: "keep", name: "keep", type: "String" }],
        column: "nested",
        name: "nested",
        type: "Object",
      },
    ]
    input.schema = {
      type: "object",
      properties: {
        id: { type: "number" },
        nested: {
          type: "object",
          properties: { keep: { type: "string" } },
        },
      },
    }

    const result = await strategy.read(input)

    // "secret" and "nested.junk" are not in the schema → dropped.
    expect(result.nodes).toStrictEqual([{ id: 1, nested: { keep: "v" } }])
  })

  it("empty normalizer output produces empty nodes and zero totalCount", async () => {
    const strategy = createSqlReadStrategy({
      dataSource: fakeDataSource(ADAPTER),
      resolveAuth: noopResolveAuth,
      dialect: createMockDialect(ADAPTER),
      normalizer: fakeNormalizer(ADAPTER),
    })

    const result = await strategy.read(validInput())

    expect(result.nodes).toStrictEqual([])
    expect(result.totalCount).toBe(0)
  })
})
