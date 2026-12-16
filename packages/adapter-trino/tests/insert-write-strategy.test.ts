import type { DataSource, DataSourceWriteInput } from "@lakeql/datasource"
import {
  DataSourceError,
  DataSourceValidationError,
  QueryExecutionError,
  TimeoutError,
} from "@lakeql/datasource"
import { TrinoQueryError } from "@lakeql/trino-client"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { createTrinoInsertWriteStrategy } from "../src/insert-write-strategy"

interface FakeOptions {
  createTable?: boolean
  dropTable?: boolean
  queryImpl?: (sql: string) => Promise<unknown[]>
  dropImpl?: (catalog: string, schema: string, table: string) => Promise<void>
  columnsImpl?: () => Promise<{ name: string; type: string }[]>
}

interface Fake {
  dataSource: DataSource
  sqls: string[]
  drops: string[]
}

function createFakeDataSource(options: FakeOptions = {}): Fake {
  const sqls: string[] = []
  const drops: string[] = []

  const query = vi.fn<(props: { sql: string }) => Promise<unknown[]>>(
    async (props) => {
      sqls.push(props.sql)
      return options.queryImpl ? options.queryImpl(props.sql) : []
    }
  )
  const dropTable = vi.fn<
    (catalog: string, schema: string, table: string) => Promise<void>
  >(async (catalog, schema, table) => {
    drops.push(`${catalog}.${schema}.${table}`)
    if (options.dropImpl) {
      await options.dropImpl(catalog, schema, table)
    }
  })

  const dataSource = {
    adapter: "trino",
    capabilities: {
      query: true,
      stream: true,
      metadata: {
        catalogs: true,
        schemas: true,
        tables: true,
        views: true,
        columns: true,
      },
      write: { supported: true, modes: [] },
      ddl: {
        createTable: options.createTable ?? true,
        dropTable: options.dropTable ?? true,
      },
    },
    query,
    dropTable,
    columns: vi.fn<() => Promise<{ name: string; type: string }[]>>(
      options.columnsImpl ?? (async () => [])
    ),
  } as unknown as DataSource

  return { dataSource, sqls, drops }
}

const schema = {
  type: "object",
  properties: {
    id: { type: "integer" },
    name: { type: "string" },
    active: { type: "boolean" },
  },
}

function writeInput(
  overrides: Partial<DataSourceWriteInput> = {}
): DataSourceWriteInput {
  return {
    records: [
      { id: 1, name: "a", active: true },
      { id: 2, name: "b", active: false },
    ],
    schema,
    config: {
      table: { catalog: "hive", schema: "analytics", tableName: "events" },
      loadStrategy: "append",
    },
    ...overrides,
  }
}

function fullLoadInput(): DataSourceWriteInput {
  return writeInput({
    config: {
      table: { catalog: "hive", schema: "analytics", tableName: "events" },
      loadStrategy: "full_load",
    },
  })
}

