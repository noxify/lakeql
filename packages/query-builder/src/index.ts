/**
 * Special thanks goes to https://github.com/igalklebanov
 * for solving our edge case issue with multiple schematas <3
 * https://www.answeroverflow.com/m/1227929774144618598
 * and also with helping to solve the type issues <3
 * https://www.answeroverflow.com/m/1228457827572645908
 */
import type { EndpointFieldNode } from "@lakeql/datasource"
import {
  DataSourceValidationError,
  rejectControlCharsInValue,
} from "@lakeql/datasource"
import type {
  FieldNode,
  FragmentDefinitionNode,
  GraphQLResolveInfo,
  SelectionNode,
} from "graphql"
import {
  GraphQLError,
  GraphQLIncludeDirective,
  GraphQLSkipDirective,
  Kind,
  getDirectiveValues,
} from "graphql"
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
 * Every operator that is set must hold.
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
  /**
   * The dialect of the target backend. Its `likePatternCharacters` decide what
   * `like` escapes in the value. Without it, `%` and `_` are escaped.
   */
  dialect?: Pick<QueryDialect, "likePatternCharacters" | "likeEscapeClause">
}

/** What `LIKE` reads as pattern syntax when the dialect does not say. */
const DEFAULT_LIKE_PATTERN_CHARACTERS = ["%", "_"] as const

/**
 * Escapes the characters that `LIKE` reads as pattern syntax on the target
 * backend and the escape character itself, so that a value matches as
 * written. Nothing else is escaped: Trino rejects an escape character before
 * anything but `%`, `_` or itself.
 */
function escapeLike(
  value: string,
  patternCharacters: readonly string[]
): string {
  const special = new Set(["\\", ...patternCharacters])
  return Array.from(value, (char) =>
    special.has(char) ? `\\${char}` : char
  ).join("")
}

/**
 * Builds `column LIKE <prefix><value><suffix> ESCAPE '\'`. Only the prefix
 * and the suffix are wildcards; `%` and `_` inside the value are literal.
 */
function likeCondition<TableDefinition>(
  eb: ExpressionBuilder<KyselyDatabase<TableDefinition>, "tablename">,
  fieldName: string,
  prefix: string,
  value: unknown,
  suffix: string,
  patternCharacters: readonly string[],
  escapeClause: string | undefined
): ExpressionWrapper<KyselyDatabase<TableDefinition>, "tablename", SqlBool> {
  const pattern = `${prefix}${escapeLike(String(value), patternCharacters)}${suffix}`
  let operand = sql`${pattern} escape '\\'`
  if (escapeClause === "") {
    operand = sql`${pattern}`
  } else if (escapeClause !== undefined) {
    operand = sql`${pattern} ${sql.raw(escapeClause)}`
  }
  return eb(sql.id(fieldName), "like", operand) as ExpressionWrapper<
    KyselyDatabase<TableDefinition>,
    "tablename",
    SqlBool
  >
}

/**
 * The `LIKE` operators of {@link getFieldQuery}: the wildcards that go around
 * the value, and whether the condition is negated. There is no `notLike`,
 * `startsWith` or `endsWith` operator in Kysely, so they are built here.
 */
const likeOperators: Record<
  string,
  { prefix: string; suffix: string; negated: boolean }
> = {
  endswith: { negated: false, prefix: "%", suffix: "" },
  like: { negated: false, prefix: "%", suffix: "%" },
  notendswith: { negated: true, prefix: "%", suffix: "" },
  notlike: { negated: true, prefix: "%", suffix: "%" },
  notstartswith: { negated: true, prefix: "", suffix: "%" },
  startswith: { negated: false, prefix: "", suffix: "%" },
}

/**
 * Builds the condition of an operator that Kysely has no direct form for: a
 * `LIKE` operator, or a list operator with an empty list. Returns `undefined`
 * for every other operator.
 */
