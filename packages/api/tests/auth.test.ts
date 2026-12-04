// oxlint-disable import/first
import { describe, expect, it, vi } from "vitest"

// oxlint-disable-next-line vitest/prefer-import-in-mock
vi.mock("../src/env", () => ({
  env: {
    AUTH_MOCK: true,
    AUTH_MOCK_TOKEN: "test-token-123",
  },
}))

import type { Permission, ResolvedIdentity } from "@lakeql/config"

import {
  hasReadPermission,
  hasWritePermission,
  tokenResolver,
} from "../src/auth"
import { entraIdIdentityResolver } from "../src/identity"
import type { Context } from "../src/types"

const createContext = (overrides: Partial<Context> = {}): Context => ({
  currentUser: { userName: "testuser" },
  identity: null,
  permissions: [],
  ...overrides,
})

const createIdentity = (
  overrides: Partial<ResolvedIdentity> = {}
): ResolvedIdentity => ({
  userName: "testuser",
  isServicePrincipal: false,
  ...overrides,
})

/**
 * Builds a Permission entry with the current nested
 * `{ dataSource, rules }` shape for Query and Mutation.
 */
const createPermission = (
  name: string,
  query: Permission["permissions"]["Query"] = [],
  mutation: Permission["permissions"]["Mutation"] = []
): Permission => ({
  name,
  useSystemUser: false,
  permissions: {
    Query: query,
    Mutation: mutation,
  },
})

describe(tokenResolver, () => {
  it("returns null when no authorization header is present", async () => {
    const req = new Request("http://localhost", {
      headers: {},
    })

    const result = await tokenResolver(req)
    expect(result).toBeNull()
  })

  it("returns mock user with userName from x-username header when AUTH_MOCK=true and token matches", async () => {
    const req = new Request("http://localhost", {
      headers: {
        authorization: "test-token-123",
        "x-username": "mock-user",
      },
    })

    const result = await tokenResolver(req)
    expect(result).toStrictEqual({
      idtyp: "user",
      preferred_username: "mock-user",
      userName: "mock-user",
    })
  })

  it("returns claims the default identity resolver reads as a human user", async () => {
    const req = new Request("http://localhost", {
      headers: {
        authorization: "test-token-123",
        "x-username": "mock-user",
      },
    })

    const result = await tokenResolver(req)
    expect(entraIdIdentityResolver(result ?? {})).toStrictEqual({
      isServicePrincipal: false,
      userName: "mock-user",
    })
  })

  it("returns user with fallback name when x-username header is missing", async () => {
    const req = new Request("http://localhost", {
      headers: {
        authorization: "test-token-123",
      },
    })

    const result = await tokenResolver(req)
    expect(result).toStrictEqual({
      idtyp: "user",
      preferred_username: "###FALLBACK_MOCK_USER###",
      userName: "###FALLBACK_MOCK_USER###",
    })
  })

  it("returns null when AUTH_MOCK is true but token does not match", async () => {
    const req = new Request("http://localhost", {
      headers: {
        authorization: "wrong-token",
        "x-username": "mock-user",
      },
    })

    const result = await tokenResolver(req)
    expect(result).toBeNull()
  })
})

