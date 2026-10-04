import { useAppThemeStore } from '../stores/theme';

export function useThemePreference() {
  const preference = useAppThemeStore((state) => state.preference);
  const setPreference = useAppThemeStore((state) => state.setPreference);
  const theme = useAppThemeStore((state) => state.theme);
  return { preference, setPreference, theme };
}
