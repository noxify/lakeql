/**
 * Special thanks goes to https://github.com/igalklebanov
 * for solving our edge case issue with multiple schematas <3
 * https://www.answeroverflow.com/m/1227929774144618598
 * and also with helping to solve the type issues <3
 * https://www.answeroverflow.com/m/1228457827572645908
 */
import type { EndpointFieldNode } from "@lakeql/datasource"
import type { FieldNode, GraphQLResolveInfo, SelectionNode } from "graphql"
import { GraphQLError } from "graphql"
import type {
  BinaryOperator,
  ExpressionBuilder,
  ExpressionWrapper,
  SelectExpression,
  SqlBool,
} from "kysely"
import { sql } from "kysely"

import { initDb } from "./db"
import type { QueryDialect } from "./dialect"

/**
 * Logical operators for combining filter conditions.
 */
export enum WhereOperator {
  AND = "and",
  OR = "or",
}

/**
 * Comparison operators available for filtering a single field.
 * Only one operator should be set per FieldOptions object.
 *
 * String operators compare the field value against the provided string.
 * Boolean operators (`is`/`isNot`) check for equality with `true`/`false`.
 */
export interface FieldOptions {
  eq?: string
  neq?: string
  in?: string
  notIn?: string
  lt?: string
  lte?: string
  gt?: string
  gte?: string
  like?: string
  notLike?: string
  is?: boolean
  isNot?: boolean
}

/**
 * Defines the sort order for a query result.
 *
 * @template TableDefinition - The table type used to constrain the `field` to valid column names. See [query-builder](/docs/packages/query-builder) for details.
 */
export interface SortInput<TableDefinition> {
  /**
   * Column name to sort by. Constrained to valid column names from the table type.
   *
   * @see {@link https://kysely-org.github.io/kysely-apidoc/types/SelectExpression.html | Kysely API Docs - SelectExpression}
   */
  field: SelectExpression<
    KyselyDatabase<TableDefinition>,
    keyof KyselyDatabase<TableDefinition>
  >
  /** Sort direction */
  direction: "asc" | "desc"
}

/**
 * Controls offset-based pagination.
 */
export interface PagingInput {
  /**
   * Maximum number of rows to return.
   * @default 100
   */
  limit?: number
  /** Number of rows to skip before fetching. */
  offset?: number
}

/**
 * A single field condition — a record where the key is the field name
 * and the value is a [FieldOptions](#field-options) object describing the comparison.
 */
export type Field = Record<string, FieldOptions>

/**
 * A recursive filter structure that can contain AND/OR groups,
 * each holding field conditions or further nested groups.
 */
export type Where = Partial<Record<WhereOperator, (Where | Field)[]>>

/**
 * KyselyDatabase is our generic interface which simulates
 * the normal kysely table definition
 */
interface KyselyDatabase<TableDefinition> {
  tablename: TableDefinition
}

/**
 * Parameters for generating an adapter-aware SQL query from GraphQL resolve info.
 *
 * @template TableDefinition - The table type definition used by Kysely for type-safe column references. See [query-builder](/docs/packages/query-builder) for details.
 */
export interface GenerateQueryProps<TableDefinition> {
  /** The query dialect providing adapter-specific SQL generation. */
  dialect: QueryDialect
  /** The catalog name (e.g. "hive"). */
  catalog: string
  /** The schema name (e.g. "sales"). */
  schema: string
  /** The table name to query. */
  table: string
  /**
   * The root API field names to select, derived from GraphQL field selections.
   *
   * These are plain field-name strings (as returned by {@link getSelectFields});
   * they are resolved to columns through {@link GenerateQueryProps.fields}.
   */
  selectFields: readonly string[]
  /** The user-provided filter query (WHERE clause). */
  userQuery: Where
  /** Pagination parameters (limit and offset). */
  paging?: PagingInput
  /** Sort order definitions. */
  sorting: SortInput<TableDefinition>[]
  /**
   * Endpoint field map. Select, filter and sort names are root API names; they
   * are resolved to columns here and quoted as identifiers. Root fields of
   * type `DateTime` are wrapped in the dialect's timestamp conversion.
   */
  fields: readonly EndpointFieldNode[]
}

