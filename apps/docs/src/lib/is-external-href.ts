const EXTERNAL_HREF = /^(?:https?:|mailto:)/iu

/** Returns whether an href points outside the site (http, https or mailto). */
export function isExternalHref(href: string): boolean {
  return EXTERNAL_HREF.test(href)
}
