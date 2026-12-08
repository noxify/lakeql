export function normalizeInternalHref(href: string): string {
  if (href === "/") {
    return href
  }

  const hashIndex = href.indexOf("#")
  const rawPathWithQuery = hashIndex === -1 ? href : href.slice(0, hashIndex)
  const hash = hashIndex === -1 ? "" : href.slice(hashIndex + 1)
  const searchIndex = rawPathWithQuery.indexOf("?")
  const pathname =
    searchIndex === -1
      ? rawPathWithQuery
      : rawPathWithQuery.slice(0, searchIndex)
  const search =
    searchIndex === -1 ? "" : rawPathWithQuery.slice(searchIndex + 1)

  // A file extension has at least one letter, so `v1.2` is a folder and `.7z` is a file.
  if (
    !pathname ||
    pathname.endsWith("/") ||
    /\.[a-z0-9]*[a-z][a-z0-9]*$/iu.test(pathname)
  ) {
    return href
  }

  const normalizedPathname = `${pathname}/`
  const normalizedSearch = search ? `?${search}` : ""
  const normalizedHash = hash ? `#${hash}` : ""

  return `${normalizedPathname}${normalizedSearch}${normalizedHash}`
}
