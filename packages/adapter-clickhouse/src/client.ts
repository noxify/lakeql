import { ClickHouseLogLevel, createClient } from "@clickhouse/client"
import type { ClickHouseClient } from "@clickhouse/client"

import type { ClickHouseConnectionConfig } from "./config"
import { parseClickHouseJson } from "./row-values"

/**
 * Creates the ClickHouse client for one data source.
 *
 * The client logger is off because client error lines contain data values.
 * Settings the result shape depends on are set explicitly so server defaults
 * cannot change the response.
 *
 * @param config - A validated connection configuration.
 * @returns A client with one connection pool.
 */
export function createClickHouseClient(
  config: ClickHouseConnectionConfig
): ClickHouseClient {
  const url = new URL(config.host)
  url.port = String(config.port)
  const { timeout, tls, maxOpenConnections } = config
  return createClient({
    url,
    username: config.auth.username,
    password: config.auth.password,
    application: "lakeql",
    log: { level: ClickHouseLogLevel.OFF },
    ...(maxOpenConnections === undefined
      ? {}
      : { max_open_connections: maxOpenConnections }),
    ...(timeout === undefined ? {} : { request_timeout: timeout }),
    ...(tls?.caCert === undefined
      ? {}
      : { tls: { ca_cert: Buffer.from(tls.caCert) } }),
    json: {
      parse: parseClickHouseJson as <T>(input: string) => T,
      stringify: JSON.stringify,
    },
    clickhouse_settings: {
      join_use_nulls: 1,
      prefer_column_name_to_alias: 1,
      output_format_json_named_tuples_as_objects: 1,
      output_format_json_quote_64bit_integers: 0,
      output_format_json_quote_decimals: 0,
      date_time_output_format: "simple",
      ...(timeout === undefined
        ? {}
        : { max_execution_time: Math.ceil(timeout / 1000) }),
    },
  })
}