function derivedFieldQuery<TableDefinition>({
  dialect,
  eb,
  fieldName,
  operator,
  value,
}: GetFieldQueryProps<TableDefinition>):
  | ExpressionWrapper<KyselyDatabase<TableDefinition>, "tablename", SqlBool>
  | undefined {
  // `in ()` is not valid SQL. An empty list holds for no row with `in` and for
  // every row with `notIn`: `1 = 0` and `1 = 1`, which Trino and T-SQL both
  // read, unlike a boolean literal.
  if (
    (operator === "in" || operator === "notin") &&
    Array.isArray(value) &&
    value.length === 0
  ) {
    return operator === "in" ? eb.or([]) : eb.and([])
  }
  const likeOperator = likeOperators[operator]
  if (likeOperator === undefined) {
    return undefined
  }
  const condition = likeCondition(
    eb,
    fieldName,
    likeOperator.prefix,
    value,
    likeOperator.suffix,
    dialect?.likePatternCharacters ?? DEFAULT_LIKE_PATTERN_CHARACTERS,
    dialect?.likeEscapeClause
  )
  return likeOperator.negated ? eb.not(condition) : condition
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
  dialect,
}: GetFieldQueryProps<TableDefinition>): ExpressionWrapper<
  KyselyDatabase<TableDefinition>,
  "tablename",
  SqlBool
> {
  const transformedFieldName = fieldName

  const op = operator.toLowerCase()

  // `= NULL` is never true in SQL, so a null with `eq` or `neq` means
  // `IS NULL` or `IS NOT NULL`.
  if ((op === "eq" || op === "neq") && value === null) {
    return eb(
      sql.id(transformedFieldName),
      op === "eq" ? "is" : "is not",
      null
    ) as ExpressionWrapper<
      KyselyDatabase<TableDefinition>,
      "tablename",
      SqlBool
    >
  }

  const derivedQuery = derivedFieldQuery({
    dialect,
    eb,
    fieldName: transformedFieldName,
    operator: op,
    value,
  })
  if (derivedQuery !== undefined) {
    return derivedQuery
  }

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
    default: {
      throw new Error(`Unknown filter operator "${operator}"`)
    }
  }
}

/**
 * Rejects a filter value, or a list value, that holds a string with a control
 * character.
 *
 * @param value - The filter value of one operator.
 * @param field - The API field name the value is filtered on.
 * @throws {DataSourceValidationError} With `field` set.
 */
function rejectControlCharsInFilterValue(value: unknown, field: string): void {
  for (const item of Array.isArray(value) ? (value as unknown[]) : [value]) {
    if (typeof item === "string") {
      rejectControlCharsInValue(item, `Filter value for "${field}"`, field)
    }
  }
}

function conditionBuilder<TableDefinition>({
  eb,
  key,
  definition,
  resolveField,
  dialect,
}: {
  eb: ExpressionBuilder<KyselyDatabase<TableDefinition>, "tablename">
  /**
   * The dialect whose pattern characters `like` escapes and that decides
   * whether control characters in a string value are rejected.
   */
  dialect: Pick<
    QueryDialect,
    "likePatternCharacters" | "likeEscapeClause" | "bindsStringValues"
  >
  /** The key of one entry: a group key or an API field name. */
  key: string
  /** The entries of the group, or the options of the field. */
  definition: unknown
  resolveField: (apiName: string) => EndpointFieldNode
}):
  | ExpressionWrapper<KyselyDatabase<TableDefinition>, "tablename", SqlBool>
  | undefined {
  type Condition = ExpressionWrapper<
    KyselyDatabase<TableDefinition>,
    "tablename",
    SqlBool
  >
  const groupKey = groupKeyOf(key)

  if (groupKey === undefined) {
    const fieldName = resolveField(key).column

    // Every operator of the field holds. An operator without a value is not a
    // condition, so a field without operators is no condition.
    const comparisons = Object.entries(definition as Record<string, unknown>)
      .filter(
        ([operator, value]) =>
          value !== undefined &&
          (value !== null || ["eq", "neq"].includes(operator.toLowerCase()))
      )
      .map(([operator, value]) => {
        if (dialect.bindsStringValues !== true) {
          rejectControlCharsInFilterValue(value, key)
        }
        return getFieldQuery({ dialect, eb, fieldName, operator, value })
      })

    if (comparisons.length === 0) {
      return undefined
    }
    return comparisons.length === 1
      ? (comparisons[0] as Condition)
      : eb.and(comparisons)
  }

  // A group combines everything directly below it, whether the keys sit in
  // one entry or in separate ones: `or: [{ a, b }]` is `or: [{ a }, { b }]`.
  // It always is a condition: an empty `and` holds, an empty `or` does not.
  // Keys that carry no condition are left out of it.
  const members: Condition[] = []
  for (const entry of definition as Record<string, unknown>[]) {
    for (const [memberKey, memberDefinition] of Object.entries(entry)) {
      const condition = conditionBuilder<TableDefinition>({
        definition: memberDefinition,
        dialect,
        eb,
        key: memberKey,
        resolveField,
      })
      if (condition !== undefined) {
        members.push(condition)
      }
    }
  }
  return groupKey === "and" ? eb.and(members) : eb.or(members)
}