/**
 * Resolves root API names to their field nodes.
 *
 * @param fields - Root nodes of the endpoint field map.
 * @returns A function returning the node of an API name.
 * @throws {Error} When the API name is not a root field of the map.
 */
function createFieldResolver(
  fields: readonly EndpointFieldNode[]
): (apiName: string) => EndpointFieldNode {
  const byName = new Map<string, EndpointFieldNode>()
  for (const node of fields) {
    byName.set(node.name, node)
  }
  return (apiName) => {
    const node = byName.get(apiName)
    if (node === undefined) {
      throw new Error(`Unknown field "${apiName}": not part of the field map`)
    }
    return node
  }
}

const operatorMap: Record<string, BinaryOperator> = {
  eq: "=",
  gt: ">",
  gte: ">=",
  in: "in",
  is: "=",
  isnot: "!=",
  lt: "<",
  lte: "<=",
  neq: "!=",
  notin: "not in",
}

/**
 * Parameters for building a single field comparison expression.
 *
 * @template TableDefinition - The table type definition. See [query-builder](/docs/packages/query-builder) for details.
 */
export interface GetFieldQueryProps<TableDefinition> {
  /**
   * The Kysely expression builder for constructing SQL expressions.
   *
   * @see {@link https://kysely.dev/docs/recipes/expressions | Kysely Docs - Expressions}
   * @see {@link https://kysely-org.github.io/kysely-apidoc/interfaces/ExpressionBuilder.html | Kysely API Docs - ExpressionBuilder}
   */
  eb: ExpressionBuilder<KyselyDatabase<TableDefinition>, "tablename">
  /** The column name to filter on. */
  fieldName: string
  /** The comparison operator (eq, neq, lt, like, etc.). */
  operator: string
  /** The value to compare against. */
  value: unknown
}

/**
 * Builds a single field comparison expression for use in WHERE clauses.
 *
 * @param props - The field query parameters.
 * @returns A Kysely [ExpressionWrapper](https://kysely-org.github.io/kysely-apidoc/classes/ExpressionWrapper.html) representing the comparison.
 */
export function getFieldQuery<TableDefinition>({
  eb,
  fieldName,
  operator,
  value,
}: GetFieldQueryProps<TableDefinition>): ExpressionWrapper<
  KyselyDatabase<TableDefinition>,
  "tablename",
  SqlBool
> {
  const transformedFieldName = fieldName

  const op = operator.toLowerCase()

  switch (op) {
    case "eq":
    case "neq":
    case "lt":
    case "lte":
    case "gt":
    case "gte":
    case "is":
    case "isnot": {
      return eb(
        sql.id(transformedFieldName),
        operatorMap[op] ?? "=",
        value
      ) as ExpressionWrapper<
        KyselyDatabase<TableDefinition>,
        "tablename",
        SqlBool
      >
    }
    case "in":
    case "notin": {
      return eb(
        sql.id(transformedFieldName),
        operatorMap[op] ?? "=",
        value
      ) as ExpressionWrapper<
        KyselyDatabase<TableDefinition>,
        "tablename",
        SqlBool
      >
    }
    case "like": {
      return eb(sql.id(transformedFieldName), "like", `%${value as string}%`)
    }
    case "notlike": {
      // there is no `notLike` operator in Kysely
      // so we have to use the `like` operator together with `not()`
      // alternative way would be a raw query
      return eb.not(
        eb(sql.id(transformedFieldName), "like", `%${value as string}%`)
      )
    }
    case "startswith": {
      // there is no `startsWith` operator in Kysely
      // so we have to build our own
      return eb(sql.id(transformedFieldName), "like", `${value as string}%`)
    }
    case "notstartswith": {
      // there is no `notStartsWith` operator in Kysely
      // so we have to build our own
      return eb.not(
        eb(sql.id(transformedFieldName), "like", `${value as string}%`)
      )
    }
    case "endswith": {
      // there is no `endsWith` operator in Kysely
      // so we have to build our own
      return eb(sql.id(transformedFieldName), "like", `%${value as string}`)
    }
    case "notendswith": {
      // there is no `notEndsWith` operator in Kysely
      // so we have to build our own
      return eb.not(
        eb(sql.id(transformedFieldName), "like", `%${value as string}`)
      )
    }
    default: {
      return eb(sql.id(transformedFieldName), "=", value)
    }
  }
}

