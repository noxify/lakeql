# @lakeql/adapter-clickhouse

ClickHouse adapter for LakeQL: connects the adapter-neutral LakeQL runtime to a ClickHouse server over HTTP(S).

## Installation

```bash
pnpm add @lakeql/adapter-clickhouse
```

## Connection

```ts
const connection = {
  host: "http://localhost",
  port: 8123,
  auth: { type: "basic", username: "<username>", password: "<password>" },
}
```

## Notes

- The connection user must not have `readonly=1`. Cloud read roles with `readonly=1` are not supported, because the adapter sets query settings per request.
- `Decimal` values may be rounded to double precision.
- Integers beyond +/-2^53 fail with a clear error.
- `DateTime64(6)` and `DateTime64(9)` are truncated to milliseconds. Fractions of a second filtered against a second-precision `DateTime` are truncated.
- A request carries at most 998 query parameters, and each value is at most 128 KiB.
- TLS supports server verification through `tls.caCert` only. Client certificates are not supported.
- Authentication is basic auth only.

## Writing

```ts
const writeConfig = {
  orderBy: ["order_id"], // optional; default ORDER BY tuple()
  autoCreateTable: true, // optional; default false
  batchSize: 10_000, // optional
  asyncInsert: true, // optional; set false for tables with constraints or materialized views
}
```

- Supported load strategies: `append`, `full_load` and `full_load_append`. Rows are sent as `JSONEachRow`, never as SQL text.
- `full_load` loads a pending table and swaps it in with `EXCHANGE TABLES`. The database needs the `Atomic` or `Replicated` engine, and the user needs `CREATE`, `DROP`, `INSERT`, `SELECT`, `ALTER` and `TRUNCATE` on it. A failed load leaves the target unchanged; a change of the columns fails the load.
- `full_load_append` replaces `<table>_latest` and appends to `<table>_all`, which differs from the neutral definition and matches the Trino adapter.
- Tables the adapter creates use `ORDER BY tuple()` unless `orderBy` is set. That default is slow on large tables. There is no `PARTITION BY`. Columns are `Nullable` where ClickHouse allows it, except the `orderBy` columns.
- Inserts use `async_insert=1` and `wait_for_async_insert=1` and take about 60 ms each. A flush error (a `CHECK` constraint, a failing materialized view) fails every insert collected in the same flush, including correct ones from other writers.
- A write of more rows than `batchSize` is not atomic across batches.
- Values are checked before sending: integer ranges, 64-bit integers only as safe numbers, bigints or decimal strings, dates only as ISO strings or `Date` objects, tuples with exactly their fields. A map column accepts an object or a list of `{ key, value }` entries.

## Documentation

See the [LakeQL Documentation](https://lakeql.dev/docs) for detailed usage instructions.

## License

[Apache-2.0](../../LICENSE)
