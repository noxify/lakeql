import { describe, expect, it } from "vitest"

import { entraIdIdentityResolver, unknownIdtyp } from "../src/identity"

const isServicePrincipal = (token: Record<string, unknown>) =>
  entraIdIdentityResolver(token) as { isServicePrincipal: boolean }
describe(entraIdIdentityResolver, () => {
  it.each([
    [{ idtyp: "user" }, false],
    [{ idtyp: "user", onpremsamaccountname: "u" }, false],
    [{ onpremsamaccountname: "u" }, false],
    [{}, true],
    [{ idtyp: "app" }, true],
    [{ idtyp: "app", onpremsamaccountname: "u" }, true],
  ])("classifies the documented shape %j", (token, expected) => {
    expect(isServicePrincipal(token).isServicePrincipal).toBe(expected)
  })

  it.each([
    { idtyp: "App", onpremsamaccountname: "u" },
    { idtyp: "USER", onpremsamaccountname: "u" },
    { idtyp: ["app"], onpremsamaccountname: "u" },
    { idtyp: ["user"], onpremsamaccountname: "u" },
    { idtyp: "device", onpremsamaccountname: "u" },
    { idtyp: "", onpremsamaccountname: "u" },
    { idtyp: null, onpremsamaccountname: "u" },
    { idtyp: 1, onpremsamaccountname: "u" },
  ])("treats an unknown idtyp as a service principal: %j", (token) => {
    expect(isServicePrincipal(token).isServicePrincipal).toBeTruthy()
  })
})
describe(unknownIdtyp, () => {
  it.each([{}, { idtyp: "user" }, { idtyp: "app" }])(
    "reports nothing for %j",
    (token) => {
      expect(unknownIdtyp(token)).toBeUndefined()
    }
  )

  it("describes an unknown value for the log", () => {
    expect(unknownIdtyp({ idtyp: "device" })).toBe('"device"')
    expect(unknownIdtyp({ idtyp: ["app"] })).toBe('["app"]')
    expect(unknownIdtyp({ idtyp: null })).toBe("null")
  })

  it("cuts a long value and keeps control characters out of the log", () => {
    const described = unknownIdtyp({ idtyp: `a\nb${"x".repeat(500)}` })
    expect(described).toBeDefined()
    expect(described?.length).toBeLessThanOrEqual(80)
    expect(described).not.toContain("\n")
  })
})