function conditionBuilder<TableDefinition>({
  eb,
  query,
  resolveField,
}: {
  eb: ExpressionBuilder<KyselyDatabase<TableDefinition>, "tablename">
  query: Where
  resolveField: (apiName: string) => EndpointFieldNode
}):
  | ExpressionWrapper<KyselyDatabase<TableDefinition>, "tablename", SqlBool>
  | undefined {
  const filters: ExpressionWrapper<
    KyselyDatabase<TableDefinition>,
    "tablename",
    SqlBool
  >[] = []

  // oxlint-disable-next-line no-unreachable-loop
  for (const [key, definition] of Object.entries(query)) {
    switch (key.toLowerCase()) {
      case "and": {
        for (const ele of definition) {
          const condition = conditionBuilder<TableDefinition>({
            eb,
            query: ele,
            resolveField,
          })

          if (condition !== undefined) {
            filters.push(condition)
          }
        }

        return eb.and(filters)
      }

      case "or": {
        for (const ele of definition) {
          const condition = conditionBuilder<TableDefinition>({
            eb,
            query: ele,
            resolveField,
          })
          if (condition) {
            filters.push(condition)
          }
        }
        return eb.or(filters)
      }
      default: {
        // since we get an array of array here, we have to flatten it
        // to get an simple array - Array values are not affected
        // eslint-disable-next-line no-case-declarations
        const [fieldOperator, fieldValue] = Object.entries(
          definition as Field[]
        ).flat()

        // eslint-disable-next-line no-case-declarations
        const fieldName = resolveField(key).column
        return getFieldQuery({
          eb,

          fieldName,
          operator: fieldOperator as keyof typeof operatorMap,
          value: fieldValue,
        })
      }
    }
  }

  return undefined
}

/**
 * Normalizes filter objects by ensuring each field is in its own object within and/or arrays.
 *
 * Splits multi-field filter objects into separate entries so the query builder
 * can process each field condition independently.
 *
 * @param filter - The filter object to normalize.
 * @returns A normalized filter with individual field entries.
 */
export function normalizeFilter(filter: Where): Where {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!filter) {
    return filter
  }

  const result = { ...filter }

  // Process 'and' conditions
  if (result.and && Array.isArray(result.and)) {
    result.and = result.and.flatMap((item) => {
      // Use type assertion to treat item as a record with string keys
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const typedItem = item as Record<string, any>

      // Extract logical operators and regular fields
      const keys = Object.keys(typedItem)
      const logicalKeys = keys.filter((k) => k === "and" || k === "or")
      const fieldKeys = keys.filter((k) => k !== "and" && k !== "or")

      // If we have both field keys and logical operators, we need to handle them separately
      /* c8 ignore next 6 */
      if (fieldKeys.length > 0 && logicalKeys.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const fieldObjects = fieldKeys.map((key) => ({ [key]: typedItem[key] }))
        const logicalObjects = logicalKeys.map((key) => ({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          [key]: normalizeFilter({ [key]: typedItem[key] })[key as keyof Where],
        }))

        return [...fieldObjects, ...logicalObjects]
      }

      // If we only have field keys, split them into separate objects
      if (fieldKeys.length > 1 && logicalKeys.length === 0) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        return fieldKeys.map((key) => ({ [key]: typedItem[key] }))
      }

      // If we have logical operators, recursively normalize them
      if (logicalKeys.length > 0) {
        const normalizedItem = { ...typedItem }
        for (const key of logicalKeys) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          normalizedItem[key] = normalizeFilter({ [key]: typedItem[key] })[
            key as keyof Where
          ]
        }
        return normalizedItem
      }

      return item
    })
  }

  // Process 'or' conditions (same logic as 'and')
  if (result.or && Array.isArray(result.or)) {
    result.or = result.or.flatMap((item) => {
      // Use type assertion to treat item as a record with string keys
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const typedItem = item as Record<string, any>

      // Extract logical operators and regular fields
      const keys = Object.keys(typedItem)
      const logicalKeys = keys.filter((k) => k === "and" || k === "or")
      const fieldKeys = keys.filter((k) => k !== "and" && k !== "or")

      // If we have both field keys and logical operators, we need to handle them separately
      /* c8 ignore next 6 */
      if (fieldKeys.length > 0 && logicalKeys.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const fieldObjects = fieldKeys.map((key) => ({ [key]: typedItem[key] }))
        const logicalObjects = logicalKeys.map((key) => ({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          [key]: normalizeFilter({ [key]: typedItem[key] })[key as keyof Where],
        }))

        return [...fieldObjects, ...logicalObjects]
      }

      // If we only have field keys, split them into separate objects
      if (fieldKeys.length > 1 && logicalKeys.length === 0) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        return fieldKeys.map((key) => ({ [key]: typedItem[key] }))
      }

      // If we have logical operators, recursively normalize them
      if (logicalKeys.length > 0) {
        const normalizedItem = { ...typedItem }
        for (const key of logicalKeys) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          normalizedItem[key] = normalizeFilter({ [key]: typedItem[key] })[
            key as keyof Where
          ]
        }
        return normalizedItem
      }

      return item
    })
  }

  return result
}

