import { createContext, useContext } from "react"

/**
 * The format shown in the Output view: the endpoint definition as JSON, or as
 * TypeScript source using `defineEndpoint`. Pure view state, like the active
 * rail section; switching it never touches the definition.
 */
export type OutputFormat = "json" | "typescript"

/**
 * The Output view's format controller: the selected format and a setter. Held
 * by the shell root so the selection survives switching to another view and
 * back, and read by the Output view's secondary navigation and main content.
 */
export interface OutputFormatApi {
  /** The currently selected output format. */
  format: OutputFormat
  /** Selects an output format. */
  setFormat: (format: OutputFormat) => void
}

const OutputFormatContext = createContext<OutputFormatApi | null>(null)

/**
 * Provides the {@link OutputFormatApi} to the shell subtree.
 */
export const OutputFormatProvider = OutputFormatContext.Provider

/**
 * Reads the {@link OutputFormatApi} from context.
 *
 * @returns The output-format controller.
 * @throws {Error} When used outside an {@link OutputFormatProvider}.
 */
export function useOutputFormat(): OutputFormatApi {
  const api = useContext(OutputFormatContext)
  if (api === null) {
    throw new Error(
      "useOutputFormat must be used within an OutputFormatProvider"
    )
  }
  return api
}
