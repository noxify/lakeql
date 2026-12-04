import type { QueryDialect } from "../src"
import { testTrinoDialect } from "./test-dialect"

/**
 * A T-SQL flavoured test dialect for the filter oracle: the compiled
 * statement is the same as the Trino test dialect's, which keeps it readable,
 * and it declares `[` as a LIKE pattern character, as `@lakeql/adapter-fabric`
 * does.
 */
export const testTsqlDialect: QueryDialect = {
  ...testTrinoDialect,
  likePatternCharacters: ["%", "_", "["],
}
