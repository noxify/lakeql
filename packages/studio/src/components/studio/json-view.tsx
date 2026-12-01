import { AlertTriangleIcon, CheckCircle2Icon } from "lucide-react"

import { toDefinition } from "@/core"

import { useEditorContext } from "./use-editor"

/**
 * The live, read-oriented JSON view.
 *
 * For a valid state it shows `toDefinition(state)` over the exact same live
 * state the tree edits (there is no separate model), so the JSON tracks the
 * tree live. For a state the export gate blocks it shows a notice instead of
 * the preview, like the TypeScript format: no JSON is produced for an invalid
 * definition, whatever the diagnostic.
 */
export const JsonView = () => {
  const editor = useEditorContext()
  const valid = editor.validation.validForExport

  if (!valid) {
    return (
      <p
        role="note"
        className="text-destructive flex items-center gap-1.5 text-sm"
      >
        <AlertTriangleIcon className="size-4 shrink-0" />
        JSON is generated for a valid definition only. Resolve the issues in
        Validations first.
      </p>
    )
  }

  const json = JSON.stringify(toDefinition(editor.state), null, 2)

  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-2">
      <div className="flex items-center gap-1.5 text-sm">
        <CheckCircle2Icon className="text-primary size-4" />
        <span className="text-muted-foreground">Valid for export</span>
      </div>
      <pre className="bg-muted/40 overflow-auto rounded-md p-3 text-xs">
        <code>{json}</code>
      </pre>
    </div>
  )
}
