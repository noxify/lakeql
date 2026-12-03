"use client"

import {
  ThemeProvider as BetterThemesProvider,
  useTheme,
} from "better-themes/rsc"
import * as React from "react"

/**
 * The theme that is actually shown, and a toggle between light and dark.
 *
 * `theme` is the stored choice and can be `"system"`, so comparing it with
 * `"dark"` is wrong while the system is dark. This resolves `"system"` to the
 * system preference first.
 *
 * @returns The shown theme (`"dark"`, `"light"`, or `undefined` before it is
 *   known) and `toggleTheme`, which switches to the other one.
 */
export function useResolvedTheme() {
  const { theme, systemTheme, setTheme } = useTheme()
  const resolvedTheme = theme === "system" ? systemTheme : theme
  const toggleTheme = React.useCallback(() => {
    setTheme(resolvedTheme === "dark" ? "light" : "dark")
  }, [resolvedTheme, setTheme])
  return { resolvedTheme, toggleTheme }
}

const ThemeProvider = ({
  children,
  ...props
}: React.ComponentProps<typeof BetterThemesProvider>) => (
  <BetterThemesProvider
    attribute="class"
    defaultTheme="system"
    enableSystem
    disableTransitionOnChange
    {...props}
  >
    <ThemeHotkey />
    {children}
  </BetterThemesProvider>
)

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  )
}

const ThemeHotkey = () => {
  const { toggleTheme } = useResolvedTheme()

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) {
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return
      }

      if (event.key.toLowerCase() !== "d") {
        return
      }

      if (isTypingTarget(event.target)) {
        return
      }

      toggleTheme()
    }

    window.addEventListener("keydown", onKeyDown)

    return () => {
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [toggleTheme])

  return null
}

export { ThemeProvider }
