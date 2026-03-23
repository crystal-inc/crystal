import { useThemeStore } from '@/store/theme';

function readCssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function useThemeColor() {
  // Subscribe to theme changes to trigger re-renders
  useThemeStore((s) => s.theme);

  return readCssVar;
}

useThemeColor.getCssVar = readCssVar;

export { useThemeColor };