/**
 * Wraps bare field-level filters into an AND-rooted structure.
 *
 * If the query already has a single `and` or `or` key at the root, it is returned as-is.
 * Otherwise, all entries are combined under an `and` key.
 *
 * @param userQuery - The user-provided filter query.
 * @returns A normalized query with a logical operator at the root.
 */
export function normalizeUserQuery(userQuery: Where): Where {
  const keys = Object.keys(userQuery)

  // If the query is already in the correct format, return it as is
  if (keys.length === 1 && (keys[0] === "and" || keys[0] === "or")) {
    return userQuery
  }

  // Otherwise, transform it to use 'and' at the root level
  return {
    and: Object.entries(userQuery).map(([key, value]) => ({ [key]: value })),
  }
}

/**
 * Alias of the sentinel column selected by the `records` CTE. The response
 * normalizer reads it back to tell real data rows (`true`) from the synthetic
 * count-only row (`null`) produced by the FULL JOIN when `records` is empty.
 */
const RECORD_PRESENT_KEY = "__lakeql_record_present"

/**
 * Alias of the count column selected by the `total_count` CTE. The FULL JOIN
 * propagates it to every row; the response normalizer reads it for `pageInfo`.
 * The `__lakeql_` prefix keeps it clear of real column names.
 */
const TOTAL_RECORDS_KEY = "__lakeql_total_records"

/**
 * Generates a compiled SQL query with pagination metadata using the injected dialect.
 *
 * The query uses two CTEs internally:
 * - `total_count` — provides `__lakeql_total_records` (total matching rows before paging)
 * - `records` — the actual rows based on `selectFields`, filtering, sorting, and paging
 *
 * The compiled query is executed by the DataSource adapter which returns the row data.
 *
 * @returns A [CompiledQuery](https://kysely-org.github.io/kysely-apidoc/interfaces/CompiledQuery.html) ready for execution via the DataSource adapter.
 */