describe(createTrinoInsertWriteStrategy, () => {
  let fake: Fake

  beforeEach(() => {
    fake = createFakeDataSource()
  })

  describe("append", () => {
    it("issues a single INSERT for a batch that fits", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })

      await strategy.write(writeInput())

      const inserts = fake.sqls.filter((s) => s.startsWith("INSERT INTO"))
      expect(inserts).toHaveLength(1)
      expect(inserts[0]).toContain('"hive"."analytics"."events"')
      expect(inserts[0]).toContain('("id", "name", "active")')
      expect(inserts[0]).toContain("(1, 'a', TRUE), (2, 'b', FALSE)")
    })

    it("splits records into batches bounded by batchSize", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: { batchSize: 1 },
      })

      await strategy.write(writeInput())

      const inserts = fake.sqls.filter((s) => s.startsWith("INSERT INTO"))
      expect(inserts).toHaveLength(2)
    })

    it("creates the table first when autoCreateTable is set", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: { autoCreateTable: true },
      })

      await strategy.write(writeInput())

      expect(fake.sqls[0]).toContain("CREATE TABLE IF NOT EXISTS")
      expect(fake.sqls[0]).toContain('"id" BIGINT')
      expect(fake.sqls[0]).toContain('"name" VARCHAR')
      expect(fake.sqls[0]).toContain('"active" BOOLEAN')
    })

    it("creates DateTime columns as TIMESTAMP(3), arrays as ARRAY and property-less objects as VARCHAR", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: { autoCreateTable: true },
      })
      await strategy.write(
        writeInput({
          records: [{ "Event-Time": "2026-01-02T03:04:05Z" }],
          schema: {
            type: "object",
            properties: {
              "Event-Time": { type: "string", format: "date-time" },
              "Order Date": { type: ["string", "null"], format: "date-time" },
              Meta: { type: "object" },
              Tags: { type: "array", items: { type: "string" } },
            },
          },
        })
      )
      expect(fake.sqls[0]).toContain('"Event-Time" TIMESTAMP(3)')
      expect(fake.sqls[0]).toContain('"Order Date" TIMESTAMP(3)')
      expect(fake.sqls[0]).toContain('"Meta" VARCHAR')
      expect(fake.sqls[0]).toContain('"Tags" ARRAY(VARCHAR)')
      // An ISO string for a TIMESTAMP(3) column is written as a TIMESTAMP
      // literal, not a VARCHAR one (which Trino rejects with TYPE_MISMATCH).
      expect(fake.sqls[1]).toContain(
        "(TIMESTAMP '2026-01-02 03:04:05.000', NULL, NULL, NULL)"
      )
    })

    it("rejects a string that is not a date-time for a timestamp column", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })
      await expect(
        strategy.write(
          writeInput({
            records: [{ "Event-Time": "not a date" }],
            schema: {
              type: "object",
              properties: {
                "Event-Time": { type: "string", format: "date-time" },
              },
            },
          })
        )
      ).rejects.toThrow(
        'Cannot write "not a date" to timestamp column "Event-Time"'
      )
      expect(fake.sqls).toStrictEqual([])
    })

    it("does nothing for empty records", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })

      await strategy.write(writeInput({ records: [] }))

      expect(fake.sqls).toHaveLength(0)
    })
  })

  describe("full_load", () => {
    it("creates a pending table, inserts, moves the original aside, renames into place, then drops the original", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })
      await strategy.write(fullLoadInput())
      const kinds = fake.sqls.map((s) => s.split(" ").slice(0, 2).join(" "))
      expect(kinds).toStrictEqual([
        "CREATE TABLE",
        "INSERT INTO",
        "ALTER TABLE",
        "ALTER TABLE",
      ])
      const [create, insert, aside, rename] = fake.sqls
      expect(
        [create, insert, rename].every((q) => q?.includes("__pending_"))
      ).toBeTruthy()
      expect(aside).toContain('"hive"."analytics"."events" RENAME TO')
      expect(rename).toContain('RENAME TO "hive"."analytics"."events"')
      expect(fake.drops).toStrictEqual([expect.stringContaining("__previous_")])
    })

    it("succeeds and warns with the backup name when the backup cannot be dropped", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const failing = createFakeDataSource({
        dropImpl: async () => {
          throw new Error("drop denied")
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })
      try {
        await expect(strategy.write(fullLoadInput())).resolves.toBeUndefined()
        expect(warn).toHaveBeenCalledOnce()
        expect(String(warn.mock.calls[0]?.[0])).toMatch(
          /previous table .*__previous_.* could not be dropped\. Drop it by hand: drop denied/u
        )
      } finally {
        warn.mockRestore()
      }
    })

    it("restores the original and retains the pending table when the final rename fails", async () => {
      const failing = createFakeDataSource({
        queryImpl: async (sql) => {
          if (sql.startsWith("ALTER TABLE") && sql.includes("__pending_")) {
            throw new Error("rename unsupported")
          }
          return []
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })
      await expect(strategy.write(fullLoadInput())).rejects.toThrow(
        /original restored\. Recover from pending table .*__pending_/u
      )
      const last = failing.sqls.at(-1)
      expect(last).toContain("__previous_")
      expect(last).toContain('RENAME TO "hive"."analytics"."events"')
      expect(failing.drops).toStrictEqual([])
    })

    it("keeps the backup name in the error when the original cannot be restored", async () => {
      let renames = 0
      const failing = createFakeDataSource({
        queryImpl: async (sql) => {
          if (sql.startsWith("ALTER TABLE")) {
            renames += 1
            if (renames > 1) {
              throw new Error("rename failed")
            }
          }
          return []
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })
      await expect(strategy.write(fullLoadInput())).rejects.toThrow(
        /could not be restored\. Original is kept as .*__previous_/u
      )
    })

    it("reports the pending table and an unchanged original on a first load that cannot rename", async () => {
      const failing = createFakeDataSource({
        queryImpl: async (sql) => {
          if (sql.startsWith("ALTER TABLE")) {
            throw new Error("rename unsupported")
          }
          return []
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })
      await expect(strategy.write(fullLoadInput())).rejects.toThrow(
        /original unchanged\. Recover from pending table .*__pending_/u
      )
    })

    it("drops the pending table and preserves the original when insert fails", async () => {
      const failing = createFakeDataSource({
        queryImpl: async (sql) => {
          if (sql.startsWith("INSERT INTO")) {
            throw new Error("insert failed")
          }
          return []
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })

      await expect(strategy.write(fullLoadInput())).rejects.toThrow(
        /pending table dropped, original unchanged/u
      )
      // The original table was never dropped.
      expect(failing.drops).not.toContain("hive.analytics.events")
    })

    // The API maps a DataSourceError by its category (query → QUERY_ERROR,
    // 4xx/5xx by category); a plain Error becomes a 500 INTERNAL_SERVER_ERROR.
    it("keeps the category of a failed pending-table create", async () => {
      const cause = new QueryExecutionError(
        "Trino query failed: NOT_FOUND (USER_ERROR)",
        "trino",
        "src"
      )
      const failing = createFakeDataSource({
        queryImpl: async (sql) => {
          if (sql.startsWith("CREATE TABLE")) {
            throw cause
          }
          return []
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })

      const error = await strategy
        .write(fullLoadInput())
        .catch((error_: unknown) => error_)

      expect(error).toBeInstanceOf(DataSourceError)
      expect(error).toMatchObject({
        category: "query",
        adapter: "trino",
        dataSource: "src",
        cause,
      })
      expect((error as Error).message).toMatch(
        /^Trino full_load for "src": failed to create pending table .*__pending_\d+": Trino query failed: NOT_FOUND/u
      )
    })

    it("keeps the category of a failed insert into the pending table", async () => {
      const cause = new TimeoutError("Query timed out", "trino", "src")
      const failing = createFakeDataSource({
        queryImpl: async (sql) => {
          if (sql.startsWith("INSERT INTO")) {
            throw cause
          }
          return []
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })

      const error = await strategy
        .write(fullLoadInput())
        .catch((error_: unknown) => error_)

      expect(error).toBeInstanceOf(DataSourceError)
      expect(error).toMatchObject({ category: "timeout", cause })
      expect((error as Error).message).toMatch(
        /pending table dropped, original unchanged: Query timed out$/u
      )
      expect(failing.drops).toContainEqual(
        expect.stringContaining("__pending_")
      )
    })

    it("still reports a failed rename as a plain error that names the pending table", async () => {
      const failing = createFakeDataSource({
        queryImpl: async (sql) => {
          if (sql.includes("__pending_") && sql.startsWith("ALTER TABLE")) {
            throw new QueryExecutionError("rename failed", "trino", "src")
          }
          return []
        },
      })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: failing.dataSource,
        dataSourceName: "src",
        config: {},
      })

      const error = await strategy
        .write(fullLoadInput())
        .catch((error_: unknown) => error_)

      // A partly applied swap needs an operator: it stays a 500 and is logged
      // as an error, with the recovery details in the message.
      expect(error).not.toBeInstanceOf(DataSourceError)
      expect((error as Error).message).toMatch(/Recover from pending table/u)
    })
  })

  describe("full_load_append", () => {
    it("swaps latest then appends to all", async () => {
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: { autoCreateTable: true },
      })

      await strategy.write(
        writeInput({
          config: {
            table: {
              catalog: "hive",
              schema: "analytics",
              tableName: "events",
            },
            loadStrategy: "full_load_append",
          },
        })
      )

      const renameLatest = fake.sqls.find(
        (s) => s.startsWith("ALTER TABLE") && s.includes('"events_latest"')
      )
      const insertAll = fake.sqls.find(
        (s) => s.startsWith("INSERT INTO") && s.includes('"events_all"')
      )
      expect(renameLatest).toBeDefined()
      expect(insertAll).toBeDefined()
      // latest rename happens before the all insert
      expect(fake.sqls.indexOf(renameLatest as string)).toBeLessThan(
        fake.sqls.indexOf(insertAll as string)
      )
    })
  })

  describe("capability checks", () => {
    it("throws when autoCreateTable is set but createTable is unsupported", async () => {
      const noCreate = createFakeDataSource({ createTable: false })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: noCreate.dataSource,
        dataSourceName: "src",
        config: { autoCreateTable: true },
      })

      await expect(strategy.write(writeInput())).rejects.toThrow(
        /CREATE TABLE support/u
      )
    })

    it("throws for full_load when dropTable is unsupported", async () => {
      const noDrop = createFakeDataSource({ dropTable: false })
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: noDrop.dataSource,
        dataSourceName: "src",
        config: {},
      })

      await expect(
        strategy.write(
          writeInput({
            config: {
              table: {
                catalog: "hive",
                schema: "analytics",
                tableName: "events",
              },
              loadStrategy: "full_load",
            },
          })
        )
      ).rejects.toThrow(/DROP TABLE support/u)
    })
  })
})