/**
 * The lower-case form of a group key (`and` or `or`) in any case, or
 * `undefined` for a field name.
 */
function groupKeyOf(key: string): "and" | "or" | undefined {
  const lowered = key.toLowerCase()
  return lowered === "and" || lowered === "or" ? lowered : undefined
}

/**
 * Normalizes the entries of one `and` or `or` group: an entry that holds
 * several fields is split into one entry per field, and the group keys of
 * every entry are lower-cased.
 */
function normalizeGroup(entries: unknown): unknown {
  return (entries as unknown[]).flatMap((item): unknown => {
    const entry = item as Record<string, unknown>
    const keys = Object.keys(entry)
    const groupKeys = keys.filter((key) => groupKeyOf(key) !== undefined)
    const fieldKeys = keys.filter((key) => groupKeyOf(key) === undefined)
    const groups = (key: string) => ({
      [groupKeyOf(key) as string]: normalizeGroup(entry[key]),
    })

    // Fields and groups side by side: fields first, each in its own entry.
    if (fieldKeys.length > 0 && groupKeys.length > 0) {
      return [
        ...fieldKeys.map((key) => ({ [key]: entry[key] })),
        ...groupKeys.map((key) => groups(key)),
      ]
    }

    // Several fields: one entry per field.
    if (fieldKeys.length > 1) {
      return fieldKeys.map((key) => ({ [key]: entry[key] }))
    }

    // Groups only: normalize each group in place.
    if (groupKeys.length > 0) {
      return Object.assign(
        {},
        ...groupKeys.map((key) => groups(key))
      ) as unknown
    }

    return item
  })
}

/**
 * Normalizes filter objects by ensuring each field is in its own object within and/or arrays.
 *
 * Splits multi-field filter objects into separate entries so the query builder
 * can process each field condition independently. Group keys are matched in
 * any case and come out in lower case.
 *
 * @param filter - The filter object to normalize.
 * @returns A normalized filter with individual field entries.
 */
export function normalizeFilter(filter: Where): Where {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(filter)) {
    const groupKey = groupKeyOf(key)
    result[groupKey ?? key] =
      groupKey === undefined ? value : normalizeGroup(value)
  }
  return result as Where
}

/**
 * Wraps bare field-level filters into an AND-rooted structure.
 *
 * If the query already has a single `and` or `or` key at the root, in any
 * case, it is returned with that key in lower case. Otherwise, all entries
 * are combined under an `and` key.
 *
 * @param userQuery - The user-provided filter query.
 * @returns A normalized query with a logical operator at the root.
 */
export function normalizeUserQuery(userQuery: Where): Where {
  const keys = Object.keys(userQuery)
  const [only] = keys
  const groupKey = only === undefined ? undefined : groupKeyOf(only)

  // If the query is already in the correct format, return it as is
  if (keys.length === 1 && only !== undefined && groupKey !== undefined) {
    return { [groupKey]: userQuery[only as keyof Where] }
  }

  // Otherwise, transform it to use 'and' at the root level
  return {
    and: Object.entries(userQuery).map(([key, value]) => ({ [key]: value })),
  }
}

/**
 * Normalizes a filter once and returns the function that builds its `WHERE`
 * condition for an expression builder, or `undefined` for an empty filter.
 * The root of a normalized filter is a group, and a group always is a
 * condition.
 */
