import type { FieldDefinition } from "@lakeql/schema-generator/endpoint-schema"
import { generateModel } from "@lakeql/schema-generator/graphql-schema"
import { generateJsonSchemaFromFields } from "@lakeql/schema-generator/json-schema"
import { describe, expect, it } from "vitest"

import { generateCode } from "../src"
import { generateQuerySchema } from "../src/query-schema"

async function buildQueryCode(
  fields: FieldDefinition[],
  name: string,
  queryName: string
) {
  const models = generateModel({
    fields,
    isRoot: true,
    models: {},
    name,
    schema: generateJsonSchemaFromFields(fields),
  })

  const mainModel = Object.values(models).find((ele) => ele.root === true)

  const filterFields = mainModel?.fields
    ? Object.values(mainModel.fields)
        .filter((ele) => ele.filter === true)
        .map((ele) => ({
          name: ele.name,
          type: ele.graphqlType,
        }))
    : []

  const filterTypes = [...new Set(filterFields.map((ele) => ele.type))]

  const generatedFactoryCode = generateQuerySchema({
    filterFields,
    filterTypes,
    models,
    queryName,
  })

  return await generateCode({
    fileName: "vitest_query-schema.ts",
    nodes: generatedFactoryCode,
  })
}

function buildSimpleQueryCode() {
  return buildQueryCode(
    [
      { name: "stringField", type: "String" },
      { name: "integerField", type: "Integer" },
      { name: "booleanField", type: "Boolean" },
      { name: "arrayField", type: "Array", items: { type: "String" } },
      { name: "dateField", type: "Date" },
      { name: "timestampField", type: "DateTime" },
      { name: "bigintField", type: "Integer" },
    ],
    "Simple",
    "test"
  )
}

function buildUserQueryCode() {
  return buildQueryCode(
    [
      { name: "first_name", column: "firstName", type: "String" },
      { name: "created_at", column: "createdAt", type: "DateTime" },
      { name: "updated_at", column: "updatedAt", type: "DateTime" },
    ],
    "User",
    "users"
  )
}

