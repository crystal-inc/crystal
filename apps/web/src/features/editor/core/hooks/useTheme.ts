import { useAppThemeStore } from '@/shared/stores/theme';

/** Wraps app-wide theme store. */
export function useTheme() {
  const theme = useAppThemeStore((s) => s.theme);
  const setTheme = useAppThemeStore((s) => s.setTheme);
  const toggleTheme = useAppThemeStore((s) => s.toggleTheme);
  return { theme, setTheme, toggleTheme };
}
