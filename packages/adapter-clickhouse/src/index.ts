/** ClickHouse adapter factory implementing the neutral AdapterFactory contract. */
export { clickhouseAdapterFactory } from "./adapter"

/**
 * AdapterDefinition-compatible registration value for defineConfig().
 * Structurally compatible with AdapterDefinition<"clickhouse",
 * ClickHouseConnectionConfig> without importing @lakeql/config.
 */
export { clickhouseAdapterDefinition } from "./adapter"

/** Adapter name constant for the ClickHouse adapter, re-exported from constants. */
export { ADAPTER_NAME } from "./constants"

/** Assertion-style validators for the connection and write configuration. */
export {
  validateClickHouseConfig,
  validateClickHouseWriteConfig,
} from "./config"
export type {
  ClickHouseBasicAuth,
  ClickHouseConnectionConfig,
  ClickHouseTlsConfig,
  ClickHouseWriteConfig,
} from "./config"

/** Maps errors raised by the ClickHouse client to the shared error hierarchy. */
export { classifyClickHouseError } from "./errors"

/** Query dialect that compiles LakeQL queries to ClickHouse SQL. */
export { clickhouseDialect } from "./dialect"

/** Response normalizer for the CTE result shape of ClickHouse queries. */
export { clickhouseResponseNormalizer } from "./normalizer"

/** Type mapper from ClickHouse column types to LakeQL primitive types. */
export { clickhouseTypeMapper } from "./type-mapper"