describe(hasReadPermission, () => {
  it("returns false when context.currentUser is null", () => {
    const context = createContext({ currentUser: null })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("returns true for a human user when no permission entry matches", () => {
    const context = createContext({
      permissions: [
        createPermission("other-user", [
          {
            dataSource: "warehouse",
            rules: [{ catalog: "cat", schema: "sch", tables: ["tbl"] }],
          },
        ]),
      ],
    })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeTruthy()
  })

  it("returns false for a service principal when no permission entry matches", () => {
    const context = createContext({
      identity: createIdentity({ isServicePrincipal: true }),
      permissions: [],
    })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("returns true for a human user when no Query rules target the data source", () => {
    const context = createContext({
      permissions: [
        createPermission("testuser", [
          {
            dataSource: "other-source",
            rules: [{ catalog: "cat", schema: "sch", tables: ["tbl"] }],
          },
        ]),
      ],
    })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeTruthy()
  })

  it("returns true when a matching catalog/schema/table rule exists", () => {
    const context = createContext({
      permissions: [
        createPermission("testuser", [
          {
            dataSource: "warehouse",
            rules: [
              {
                catalog: "my_catalog",
                schema: "my_schema",
                tables: ["my_table"],
              },
            ],
          },
        ]),
      ],
    })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeTruthy()
  })

  it("returns true when a wildcard '*' table rule exists", () => {
    const context = createContext({
      permissions: [
        createPermission("testuser", [
          {
            dataSource: "warehouse",
            rules: [
              { catalog: "my_catalog", schema: "my_schema", tables: ["*"] },
            ],
          },
        ]),
      ],
    })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "any_table",
    })

    expect(result).toBeTruthy()
  })

  it("returns false when rules exist for the data source but none match the table", () => {
    const context = createContext({
      permissions: [
        createPermission("testuser", [
          {
            dataSource: "warehouse",
            rules: [
              {
                catalog: "my_catalog",
                schema: "my_schema",
                tables: ["other_table"],
              },
            ],
          },
        ]),
      ],
    })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("does not let a catalog-scoped rule match a target without a catalog", () => {
    const context = createContext({
      permissions: [
        createPermission("testuser", [
          {
            dataSource: "warehouse",
            rules: [
              {
                catalog: "my_catalog",
                schema: "my_schema",
                tables: ["my_table"],
              },
            ],
          },
        ]),
      ],
    })

    // Target omits catalog and schema. A rule scoped to my_catalog/my_schema
    // must not authorize it — otherwise the rule's scope is silently ignored.
    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("does not let a schema-scoped rule match a target without a schema", () => {
    const context = createContext({
      permissions: [
        createPermission("testuser", [
          {
            dataSource: "warehouse",
            rules: [
              {
                catalog: "my_catalog",
                schema: "my_schema",
                tables: ["my_table"],
              },
            ],
          },
        ]),
      ],
    })

    const result = hasReadPermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })
})

describe(hasWritePermission, () => {
  it("returns false when context.currentUser is null", () => {
    const context = createContext({ currentUser: null })

    const result = hasWritePermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("returns false when no permission entry for the user", () => {
    const context = createContext({
      permissions: [
        createPermission(
          "other-user",
          [],
          [
            {
              dataSource: "warehouse",
              rules: [{ catalog: "cat", schema: "sch", tables: ["tbl"] }],
            },
          ]
        ),
      ],
    })

    const result = hasWritePermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("returns false when no Mutation rules target the data source", () => {
    const context = createContext({
      permissions: [
        createPermission(
          "testuser",
          [],
          [
            {
              dataSource: "other-source",
              rules: [{ catalog: "cat", schema: "sch", tables: ["tbl"] }],
            },
          ]
        ),
      ],
    })

    const result = hasWritePermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("returns true when a matching catalog/schema/table rule exists", () => {
    const context = createContext({
      permissions: [
        createPermission(
          "testuser",
          [],
          [
            {
              dataSource: "warehouse",
              rules: [
                {
                  catalog: "my_catalog",
                  schema: "my_schema",
                  tables: ["my_table"],
                },
              ],
            },
          ]
        ),
      ],
    })

    const result = hasWritePermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeTruthy()
  })

  it("returns true when a wildcard '*' table rule exists", () => {
    const context = createContext({
      permissions: [
        createPermission(
          "testuser",
          [],
          [
            {
              dataSource: "warehouse",
              rules: [
                { catalog: "my_catalog", schema: "my_schema", tables: ["*"] },
              ],
            },
          ]
        ),
      ],
    })

    const result = hasWritePermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "any_table",
    })

    expect(result).toBeTruthy()
  })

  it("returns false when rules exist for the data source but none match the table", () => {
    const context = createContext({
      permissions: [
        createPermission(
          "testuser",
          [],
          [
            {
              dataSource: "warehouse",
              rules: [
                {
                  catalog: "my_catalog",
                  schema: "my_schema",
                  tables: ["other_table"],
                },
              ],
            },
          ]
        ),
      ],
    })

    const result = hasWritePermission({
      context,
      dataSource: "warehouse",
      catalog: "my_catalog",
      schema: "my_schema",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })

  it("does not let a catalog/schema-scoped rule match a target without catalog/schema", () => {
    const context = createContext({
      permissions: [
        createPermission(
          "testuser",
          [],
          [
            {
              dataSource: "warehouse",
              rules: [
                {
                  catalog: "my_catalog",
                  schema: "my_schema",
                  tables: ["my_table"],
                },
              ],
            },
          ]
        ),
      ],
    })

    const result = hasWritePermission({
      context,
      dataSource: "warehouse",
      tableName: "my_table",
    })

    expect(result).toBeFalsy()
  })
})

// The token spells the account name differently than the rules: Entra ID
// keeps `onpremsamaccountname` as stored in AD, rules are often lowercase.
const ruleFor = (tables: string[]) => [
  {
    dataSource: "warehouse",
    rules: [{ catalog: "hive", schema: "sales", tables }],
  },
]

describe("permission entry lookup", () => {
  const target = {
    dataSource: "warehouse",
    catalog: "hive",
    schema: "sales",
  }

  it("applies a read rule whose name differs from the token only in case", () => {
    const context = createContext({
      identity: createIdentity({ userName: "MarcusExample" }),
      permissions: [createPermission("marcusexample", ruleFor(["orders"]))],
    })

    expect(
      hasReadPermission({ context, ...target, tableName: "orders" })
    ).toBeTruthy()
    // The entry is found, so its rules apply and an unlisted table is denied
    // instead of falling back to the human default.
    expect(
      hasReadPermission({ context, ...target, tableName: "customers" })
    ).toBeFalsy()
  })

  it("applies a write rule whose name differs from the token only in case", () => {
    const context = createContext({
      identity: createIdentity({ userName: "MarcusExample" }),
      permissions: [createPermission("MARCUSEXAMPLE", [], ruleFor(["orders"]))],
    })

    expect(
      hasWritePermission({ context, ...target, tableName: "orders" })
    ).toBeTruthy()
    expect(
      hasWritePermission({ context, ...target, tableName: "customers" })
    ).toBeFalsy()
  })

  it("falls back to the token's userName when there is no identity", () => {
    const context = createContext({
      currentUser: { userName: "TestUser" },
      identity: null,
      permissions: [createPermission("testuser", ruleFor(["orders"]))],
    })

    expect(
      hasReadPermission({ context, ...target, tableName: "customers" })
    ).toBeFalsy()
  })

  it("uses the first entry when two names differ only in case", () => {
    const context = createContext({
      identity: createIdentity({ userName: "marcusexample" }),
      permissions: [
        createPermission("MarcusExample", ruleFor(["orders"])),
        createPermission("marcusexample", ruleFor(["customers"])),
      ],
    })

    expect(
      hasReadPermission({ context, ...target, tableName: "orders" })
    ).toBeTruthy()
    expect(
      hasReadPermission({ context, ...target, tableName: "customers" })
    ).toBeFalsy()
  })

  it("does not match an empty user name against any entry", () => {
    const context = createContext({
      currentUser: {},
      identity: createIdentity({ userName: "" }),
      permissions: [createPermission("", ruleFor(["orders"]))],
    })

    // No entry for a nameless human → the human default, not the "" entry.
    expect(
      hasReadPermission({ context, ...target, tableName: "customers" })
    ).toBeTruthy()
    expect(
      hasWritePermission({ context, ...target, tableName: "orders" })
    ).toBeFalsy()
  })
})

const entryWith = (
  rules: Permission["permissions"]["Query"][number]["rules"],
  dataSource = "warehouse"
) =>
  createContext({
    identity: createIdentity({ userName: "alice" }),
    permissions: [
      createPermission(
        "alice",
        [{ dataSource, rules }],
        [{ dataSource, rules }]
      ),
    ],
  })

describe("permission rule matching", () => {
  const target = {
    dataSource: "warehouse",
    catalog: "hive",
    schema: "sales",
    tableName: "orders",
  }
  const both = (context: Context, overrides = {}) => [
    hasReadPermission({ context, ...target, ...overrides }),
    hasWritePermission({ context, ...target, ...overrides }),
  ]

  it("does not let an empty catalog match every catalog", () => {
    const context = entryWith([{ catalog: "", schema: "sales", tables: ["*"] }])
    expect(both(context)).toStrictEqual([false, false])
    expect(both(context, { catalog: undefined })).toStrictEqual([false, false])
  })

  it("matches any catalog when the rule omits it or uses *", () => {
    expect(both(entryWith([{ schema: "sales", tables: ["*"] }]))).toStrictEqual(
      [true, true]
    )
    expect(
      both(entryWith([{ catalog: "*", schema: "sales", tables: ["*"] }]))
    ).toStrictEqual([true, true])
  })

  it("matches a * data source for any data source", () => {
    const context = entryWith([{ schema: "sales", tables: ["orders"] }], "*")
    expect(both(context)).toStrictEqual([true, true])
    expect(both(context, { tableName: "customers" })).toStrictEqual([
      false,
      false,
    ])
  })

  it("treats * in tables as a wildcard at any position", () => {
    for (const tables of [
      ["*"],
      ["*", "customers"],
      ["customers", "*"],
      ["customers", "*", "items"],
    ]) {
      expect(both(entryWith([{ schema: "sales", tables }]))).toStrictEqual([
        true,
        true,
      ])
    }
    expect(
      both(entryWith([{ schema: "sales", tables: ["customers"] }]))
    ).toStrictEqual([false, false])
    expect(both(entryWith([{ schema: "sales", tables: [] }]))).toStrictEqual([
      false,
      false,
    ])
  })

  it("does not fold non-ASCII characters when matching user names", () => {
    const kelvin = "mar\u212Aus"
    const context = createContext({
      identity: createIdentity({ userName: kelvin }),
      permissions: [
        createPermission("markus", [
          {
            dataSource: "warehouse",
            rules: [{ schema: "sales", tables: ["x"] }],
          },
        ]),
      ],
    })
    // No entry for the Kelvin-sign name: the human default allows the read.
    expect(hasReadPermission({ context, ...target })).toBeTruthy()
    expect(hasWritePermission({ context, ...target })).toBeFalsy()
  })

  it("compares non-ASCII letters exactly and ASCII case-insensitively", () => {
    const rules = [{ schema: "sales", tables: ["x"] }]
    const entry = (name: string) =>
      createPermission(name, [{ dataSource: "warehouse", rules }])
    const lookup = (token: string, name: string) =>
      hasReadPermission({
        context: createContext({
          identity: createIdentity({ userName: token }),
          permissions: [entry(name)],
        }),
        ...target,
      })
    // Entry found: the rules apply and "orders" is not listed.
    expect(lookup("Markus", "mARKUS")).toBeFalsy()
    expect(lookup("\u00DCser", "\u00DCSER")).toBeFalsy()
    // Entry not found (human default allows).
    expect(lookup("\u00FCser", "\u00DCser")).toBeTruthy()
  })
})
