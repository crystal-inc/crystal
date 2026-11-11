import type { ThemePreference } from '@/shared/types/theme';
import { readThemeV0 } from './v0';

/** Storage ingress presents one current preference without rewriting the saved source. */
export function decodeStoredThemePreference(
  value: unknown,
  fallback: ThemePreference,
): ThemePreference {
  if (typeof value !== 'object' || value === null) return fallback;
  if (!('preference' in value)) return readThemeV0(value) ?? fallback;
  const preference = value.preference;
  return preference === 'light' ||
    preference === 'dark' ||
    preference === 'system'
    ? preference
    : fallback;
}