export function generateQuery<TableDefinition>({
  dialect,
  catalog,
  schema,
  table,
  selectFields,
  userQuery,
  sorting,
  paging,
  fields,
}: GenerateQueryProps<TableDefinition>) {
  const resolveField = createFieldResolver(fields)
  // init a kysely instance with the adapter's dialect
  const db = initDb<KyselyDatabase<TableDefinition>>(dialect)

  // Get the qualified table name from the dialect
  const tableName = dialect.qualifiedTable({
    dataSource: "",
    adapter: dialect.adapterName,
    catalog,
    schema,
    tableName: table,
  })

  // Sort columns resolved once; the `records` CTE and the outer select both
  // order by them, because the order inside a CTE does not survive the join.
  const sortColumns = sorting.map((sort) => ({
    column: resolveField(sort.field as unknown as string).column,
    direction: sort.direction.toLowerCase() as "asc" | "desc",
  }))
  // A sort field that is not selected is still selected in `records`, so the
  // outer select can order by it.
  const recordFields = [
    ...new Set([
      ...selectFields,
      ...sorting.map((sort) => sort.field as unknown as string),
    ]),
  ]

  const withStatement = db
    // here we calculate the total count based on the user query ( if there is any )
    // the count will be used later in the graphql `pageInfo`
    .with("total_count", (withDb) =>
      withDb
        .selectFrom(sql.raw(tableName) as unknown as "tablename")
        .select(({ fn }) => fn.countAll<number>().as(TOTAL_RECORDS_KEY))
        .$if(Object.keys(userQuery).length > 0, (qb) =>
          qb.where((eb) => {
            const normalizedQuery = normalizeFilter(
              normalizeUserQuery(userQuery)
            )

            const conditions = conditionBuilder<TableDefinition>({
              eb,
              query: normalizedQuery,
              resolveField,
            })

            return conditions ?? eb.and([])
          })
        )
    )
    .with("records", (withDb) => {
      let query = withDb
        .selectFrom(sql.raw(tableName) as unknown as "tablename")
        .select(
          recordFields.map((apiName) => {
            const { column, type } = resolveField(apiName)
            return type === "DateTime"
              ? dialect.toUnixTimestamp(column).as(column)
              : sql.id(column).as(column)
          })
        )
        // Sentinel column read back by the response normalizer: after the FULL
        // JOIN with total_count it is truthy on real data rows and `null` on the
        // synthetic count-only row produced when `records` is empty. The literal
        // is dialect-specific (Trino `TRUE`, T-SQL `1`).
        .select(dialect.trueLiteral().as(RECORD_PRESENT_KEY))
        .$if(Object.keys(userQuery).length > 0, (qb) =>
          qb.where((eb) => {
            const normalizedQuery = normalizeFilter(
              normalizeUserQuery(userQuery)
            )

            const conditions = conditionBuilder<TableDefinition>({
              eb,
              query: normalizedQuery,
              resolveField,
            })

            return conditions ?? eb.and([])
          })
        )

      // add sorting
      // Note: We need at least one sort field
      // otherwise there is a risk that the user
      // will get the same result while using the paging
      for (const { column, direction } of sortColumns) {
        query = query.orderBy(sql.id(column), direction)
      }
      // add paging using dialect-specific pagination
      const limit = paging?.limit ?? 100
      const offset = paging?.offset

      query =
        !offset || offset <= 0
          ? query.modifyEnd(dialect.pagination(limit))
          : query.offset(offset).modifyEnd(dialect.pagination(limit, offset))

      return query
    })
    .selectFrom("total_count")
    .selectAll()
    .fullJoin("records", (join) => join.on(sql<SqlBool>`1=1`))

  // The engine may return the joined rows in any order, so the outer select
  // repeats the sort. `records` selects each column under its own name.
  let outerQuery = withStatement
  for (const { column, direction } of sortColumns) {
    outerQuery = outerQuery.orderBy(sql.id("records", column), direction)
  }

  return outerQuery.compile()
}

export interface GetSelectFieldProps {
  /**
   * The GraphQL resolve info from the resolver.
   *
   * @see {@link https://the-guild.dev/graphql/tools/docs/api/utils/src/interfaces/graphqlresolveinfo | GraphQL Tools - GraphQLResolveInfo}
   */
  graphqlInfo: GraphQLResolveInfo

  /**
   * When true, looks inside the `nodes` selection (for Connection types).
   * @default false
   */
  withNodes?: boolean
}

/**
 * Extracts selected field names from a GraphQL resolve info object.
 *
 * @returns An array of field names to use as SELECT columns.
 */
export function getSelectFields({
  graphqlInfo,
  withNodes = false,
}: GetSelectFieldProps): string[] {
  return graphqlInfo.fieldNodes.flatMap((fieldNode) => {
    const baseSelections = fieldNode.selectionSet?.selections as SelectionNode[]

    let selections: SelectionNode[] = []

    if (withNodes) {
      const nodesSelection = baseSelections.find(
        (ele) => (ele as FieldNode).name.value === "nodes"
      ) as FieldNode

      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!nodesSelection) {
        throw new GraphQLError(
          "No fields to return defined. Please specify at least one field inside `nodes`.",
          // The caller can fix the selection, so it is a 400, not a 500.
          { extensions: { code: "BAD_USER_INPUT", http: { status: 400 } } }
        )
      }
      selections = (nodesSelection.selectionSet?.selections ??
        []) as SelectionNode[]
    } else {
      selections = (fieldNode.selectionSet?.selections ?? []) as SelectionNode[]
    }

    return selections.flatMap(
      (selection) => (selection as FieldNode).name.value
    )
  })
}

// Re-export dialect interface for adapter implementations
export type { QueryDialect } from "./dialect"
