/**
 * ClickHouse-specific {@link ResponseNormalizer} implementation.
 *
 * The `records` CTE emits the presence sentinel as the boolean literal
 * `true` (a `Bool`), so a real data row's sentinel is exactly `true`. The
 * CTE decoding is shared with the other SQL adapters through
 * {@link createCteResponseNormalizer}.
 *
 * @module
 */
import { createCteResponseNormalizer } from "@lakeql/response-transformer"
import type { ResponseNormalizer } from "@lakeql/response-transformer"

import { ADAPTER_NAME } from "./constants"
import { isPlainObject } from "./sql-helpers"

/**
 * ClickHouse response normalizer implementing the neutral
 * {@link ResponseNormalizer} contract. Accepts only `true` as the record
 * sentinel.
 */
export const clickhouseResponseNormalizer: ResponseNormalizer =
  createCteResponseNormalizer({
    adapterName: ADAPTER_NAME,
    isPresentSentinel: (value) => value === true,
    acceptedSentinelDescription: "true",
    isPlainObject,
  })
