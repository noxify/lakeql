import { DummyDriver, Kysely } from "kysely"
import { describe, expect, it } from "vitest"

import { fabricDialect } from "../src/dialect"

describe("fabricDialect.toUnixTimestamp", () => {
  it("wraps the quoted column in DATEDIFF", () => {
    const db = new Kysely<{ t: { id: number } }>({
      dialect: {
        createAdapter: () => fabricDialect.createAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => fabricDialect.createIntrospector(d),
        createQueryCompiler: () => fabricDialect.createQueryCompiler(),
      },
    })
    const query = db
      .selectFrom("t")
      .select(fabricDialect.toUnixTimestamp("Created-At").as("ts"))
      .compile()
    expect(query.sql).toContain(
      String.raw`DATEDIFF(SECOND, '1970-01-01', "Created-At")`
    )
  })

  it("escapes a double quote inside the column name", () => {
    const db = new Kysely<{ t: { id: number } }>({
      dialect: {
        createAdapter: () => fabricDialect.createAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => fabricDialect.createIntrospector(d),
        createQueryCompiler: () => fabricDialect.createQueryCompiler(),
      },
    })
    const query = db
      .selectFrom("t")
      .select(fabricDialect.toUnixTimestamp('a"b').as("ts"))
      .compile()
    expect(query.sql).toContain(String.raw`"a""b"`)
  })
})
