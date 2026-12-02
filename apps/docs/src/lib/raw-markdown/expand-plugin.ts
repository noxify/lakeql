import type {
  Heading,
  Paragraph,
  Parent,
  PhrasingContent,
  Root,
  RootContent,
} from "mdast"
import { visitParents } from "unist-util-visit-parents"

import type { MdxJsxElement } from "./mdast-helpers"
import {
  collectChildrenText,
  fallbackNode,
  parseMarkdownFragment,
  readStringAttr,
  readStringAttrs,
} from "./mdast-helpers"
import { markdownComponentRegistry } from "./registry"

interface Target {
  node: MdxJsxElement
  parent: Parent
  index: number
  /** Tree depth (`ancestors.length`); deeper nodes have a larger value. */
  depth: number
}

/**
 * Degrades a non-registered JSX wrapper to its own children.
 *
 * A reader-visible `title` (else `label`) string attribute is promoted so it is
 * not lost — as a bold paragraph for block elements, or inline `strong` for
 * text elements. MDX ESM/expression nodes are not visited by the plugin;
 * current content has none, so they pass through untouched.
 */
function degradeToChildren(node: MdxJsxElement): RootContent[] {
  const children = (node.children ?? []) as RootContent[]
  const promoted =
    readStringAttr(node, "title") ?? readStringAttr(node, "label")

  if (!promoted) {
    return children
  }

  if (node.type === "mdxJsxTextElement") {
    // Inline context: promote as an inline strong node ahead of the children.
    return [
      { type: "strong", children: [{ type: "text", value: promoted }] },
      ...children,
    ]
  }

  const titleNode: Paragraph = {
    type: "paragraph",
    children: [
      { type: "strong", children: [{ type: "text", value: promoted }] },
    ],
  }

  return [titleNode, ...children]
}

/**
 * The inline content of a `<Step>`: its phrasing children, with a wrapping
 * paragraph unwrapped. `<Step>Title</Step>` parses either way, depending on
 * the line layout.
 */
function stepTitle(step: MdxJsxElement): PhrasingContent[] {
  return ((step.children ?? []) as RootContent[]).flatMap((child) =>
    child.type === "paragraph"
      ? child.children
      : ([child] as unknown as PhrasingContent[])
  )
}

function isStepElement(node: { type: string }): node is MdxJsxElement {
  return (
    (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") &&
    (node as MdxJsxElement).name === "Step"
  )
}

/**
 * The `<Step>` a direct child of `<Steps>` stands for, if any. A step on its
 * own line, `<Step>Title</Step>`, parses as an inline element in a paragraph,
 * so a paragraph whose only content is a step counts as that step.
 */
function asStep(child: RootContent): MdxJsxElement | undefined {
  if (isStepElement(child)) {
    return child
  }

  if (child.type !== "paragraph") {
    return undefined
  }

  const content = child.children.filter(
    (node) => !(node.type === "text" && node.value.trim() === "")
  )
  const [only] = content
  return content.length === 1 && only && isStepElement(only) ? only : undefined
}

/**
 * Turns every `<Step>` that is a direct child of a `<Steps>` into a numbered
 * level-3 heading, `### 1. Title`, as the page renders it: an `<h3>` with the
 * step number in the gutter. Runs before the wrappers are degraded, so the
 * numbering and the heading level survive in the raw Markdown.
 */
function numberSteps(tree: Root): void {
  visitParents(tree, (node) => {
    if (node.type !== "mdxJsxFlowElement" || node.name !== "Steps") {
      return
    }

    const steps = node as unknown as MdxJsxElement
    let number = 0
    const children = (steps.children ?? []) as RootContent[]

    steps.children = children.map((child) => {
      const step = asStep(child)

      if (!step) {
        return child
      }

      number += 1
      const heading: Heading = {
        type: "heading",
        depth: 3,
        children: [{ type: "text", value: `${number}. ` }, ...stepTitle(step)],
      }
      return heading
    }) as MdxJsxElement["children"]
  })
}

async function resolveReplacement(node: MdxJsxElement): Promise<RootContent[]> {
  const name = node.name ?? null
  const renderer = name ? markdownComponentRegistry[name] : undefined

  if (renderer && name) {
    try {
      const md = await renderer(
        readStringAttrs(node),
        collectChildrenText(node)
      )
      return parseMarkdownFragment(md).children
    } catch (error) {
      // oxlint-disable-next-line no-console
      console.warn(`[raw-markdown] ${name} expansion failed:`, error)
      return [fallbackNode(name)]
    }
  }

  return degradeToChildren(node)
}

/**
 * Remark transformer that expands code-aware JSX components into real Markdown
 * and degrades all other JSX wrappers to their children.
 *
 * `unist-util-visit-parents` visits synchronously, so targets are collected
 * first (with their parent, index, and depth), all renderers are awaited, and
 * replacements are spliced deepest-first — within equal depth, highest index
 * first — so nested wrappers (e.g. `<Step>` inside `<Steps>`) are resolved
 * inside their parent before the parent itself is replaced.
 */
export function expandCodeAwareComponents() {
  return async (tree: Root): Promise<void> => {
    numberSteps(tree)

    const targets: Target[] = []

    visitParents(tree, (node, ancestors) => {
      if (
        node.type !== "mdxJsxFlowElement" &&
        node.type !== "mdxJsxTextElement"
      ) {
        return
      }

      const parent = ancestors.at(-1) as Parent | undefined

      if (!parent) {
        return
      }

      const index = parent.children.indexOf(node as RootContent)

      if (index === -1) {
        return
      }

      targets.push({
        node: node as MdxJsxElement,
        parent,
        index,
        depth: ancestors.length,
      })
    })

    const replacements = await Promise.all(
      targets.map((t) => resolveReplacement(t.node))
    )

    const ordered = targets
      .map((t, i) => ({ ...t, replacement: replacements[i] ?? [] }))
      // Deepest first; within equal depth, highest index first so sibling
      // indices stay valid as each parent is spliced from the end.
      .toSorted((a, b) => b.depth - a.depth || b.index - a.index)

    for (const { parent, index, replacement } of ordered) {
      parent.children.splice(index, 1, ...replacement)
    }
  }
}
