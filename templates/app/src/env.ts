/* eslint-disable no-restricted-properties */
import { createEnv } from "@t3-oss/env-core"
import { string, enum as zodEnum } from "zod"

export const env = createEnv({
  runtimeEnv: process.env,
  server: {
    API_LOGGER: zodEnum(["debug", "info", "warn", "error", "silent"]).default(
      "warn"
    ),
    API_PORT: string()
      .regex(/^\d{1,5}$/u, "API_PORT must be an integer from 1 to 65535")
      .default("4000")
      .transform(Number)
      .refine((port) => port >= 1 && port <= 65_535, {
        message: "API_PORT must be an integer from 1 to 65535",
      }),
    // Only the value "true" (trimmed, any case) enables mock auth.
    AUTH_MOCK: string()
      .default("false")
      .transform((value) => value.trim().toLowerCase() === "true"),
    AUTH_MOCK_TOKEN: string().optional(),
    NODE_ENV: zodEnum(["development", "production", "test"]).default(
      "development"
    ),
  },
  skipValidation:
    !!process.env.CI ||
    process.env.npm_lifecycle_event === "lint" ||
    process.env.npm_lifecycle_event === "typecheck",
})
