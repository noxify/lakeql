// oxlint-disable unicorn/custom-error-definition -- BadUserInputError keeps
// `name` "GraphQLError", like AuthorizationError, so it reads as a plain
// GraphQL error everywhere.
/**
 * The client-facing GraphQL error for invalid input the caller can fix.
 *
 * LakeQL writes these messages for the caller (argument validation, paging
 * limits), so the client gets the message, code `BAD_USER_INPUT` and status
 * 400 instead of a masked "Unexpected error.".
 *
 * @module
 */
import type { DataSourceValidationError } from "@lakeql/datasource"
import { GraphQLError } from "graphql"

/** Options of {@link BadUserInputError}. */
export interface BadUserInputErrorOptions {
  /** The invalid argument or field, sent as `extensions.field`. */
  field?: string
  /** The validation error behind it, for logging only. */
  validationError?: DataSourceValidationError
}

/**
 * Thrown for invalid input: a failed argument validation or a
 * {@link DataSourceValidationError} from `handleErrorResponse`.
 *
 * It is a `GraphQLError` without an `originalError`, so the masked-errors
 * setting passes it through with its message. Only use it for messages that
 * are safe to show the caller.
 */
export class BadUserInputError extends GraphQLError {
  // `name` stays "GraphQLError" on purpose, as on AuthorizationError.
  // Use `instanceof BadUserInputError` to detect it.
  /** The invalid argument or field, when known. */
  readonly field: string | undefined
  /** The validation error behind it, when there is one. */
  readonly validationError: DataSourceValidationError | undefined

  /**
   * @param message - The message for the caller.
   * @param options - The invalid field and the underlying validation error.
   */
  constructor(message: string, options: BadUserInputErrorOptions = {}) {
    super(message, {
      extensions: {
        code: "BAD_USER_INPUT",
        ...(options.field === undefined ? {} : { field: options.field }),
        http: { status: 400 },
      },
    })
    this.field = options.field
    this.validationError = options.validationError
  }
}
