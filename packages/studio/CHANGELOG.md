## @lakeql/studio@3.0.0-canary.1 (canary)

### BigInt and UnsignedInteger field types

`PrimitiveType` has two new values, `BigInt` and `UnsignedInteger`. After `lakeql pull`, Trino and Fabric `bigint` and ClickHouse `Int64`, `Int128`, `Int256`, `UInt64`, `UInt128` and `UInt256` are `BigInt` fields, and ClickHouse `UInt32` is an `UnsignedInteger` field. Integer types that fit 32 bits stay `Integer`. The GraphQL scalar of an affected field changes from `Int` to `BigInt` or `UnsignedInt`, and its filter type changes from `IntFieldComparison` to `BigIntFieldComparison` or `UnsignedIntFieldComparison`. Update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need two new cases. Endpoint files keep `Integer` until you run `lakeql pull` again. This replaces the `Integer` mapping of ClickHouse `Int64` to `Int256`.

### No min and max on BigInt fields

The endpoint validator rejects `min` and `max` on a `BigInt` field with a clear message, because the bounds are numbers and cannot hold values beyond 2^53. Remove them from a field that is now `BigInt`. An `UnsignedInteger` field accepts `min` and `max`, but not a negative or fractional bound. The Studio offers `BigInt` and `UnsignedInteger` as field types and no validations for `BigInt`. The total record count and the page counters stay numbers.

### No min or max on Decimal fields

The validator rejects `min` and `max` on a `Decimal` field with a clear message, because the bounds are numbers and cannot hold exact decimals. Studio does not offer them. After `lakeql pull`, a field that had `min` or `max` on a `Float` column has no bounds as a `Decimal`, and the validator reports a leftover bound. Remove it.

### Decimal field type

`PrimitiveType` has a new value, `Decimal`. After `lakeql pull`, Trino `decimal` and `numeric`, Fabric `decimal`, `numeric`, `money` and `smallmoney`, and ClickHouse `Decimal`, `Decimal32`, `Decimal64`, `Decimal128` and `Decimal256` are `Decimal` fields. `double`, `real` and `float` stay `Float`. `Float` fields on `decimal` columns become `Decimal` after `lakeql pull`; the API sends a string with the scale of the column. Their filter type changes from `FloatFieldComparison` to `DecimalFieldComparison`, so update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need a `Decimal` case. Endpoint files keep `Float` until you run `lakeql pull` again. This replaces the `Float` mapping of ClickHouse `Decimal`.

### Precision and scale of Decimal fields

A `Decimal` field has the options `precision` and `scale` (both or neither, `1 <= precision <= 76`, `0 <= scale <= precision`), also on `Decimal` array items. `lakeql pull` fills them. They are required on every `Decimal` field of an endpoint with an enabled mutation. The primitive leaf of `ParsedColumnType` and `EndpointFieldNode` carry optional `precision` and `scale`. The Fabric `columns()` reports `decimal(18,2)` where it reported `decimal`. `DataSourceCapabilities` has an optional `decimal: { maxPrecision }` (Trino and Fabric 38, ClickHouse 76), the generated `config` module exports `maxDecimalPrecision`, and the startup check of `@lakeql/api` fails with an `EndpointSourceError` when an endpoint needs more digits than its data source supports. Endpoints generated before the upgrade have no export and are not checked. A custom adapter may set `capabilities.decimal` to get the check. The Fabric parameters are not verified against a real Fabric yet.

## @lakeql/studio@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/studio@2.0.1

### Rewrite the README

The npm page now shows how to install the package with its peer dependencies, a usage example with `EndpointBuilder`, `ThemeProvider` and the stylesheet, the `desktopOnly` option, and a link to the Endpoint Builder documentation. No code changes.

## @lakeql/studio@2.0.0

### Endpoint Builder

`@lakeql/studio` is the UI and logic package of the LakeQL Endpoint Builder. It exports a React `EndpointBuilder` component and a precompiled stylesheet (`@lakeql/studio/styles.css`), so a consumer renders the builder without any Tailwind configuration. The package ships a library build (ESM and types) and a standalone static bundle from the same source. It had no earlier npm version, so its first published version is 2.0.0.

The builder authors a LakeQL endpoint definition (`version: "2.0"`). It validates the live state continuously with the same validator as the CLI, so an export is never a file the CLI would reject.

- Author the table metadata, add and nest fields of every supported type, set per-field options and validations, and configure the mutation.
- Import an existing JSON definition (for example one written by `lakeql-cli export`) to keep editing it. A rejected import changes nothing and raises an error toast that lists why.
- Work is kept across reloads through local autosave. A degraded autosave raises a warning toast.
- The active view lives in the URL hash (`#settings`, `#fields`, `#validations`, `#output`), so reloads and shared links open the same view.

The shell has an icon rail (General Settings, Fields, Validations, Output), a contextual secondary sidebar and a header with Import and Export. A command palette (⌘K or Ctrl-K) navigates to any view, runs Import and Export, jumps to open validations, adds a field of any type from a sub-view (Escape or "Back" returns), and resets the editor behind a confirmation. A theme toggle switches between light, dark and system.

The editor supports desktop widths only. Below 768px a "Desktop only" notice replaces it, and the editor stays mounted underneath, so the draft and the undo history survive a temporary resize. Pass `desktopOnly={false}` to `EndpointBuilder` to render the responsive layout, where the rail and the secondary navigation open from header triggers.

### Output and Export

The Output view shows the definition as JSON (copy and download) or as `defineEndpoint` TypeScript (copy), selected in its side navigation. The header Export button opens it. Export is gated on a valid definition: for a state that is not valid, the view shows a notice instead of a preview, and copy and download are disabled.

