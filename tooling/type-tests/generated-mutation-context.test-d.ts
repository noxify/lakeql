/**
 * Compile-time test that the resolver context of the real `@lakeql/api`
 * builder supports what generated `mutation-schema.ts` files do: call
 * `context.getWriteStrategy(dataSource)` and use its `write` directly.
 *
 * The CLI's generated-typecheck test uses a stub builder with an untyped
 * context, so it cannot catch a context type that makes this call fail.
 */
import { builder } from "@lakeql/api/builder"
import { describe, expectTypeOf, it } from "vitest"

describe("generated mutation resolver context", () => {
  it("lets a mutation resolver call getWriteStrategy without a guard", () => {
    builder.mutationFields((t) => ({
      createWarehouseOrders: t.boolean({
        resolve: (_root, _args, context) => {
          expectTypeOf(context.getWriteStrategy).toBeFunction()
          expectTypeOf(context.getWriteStrategy).parameters.toEqualTypeOf<
            [name: string]
          >()
          // The exact call shape the generator emits: no optional call.
          const writeStrategy = context.getWriteStrategy("warehouse")
          expectTypeOf(writeStrategy.write).toBeFunction()
          return true
        },
      }),
    }))
  })
})
