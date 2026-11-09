/** Theme-only state accepted by released 1.0.0; this is not the Zustand envelope version. */
export function readThemeV0(
  value: unknown,
): 'light' | 'dark' | 'system' | undefined {
  if (typeof value !== 'object' || value === null || !('theme' in value))
    return undefined;
  const theme = value.theme;
  return theme === 'light' || theme === 'dark' || theme === 'system'
    ? theme
    : undefined;
}
