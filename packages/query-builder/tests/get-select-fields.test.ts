import type { FieldNode, GraphQLResolveInfo, SelectionNode } from "graphql"
import { GraphQLError, Kind, buildSchema, graphql } from "graphql"
import { describe, expect, it } from "vitest"

import { getSelectFields } from "../src"

// Create mock GraphQLResolveInfo
const createMockInfo = (selections: SelectionNode[], withNodes = false) => {
  let fieldNodes: FieldNode[] = []

  if (withNodes) {
    // Create a nodes field that contains the selections
    const nodesField: FieldNode = {
      kind: Kind.FIELD,
      name: { kind: Kind.NAME, value: "nodes" },
      selectionSet: {
        kind: Kind.SELECTION_SET,
        selections,
      },
    }

    fieldNodes = [
      {
        kind: Kind.FIELD,
        name: { kind: Kind.NAME, value: "someField" },
        selectionSet: {
          kind: Kind.SELECTION_SET,
          selections: [nodesField],
        },
      },
    ]
  } else {
    // Use selections directly
    fieldNodes = [
      {
        kind: Kind.FIELD,
        name: { kind: Kind.NAME, value: "someField" },
        selectionSet: {
          kind: Kind.SELECTION_SET,
          selections,
        },
      },
    ]
  }

  return {
    fieldNodes,
  } as unknown as GraphQLResolveInfo
}

describe(getSelectFields, () => {
  it("should extract field names from selections", () => {
    const selections: SelectionNode[] = [
      {
        kind: Kind.FIELD,
        name: { kind: Kind.NAME, value: "field1" },
      },
      {
        kind: Kind.FIELD,
        name: { kind: Kind.NAME, value: "field2" },
      },
    ]

    const info = createMockInfo(selections)
    const result = getSelectFields({ graphqlInfo: info })

    expect(result).toStrictEqual(["field1", "field2"])
  })

  it("should extract field names from nodes when withNodes=true", () => {
    const selections: SelectionNode[] = [
      {
        kind: Kind.FIELD,
        name: { kind: Kind.NAME, value: "field1" },
      },
      {
        kind: Kind.FIELD,
        name: { kind: Kind.NAME, value: "field2" },
      },
    ]

    const info = createMockInfo(selections, true)
    const result = getSelectFields({ graphqlInfo: info, withNodes: true })

    expect(result).toStrictEqual(["field1", "field2"])
  })

  it("should throw error when withNodes=true but no nodes field exists", () => {
    // Create info without nodes field
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "someField" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [
              {
                kind: Kind.FIELD,
                name: { kind: Kind.NAME, value: "notNodes" },
              },
            ],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    expect(() =>
      getSelectFields({ graphqlInfo: info, withNodes: true })
    ).toThrow(GraphQLError)
    expect(() =>
      getSelectFields({ graphqlInfo: info, withNodes: true })
    ).toThrow(
      "No fields to return defined. Please specify at least one field inside `nodes`."
    )
  })

  it("should handle empty selections", () => {
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "someField" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    const result = getSelectFields({ graphqlInfo: info })
    expect(result).toStrictEqual([])
  })

  it("should handle multiple fieldNodes", () => {
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "field1" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [
              {
                kind: Kind.FIELD,
                name: { kind: Kind.NAME, value: "subField1" },
              },
            ],
          },
        },
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "field2" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [
              {
                kind: Kind.FIELD,
                name: { kind: Kind.NAME, value: "subField2" },
              },
            ],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    const result = getSelectFields({ graphqlInfo: info })
    expect(result).toStrictEqual(["subField1", "subField2"])
  })
})

