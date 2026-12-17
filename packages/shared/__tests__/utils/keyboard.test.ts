/**
 * The one shortcut matcher. `ctrl` is the primary modifier: Cmd on Apple, Ctrl
 * elsewhere; the other platform key is never part of a shortcut.
 */
import { describe, expect, it } from 'vitest';
import {
  isKey,
  matchKey,
  matchesModifiers,
  matchesShortcut,
  type KeyLike,
} from '../../src/utils/keyboard';
import { EMPTY_MODIFIERS, isApplePlatformUA } from '../../src/utils/modifiers';

const APPLE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

const key = (init: Partial<KeyLike>): KeyLike => ({
  ...EMPTY_MODIFIERS,
  key: '',
  code: '',
  isComposing: false,
  ...init,
});

describe('matchesShortcut', () => {
  const group = { key: 'g', modifiers: ['ctrl'] } as const;

  it.each([
    [APPLE, { metaKey: true }, true],
    [APPLE, { ctrlKey: true }, false],
    [WINDOWS, { ctrlKey: true }, true],
    [WINDOWS, { metaKey: true }, false],
  ] as const)('reads ctrl as the platform primary (%s %o)', (ua, held, ok) => {
    expect(
      matchesShortcut(key({ key: 'g', code: 'KeyG', ...held }), group, ua),
    ).toBe(ok);
  });

  it('rejects a shortcut while the other platform key is also held', () => {
    const both = key({ key: 'g', code: 'KeyG', metaKey: true, ctrlKey: true });
    expect(matchesShortcut(both, group, APPLE)).toBe(false);
    expect(matchesShortcut(both, group, WINDOWS)).toBe(false);
    // Control+V on a Mac is not the plain V tool shortcut.
    expect(
      matchesShortcut(key({ key: 'v', ctrlKey: true }), { key: 'v' }, APPLE),
    ).toBe(false);
  });

  it('matches Ctrl+Shift+Z although Shift reports the key as "Z"', () => {
    const redo = { key: 'z', modifiers: ['ctrl', 'shift'] } as const;
    expect(
      matchesShortcut(
        key({ key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true }),
        redo,
        WINDOWS,
      ),
    ).toBe(true);
  });

  it('requires the exact modifier set', () => {
    expect(
      matchesModifiers(
        { ...EMPTY_MODIFIERS, metaKey: true, altKey: true },
        ['ctrl'],
        APPLE,
      ),
    ).toBe(false);
  });
});

describe('matchKey', () => {
  it('prefers the typed letter and falls back to the physical key only when transformed', () => {
    expect(matchKey(key({ key: 'ż', code: 'KeyK' }), ['k'])).toBe('k');
    expect(matchKey(key({ key: '!', code: 'Digit1' }), ['1'])).toBe('1');
    // AZERTY: the physical Q key types 'a' and must not match 'q'.
    expect(matchKey(key({ key: 'a', code: 'KeyQ' }), ['q'])).toBeNull();
    expect(matchKey(key({ key: 'k', isComposing: true }), ['k'])).toBeNull();
  });
});

describe('isKey', () => {
  it('reads modifier names as held state, with ctrl as the primary', () => {
    const cmdZ = key({ key: 'z', code: 'KeyZ', metaKey: true });
    const ctrlZ = key({ key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(isKey(cmdZ, 'z')).toBe(true);
    expect(isKey(key({ shiftKey: true }), 'shift')).toBe(true);
    expect(isKey(key({ key: 'Delete' }), ['delete', 'backspace'])).toBe(true);
    // The global user agent decides here, so compare against the primary read.
    const apple = isApplePlatformUA(globalThis.navigator?.userAgent ?? '');
    expect(isKey(cmdZ, 'ctrl')).toBe(apple);
    expect(isKey(ctrlZ, 'ctrl')).toBe(!apple);
  });
});