describe("query-schema file generator", () => {
  describe("simple query", () => {
    it("generates correct fileName", async () => {
      const generatedCodeFromFactory = await buildSimpleQueryCode()
      expect(generatedCodeFromFactory.fileName).toBe("vitest_query-schema.ts")
    })

    it("requires login AND read permission via $all", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toMatch(/authScopes: \{\s*\$all: \{\s*authorized: true,/u)
      expect(code).toContain("readPermission: {")
    })

    it("generates correct type imports", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain(
        'import type { ConnectionInterface } from "@lakeql/api/types"'
      )
    })

    it("generates correct builder imports", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain('from "@lakeql/api/builder"')
      expect(code).toContain("builder")
      expect(code).toContain("PageInfo")
      expect(code).toContain("Paging")
      expect(code).toContain("SortDirection")
    })

    it("generates correct query-builder imports", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain('from "@lakeql/query-builder"')
      expect(code).toContain("getSelectFields")
    })

    it("generates local interface imports", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain('from "./interface"')
      expect(code).toContain("SimpleInterface")
    })

    it("generates config and endpoint imports", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain('from "./config"')
      expect(code).toContain("sourceConfig")
      expect(code).toContain('import definition from "./endpoint"')
      expect(code).toContain(
        'import { endpointFieldMap, endpointJsonSchema } from "@lakeql/endpoint"'
      )
      expect(code).not.toContain("json-schema.json")
    })

    it("derives the JSON Schema and field map once at module level", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain(
        "const jsonSchema = endpointJsonSchema(definition)"
      )
      expect(code).toContain("const fields = endpointFieldMap(definition)")
    })

    it("resolver resolves the read strategy via context, not a global runtime", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain("context.getReadStrategy(sourceConfig.dataSource)")
      // read() is called with the concrete node interface as its type argument
      // so the resolver returns a typed Connection, not DataSourceReadResult<unknown>.
      expect(code).toContain("readStrategy.read<SimpleInterface>(")
      expect(code).not.toContain("getRuntime")
    })

    it("resolver routes datasource errors through handleErrorResponse", async () => {
      const { text: code } = await buildSimpleQueryCode()
      // So adapter failures (e.g. PERMISSION_DENIED) become explicit GraphQL
      // errors instead of being masked to a generic "Unexpected error.".
      expect(code).toContain(
        'import { handleErrorResponse } from "@lakeql/api/helpers"'
      )
      expect(code).toContain("try {")
      expect(code).toContain("catch (error)")
      expect(code).toContain("return handleErrorResponse(error)")
      // `return await` (not bare `return`) is required so the try/catch
      // actually catches the read's async rejection.
      expect(code).toContain("return await readStrategy.read<SimpleInterface>(")
    })

    it("resolver passes perPage through without a default fallback", async () => {
      const { text: code } = await buildSimpleQueryCode()
      // An omitted perPage must reach the read strategy as undefined so the
      // data source's configured default page size applies; the generator no
      // longer bakes in a `?? 100` fallback at the GraphQL layer.
      expect(code).toContain("args.paging?.perPage")
      expect(code).not.toContain("?? 100")
    })

    it("generates FilterInput with correct fields", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain("SimpleFilterInput")
      expect(code).toContain("StringFieldComparison")
      expect(code).toContain("IntFieldComparison")
      expect(code).toContain("BooleanFieldComparison")
      expect(code).toContain("DateFieldComparison")
    })

    it("generates FilterInput with datetime and logical operators", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain("DateTimeFieldComparison")
      expect(code).toContain("and")
      expect(code).toContain("or")
    })

    it("generates SortFields enum with field names", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain("SimpleSortFields")
      expect(code).toContain('"stringField"')
      expect(code).toContain('"integerField"')
      expect(code).toContain('"booleanField"')
      expect(code).toContain('"dateField"')
    })

    it("generates SortFields enum with remaining fields", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain('"timestampField"')
      expect(code).toContain('"bigintField"')
      expect(code).toContain("SimpleSortOrder")
      expect(code).toContain("SortingInput")
    })

    it("exports the object ref of each model for schema extensions", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain(
        'export const Simple = builder.objectRef<SimpleInterface>("Simple")'
      )
    })

    it("generates object refs and Connection", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain('builder.objectRef<SimpleInterface>("Simple")')
      expect(code).toContain(
        'builder.objectRef<ConnectionInterface<SimpleInterface>>("SimpleConnection")'
      )
    })

    it("passes the field map to the read strategy, not transformFields or dateFields", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toMatch(/\n\s+fields,\n/u)
      expect(code).toContain("schema: jsonSchema")
      expect(code).not.toContain("transformFields")
      expect(code).not.toContain("dateFields")
    })

    it("generates queryFields with queryName", async () => {
      const { text: code } = await buildSimpleQueryCode()
      expect(code).toContain("builder.queryFields")
      expect(code).toContain("test:")
    })
  })

  describe("query with names that differ from their columns", () => {
    it("generates correct fileName", async () => {
      const generatedCodeFromFactory = await buildUserQueryCode()
      expect(generatedCodeFromFactory.fileName).toBe("vitest_query-schema.ts")
    })

    it("exposes the API names, not the columns", async () => {
      const { text: code } = await buildUserQueryCode()
      expect(code).toContain('"first_name"')
      expect(code).toContain('"created_at"')
      expect(code).not.toContain("firstName")
      expect(code).not.toContain("createdAt")
    })

    it("generates queryFields with correct queryName", async () => {
      const { text: code } = await buildUserQueryCode()
      expect(code).toContain("builder.queryFields")
      expect(code).toContain("users:")
    })

    it("generates model-specific names", async () => {
      const { text: code } = await buildUserQueryCode()
      expect(code).toContain("UserFilterInput")
      expect(code).toContain("UserSortFields")
      expect(code).toContain("UserSortOrder")
    })

    it("generates model object refs", async () => {
      const { text: code } = await buildUserQueryCode()
      expect(code).toContain('builder.objectRef<UserInterface>("User")')
      expect(code).toContain(
        'builder.objectRef<ConnectionInterface<UserInterface>>("UserConnection")'
      )
    })
  })
  describe("filter input validation", () => {
    const models = generateModel({
      fields: [{ name: "name", type: "String" }],
      isRoot: true,
      models: {},
      name: "User",
      schema: generateJsonSchemaFromFields([{ name: "name", type: "String" }]),
    })
    const generate = (
      filterFields: { name: string; type: string }[],
      filterTypes: string[]
    ) =>
      generateQuerySchema({
        filterFields,
        filterTypes,
        models,
        queryName: "users",
      })

    it("imports each filter comparison once", async () => {
      const { text } = await generateCode({
        fileName: "vitest_query-schema.ts",
        nodes: generate(
          [{ name: "name", type: "String" }],
          ["String", "String"]
        ),
      })
      expect(text.match(/StringFieldComparison,/gu)?.length ?? 0).toBe(1)
    })

    it("throws on a repeated filter field name", () => {
      expect(() =>
        generate(
          [
            { name: "name", type: "String" },
            { name: "name", type: "String" },
          ],
          ["String"]
        )
      ).toThrow(/name/u)
    })

    it.each(["and", "or"])("throws on a filter field named %s", (name) => {
      expect(() => generate([{ name, type: "String" }], ["String"])).toThrow(
        new RegExp(name, "u")
      )
    })
  })
})
