import { useThemeStore } from '@/features/editor/core/stores/theme';

function _getCssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function useThemeColor() {
  // Subscribe to theme changes to trigger re-renders
  useThemeStore((s) => s.theme);

  return _getCssVar;
}

useThemeColor.getCssVar = _getCssVar;

export { useThemeColor };
