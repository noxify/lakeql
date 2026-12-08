import type { Blockquote, Root } from "mdast"
import { fromMarkdown } from "mdast-util-from-markdown"
import { gfmFromMarkdown } from "mdast-util-gfm"
import type {
  MdxJsxAttribute,
  MdxJsxFlowElement,
  MdxJsxTextElement,
} from "mdast-util-mdx-jsx"
import { gfm } from "micromark-extension-gfm"

/** A JSX element node produced by `remark-mdx` (block or inline). */
export type MdxJsxElement = MdxJsxFlowElement | MdxJsxTextElement

/**
 * Reads all string-literal JSX attributes of a node into a plain record.
 *
 * Only `mdxJsxAttribute` entries whose `value` is a string literal are kept;
 * expression-valued attributes (`mdxJsxAttributeValueExpression`) and boolean
 * shorthand attributes (`value === null`) are ignored, so callers never act on
 * values the renderers cannot interpret.
 */
export function readStringAttrs(node: MdxJsxElement): Record<string, string> {
  const entries: [string, string][] = []

  for (const attr of node.attributes) {
    if (attr.type !== "mdxJsxAttribute") {
      continue
    }

    if (typeof (attr as MdxJsxAttribute).value === "string") {
      entries.push([attr.name, attr.value as string])
    }
  }

  // `Object.fromEntries` defines own properties, so an attribute named
  // `__proto__` stays a key instead of replacing the prototype. A repeated
  // attribute keeps its last value, as the assignment did.
  const result: Record<string, string> = Object.fromEntries(entries)

  return result
}

/**
 * Reads a single string-literal JSX attribute by name.
 *
 * @returns The attribute's string value, or `undefined` when it is absent,
 *   expression-valued, or a boolean shorthand.
 */
export function readStringAttr(
  node: MdxJsxElement,
  name: string
): string | undefined {
  for (const attr of node.attributes) {
    if (attr.type !== "mdxJsxAttribute" || attr.name !== name) {
      continue
    }

    if (typeof attr.value === "string") {
      return attr.value
    }
  }

  return undefined
}

/**
 * Collects the text content of a JSX element's children into a single
 * whitespace-collapsed string.
 *
 * Only `text` and `inlineCode` descendant values contribute; any run of
 * whitespace (including the newlines and indentation of a multi-line element
 * body) collapses to a single space, and the result is trimmed. This mirrors
 * how the React `Command` component reads its children into one command line.
 */
export function collectChildrenText(node: MdxJsxElement): string {
  const parts: string[] = []

  const walk = (nodes: readonly unknown[]): void => {
    for (const child of nodes) {
      if (!child || typeof child !== "object") {
        continue
      }

      const candidate = child as {
        type?: string
        value?: unknown
        children?: unknown
      }

      if (
        (candidate.type === "text" || candidate.type === "inlineCode") &&
        typeof candidate.value === "string"
      ) {
        parts.push(candidate.value)
      }

      if (Array.isArray(candidate.children)) {
        walk(candidate.children)
      }
    }
  }

  walk(node.children ?? [])

  return parts.join("").replaceAll(/\s+/gu, " ").trim()
}

/**
 * Parses a Markdown fragment emitted by a renderer into an mdast tree.
 *
 * GFM extensions are passed explicitly because the low-level `fromMarkdown`
 * call does not inherit the outer processor's `remark-gfm` plugin; without
 * them, table rows would parse as paragraphs instead of `table` nodes.
 */
export function parseMarkdownFragment(md: string): Root {
  return fromMarkdown(md, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  })
}

/**
 * Escapes a string for safe use inside a single GFM table cell.
 *
 * Pipes are escaped so they do not terminate the cell, and line breaks
 * (`\n`, `\r\n` and a lone `\r`) are collapsed to one space so the row stays
 * on one line. A backslash run before a pipe is doubled first, otherwise an
 * existing `\` would swallow the escape added for the pipe. Backslashes
 * elsewhere are left alone because they may be intentional Markdown escapes.
 */
export function tableCell(text: string): string {
  return text
    .replaceAll(/(?<run>\\*)\|/gu, (_match, run: string) => `${run}${run}\\|`)
    .replaceAll(/\s*[\r\n]+\s*/gu, " ")
    .trim()
}

/**
 * Builds a one-line blockquote fallback used when a registered renderer throws.
 *
 * Mirrors the React components' `try/catch → null` resilience: a broken
 * reference degrades to a visible note rather than failing the static build.
 */
export function fallbackNode(componentName: string): Blockquote {
  return {
    type: "blockquote",
    children: [
      {
        type: "paragraph",
        children: [
          {
            type: "text",
            value: `Documentation for `,
          },
          {
            type: "inlineCode",
            value: componentName,
          },
          {
            type: "text",
            value: ` could not be generated.`,
          },
        ],
      },
    ],
  }
}
