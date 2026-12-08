import { DEFAULT_DOCS_PATH } from "./docs-default"
import type { TreeItem } from "./navigation"
import { resolveHref } from "./resolve-href"

function normalizePath(path: string): string {
  return path.replace(/\/+$/u, "")
}

/**
 * Reports whether any current path equals one of the check paths or sits below
 * it. Paths are compared literally after dropping trailing slashes, and a
 * descendant must continue at a segment boundary. A check path of `/` or an
 * empty string matches only the root.
 */
export function isActive(
  currentPath: string | string[],
  checkPath: string | string[]
) {
  const currentPaths = [currentPath].flat().map(normalizePath)
  const checkPaths = [checkPath].flat().map(normalizePath)
  return currentPaths.some((candidate) =>
    checkPaths.some(
      (url) =>
        candidate === url || (url !== "" && candidate.startsWith(`${url}/`))
    )
  )
}

export const current = ({
  pathname,
  item,
}: {
  pathname: string
  item: TreeItem
}) => {
  const pathnameCandidates = getPathnameCandidates(pathname)
  const paths = [item.url, ...collectChildUrls(item)]
  return isActive(
    pathnameCandidates,
    paths.map((entryPath) => resolveHref(entryPath))
  )
}

function getPathnameCandidates(pathname: string): string[] {
  const resolvedPathname = resolveHref(pathname)
  const candidates = [resolvedPathname]

  if (resolvedPathname === "/docs" || resolvedPathname === "/docs/") {
    candidates.push(DEFAULT_DOCS_PATH, `${DEFAULT_DOCS_PATH}/`)
  }

  return candidates
}

function collectChildUrls(item: TreeItem): string[] {
  const urls: string[] = []

  for (const child of item.children ?? []) {
    urls.push(child.url, ...collectChildUrls(child))
  }

  return urls
}
