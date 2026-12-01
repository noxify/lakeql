import type {
  PartitionSegmentProps,
  StorageConfigProps,
} from "@lakeql/file-generator/config"
import {
  effectiveColumn,
  effectiveWriteMethod,
} from "@lakeql/schema-generator/endpoint-schema"
import type {
  FieldDefinition,
  MutationConfig,
} from "@lakeql/schema-generator/endpoint-schema"

/**
 * Resolves the definition's partition string (`name[:component]` segments over
 * API names, joined by `/`) to segments over the real columns.
 *
 * @throws {Error} When a segment names no top-level field; the validator rejects such
 * a definition before generation.
 */
function resolvePartitioning(
  partitioning: string,
  fields: FieldDefinition[]
): PartitionSegmentProps[] {
  return partitioning.split("/").map((segment) => {
    const [name = "", component] = segment.split(":")
    const field = fields.find((candidate) => candidate.name === name)

    if (field === undefined) {
      throw new Error(
        `Partition segment "${segment}" references unknown field "${name}".`
      )
    }

    const column = effectiveColumn(field)

    return component === undefined ? { column } : { column, component }
  })
}

function storagePartitioning(
  mutation: MutationConfig,
  fields: FieldDefinition[]
): StorageConfigProps["partitioning"] {
  const { partitioning } = mutation
  if (mutation.loadStrategy === "full_load" || partitioning === undefined) {
    return undefined
  }
  return partitioning === false
    ? false
    : resolvePartitioning(partitioning, fields)
}

/**
 * Computes the `storageConfig` value emitted into `config.ts` for an enabled
 * mutation. This is the single source of truth: `config.ts` emits exactly
 * these keys and the generated mutation resolver references exactly these keys.
 *
 * - `insert`: no `basePath`, no `partitioning`, no `autoFillFields`.
 * - `storage`: `basePath`, `partitioning` (omitted for `full_load`; segments
 *   over the real columns, or `false`) and one `autoFillFields` entry per
 *   declared auto-fill field, named by its effective column.
 *
 * @param mutation - The enabled mutation configuration.
 * @param fields - The declared (top-level) field definitions.
 * @returns The storage config props for the generated `config.ts`.
 */
export function buildStorageConfig(
  mutation: MutationConfig,
  fields: FieldDefinition[]
): StorageConfigProps {
  const writeMethod = effectiveWriteMethod(mutation)
  if (writeMethod === "insert") {
    return { writeMethod, loadStrategy: mutation.loadStrategy }
  }

  return {
    writeMethod,
    loadStrategy: mutation.loadStrategy,
    basePath: mutation.basePath,
    partitioning: storagePartitioning(mutation, fields),
    // Thread an explicit directive for each declared autoFill field so the
    // runtime populates its column + companions from the write clock. Schema
    // validation guarantees autoFill fields only reach here with an enabled
    // append/full_load_append storage mutation.
    autoFillFields: fields
      .filter((field) => field.options?.autoFill !== undefined)
      .map((field) => ({
        name: effectiveColumn(field),
        kind: "write_timestamp" as const,
      })),
  }
}
