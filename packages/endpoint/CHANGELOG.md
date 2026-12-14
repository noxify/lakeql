## @lakeql/endpoint@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/endpoint@2.0.1

### Add a README

The package page on npm now has a README with installation, a short `defineEndpoint` example and a link to the code-first documentation. No code changes.

## @lakeql/endpoint@2.0.0

### Code-First Endpoints with defineEndpoint

The `@lakeql/endpoint` package lets you write an endpoint definition in TypeScript or JavaScript. `defineEndpoint` takes `fields` as a record keyed by field name and `mutation.partitioning` as an array of segments, and returns the same definition the JSON format describes. It only converts and never throws. `create-endpoint` and `export` validate the loaded value, and for code files their issue paths use your field keys (falling back to the list position when a name is missing, invalid or duplicated). In TypeScript, partition segments are checked against your fields. `@lakeql/endpoint/print` prints a definition back as a `defineEndpoint` source file. Projects scaffolded with create-app include `@lakeql/endpoint`. The package had no earlier npm version, so its first published version is 2.0.0.

`create-endpoint --from-file` accepts `.ts`, `.mjs` and `.js` files next to `.json`, with identical generated output. The `export` command validates a definition file and writes it as JSON, for example to import it into the Endpoint Builder.

### create-endpoint --adapter

`create-endpoint` has an `--adapter <name>` option and prints the adapter it wrote to the generated config. It is only needed with `--source-path`, see "`create-endpoint` Checks the Data Source and Takes Its Adapter".

### One Shared Validator

`@lakeql/schema-generator` exports `validateEndpointDefinition`. The CLI (`create-endpoint`, `export` and `pull`) and the Endpoint Builder share it, so the same definition gives the same issues everywhere. For a definition that fails exactly one check, the CLI keeps its error code and output.

### Errors Reported at Generation Time

These definitions were accepted by `create-endpoint` and failed later. They are rejected at generation time now, in the CLI and in the Endpoint Builder export, with a message that says what to change:

- A partition segment that names no field. Every write used to fail with `PartitionFieldError`.
- A partition segment that names an `Object` or `Array` field. Writes did not fail, but every record landed in one partition named `[object Object]`.
- A `regex` validation pattern that does not compile. The generated `validations.ts` threw when it loaded, so the API did not start.

`"partitioning": ""` reports one message ("Partitioning needs at least one segment, or set it to false.") instead of two raw schema messages. The error code stays `ENDPOINT_VALIDATION_FAILED`.

### Upgrading from 1.x

Endpoint definitions have no automatic migration. Work through these steps for each project:

- Install `@lakeql/endpoint` in the project, because generated code imports it at runtime. Projects scaffolded with create-app 2.0 include it.
- For every custom `endpoint.json`, set `"version": "2.0"`. Definitions with `"1.0"` are rejected.
- Replace `partitioning: true` with a `DateTime` field that has `options.autoFill: "write_timestamp"` (for example `load_timestamp`) and a partition string such as `load_timestamp:year/load_timestamp:month/load_timestamp:day`, or set `partitioning` to `false`.
- Remove `mutation.partitioningFormat`, and write the date granularity as components in `partitioning`, for example `event:year/event:month`. A `Date` or `DateTime` segment always needs a component.
- For endpoints whose data source uses `writeConfig.strategy: "insert"`, set `mutation.writeMethod: "insert"` and remove `basePath`. Without it, the endpoint defaults to `storage` and every write fails with a mismatch error.
- Regenerate every endpoint folder. Run `pull` again for pulled tables. For custom endpoints, copy the old `endpoint.json` out of the generated folder first, because `create-endpoint` replaces the folder together with any input file inside it. Migrate the copy with the steps above, because a 1.x file with `"version": "1.0"` is rejected. Then run `create-endpoint --from-file` on the copy and keep it outside the generated folder. Generated folders contain only `endpoint.ts` afterwards.
- Update GraphQL clients:
  - Custom fields with underscores at the edges keep their names (`_id`, `value_`, `order__line` instead of `id`, `value`, `order_line`).
  - Nested types below the first level are named by path (`<Root>_Shipping_Geo` instead of `<Root>_Geo`).
