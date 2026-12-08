import type { LlmsTreeItem } from "@/collection-helpers"

/**
 * Collapses line breaks to one space so a title or description stays on the
 * list line it belongs to.
 */
function inlineText(text: string): string {
  return text.replaceAll(/\s*[\r\n]+\s*/gu, " ")
}

/** Collapses line breaks and backslash-escapes brackets for use as link text. */
function linkText(text: string): string {
  return inlineText(text).replaceAll(/[[\]]/gu, "\\$&")
}

/**
 * Renders a documentation tree as the nested Markdown list served at
 * `/llms/<collection>.txt`.
 *
 * Titles and descriptions come from frontmatter, so line breaks are collapsed
 * and brackets in link text are escaped to keep each item on one line.
 *
 * @param items - Tree items to render.
 * @param baseUrl - Prefix for the docs and raw hrefs.
 * @param depth - Nesting depth, two spaces of indent per level.
 */
export function renderLlmsTree(
  items: LlmsTreeItem[],
  baseUrl: string,
  depth = 0
): string {
  const indent = "  ".repeat(depth)
  return items
    .map((item) => {
      const descriptionPart = item.description
        ? `: ${inlineText(item.description)}`
        : ""
      const rawPart = ` (raw: ${baseUrl}${item.rawHref})`
      const line = item.isDirectory
        ? `${indent}- ${inlineText(item.title)}${descriptionPart}${rawPart}`
        : `${indent}- [${linkText(item.title)}](${baseUrl}${item.docsHref})${descriptionPart}${rawPart}`
      const children =
        item.children.length > 0
          ? `\n${renderLlmsTree(item.children, baseUrl, depth + 1)}`
          : ""
      return line + children
    })
    .join("\n")
}
