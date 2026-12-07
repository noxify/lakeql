import { cancel, isCancel, text } from "@clack/prompts"

const PROJECT_NAME_REGEX = /^[a-z0-9-_]+$/u
const MAX_PROJECT_NAME_LENGTH = 214

/**
 * Returns why a project name is invalid, or `undefined` when it is valid.
 * The name becomes the `name` of the generated `package.json`.
 */
export function projectNameError(name: string): string | undefined {
  if (!name) {
    return "Project name is required"
  }
  if (!PROJECT_NAME_REGEX.test(name)) {
    return "Project name must contain only lowercase letters, numbers, hyphens, and underscores"
  }
  if (name.startsWith("_") || name.startsWith("-")) {
    return "Project name must not start with an underscore or a hyphen"
  }
  if (name === "node_modules") {
    return "Project name must not be node_modules"
  }
  if (name.length > MAX_PROJECT_NAME_LENGTH) {
    return `Project name must not be longer than ${MAX_PROJECT_NAME_LENGTH} characters`
  }
}

export async function promptProjectName(): Promise<string> {
  const result = await text({
    message: "What is your project name?",
    placeholder: "my-lakeql-project",
    validate: (value) => projectNameError(value ?? ""),
  })
  if (isCancel(result)) {
    cancel("Operation cancelled")
    process.exit(0)
  }
  return result
}

export function validateProjectName(name: string): void {
  const error = projectNameError(name)
  if (error) {
    cancel(error)
    process.exit(1)
  }
}
