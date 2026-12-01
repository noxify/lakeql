import { useCallback } from "react"

import { useFieldFocusContext } from "./canvas/use-field-focus"
import { metadataInputId } from "./metadata-nav"
import { useShellView } from "./shell-view"
import { useEditorContext } from "./use-editor"
import type { ReadableIssue } from "./validation-readable"
import { toReadableIssues } from "./validation-readable"

/**
 * The DOM id of a field's column-decision notice in the properties panel.
 *
 * @param fieldId - The id of the field the decision belongs to.
 * @returns The element id the notice carries.
 */
export function columnDecisionNoticeId(fieldId: string): string {
  return `column-decision-${fieldId}`
}

/**
 * Returns a function that jumps to the target of a readable issue:
 *
 * - a metadata issue switches to Settings and focuses the matching input;
 * - a column decision switches to Fields, selects the field and focuses the
 *   decision notice in its properties panel, where the actions are;
 * - any other field issue switches to Fields, selects the field and focuses its
 *   name input.
 *
 * Focus is applied after the target view has rendered.
 *
 * @returns The jump function.
 */
export function useIssueJump(): (issue: ReadableIssue) => void {
  const editor = useEditorContext()
  const fieldFocus = useFieldFocusContext()
  const { setView } = useShellView()

  return useCallback(
    (issue: ReadableIssue) => {
      const { metadataKey } = issue
      if (metadataKey !== undefined) {
        setView("settings")
        // The Settings view mounts on the render triggered by `setView`, so its
        // input is not in the DOM yet: focus on the next frame.
        const targetId = metadataInputId(metadataKey)
        requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(`#${CSS.escape(targetId)}`)
            ?.focus()
        })
        return
      }
      const { fieldId } = issue
      if (fieldId === undefined) {
        return
      }
      setView("fields")
      editor.selectField(fieldId)
      if (issue.target === "column-decision") {
        requestAnimationFrame(() => {
          const notice = document.querySelector<HTMLElement>(
            `#${CSS.escape(columnDecisionNoticeId(fieldId))}`
          )
          if (notice === null) {
            fieldFocus.focusField(fieldId)
          } else {
            notice.focus()
          }
        })
        return
      }
      fieldFocus.focusField(fieldId)
    },
    [editor, fieldFocus, setView]
  )
}

/**
 * Returns the guard every export action runs first. It flushes pending edits,
 * evaluates the live state without the typing filter and, when that state is
 * blocked, jumps to the first navigable diagnostic instead of exporting.
 *
 * @returns A function that resolves to `true` when the export may proceed.
 */
export function useExportGuard(): () => boolean {
  const editor = useEditorContext()
  const jump = useIssueJump()
  const { flushAndEvaluate } = editor

  return useCallback((): boolean => {
    const { state, validation } = flushAndEvaluate()
    if (validation.validForExport) {
      return true
    }
    const target = toReadableIssues(state, validation).find(
      (issue) => issue.navigable
    )
    if (target !== undefined) {
      jump(target)
    }
    return false
  }, [flushAndEvaluate, jump])
}
