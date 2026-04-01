import { useThemeStore } from '@/features/editor/core/stores/theme'

/** Wraps Zustand theme store. Returns theme mode, background settings, and toggles. */
export function useTheme() {
  const theme = useThemeStore((s) => s.theme)
  const background = useThemeStore((s) => s.background)
  const setTheme = useThemeStore((s) => s.setTheme)
  const toggleTheme = useThemeStore((s) => s.toggleTheme)
  const setBackgroundPattern = useThemeStore((s) => s.setBackgroundPattern)
  const setBackgroundColor = useThemeStore((s) => s.setBackgroundColor)
  return { theme, background, setTheme, toggleTheme, setBackgroundPattern, setBackgroundColor }
}
