import { mkdir, readFile, rm } from "node:fs/promises"
import path from "node:path"

import ts from "typescript"

import type { EndpointDefinitionFormat } from "@/pipeline/schema"

import {
  recordedDuplicates,
  recordedMutationFields,
  recordedQueryFields,
  recordedTypes,
  resetRecording,
  selection,
} from "./recording-builder"
import type { RecordedType } from "./recording-builder"

/**
 * Generation harness for tests that execute the generated GraphQL code.
 *
 * The caller's test file must mock `@lakeql/api/builder`,
 * `@lakeql/api/helpers`, `@lakeql/query-builder` and
 * `@/commands/create-registry` (see the acceptance test for the mocks).
 */

/** A root query or mutation field with its generated resolver. */
export interface RootField {
  resolve: (...args: unknown[]) => Promise<unknown>
}

/** What the generated read resolver hands to the read strategy. */
export type ReadInput = Record<string, unknown>

/** What the generated mutation resolver hands to the write strategy. */
export interface WriteInput {
  records: unknown
  schema: unknown
  config: Record<string, unknown>
}

/** Everything a test needs about one generated endpoint folder. */
export interface GeneratedEndpoint {
  /** Folder the files were written to. */
  outputDir: string
  /** Generated file contents by file name. */
  files: Map<string, string>
  /** GraphQL types with fields in registration order. */
  types: Record<string, RecordedType>
  /** Type names the generated code registers more than once. */
  duplicateTypes: string[]
  /** TypeScript interface members in declaration order. */
  interfaces: Record<string, string[]>
  /** Root query field configs. */
  queryFields: Record<string, RootField>
  /** Root mutation field configs. */
  mutationFields: Record<string, RootField>
  /** `queryName` and `mutationName` from the generated config. */
  names: { queryName: string; mutationName: string[] }
  /** Removes the generated folder. */
  dispose: () => Promise<void>
}

/** Reads interface member names in declaration order from `interface.ts`. */
function readInterfaces(source: string): Record<string, string[]> {
  const sourceFile = ts.createSourceFile(
    "interface.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  )
  const result: Record<string, string[]> = {}
  sourceFile.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node)) {
      result[node.name.text] = node.members.map((member) =>
        member.name === undefined ? "?" : member.name.getText(sourceFile)
      )
    }
  })
  return Object.fromEntries(
    Object.entries(result).toSorted(([a], [b]) => a.localeCompare(b))
  )
}

let counter = 0

/**
 * Generates an endpoint into a folder below `tests/` (so workspace packages
 * resolve) and executes the generated query and mutation code.
 *
 * @param definition - The definition to generate from.
 * @param baseDir - Directory below which the temporary folder is created.
 */
export async function generateAndLoad(
  definition: EndpointDefinitionFormat,
  baseDir: string
): Promise<GeneratedEndpoint> {
  const { generateEndpoint } = await import("@/pipeline/generate")
  counter += 1
  const outputDir = path.join(
    baseDir,
    `.generated-${process.pid}-${Date.now()}-${counter}`
  )
  await mkdir(baseDir, { recursive: true })
  resetRecording()
  const { files: generated } = await generateEndpoint({
    definition,
    outputDir,
    skipRegistry: true,
  })
  const files = new Map(generated.map((f) => [f.fileName, f.content]))

  await import(/* @vite-ignore */ path.join(outputDir, "query-schema.ts"))
  if (files.has("mutation-schema.ts")) {
    await import(/* @vite-ignore */ path.join(outputDir, "mutation-schema.ts"))
  }
  const config = (await import(
    /* @vite-ignore */ path.join(outputDir, "config.ts")
  )) as {
    docsConfig: { queryName: string; mutationName: string[] }
  }

  return {
    outputDir,
    files,
    types: recordedTypes(),
    duplicateTypes: recordedDuplicates(),
    interfaces: readInterfaces(
      await readFile(path.join(outputDir, "interface.ts"), "utf-8")
    ),
    queryFields: recordedQueryFields() as Record<string, RootField>,
    mutationFields: recordedMutationFields() as Record<string, RootField>,
    names: {
      queryName: config.docsConfig.queryName,
      mutationName: config.docsConfig.mutationName,
    },
    dispose: () => rm(outputDir, { force: true, recursive: true }),
  }
}

/** Runs the generated read resolver and returns what it hands to the strategy. */
export async function captureReadInput(
  endpoint: GeneratedEndpoint,
  selectFields: string[],
  sorting: { field: string; direction: string }[] = []
): Promise<ReadInput> {
  const read = async (input: unknown) => {
    captured.read = input
    return { nodes: [], totalCount: 0 }
  }
  const captured: { read?: unknown } = {}
  selection.fields = selectFields
  const [field] = Object.values(endpoint.queryFields) as [RootField]
  await field.resolve(
    null,
    { sorting },
    { getReadStrategy: () => ({ read }) },
    {}
  )
  return captured.read as ReadInput
}

/** Runs the generated mutation resolver and returns what it hands to the strategy. */
export async function captureWriteInput(
  endpoint: GeneratedEndpoint,
  records: Record<string, unknown>[]
): Promise<WriteInput> {
  const captured: { write?: unknown } = {}
  const write = async (input: unknown) => {
    captured.write = input
  }
  const [field] = Object.values(endpoint.mutationFields) as [RootField]
  await field.resolve(
    null,
    { input: records },
    { getWriteStrategy: () => ({ write }) }
  )
  return captured.write as WriteInput
}
