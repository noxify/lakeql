import { transliterate } from "transliteration"
/** Longest field name the endpoint schema accepts. */
const maxFieldNameLength = 128
/**
 * German rules applied before the package defaults, so `ä` stays `ae` where
 * the default mapping would give `a`.
 */
const germanReplacements: [string, string][] = [
  ["ä", "ae"],
  ["ö", "oe"],
  ["ü", "ue"],
  ["Ä", "AE"],
  ["Ö", "OE"],
  ["Ü", "UE"],
  ["ß", "ss"],
]

/**
 * Derives an API-safe field name from a raw column name. `pull` uses it to
 * name the fields of a pulled table; generated GraphQL code uses a field's
 * `name` as written.
 *
 * The name is normalized to NFC and transliterated to ASCII: German umlauts
 * and `ß` become `ae`, `oe`, `ue`, `ss` (and uppercase likewise), other Latin
 * diacritics are dropped (`é` becomes `e`) and other scripts are romanized.
 * A character without a mapping becomes `_`. Runs of non-identifier characters
 * collapse to `_`, leading and trailing underscores are trimmed, an empty
 * result becomes `"field"`, a leading digit gets a `_` prefix and the result
 * is cut to 128 characters.
 *
 * @param rawFieldName - The column name as it appears in the data source.
 * @returns A name that is valid as an API field name.
 */
export function sanitizeFieldName(rawFieldName: string): string {
  // Collapsing runs of `_` and trimming them is done by splitting on `_` and
  // dropping empty segments: same result as `/_+/` plus `/^_+|_+$/`, linear
  // on any input.
  const normalizedFieldName = transliterate(rawFieldName.normalize("NFC"), {
    replace: germanReplacements,
  })
    .replaceAll(/[^a-zA-Z0-9_]/gu, "_")
    .split("_")
    .filter((segment) => segment.length > 0)
    .join("_")

  if (normalizedFieldName.length === 0) {
    return "field"
  }

  return normalizedFieldName
    .replace(/^(?<digit>\d)/u, "_$<digit>")
    .slice(0, maxFieldNameLength)
}

/**
 * Registers a candidate field name in a per-level set of used names.
 *
 * @param candidateFieldName - The sanitized name to register.
 * @param usedFieldNames - Names already used at this level; updated on success.
 * @param rawFieldName - The column the candidate came from, for the message.
 * @returns The candidate name.
 * @throws {Error} When the candidate is already used at this level.
 */
export function ensureUniqueFieldName(
  candidateFieldName: string,
  usedFieldNames: Set<string>,
  rawFieldName: string
): string {
  if (!usedFieldNames.has(candidateFieldName)) {
    usedFieldNames.add(candidateFieldName)
    return candidateFieldName
  }

  throw new Error(
    `Field name collision after normalization: "${rawFieldName}" -> "${candidateFieldName}".`
  )
}
