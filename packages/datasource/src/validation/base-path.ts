// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/u
const ENCODED_DOT = /%2e/iu

/**
 * Checks a storage `basePath` for text that would change where the write
 * pipeline reads, uploads or deletes. The path is joined into object keys by
 * string concatenation, so a `.` or `..` segment, a backslash, a control
 * character, a leading `/` or an encoded dot (`%2e`, any case) in a segment
 * could point outside the intended prefix, depending on the store adapter.
 * Empty segments, a trailing `/` and URL-style prefixes such as
 * `s3://bucket/x` are accepted unchanged.
 *
 * @param basePath - The base path to check.
 * @returns A message naming the first problem, or `undefined` when the path is
 * acceptable.
 */
export function findBasePathIssue(basePath: string): string | undefined {
  if (basePath.startsWith("/")) {
    return 'basePath must not start with "/".'
  }
  if (basePath.includes("\\")) {
    return "basePath must not contain a backslash."
  }
  if (CONTROL_CHARACTER.test(basePath)) {
    return "basePath must not contain control characters."
  }
  for (const segment of basePath.split("/")) {
    if (segment === "." || segment === "..") {
      return `basePath must not contain a "${segment}" segment.`
    }
    if (ENCODED_DOT.test(segment)) {
      return 'basePath must not contain an encoded dot ("%2e") in a segment.'
    }
  }
  return undefined
}
