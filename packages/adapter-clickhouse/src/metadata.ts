/**
 * SQL text of the ClickHouse metadata queries.
 *
 * Every value (database, table) is passed as a query parameter, never
 * spliced into the text.
 *
 * @module
 */

/**
 * Table engines that LakeQL lists as tables: the MergeTree family, the Log
 * family, `Memory`, `Distributed` and `Merge`. Extend the list here to
 * support another engine.
 */
const TABLE_ENGINE_PREDICATE =
  "(engine LIKE '%MergeTree' OR engine IN ('Log','TinyLog','StripeLog','Memory','Distributed','Merge'))"

/** Engines that LakeQL lists as views. */
const VIEW_ENGINE_PREDICATE = "engine IN ('View','MaterializedView')"

/** Query that lists the user databases, without bound parameters. */
export const SCHEMAS_QUERY =
  "SELECT name FROM system.databases WHERE name NOT IN ('system','information_schema','INFORMATION_SCHEMA') ORDER BY name"

/**
 * Query that lists the columns of one table, bound to `{db:String}` and
 * `{t:String}`. Columns with the `EPHEMERAL` default kind exist only on
 * insert and cannot be selected, so they are left out.
 */
export const COLUMNS_QUERY =
  "SELECT name, type, default_kind, comment FROM system.columns WHERE database = {db:String} AND table = {t:String} AND default_kind != 'EPHEMERAL' ORDER BY position"

/**
 * Builds the query that lists the tables or views of one database, bound to
 * `{db:String}`. Temporary tables and the hidden `.inner_id.*` storage
 * tables of materialized views are excluded.
 *
 * @param kind - `tables` for the table engine allowlist, `views` for views
 *   and materialized views.
 * @returns The statement text with a `{db:String}` placeholder.
 */
export function listObjectsQuery(kind: "tables" | "views"): string {
  const engines =
    kind === "tables" ? TABLE_ENGINE_PREDICATE : VIEW_ENGINE_PREDICATE
  return `SELECT name FROM system.tables WHERE database = {db:String} AND is_temporary = 0 AND NOT startsWith(name, '.') AND ${engines} ORDER BY name`
}
