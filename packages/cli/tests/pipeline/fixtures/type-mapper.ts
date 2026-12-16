import { trinoTypeMapper } from "@lakeql/adapter-trino"
import type { TypeMapper } from "@lakeql/datasource"

/**
 * The Trino {@link TypeMapper} for CLI tests that need real Trino type
 * parsing (nested types, maps, unreadable types) without a live data source.
 */
export function trinoLikeTypeMapper(): TypeMapper {
  return trinoTypeMapper
}