describe("getSelectFields - additional cases", () => {
  // Test the error case when withNodes=true but no nodes field exists
  it("should throw error when withNodes=true but no nodes field exists", () => {
    // Create info without nodes field
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "someField" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [
              {
                kind: Kind.FIELD,
                name: { kind: Kind.NAME, value: "notNodes" },
              },
            ],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    expect(() =>
      getSelectFields({ graphqlInfo: info, withNodes: true })
    ).toThrow(GraphQLError)
    expect(() =>
      getSelectFields({ graphqlInfo: info, withNodes: true })
    ).toThrow(
      "No fields to return defined. Please specify at least one field inside `nodes`."
    )
  })

  // Test with empty selections
  it("should handle empty selections", () => {
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "someField" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    const result = getSelectFields({ graphqlInfo: info })
    expect(result).toStrictEqual([])
  })

  // Test with missing selectionSet
  it("should handle missing selectionSet", () => {
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "someField" },
          // No selectionSet property
        },
      ],
    } as unknown as GraphQLResolveInfo

    const result = getSelectFields({ graphqlInfo: info })
    expect(result).toStrictEqual([])
  })

  // Test with empty nodes selections
  it("should handle empty nodes selections when withNodes=true", () => {
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "someField" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [
              {
                kind: Kind.FIELD,
                name: { kind: Kind.NAME, value: "nodes" },
                selectionSet: {
                  kind: Kind.SELECTION_SET,
                  selections: [],
                },
              },
            ],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    const result = getSelectFields({ graphqlInfo: info, withNodes: true })
    expect(result).toStrictEqual([])
  })

  // Test with nodes field but missing selectionSet
  it("should handle nodes field with missing selectionSet when withNodes=true", () => {
    const info = {
      fieldNodes: [
        {
          kind: Kind.FIELD,
          name: { kind: Kind.NAME, value: "someField" },
          selectionSet: {
            kind: Kind.SELECTION_SET,
            selections: [
              {
                kind: Kind.FIELD,
                name: { kind: Kind.NAME, value: "nodes" },
                // No selectionSet property
              },
            ],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    const result = getSelectFields({ graphqlInfo: info, withNodes: true })
    expect(result).toStrictEqual([])
  })
})

describe("getSelectFields without nodes", () => {
  it("throws a 400 BAD_USER_INPUT error the API passes through", () => {
    const info = {
      fieldNodes: [
        {
          kind: "Field",
          name: { kind: "Name", value: "orders" },
          selectionSet: {
            kind: "SelectionSet",
            selections: [
              { kind: "Field", name: { kind: "Name", value: "pageInfo" } },
            ],
          },
        },
      ],
    } as unknown as GraphQLResolveInfo

    let caught: unknown
    try {
      getSelectFields({ graphqlInfo: info, withNodes: true })
    } catch (error) {
      caught = error
    }
    expect((caught as GraphQLError).extensions).toStrictEqual({
      code: "BAD_USER_INPUT",
      http: { status: 400 },
    })
  })
})

describe("getSelectFields with a real GraphQL execution", () => {
  const schema = buildSchema(`
    type Addr { street: String }
    type User { name: String id: Int address: Addr }
    type Conn { nodes: [User] totalCount: Int }
    type Query { users: Conn }
  `)

  const select = async (
    source: string,
    variableValues?: Record<string, unknown>
  ) => {
    let result: string[] | undefined
    let thrown: unknown
    const response = await graphql({
      schema,
      source,
      variableValues,
      rootValue: {
        users: (_args: unknown, _ctx: unknown, info: GraphQLResolveInfo) => {
          try {
            result = getSelectFields({ graphqlInfo: info, withNodes: true })
          } catch (error) {
            thrown = error
          }
          return { nodes: [], totalCount: 0 }
        },
      },
    })
    expect(response.errors).toBeUndefined()
    if (thrown !== undefined) {
      throw thrown
    }
    return result
  }

  it("keeps plain selections unchanged", async () => {
    await expect(
      select("{ users { nodes { name id } } }")
    ).resolves.toStrictEqual(["name", "id"])
  })

  it("skips __typename", async () => {
    await expect(
      select("{ users { __typename nodes { __typename name } } }")
    ).resolves.toStrictEqual(["name"])
  })

  it("expands a named fragment", async () => {
    await expect(
      select("{ users { nodes { ...F } } } fragment F on User { name id }")
    ).resolves.toStrictEqual(["name", "id"])
  })

  it("expands an inline fragment", async () => {
    await expect(
      select("{ users { nodes { ... on User { name } id } } }")
    ).resolves.toStrictEqual(["name", "id"])
  })

  it("finds nodes inside a fragment on the connection", async () => {
    await expect(
      select("{ users { ...C } } fragment C on Conn { nodes { name } }")
    ).resolves.toStrictEqual(["name"])
  })

  it("merges repeated nodes selections", async () => {
    await expect(
      select("{ users { nodes { name } nodes { id } } }")
    ).resolves.toStrictEqual(["name", "id"])
  })

  it("lists a field once when fragments overlap", async () => {
    await expect(
      select("{ users { nodes { name ...F } } } fragment F on User { name id }")
    ).resolves.toStrictEqual(["name", "id"])
  })

  it("honors @include and @skip with literals", async () => {
    await expect(
      select(
        "{ users { nodes { name id @include(if: false) address @skip(if: true) { street } } } }"
      )
    ).resolves.toStrictEqual(["name"])
  })

  it("honors @skip and @include with variables", async () => {
    const source = `query($s: Boolean!, $i: Boolean!) {
      users { nodes { name id @skip(if: $s) address @include(if: $i) { street } } }
    }`
    await expect(select(source, { s: true, i: true })).resolves.toStrictEqual([
      "name",
      "address",
    ])
    await expect(select(source, { s: false, i: false })).resolves.toStrictEqual(
      ["name", "id"]
    )
  })

  it("honors directives on fragment spreads, inline fragments and nodes", async () => {
    await expect(
      select(
        `{ users { nodes { name ...F @skip(if: true) ... on User @include(if: false) { address { street } } } } }
         fragment F on User { id }`
      )
    ).resolves.toStrictEqual(["name"])
    await expect(
      select("{ users { nodes @skip(if: true) { name } nodes { id } } }")
    ).resolves.toStrictEqual(["id"])
  })

  it("still rejects a selection without nodes with the 400 error", async () => {
    await expect(select("{ users { totalCount } }")).rejects.toThrow(
      "No fields to return defined. Please specify at least one field inside `nodes`."
    )
    await expect(
      select("{ users { nodes @skip(if: true) { name } totalCount } }")
    ).rejects.toThrow(GraphQLError)
  })
})