### Fields Canvas

Fields are authored on a drag-and-drop canvas with a field-type palette, nested field cards and a properties panel. Drag a type from the palette to add a field, and drag cards to reorder them within a level or to move them into and out of `Object` and `Array`-of-`Object` containers. Impossible drops (into a non-container, an array of arrays, or a field's own descendant) are rejected with a reason and change nothing. Reordering is pointer-only. Adding a field from the palette, undo and redo (toolbar and shortcuts) and the command palette work by keyboard. Focus lands in the field's name input after a keyboard add or a jump from the Validations view. Validation changes are announced through a live region.

### Column Names

Every field has a "Column name" input for the real column in the data source. The field card shows the column, and `column` is carried through import, export and drafts. When you rename an imported field that has no `column`, or move it to another level, the builder asks how to treat the column ("Keep column" or "Use the new name as column", and "Keep column anyway" or "Treat as new column" for a move). Export, including copy, stays blocked until you choose. Duplicate columns are reported per field.

### Validation

The Validations view lists every current issue readably, with fields named by their nesting context. Activating an entry selects and focuses the offending field. For table name, catalog, schema, data source, base path and partitioning issues it switches to Settings and focuses the matching input. Field cards show an issue badge that clears when the issue is fixed. The Validations icon on the rail shows a filled counter (`99+` above 99). The Table name, Catalog and Schema inputs show an error state and "is required" while empty. An unnamed field reports only "Field name is invalid", not a duplicate as well.

### Mutation, Write Method and Adapter

Enabling the mutation starts with partitioning off and the write method set to storage. The Write method control switches between Storage and Insert. Insert hides the base path, the partitioning controls and the write-timestamp helper, and the export omits `basePath` and `partitioning`. Switching from storage to insert asks for confirmation when it would remove a base path, partitioning or auto-fill options, lists what is lost, and applies everything as one undo step. Import reads an absent method as storage, and export always writes it.

The metadata form starts with an Adapter select. Trino is selectable. Microsoft Fabric, ClickHouse and DuckDB are listed but disabled. The choice only shapes the editor and is not part of the exported definition. The fields follow in the order Data source, Catalog, Schema, Table name.

### Partitioning and Auto-Fill

Partitioning is either Off or By fields. With By fields, "Add partition field" opens a searchable popover above its button. Each field shows its type, and the search matches every typed word as part of a name, component or type, so "event year" finds `event → year`. A non-date field adds a bare segment that partitions by its raw value. `Date` and `DateTime` fields open a sub-page with a combined "year / month / day" option and the single components. A `Date` field offers year, month and day, and a `DateTime` field adds hour, minute and second. Escape, or Backspace on an empty search, goes back. Chosen segments are removable, reorderable badges whose order is the exported partition path.

Segments reference fields by a stable id, so renaming a field keeps its segments attached, and two fields with the same name do not make a segment ambiguous. Segments in an imported file whose name is missing or shared are kept, written back unchanged and reported as validation issues. An empty selection is reported once: "Choose at least one partition field, or set partitioning to "Off"". Removing a partitioned field, or changing its type so a segment becomes invalid, asks for confirmation and names the affected segments. Confirming applies the change and removes only those segments, in one undo step.

A write-timestamp column is an ordinary auto-fill field. "Add write-timestamp field" adds a top-level `DateTime` field with `options.autoFill: "write_timestamp"` (default name `load_timestamp`, at most 122 characters) and confirms with a toast that offers "Show field". With By fields selected and no segments chosen yet, it also sets the partition path to the field's year, month and day, and one undo reverts both. The validity gate mirrors the schema's auto-fill rules: reserved companion names, top-level `DateTime` only, an enabled `append` or `full_load_append` mutation, and no partition segment on a derived companion column. Importing a definition with `version: "1.0"` fails with a "version no longer supported" message.

### `create-endpoint` Checks the Data Source and Takes Its Adapter

Without `--source-path`, `create-endpoint` reads `lakeql.config.ts` anyway, and now uses it. The data source of the definition must be configured, otherwise the command fails with `ENDPOINT_UNKNOWN_DATA_SOURCE` and lists the configured sources. The adapter is taken from that data source, so a Fabric endpoint no longer needs `--adapter fabric`. A given `--adapter` must match the data source, otherwise the command fails with `ENDPOINT_ADAPTER_MISMATCH`. With `--source-path` nothing is checked, the adapter is `--adapter` or `trino`, and the summary prints the adapter line as a warning.

### The Default Data Source Fallback Is Visible

A definition without `dataSource` targets the data source named `default`. `create-endpoint` prints that summary line as a warning, `dataSource: default (not set in the definition; ...)`, instead of a plain info line. The Endpoint Builder shows a hint under an empty Data source input that says the same. The hint does not block export.

### Block exports the CLI validator rejects

The export gate now blocks a partitioning that writes the same Hive key twice (for example `region/region`) and a field whose `min` is greater than its `max`. Each shows a finding next to the other partition and validation findings.

### Block export when a partition field is not top-level

Moving a partition field into an Object is still allowed, but the export gate now reports "Partition field is nested and must be top-level". The export is blocked and the message shows in the Validations list and under the partition picker. Before, the export went through with a partition that pointed at no top-level field.

### Reject an empty regex pattern in the export gate

An empty regex pattern is now rejected by the gate, like the inline check.

### Harden import, draft restore and duplicate markers

`importFromText` returns `{ ok: false }` for input nested too deeply instead of throwing. A saved draft with a damaged shape (for example `fields: null`) is dropped on load: Studio starts fresh and shows the existing storage warning. A duplicate field inside one of two same-named parents keeps its inline marker.
