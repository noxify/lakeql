import { WinstonTransport } from "@loglayer/transport-winston"
import { LogLayer } from "loglayer"
import { serializeError } from "serialize-error"
import { transports, createLogger as winstonLogger } from "winston"

import { env } from "./env"
import { devFormat } from "./format"
import { redact } from "./redact"

const w = winstonLogger({
  format: devFormat,
  level: env.LOG_LEVEL,
  transports: [new transports.Console()],
})

export const createLogger = () => {
  const presets = [new WinstonTransport({ id: "winston", logger: w })]

  return new LogLayer({
    contextFieldName: "context",
    errorFieldInMetadata: false,
    errorSerializer: serializeError,
    metadataFieldName: "metadata",
    plugins: [
      {
        id: "redaction",
        onBeforeDataOut: ({ data }) => (data ? redact(data) : data),
      },
    ],
    transport: presets,
  })
}
