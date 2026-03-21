import { useThemeStore } from '@/store/theme';

export function useThemeColor() {
  // Subscribe to theme changes to trigger re-reads
  useThemeStore((s) => s.theme);

  return (varName: string): string =>
    getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
}
