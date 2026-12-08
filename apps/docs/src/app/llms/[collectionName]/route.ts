import { notFound } from "next/navigation"

import { getCollectionLlmsTree } from "@/collection-helpers"
import type { AvailableCollection } from "@/collections"
import { availableCollections } from "@/collections"
import { renderLlmsTree } from "@/lib/llms-tree"
import { textResponse } from "@/shared/doc-paths"

export const dynamic = "force-static"

function normalizeCollectionName(
  collectionName: string
): AvailableCollection | undefined {
  if (!collectionName.endsWith(".txt")) {
    return undefined
  }

  const collection = collectionName.slice(0, -4)

  if (collection.length === 0) {
    return undefined
  }

  return availableCollections.includes(collection as AvailableCollection)
    ? (collection as AvailableCollection)
    : undefined
}

export async function generateStaticParams(): Promise<
  { collectionName: string }[]
> {
  return availableCollections.map((collection) => ({
    collectionName: `${collection}.txt`,
  }))
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/llms/[collectionName]">
): Promise<Response> {
  const { collectionName } = await ctx.params
  const collection = normalizeCollectionName(collectionName)

  if (!collection) {
    notFound()
  }

  const tree = await getCollectionLlmsTree(collection)

  if (tree.length === 0) {
    notFound()
  }

  // oxlint-disable-next-line no-restricted-properties
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? ""

  const body = [`# ${collection}`, "", renderLlmsTree(tree, baseUrl)].join("\n")

  return textResponse(body)
}