- Recreate tables that the Trino insert method created with `autoCreateTable` in 1.x when the endpoint has `Object` or `Array` fields, because those columns are `VARCHAR`.
- Move code that imports removed or moved package exports to their replacements, listed under "Changes for Adapter Authors and Package Users".

### LakeQL 2.0: Field Names and Column Names Are Separate

A field's `name` is always a valid API name. An optional `column` holds the real column name in the data source when it differs. The effective column is `column ?? name`, and every access to the data source uses it: reads, writes, partitioning, auto-fill companions (`<column>_year`, `<column>_month`) and table creation. Storage layouts of existing tables do not change. `column` is accepted on every field at every level, also on the fields of `Object` and `Array`-of-`Object` fields.

The rules for a definition:

- `name` matches `^(?!__)[a-zA-Z_][a-zA-Z0-9_]{0,127}$`. It has up to 128 characters (was 64), and a leading `__` is rejected.
- `column` is non-empty, has up to 128 characters and no control characters, and is not `__lakeql_record_present` or `__lakeql_total_records` (compared case-insensitively).
- Names are unique per level, and so are effective columns, including auto-fill companions. A column collision reports the `duplicate_column` issue, compared case-insensitively. The CLI error `ENDPOINT_DUPLICATE_FIELDS` carries its own detail line for it.
- An auto-fill field's name and effective column have up to 122 characters, so its companions stay within 128.

### Reads and Writes of Transformed and Nested Columns

A field whose API name differs from its column resolved to `null` on read and was written as `null`. It reads and writes correctly now, at the root and in nested `Object` and `Array`-of-`Object` fields. Required and read-only options apply to such fields. Mutation input is validated with API names before it is mapped to columns.

Sorting, filtering and date conversion quote every column reference, so columns with `.`, spaces, `-` or `"` work. Partition directories use the column name.

The Trino adapter delivers nested `ROW` values as objects keyed by field name. A `DateTime` inside an `Object` or an `Array` reads as an ISO 8601 UTC value with millisecond precision, the same form a top-level `DateTime` field returns.

### Changes for Adapter Authors and Package Users

- `DataSourceReadInput.fields` and `ResponseNormalizationInput.fields` (`EndpointFieldNode[]`) replace `transformFields` and `dateFields`. Select, filter and sort names are API names. They resolve to columns through the map.
- `QueryDialect.toUnixTimestamp(column)` takes a column and quotes it in every dialect.
- `QueryProps.parameters` carries the bind values of a compiled query, in placeholder order. An adapter binds them and never splices them into the statement text. `@lakeql/fabric-client` accepts the same `parameters` and binds them as TDS request parameters; the Trino dialect compiles `?` placeholders.
- Adapters deliver nested values as objects keyed by field name. Lookups from a stored name to its field node are case-insensitive.
- `ColumnTypeNode` (a closed set of scalar types, arrays and rows) replaces string column types in DDL. `ManagedTableDefinition.columns[].type` in `@lakeql/storage` is a `ColumnTypeNode`, and the Trino adapter renders it with quoted field names. A nested column name with `-` fails before any upload, because the Hive metastore rejects it.
- `jsonSchemaToColumns` moved from `@lakeql/storage` to `@lakeql/datasource`, next to `ColumnTypeNode`, together with the `ColumnSchema` and `ColumnDefinition` types. `@lakeql/storage` does not export it anymore.
- The partitioning of the storage write config is a list of `{ column, component? }` segments instead of a string. The Trino storage strategy rejects the old string form.
- `generateModel` in `@lakeql/schema-generator` takes the definition fields plus the JSON Schema fragment of each level. `sanitizeFieldName` and `ensureUniqueFieldName` moved to `@lakeql/schema-generator/field-name`.
- `generateJsonSchemaFromFields` keys its properties by the effective column.
- `@lakeql/schema-generator/hive-table` is removed.
- `@lakeql/endpoint` exports `endpointFieldMap`, `endpointJsonSchema` and `toColumns`.
- In `@lakeql/trino-client`, `ClientTypeSignatureParameter` has the wire shape: `kind` is `TYPE`, `NAMED_TYPE` or `LONG`, and the payload is in `value`. `ClientNamedTypeSignature` describes a named row field.

### Keep negative zero when printing an endpoint definition

`printEndpointSource` now prints `-0` as `-0` instead of `0`, so evaluating the printed source gives back the same value, sign included.
