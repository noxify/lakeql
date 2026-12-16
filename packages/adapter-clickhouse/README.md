# @lakeql/adapter-clickhouse

ClickHouse adapter for LakeQL: connects the adapter-neutral LakeQL runtime to a ClickHouse server over HTTP(S). This release is read only.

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

## Documentation

See the [LakeQL Documentation](https://lakeql.dev/docs) for detailed usage instructions.

## License

[Apache-2.0](../../LICENSE)
