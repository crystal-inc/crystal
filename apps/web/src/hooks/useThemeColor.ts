import { useThemeStore } from '@/store/theme';

function _getCssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function useThemeColor() {
  // Subscribe to theme changes to trigger re-renders
  useThemeStore((s) => s.theme);

  return _getCssVar;
}

export namespace useThemeColor {
  export const getCssVar = _getCssVar;
}
