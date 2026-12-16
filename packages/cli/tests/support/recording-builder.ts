/**
 * Recording stand-in for `@lakeql/api/builder`.
 *
 * Generated `query-schema.ts` and `mutation-schema.ts` are executed against
 * it, so a test sees the GraphQL surface the generated code would register
 * (type names, field names and their order) and the resolvers it would run,
 * without a real schema. Field thunks run lazily, like Pothos does, because a
 * type may reference itself inside its own field list.
 */

/** A named GraphQL type reference handed out by the recording builder. */
export interface RecordedRef {
  __name: string
  implement: (config: { fields: FieldsThunk }) => RecordedRef
}

type FieldsThunk = (t: unknown) => Record<string, RecordedField>

interface RecordedField {
  __type?: string
  __required?: boolean
  __nullable?: boolean
  resolve?: (...args: unknown[]) => Promise<unknown>
  [key: string]: unknown
}

/** One recorded GraphQL type with its fields in registration order. */
export interface RecordedType {
  kind: "object" | "input" | "enum"
  /** `[fieldName, typeDescription]` pairs in the order the code lists them. */
  fields: [string, string][]
  values?: string[]
}

interface PendingType {
  kind: RecordedType["kind"]
  thunk?: FieldsThunk
  values?: string[]
}

const pendingTypes = new Map<string, PendingType>()
const registrations = new Map<string, number>()

function register(name: string, pending: PendingType): void {
  pendingTypes.set(name, pending)
  registrations.set(name, (registrations.get(name) ?? 0) + 1)
}
let queryThunk: ((t: unknown) => Record<string, RecordedField>) | undefined
let mutationThunk: ((t: unknown) => Record<string, RecordedField>) | undefined

/** Select fields the mocked `getSelectFields` returns. */
export const selection = { fields: [] as string[] }

function describeType(type: unknown): string {
  if (typeof type === "string") {
    return type
  }
  if (Array.isArray(type)) {
    return `[${describeType(type[0])}]`
  }
  if (type !== null && typeof type === "object" && "__name" in type) {
    return String((type as RecordedRef).__name)
  }
  return "?"
}

/** Field factory (`t`) shared by object, input and root field definitions. */
const fieldFactory = new Proxy(
  {},
  {
    get:
      (_target, method: string) =>
      (...args: unknown[]): RecordedField => {
        if (method === "expose") {
          const [, config] = args as [
            string,
            { type: unknown; nullable?: boolean },
          ]
          return {
            __type: describeType(config.type),
            __nullable: config.nullable,
          }
        }
        if (method === "arg") {
          const [config] = args as [{ type: unknown; required?: boolean }]
          return {
            __type: describeType(config.type),
            __required: config.required,
          }
        }
        const [config] = args as [
          { type?: unknown; required?: boolean } | undefined,
        ]
        return {
          ...config,
          __type:
            config?.type === undefined ? method : describeType(config.type),
          __required: config?.required,
        }
      },
  }
)

function makeRef(name: string, kind: RecordedType["kind"]): RecordedRef {
  const ref: RecordedRef = {
    __name: name,
    implement: (config) => {
      register(name, { kind, thunk: config.fields })
      return ref
    },
  }
  return ref
}

/** Clears everything recorded so far. */
export function resetRecording(): void {
  pendingTypes.clear()
  registrations.clear()
  queryThunk = undefined
  mutationThunk = undefined
  selection.fields = []
}

/** Resolves all lazy field thunks into the recorded GraphQL surface. */
export function recordedTypes(): Record<string, RecordedType> {
  const result: Record<string, RecordedType> = {}
  for (const name of [...pendingTypes.keys()].toSorted()) {
    const pending = pendingTypes.get(name) as PendingType
    const fields = pending.thunk?.(fieldFactory) ?? {}
    result[name] = {
      kind: pending.kind,
      fields: Object.entries(fields).map(([fieldName, field]) => [
        fieldName,
        `${field.__type ?? "?"}${field.__required === true ? "!" : ""}`,
      ]),
      ...(pending.values ? { values: pending.values } : {}),
    }
  }
  return result
}

/**
 * Type names registered more than once. A real GraphQL builder rejects a
 * duplicate type name, so this exposes generated code that could not build.
 */
export function recordedDuplicates(): string[] {
  return [...registrations]
    .filter(([, count]) => count > 1)
    .map(([name]) => name)
    .toSorted()
}

/** The root query fields (name → config including the resolver). */
export function recordedQueryFields(): Record<string, RecordedField> {
  return queryThunk?.(fieldFactory) ?? {}
}

/** The root mutation fields (name → config including the resolver). */
export function recordedMutationFields(): Record<string, RecordedField> {
  return mutationThunk?.(fieldFactory) ?? {}
}

/** Module shape returned by the `@lakeql/api/builder` mock. */
export const apiBuilderModule = {
  builder: {
    inputRef: (name: string) => makeRef(name, "input"),
    objectRef: (name: string) => makeRef(name, "object"),
    inputType: (name: string, config: { fields: FieldsThunk }) => {
      register(name, { kind: "input", thunk: config.fields })
      return makeRef(name, "input")
    },
    enumType: (name: string, config: { values: string[] }) => {
      register(name, { kind: "enum", values: [...config.values] })
      return makeRef(name, "enum")
    },
    queryFields: (thunk: typeof queryThunk) => {
      queryThunk = thunk
    },
    mutationFields: (thunk: typeof mutationThunk) => {
      mutationThunk = thunk
    },
  },
  DateFieldComparison: makeRef("DateFieldComparison", "input"),
  DateTimeFieldComparison: makeRef("DateTimeFieldComparison", "input"),
  FloatFieldComparison: makeRef("FloatFieldComparison", "input"),
  IntFieldComparison: makeRef("IntFieldComparison", "input"),
  BigIntFieldComparison: makeRef("BigIntFieldComparison", "input"),
  UnsignedIntFieldComparison: makeRef("UnsignedIntFieldComparison", "input"),
  DecimalFieldComparison: makeRef("DecimalFieldComparison", "input"),
  BooleanFieldComparison: makeRef("BooleanFieldComparison", "input"),
  StringFieldComparison: makeRef("StringFieldComparison", "input"),
  PageInfo: makeRef("PageInfo", "object"),
  Paging: makeRef("Paging", "input"),
  SortDirection: makeRef("SortDirection", "enum"),
}

/** Module shape returned by the `@lakeql/api/helpers` mock. */
export const apiHelpersModule = {
  handleErrorResponse: (error: unknown): never => {
    throw error
  },
}

/** Module shape returned by the `@lakeql/query-builder` mock. */
export const queryBuilderModule = {
  getSelectFields: (): string[] => selection.fields,
}
