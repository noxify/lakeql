import type { AdapterName } from "@lakeql/datasource"
import ts from "typescript"

import {
  asConst,
  exportedConstStatement,
  objectLiteral,
  property,
  stringLiteral,
} from "./ast-builders"

/**
 * One directory level of the partition layout in the generated storage
 * config: a real column and, for date columns, the date component to use.
 */
export interface PartitionSegmentProps {
  /** The effective column the segment reads from each record. */
  column: string
  /** The date component, when the segment partitions by a date part. */
  component?: string
}

/**
 * Storage configuration for the mutation write pipeline.
 * Only contains per-endpoint concerns — infrastructure fields (bucket, type, region, endpoint)
 * are now part of the DataSource storage config.
 */
export interface StorageConfigProps {
  /** The load strategy for the write pipeline. */
  loadStrategy: string
  /**
   * The write method the endpoint was generated for. Always emitted so the
   * runtime can reject a data source whose write strategy differs.
   */
  writeMethod: "storage" | "insert"
  /** Base path for endpoint data. Emitted only when present (storage). */
  basePath?: string
  /**
   * Partitioning: `false` (off) or the directory levels as segments over the
   * real columns. A write-timestamp column is an explicit `autoFill` field.
   */
  partitioning?: false | readonly PartitionSegmentProps[]
  /**
   * Declared auto-fill directives threaded into the generated `storageConfig`
   * so the runtime populates these columns on every schema-writing load.
   * `name` is the effective column of the auto-fill field.
   */
  autoFillFields?: { name: string; kind: "write_timestamp" }[]
}

/**
 * Parameters for generateConfig.
 */
export interface GenerateConfigProps {
  /** The adapter type for this endpoint. */
  adapter: AdapterName
  /** The DataSource name referencing a configured DataSource. */
  dataSourceName: string
  /** The catalog name. */
  catalog?: string
  /** The schema name. */
  schema?: string
  /** The table name. */
  tableName: string
  /** The GraphQL query name for this table. */
  queryName: string
  /** Optional mutation names for this table endpoint. */
  mutationName?: string[]
  /** Optional storage configuration for mutation pipeline. */
  storageConfig?: StorageConfigProps
  /**
   * The largest `precision` of the `Decimal` fields of the endpoint. When set,
   * the generated `config` exports it as `maxDecimalPrecision`, so the startup
   * check can compare it with the data source. Omit it for an endpoint
   * without a `Decimal` field.
   */
  maxDecimalPrecision?: number
}

/**
 * Generates the adapter-specific sourceConfig properties based on the adapter type.
 */
function buildSourceConfigProperties(
  props: GenerateConfigProps
): ts.PropertyAssignment[] {
  const { adapter, dataSourceName, tableName } = props

  const baseProperties: ts.PropertyAssignment[] = [
    property("dataSource", stringLiteral(dataSourceName)),
    property("adapter", stringLiteral(adapter)),
  ]

  if (!props.catalog || !props.schema) {
    throw new Error(
      `${adapter} adapter requires catalog and schema in generateConfig`
    )
  }

  return [
    ...baseProperties,
    property("catalog", stringLiteral(props.catalog)),
    property("schema", stringLiteral(props.schema)),
    property("tableName", stringLiteral(tableName)),
  ]
}

/**
 * Generates config.ts AST nodes for a table endpoint.
 * Outputs a `sourceConfig` discriminated union (replaces `hiveConfig`).
 */
export function generateConfig(props: GenerateConfigProps) {
  const { queryName, mutationName, storageConfig } = props

  const sourceConfig = exportedConstStatement(
    "sourceConfig",
    asConst(objectLiteral(buildSourceConfigProperties(props)))
  )

  const docsConfig = exportedConstStatement(
    "docsConfig",
    objectLiteral([
      property("query", ts.factory.createTrue()),
      property(
        "mutation",
        mutationName?.length
          ? ts.factory.createTrue()
          : ts.factory.createFalse()
      ),
      property("queryName", stringLiteral(queryName)),
      property(
        "mutationName",
        mutationName?.length
          ? ts.factory.createArrayLiteralExpression(
              mutationName.map((name) => stringLiteral(name)),
              false
            )
          : ts.factory.createNull()
      ),
    ])
  )

  const nodes: ts.Node[] = [sourceConfig, docsConfig]
  if (props.maxDecimalPrecision !== undefined) {
    nodes.push(
      exportedConstStatement(
        "maxDecimalPrecision",
        ts.factory.createNumericLiteral(props.maxDecimalPrecision)
      )
    )
  }

  // Generate storageConfig when mutation pipeline is configured
  if (storageConfig) {
    const storageProperties: ts.PropertyAssignment[] = [
      property("writeMethod", stringLiteral(storageConfig.writeMethod)),
      property("loadStrategy", stringLiteral(storageConfig.loadStrategy)),
    ]

    if (storageConfig.basePath !== undefined) {
      storageProperties.push(
        property("basePath", stringLiteral(storageConfig.basePath))
      )
    }

    if (storageConfig.partitioning !== undefined) {
      if (storageConfig.partitioning === false) {
        storageProperties.push(
          property("partitioning", ts.factory.createFalse())
        )
      } else {
        storageProperties.push(
          property(
            "partitioning",
            ts.factory.createArrayLiteralExpression(
              storageConfig.partitioning.map((segment) =>
                objectLiteral(
                  [
                    property("column", stringLiteral(segment.column)),
                    ...(segment.component === undefined
                      ? []
                      : [
                          property(
                            "component",
                            stringLiteral(segment.component)
                          ),
                        ]),
                  ],
                  false
                )
              ),
              false
            )
          )
        )
      }
    }

    if (
      storageConfig.autoFillFields &&
      storageConfig.autoFillFields.length > 0
    ) {
      storageProperties.push(
        property(
          "autoFillFields",
          ts.factory.createArrayLiteralExpression(
            storageConfig.autoFillFields.map((entry) =>
              objectLiteral(
                [
                  property("name", stringLiteral(entry.name)),
                  property("kind", stringLiteral(entry.kind)),
                ],
                false
              )
            ),
            false
          )
        )
      )
    }

    const storageConfigNode = exportedConstStatement(
      "storageConfig",
      asConst(objectLiteral(storageProperties))
    )

    nodes.push(storageConfigNode)
  }

  // Return the nodes directly - the generateCode function will handle formatting
  return nodes
}
