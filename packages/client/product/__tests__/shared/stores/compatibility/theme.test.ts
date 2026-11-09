import { describe, expect, it } from 'vitest';
import { decodeStoredThemePreference } from '@/shared/stores/compatibility/theme/index';

describe('stored theme compatibility', () => {
  it.each([
    [{ theme: 'light' }, 'system', 'light'],
    [{ theme: 'dark' }, 'system', 'dark'],
    [{ preference: 'system', theme: 'dark' }, 'light', 'system'],
    [{ preference: 'light', theme: 'dark' }, 'system', 'light'],
    [{ preference: 'invalid', theme: 'dark' }, 'light', 'light'],
    [null, 'system', 'system'],
    ['dark', 'light', 'light'],
  ] as const)(
    'normalizes supported historical/current input %#',
    (stored, fallback, expected) => {
      expect(decodeStoredThemePreference(stored, fallback)).toBe(expected);
    },
  );

  it('does not rewrite the source while presenting a current preference', () => {
    const stored = { theme: 'dark', extra: { retained: 42 } };
    const before = structuredClone(stored);
    expect(decodeStoredThemePreference(stored, 'system')).toBe('dark');
    expect(stored).toEqual(before);
  });
});
