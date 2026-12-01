import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileCodeIcon,
  FileJsonIcon,
} from "lucide-react"
import { useCallback, useState } from "react"

import { Button } from "@/components/ui/button"
import { toDefinition, toSource } from "@/core"

import { JsonView } from "./json-view"
import type { OutputFormat } from "./output-format"
import { useOutputFormat } from "./output-format"
import { useEditorContext } from "./use-editor"
import { useExportGuard } from "./use-issue-jump"

/** One entry of the Output view's secondary navigation. */
interface OutputFormatEntry {
  format: OutputFormat
  label: string
  description: string
  icon: typeof FileJsonIcon
}

const OUTPUT_FORMATS: OutputFormatEntry[] = [
  {
    format: "json",
    label: "JSON",
    description: "The endpoint.json file for the CLI and for importing here.",
    icon: FileJsonIcon,
  },
  {
    format: "typescript",
    label: "TypeScript",
    description: "A defineEndpoint definition for a code-based project.",
    icon: FileCodeIcon,
  },
]

/**
 * The Output view's secondary navigation: one entry per output format. The
 * selected entry is marked with `aria-current`, matching the rail.
 *
 * @param props.onSelect - Called after a format is selected; the phone sheet
 *   uses it to close itself so the chosen format is visible.
 */
export const OutputNav = ({ onSelect }: { onSelect?: () => void }) => {
  const { format, setFormat } = useOutputFormat()

  return (
    <nav aria-label="Output formats">
      <ul className="grid gap-1.5">
        {OUTPUT_FORMATS.map((entry) => {
          const Icon = entry.icon
          const active = entry.format === format
          return (
            <li key={entry.format}>
              <button
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => {
                  setFormat(entry.format)
                  onSelect?.()
                }}
                className={`focus-visible:border-ring focus-visible:ring-ring/50 grid w-full gap-0.5 rounded-md border p-2 text-left outline-none focus-visible:ring-3 ${
                  active
                    ? "border-ring bg-muted/50"
                    : "border-border hover:border-ring"
                }`}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <Icon className="size-4 shrink-0" />
                  {entry.label}
                </span>
                <span className="text-muted-foreground text-xs">
                  {entry.description}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * A copy-to-clipboard button that briefly reflects a "Copied" state. Clipboard
 * access can be denied; the button then stays idle rather than surfacing a hard
 * error for a convenience action. The accessible name follows the visible text
 * ("Copy JSON" / "Copied JSON"), so the label always contains what is shown.
 */
const CopyButton = ({
  subject,
  text,
  disabled = false,
}: {
  subject: string
  text: () => string | null
  disabled?: boolean
}) => {
  const [copied, setCopied] = useState(false)
  const guardExport = useExportGuard()

  const copy = useCallback(async (): Promise<void> => {
    // Flush pending edits and re-evaluate the live state; a blocked state
    // focuses its diagnostic instead of copying.
    if (!guardExport()) {
      return
    }
    const value = text()
    if (value === null) {
      return
    }
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }, [guardExport, text])

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={`${copied ? "Copied" : "Copy"} ${subject}`}
      disabled={disabled}
      onClick={() => {
        void copy()
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? "Copied" : "Copy"}
    </Button>
  )
}

/** The JSON output: live preview, copy, download and how the file is used. */
const JsonOutput = () => {
  const editor = useEditorContext()
  const guardExport = useExportGuard()
  const valid = editor.validation.validForExport
  const json = useCallback(
    () => JSON.stringify(toDefinition(editor.state), null, 2),
    [editor.state]
  )

  return (
    <div className="grid h-full grid-rows-[auto_auto_1fr] gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">JSON</h2>
        <div className="flex items-center gap-2">
          <CopyButton subject="JSON" text={json} disabled={!valid} />
          <Button
            type="button"
            size="sm"
            disabled={!valid}
            aria-disabled={!valid}
            onClick={() => {
              if (guardExport()) {
                editor.exportFile()
              }
            }}
          >
            <DownloadIcon />
            Download
          </Button>
        </div>
      </div>
      <p className="text-muted-foreground max-w-prose text-xs">
        Generate the endpoint with{" "}
        <code>lakeql-cli create-endpoint --from-file endpoint.json</code>. You
        can import the file here again later to keep editing.
      </p>
      <div className="min-h-0">
        <JsonView />
      </div>
    </div>
  )
}

/**
 * The TypeScript output: the `defineEndpoint` source for a valid state, or a
 * notice while the export gate blocks it. Code is only printed, never read.
 */
const TypeScriptOutput = () => {
  const editor = useEditorContext()
  const result = toSource(editor.state)
  const source = useCallback(() => (result.ok ? result.source : null), [result])

  return (
    <div className="grid h-full grid-rows-[auto_auto_1fr] gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">TypeScript</h2>
        <CopyButton subject="TypeScript" text={source} disabled={!result.ok} />
      </div>
      <div className="text-muted-foreground grid max-w-prose gap-1 text-xs">
        <p>
          Save this as a file in your project, for example{" "}
          <code>orders.endpoint.ts</code>, with <code>@lakeql/endpoint</code>{" "}
          installed. Generate the endpoint with{" "}
          <code>lakeql-cli create-endpoint --from-file orders.endpoint.ts</code>
          .
        </p>
        <p>
          Already have a code-based definition? Run{" "}
          <code>lakeql-cli export {"<file>"}</code> and import the JSON.
        </p>
      </div>
      <div className="min-h-0">
        {result.ok ? (
          <pre className="bg-muted/40 h-full overflow-auto rounded-md p-3 text-xs">
            <code>{result.source}</code>
          </pre>
        ) : (
          <p
            role="note"
            className="text-destructive flex items-center gap-1.5 text-sm"
          >
            <AlertTriangleIcon className="size-4 shrink-0" />
            TypeScript is generated for a valid definition only. Resolve the
            issues in Validations first.
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * The Output view's main content: the format selected in {@link OutputNav}.
 */
export const OutputPanel = () => {
  const { format } = useOutputFormat()
  return format === "json" ? <JsonOutput /> : <TypeScriptOutput />
}
