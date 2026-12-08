import { describe, expect, it } from "vitest"

import { isExternalHref } from "./is-external-href"

describe(isExternalHref, () => {
  it.each(["https://a", "http://a", "HTTPS://a", "mailto:x@y"])(
    "treats %s as external",
    (href) => {
      expect(isExternalHref(href)).toBeTruthy()
    }
  )

  it.each(["http-api/overview", "httpd", "/docs/a", "#top", "./mailto"])(
    "treats %s as internal",
    (href) => {
      expect(isExternalHref(href)).toBeFalsy()
    }
  )
})
