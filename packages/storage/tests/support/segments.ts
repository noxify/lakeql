import type { PartitioningComponent } from "@lakeql/schema-generator/endpoint-schema"

import type { PartitionSegment } from "../../src/write-pipeline"

/**
 * Test helper: turns a compact `column/column:component` description into the
 * structured segments the write pipeline takes. Not part of the runtime; the
 * storage package never parses a partition string.
 */
export function partitionSegments(format: string): PartitionSegment[] {
  return format.split("/").map((part) => {
    const [column = "", component] = part.split(":")
    return component === undefined
      ? { column }
      : { column, component: component as PartitioningComponent }
  })
}