function createWhereBuilder<TableDefinition>(
  userQuery: Where,
  resolveField: (apiName: string) => EndpointFieldNode,
  dialect: Pick<
    QueryDialect,
    "likePatternCharacters" | "likeEscapeClause" | "bindsStringValues"
  >
):
  | ((
      eb: ExpressionBuilder<KyselyDatabase<TableDefinition>, "tablename">
    ) => ExpressionWrapper<
      KyselyDatabase<TableDefinition>,
      "tablename",
      SqlBool
    >)
  | undefined {
  if (Object.keys(userQuery).length === 0) {
    return undefined
  }
  // The root of a normalized filter is one group key, and a group always is a
  // condition.
  const [[key, definition]] = Object.entries(
    normalizeFilter(normalizeUserQuery(userQuery))
  ) as [[string, unknown]]
  return (eb) =>
    conditionBuilder<TableDefinition>({
      definition,
      dialect,
      eb,
      key,
      resolveField,
    }) as ExpressionWrapper<
      KyselyDatabase<TableDefinition>,
      "tablename",
      SqlBool
    >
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
 * Prefix of the alias under which a `Decimal` column is selected as text, for a
 * dialect with `decimalToText`. The response normalizer renames the alias back
 * to the column name. The prefix keeps it clear of real column names.
 */
export const DECIMAL_TEXT_ALIAS_PREFIX = "__lakeql_d_"

/** The longest column alias the supported engines accept. */
const MAX_ALIAS_LENGTH = 128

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

  const sortFieldNames = new Set(
    sorting.map((sort) => sort.field as unknown as string)
  )

  // The filter is normalized once; both CTEs build their WHERE from it.
  const buildWhere = createWhereBuilder<TableDefinition>(
    userQuery,
    resolveField,
    dialect
  )

  const withStatement = db
    // here we calculate the total count based on the user query ( if there is any )
    // the count will be used later in the graphql `pageInfo`
    .with("total_count", (withDb) =>
      withDb
        .selectFrom(sql.raw(tableName) as unknown as "tablename")
        .select(({ fn }) => fn.countAll<number>().as(TOTAL_RECORDS_KEY))
        .$if(buildWhere !== undefined, (qb) =>
          qb.where((eb) => (buildWhere as NonNullable<typeof buildWhere>)(eb))
        )
    )
    .with("records", (withDb) => {
      let query = withDb
        .selectFrom(sql.raw(tableName) as unknown as "tablename")
        .select(
          recordFields.flatMap((apiName) => {
            const { column, type, precision, scale } = resolveField(apiName)
            if (type === "DateTime") {
              return [dialect.toUnixTimestamp(column).as(column)]
            }
            if (type === "Decimal" && dialect.decimalToText !== undefined) {
              const alias = `${DECIMAL_TEXT_ALIAS_PREFIX}${column}`
              if (alias.length > MAX_ALIAS_LENGTH) {
                throw new DataSourceValidationError(
                  `Decimal column name is too long for the text alias (at most ${MAX_ALIAS_LENGTH - DECIMAL_TEXT_ALIAS_PREFIX.length} characters)`,
                  { field: apiName }
                )
              }
              // Every Decimal field arrives as text, also a sort field that is
              // not selected: the transformer visits all schema properties and
              // rejects a number. A sort field keeps its raw column too, so
              // ORDER BY stays numeric whatever the engine does with aliases.
              const text = dialect
                .decimalToText(column, precision, scale)
                .as(alias)
              return sortFieldNames.has(apiName)
                ? [text, sql.id(column).as(column)]
                : [text]
            }
            return [sql.id(column).as(column)]
          })
        )
        // Sentinel column read back by the response normalizer: after the FULL
        // JOIN with total_count it is truthy on real data rows and `null` on the
        // synthetic count-only row produced when `records` is empty. The literal
        // is dialect-specific (Trino `TRUE`, T-SQL `1`).
        .select(dialect.trueLiteral().as(RECORD_PRESENT_KEY))
        .$if(buildWhere !== undefined, (qb) =>
          qb.where((eb) => (buildWhere as NonNullable<typeof buildWhere>)(eb))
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
 * Tells whether `@skip` or `@include` removes a selection.
 *
 * @param selection - The selection to check.
 * @param variableValues - The coerced operation variables.
 * @returns True when the selection is left out of the result.
 */
function isExcluded(
  selection: SelectionNode,
  variableValues: GraphQLResolveInfo["variableValues"] | undefined
): boolean {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!selection.directives?.length) {
    return false
  }
  if (
    getDirectiveValues(GraphQLSkipDirective, selection, variableValues)?.if ===
    true
  ) {
    return true
  }
  return (
    getDirectiveValues(GraphQLIncludeDirective, selection, variableValues)
      ?.if === false
  )
}

/** A field found by {@link collectFields}. */
interface CollectedField {
  field: FieldNode
  /** True when the field comes from a fragment or a repeated `nodes`. */
  merged: boolean
}

/**
 * Flattens selections into their fields. Fragment spreads and inline fragments
 * are replaced by the fields they select, and excluded selections are dropped.
 *
 * @param selections - The selections to flatten.
 * @param info - The resolve info that owns the fragments and variables.
 * @param spreading - Names of the fragments being expanded, to stop cycles.
 * @param merged - Whether the selections come from a fragment.
 * @returns The fields in document order.
 */
function collectFields(
  selections: readonly SelectionNode[],
  info: GraphQLResolveInfo,
  spreading: ReadonlySet<string> = new Set(),
  merged = false
): CollectedField[] {
  return selections.flatMap((selection) => {
    if (
      isExcluded(
        selection,
        info.variableValues as GraphQLResolveInfo["variableValues"] | undefined
      )
    ) {
      return []
    }
    if (selection.kind === Kind.FIELD) {
      return [{ field: selection, merged }]
    }
    if (selection.kind === Kind.INLINE_FRAGMENT) {
      return collectFields(
        selection.selectionSet.selections,
        info,
        spreading,
        true
      )
    }
    const name = selection.name.value
    const fragment = info.fragments[name] as FragmentDefinitionNode | undefined
    if (fragment === undefined || spreading.has(name)) {
      return []
    }
    return collectFields(
      fragment.selectionSet.selections,
      info,
      new Set([...spreading, name]),
      true
    )
  })
}

/**
 * Extracts selected field names from a GraphQL resolve info object.
 *
 * Fragment spreads and inline fragments are followed through
 * `info.fragments`, `@skip` and `@include` are honored with the operation
 * variables, `__typename` is left out, and repeated `nodes` selections are
 * merged. A field selected more than once through these constructs is listed
 * once.
 *
 * @returns An array of field names to use as SELECT columns.
 * @throws {GraphQLError} When `withNodes` is set and no `nodes` selection is left.
 */
export function getSelectFields({
  graphqlInfo,
  withNodes = false,
}: GetSelectFieldProps): string[] {
  return graphqlInfo.fieldNodes.flatMap((fieldNode) => {
    const baseSelections = fieldNode.selectionSet?.selections ?? []

    let fields: CollectedField[]

    if (withNodes) {
      const nodesFields = collectFields(baseSelections, graphqlInfo).filter(
        ({ field }) => field.name.value === "nodes"
      )

      if (nodesFields.length === 0) {
        throw new GraphQLError(
          "No fields to return defined. Please specify at least one field inside `nodes`.",
          // The caller can fix the selection, so it is a 400, not a 500.
          { extensions: { code: "BAD_USER_INPUT", http: { status: 400 } } }
        )
      }
      fields = nodesFields.flatMap(({ field: nodesField }, index) =>
        collectFields(
          nodesField.selectionSet?.selections ?? [],
          graphqlInfo,
          new Set(),
          index > 0
        )
      )
    } else {
      fields = collectFields(baseSelections, graphqlInfo)
    }

    const seen = new Set<string>()
    return fields.flatMap(({ field, merged }) => {
      const name = field.name.value
      if (name === "__typename" || (merged && seen.has(name))) {
        return []
      }
      seen.add(name)
      return [name]
    })
  })
}

// Re-export dialect interface for adapter implementations
export type { QueryDialect } from "./dialect"
