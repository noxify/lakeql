# @lakeql/endpoint

Code-first authoring of LakeQL endpoint definitions — write a definition in TypeScript with `defineEndpoint` instead of JSON. Generated endpoints also use this package at runtime.

## Installation

```bash
pnpm add @lakeql/endpoint
```

## Usage

```ts
import { defineEndpoint } from "@lakeql/endpoint"

export default defineEndpoint({
  dataSource: "warehouse",
  catalog: "hive",
  schema: "sales",
  tableName: "orders",
  fields: {
    id: { type: "Integer", options: { required: true } },
    region: { type: "String" },
  },
})
```

Generate the endpoint with `lakeql-cli create-endpoint --from-file ./orders.endpoint.ts`.

## Documentation

See the [LakeQL Documentation](https://lakeql.dev/docs/lakeql/endpoints/code-first) for detailed usage instructions.

## License

[Apache-2.0](../../LICENSE)