function build() {
  const fake = createFakeDataSource()
  const strategy = createTrinoInsertWriteStrategy({
    dataSource: fake.dataSource,
    dataSourceName: "src",
    config: {},
  })
  return { fake, strategy }
}

describe("createTrinoInsertWriteStrategy - write method check", () => {
  const table = { catalog: "hive", schema: "analytics", tableName: "events" }

  it("rejects writeMethod storage before any SQL, also for empty records", async () => {
    const { fake, strategy } = build()

    await expect(
      strategy.write(writeInput({ config: { table, writeMethod: "storage" } }))
    ).rejects.toThrow(/data source "src" uses the insert write strategy/u)
    await expect(
      strategy.write(
        writeInput({ records: [], config: { table, writeMethod: "storage" } })
      )
    ).rejects.toThrow(/writeMethod "storage"/u)

    expect(fake.sqls).toHaveLength(0)
  })

  it.each([
    ["basePath", { basePath: "x" }],
    ["partitioning", { partitioning: [{ column: "id" }] }],
    [
      "autoFillFields",
      { autoFillFields: [{ name: "ts", kind: "write_timestamp" as const }] },
    ],
  ])(
    "rejects %s before any SQL, also for empty records",
    async (key, extra) => {
      const { fake, strategy } = build()

      await expect(
        strategy.write(writeInput({ records: [], config: { table, ...extra } }))
      ).rejects.toThrow(new RegExp(`does not support ${key}`, "u"))

      expect(fake.sqls).toHaveLength(0)
    }
  )

  it("accepts writeMethod insert, absent writeMethod and partitioning false", async () => {
    const { fake, strategy } = build()

    await strategy.write(
      writeInput({
        config: {
          table,
          loadStrategy: "append",
          writeMethod: "insert",
          partitioning: false,
          autoFillFields: [],
        },
      })
    )
    await strategy.write(writeInput())

    expect(fake.sqls.filter((s) => s.startsWith("INSERT INTO"))).toHaveLength(2)
  })
})

