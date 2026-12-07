import { describe, expect, it } from "vitest"

import { devFormat } from "../src/format"
import { redact, stripUrl } from "../src/redact"

const SPLAT = Symbol.for("splat")
const MESSAGE = Symbol.for("message")

const render = (info: Record<string | symbol, unknown>) => {
  const out = devFormat.transform({
    level: "error",
    [Symbol.for("level")]: "error",
    ...info,
  } as unknown as Parameters<
    typeof devFormat.transform
  >[0]) as unknown as Record<symbol, unknown>
  return String(out[MESSAGE])
}

describe(redact, () => {
  it("redacts names at any depth and inside arrays, ignoring case", () => {
    const out = redact({
      a: { b: { Password: "S1" } },
      list: [{ apiKey: "S2" }, [{ token: "S3" }]],
      req: { headers: { authorization: "S4", other: "S5" } },
      Cookie: "S6",
      keep: "visible",
    })
    const text = JSON.stringify(out)
    for (const secret of ["S1", "S2", "S3", "S4", "S5", "S6"]) {
      expect(text).not.toContain(secret)
    }
    expect(text).toContain("visible")
  })

  it("covers the common secret names", () => {
    const names = [
      "authorization",
      "cookie",
      "apiKey",
      "connectionString",
      "secret",
      "passwd",
      "credential",
      "private_key",
      "access_token",
      "refresh_token",
      "set-cookie",
    ]
    const out = redact(Object.fromEntries(names.map((n) => [n, "LEAK"])))
    expect(JSON.stringify(out)).not.toContain("LEAK")
  })

  it("does not modify its input and survives cycles", () => {
    const input: Record<string, unknown> = { password: "x" }
    input.self = input
    const out = redact(input)
    expect(input.password).toBe("x")
    expect(out.self).toBe(out)
  })
})

describe(stripUrl, () => {
  it("drops credentials and query but keeps host and path", () => {
    expect(stripUrl("https://u:PASS@h:8080/a/b?token=T#f")).toBe(
      "https://h:8080/a/b"
    )
  })
})

describe("dev format", () => {
  it("does not throw on a network error without options", () => {
    const err = Object.assign(new Error("boom"), { code: "ECONNREFUSED" })
    expect(() => render({ message: "m", err })).not.toThrow()
  })

  it("prints the network-error url without credentials and query", () => {
    const err = Object.assign(new Error("x"), {
      code: "ETIMEDOUT",
      options: { url: "https://u:PASS-16@h/p?token=URLTOK-17" },
    })
    const line = render({ message: "m", err })
    expect(line).not.toContain("PASS-16")
    expect(line).not.toContain("URLTOK-17")
    expect(line).toContain("https://h/p")
  })

  it("redacts nested context values", () => {
    const line = render({
      message: "m",
      context: {
        req: { headers: { authorization: "S12" } },
        a: { Password: "S3" },
      },
    })
    expect(line).not.toContain("S12")
    expect(line).not.toContain("S3")
  })

  it("keeps % in the message literal and still merges context", () => {
    const line = render({
      message: "100% done %s %d",
      [SPLAT]: [{ context: { a: 1 } }],
    })
    expect(line).toContain("100% done %s %d")
    expect(line).toContain("Context:")
  })

  it("keeps % literal without extra arguments", () => {
    expect(render({ message: "50%% and %s" })).toContain("50%% and %s")
  })
})
