import type ts from "typescript"

import {
  call,
  constStatement,
  id,
  importDefault,
  importNames,
} from "./ast-builders"

/**
 * The imports a generated file needs to derive its JSON Schema and field map
 * from the sibling `endpoint.ts`.
 *
 * @param extraNames - More names to import from `@lakeql/endpoint`, such as
 * `toColumns` for the mutation resolver.
 */
export function endpointImports(
  extraNames: string[] = []
): ts.ImportDeclaration[] {
  return [
    importNames("@lakeql/endpoint", [
      "endpointFieldMap",
      "endpointJsonSchema",
      ...extraNames,
    ]),
    importDefault("./endpoint", "definition"),
  ]
}

/**
 * The module-level statements that derive `jsonSchema` and `fields` from the
 * imported `definition`. They run once when the generated module loads.
 */
export function endpointDerivations(): ts.VariableStatement[] {
  return [
    constStatement(
      "jsonSchema",
      call(id("endpointJsonSchema"), [id("definition")])
    ),
    constStatement("fields", call(id("endpointFieldMap"), [id("definition")])),
  ]
}