/** A classified query error whose cause is Trino's `TYPE_MISMATCH`. */
function typeMismatch(): Error {
  return new Error("Trino query failed: TYPE_MISMATCH (USER_ERROR)", {
    cause: new TrinoQueryError(
      "Insert query has mismatched column types: …",
      "q1",
      58,
      "TYPE_MISMATCH",
      "USER_ERROR"
    ),
  })
}

/** A fake whose INSERTs fail with `TYPE_MISMATCH` and whose columns() answers as given. */
function fakeWithColumns(
  columns: { name: string; type: string }[] | Error
): Fake {
  return createFakeDataSource({
    queryImpl: async (sql) => {
      if (sql.startsWith("INSERT")) {
        throw typeMismatch()
      }
      return []
    },
    columnsImpl: async () => {
      if (columns instanceof Error) {
        throw columns
      }
      return columns
    },
  })
}

describe("createTrinoInsertWriteStrategy - nested values", () => {
  const nestedSchema = {
    type: "object",
    properties: {
      Order_ID: { type: "integer" },
      Meta: {
        type: ["object", "null"],
        properties: {
          Label: { type: "string" },
          "Seen At": { type: "string", format: "date-time" },
        },
      },
      Items: {
        type: "array",
        items: { type: "object", properties: { SKU: { type: "string" } } },
      },
      Tags: { type: "array", items: { type: "string" } },
    },
  }
  const metaType = `ROW("Label" VARCHAR, "Seen At" TIMESTAMP(3))`
  const itemsType = `ARRAY(ROW("SKU" VARCHAR))`

  function nestedInput(
    records: Record<string, unknown>[],
    overrides: Partial<DataSourceWriteInput["config"]> = {}
  ): DataSourceWriteInput {
    return {
      records,
      schema: nestedSchema,
      config: {
        table: { catalog: "hive", schema: "analytics", tableName: "orders" },
        loadStrategy: "append",
        ...overrides,
      },
    }
  }

  it("creates ROW and ARRAY columns and inserts typed casts", async () => {
    const fake = createFakeDataSource()
    const strategy = createTrinoInsertWriteStrategy({
      dataSource: fake.dataSource,
      dataSourceName: "src",
      config: { autoCreateTable: true },
    })

    await strategy.write(
      nestedInput([
        {
          Order_ID: 1,
          Meta: { Label: "it's", "Seen At": "2026-11-25T10:00:00Z" },
          Items: [{ SKU: "A1" }, { SKU: "B2" }],
          Tags: ["x"],
        },
        { Order_ID: 2, Meta: null, Items: [], Tags: [] },
      ])
    )

    expect(fake.sqls).toStrictEqual([
      `CREATE TABLE IF NOT EXISTS "hive"."analytics"."orders" ("Order_ID" BIGINT, "Meta" ${metaType}, "Items" ${itemsType}, "Tags" ARRAY(VARCHAR))`,
      `INSERT INTO "hive"."analytics"."orders" ("Order_ID", "Meta", "Items", "Tags") VALUES ` +
        `(1, CAST(ROW('it''s', TIMESTAMP '2026-11-25 10:00:00.000') AS ${metaType}), CAST(ARRAY[ROW('A1'), ROW('B2')] AS ${itemsType}), CAST(ARRAY['x'] AS ARRAY(VARCHAR))), ` +
        `(2, NULL, CAST(ARRAY[] AS ${itemsType}), CAST(ARRAY[] AS ARRAY(VARCHAR)))`,
    ])
  })

  it("fails a shape mismatch before any statement, naming the field path", async () => {
    const fake = createFakeDataSource()
    const strategy = createTrinoInsertWriteStrategy({
      dataSource: fake.dataSource,
      dataSourceName: "src",
      config: { autoCreateTable: true },
    })

    await expect(
      strategy.write(
        nestedInput([{ Order_ID: 1 }, { Order_ID: 2, Items: [{ SKU: 5 }] }])
      )
    ).rejects.toThrow("Cannot write Items.SKU: expected a string, got number")
    expect(fake.sqls).toStrictEqual([])
  })

  it("refuses '-' in a nested field name before CREATE TABLE", async () => {
    const fake = createFakeDataSource()
    const strategy = createTrinoInsertWriteStrategy({
      dataSource: fake.dataSource,
      dataSourceName: "src",
      config: { autoCreateTable: true },
    })

    await expect(
      strategy.write({
        records: [{ Meta: { "Order-Line": "x" } }],
        schema: {
          type: "object",
          properties: {
            Meta: {
              type: "object",
              properties: { "Order-Line": { type: "string" } },
            },
          },
        },
        config: {
          table: { catalog: "hive", schema: "analytics", tableName: "orders" },
          loadStrategy: "full_load",
        },
      })
    ).rejects.toThrow(
      `Hive does not allow '-' in nested field names; set a different column for "Meta.Order-Line"`
    )
    expect(fake.sqls).toStrictEqual([])
  })

  it("refuses ',' in a top-level column name before CREATE TABLE", async () => {
    const fake = createFakeDataSource()
    const strategy = createTrinoInsertWriteStrategy({
      dataSource: fake.dataSource,
      dataSourceName: "src",
      config: { autoCreateTable: true },
    })

    await expect(
      strategy.write({
        records: [{ "a,b": "x" }],
        schema: {
          type: "object",
          properties: { "a,b": { type: "string" } },
        },
        config: {
          table: { catalog: "hive", schema: "analytics", tableName: "orders" },
          loadStrategy: "full_load",
        },
      })
    ).rejects.toThrow(
      `Hive does not allow ',' in column names; set a different column for "a,b"`
    )
    expect(fake.sqls).toStrictEqual([])
  })

  it("does not check struct names when it does not create the table", async () => {
    const fake = createFakeDataSource()
    const strategy = createTrinoInsertWriteStrategy({
      dataSource: fake.dataSource,
      dataSourceName: "src",
      config: {},
    })

    await strategy.write({
      records: [{ Meta: { "Order-Line": "x" } }],
      schema: {
        type: "object",
        properties: {
          Meta: {
            type: "object",
            properties: { "Order-Line": { type: "string" } },
          },
        },
      },
      config: {
        table: { catalog: "iceberg", schema: "analytics", tableName: "orders" },
        loadStrategy: "append",
      },
    })
    expect(fake.sqls).toHaveLength(1)
    expect(fake.sqls[0]).toContain(
      `CAST(ROW('x') AS ROW("Order-Line" VARCHAR))`
    )
  })

  describe("maxStatementLength", () => {
    const flat = {
      type: "object",
      properties: { v: { type: "string" } },
    }
    const prefix = `INSERT INTO "hive"."analytics"."orders" ("v") VALUES `
    const input = (values: string[]): DataSourceWriteInput => ({
      records: values.map((v) => ({ v })),
      schema: flat,
      config: {
        table: { catalog: "hive", schema: "analytics", tableName: "orders" },
        loadStrategy: "append",
      },
    })

    it("splits batches so no statement exceeds the limit", async () => {
      const fake = createFakeDataSource()
      // Each row renders as `('aaaa')` = 8 characters; two rows plus ", " fit.
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: { maxStatementLength: prefix.length + 8 + 2 + 8 },
      })

      await strategy.write(input(["aaaa", "bbbb", "cccc", "dddd", "eeee"]))

      expect(fake.sqls).toStrictEqual([
        `${prefix}('aaaa'), ('bbbb')`,
        `${prefix}('cccc'), ('dddd')`,
        `${prefix}('eeee')`,
      ])
      for (const sql of fake.sqls) {
        expect(sql.length).toBeLessThanOrEqual(prefix.length + 18)
      }
    })

    it("still honours batchSize when rows are short", async () => {
      const fake = createFakeDataSource()
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: { batchSize: 2 },
      })

      await strategy.write(input(["a", "b", "c"]))

      expect(fake.sqls).toHaveLength(2)
    })

    it("fails a row that cannot fit before any statement", async () => {
      const fake = createFakeDataSource()
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {
          autoCreateTable: true,
          maxStatementLength: prefix.length + 8,
        },
      })

      await expect(
        strategy.write(input(["aaaa", "this one is too long"]))
      ).rejects.toThrow(
        `Row 2 renders to 24 characters; with the INSERT prefix it exceeds maxStatementLength (${prefix.length + 8})`
      )
      await expect(
        strategy.write(input(["aaaa", "this one is too long"]))
      ).rejects.toBeInstanceOf(DataSourceValidationError)
      expect(fake.sqls).toStrictEqual([])
    })

    it("measures the longer pending-table prefix for full_load", async () => {
      const fake = createFakeDataSource()
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        // Fits the plain target prefix, not the `__pending_<ms>` one.
        config: { maxStatementLength: prefix.length + 8 },
      })

      await expect(
        strategy.write({
          ...input(["aaaa"]),
          config: {
            table: {
              catalog: "hive",
              schema: "analytics",
              tableName: "orders",
            },
            loadStrategy: "full_load",
          },
        })
      ).rejects.toThrow("exceeds maxStatementLength")
      expect(fake.sqls).toStrictEqual([])
    })
  })

  describe("existing table with a decimal column", () => {
    const decimalSchema = {
      type: "object",
      properties: {
        Order_ID: { type: "integer" },
        Price: { type: "string", format: "decimal", precision: 10, scale: 2 },
        Meta: {
          type: ["object", "null"],
          properties: { Label: { type: "string" } },
        },
      },
    }

    it("never explains TYPE_MISMATCH with the decimal column", async () => {
      const fake = fakeWithColumns([
        { name: "order_id", type: "bigint" },
        { name: "price", type: "decimal(10,2)" },
        { name: "meta", type: "row(label varchar)" },
      ])
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })
      const error: unknown = await strategy
        .write({
          records: [{ Order_ID: 1, Price: "1.5", Meta: { Label: "a" } }],
          schema: decimalSchema,
          config: {
            table: {
              catalog: "hive",
              schema: "analytics",
              tableName: "orders",
            },
            loadStrategy: "append",
          },
        })
        .catch((error_: unknown) => error_)
      expect((error as Error).message).toBe(
        "Trino query failed: TYPE_MISMATCH (USER_ERROR)"
      )
    })

    it("writes the decimal as one typed cast", async () => {
      const fake = createFakeDataSource()
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: { autoCreateTable: true },
      })
      await strategy.write({
        records: [{ Order_ID: 1, Price: "1.5", Meta: null }],
        schema: decimalSchema,
        config: {
          table: { catalog: "hive", schema: "analytics", tableName: "orders" },
          loadStrategy: "append",
        },
      })
      expect(fake.sqls[0]).toContain('"Price" DECIMAL(10, 2)')
      expect(fake.sqls[1]).toContain("CAST('1.50' AS decimal(10,2))")
      expect(fake.sqls[1]).not.toContain("CAST(CAST(")
    })
  })
  describe("existing table with a non-nested column", () => {
    it("names the column and both types on TYPE_MISMATCH", async () => {
      const fake = fakeWithColumns([
        { name: "order_id", type: "bigint" },
        { name: "meta", type: "varchar" },
        { name: "items", type: "array(row(sku varchar))" },
        { name: "tags", type: "array(varchar)" },
      ])
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })

      const error: unknown = await strategy
        .write(nestedInput([{ Order_ID: 1, Meta: { Label: "a" } }]))
        .catch((error_: unknown) => error_)

      expect((error as Error).message).toBe(
        `Column "Meta" of "hive"."analytics"."orders" is varchar; the endpoint writes ${metaType}. Recreate the table or change the column.`
      )
      expect((error as Error).cause).toBeInstanceOf(Error)
      expect(fake.dataSource.columns).toHaveBeenCalledExactlyOnceWith(
        "hive",
        "analytics",
        "orders"
      )
    })

    it("rethrows the original error when the metadata read fails", async () => {
      const fake = fakeWithColumns(new Error("metadata down"))
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })

      await expect(
        strategy.write(nestedInput([{ Order_ID: 1 }]))
      ).rejects.toThrow("Trino query failed: TYPE_MISMATCH (USER_ERROR)")
    })

    it("does not read metadata for a write without nested columns", async () => {
      const fake = fakeWithColumns([])
      const strategy = createTrinoInsertWriteStrategy({
        dataSource: fake.dataSource,
        dataSourceName: "src",
        config: {},
      })

      await expect(strategy.write(writeInput())).rejects.toThrow(
        "TYPE_MISMATCH"
      )
      expect(fake.dataSource.columns).not.toHaveBeenCalled()
    })
  })
})
