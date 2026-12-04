/**
 * The canvas modifier vocabulary. `primary` is Cmd on Apple and Ctrl elsewhere,
 * while `snapBypass` is physical Control everywhere: on macOS they must differ.
 */
import { describe, it, expect } from 'vitest';
import {
  EMPTY_MODIFIERS,
  hasMod,
  isApplePlatformUA,
  normalizeCanvasModifiers,
} from '../../src/utils/modifiers';

const APPLE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36';

describe('isApplePlatformUA', () => {
  it.each([
    ['Macintosh', true],
    ['iPhone', true],
    ['iPad', true],
    ['Windows NT 10.0', false],
  ])('reads %s as apple=%s', (userAgent, expected) => {
    expect(isApplePlatformUA(userAgent)).toBe(expected);
  });
});

describe('normalizeCanvasModifiers', () => {
  it.each([
    ['Macintosh', { metaKey: true, ctrlKey: false }, true],
    ['Macintosh', { metaKey: false, ctrlKey: true }, false],
    ['Windows', { metaKey: false, ctrlKey: true }, true],
    ['Windows', { metaKey: true, ctrlKey: false }, false],
  ] as const)(
    'normalizes the platform primary modifier and physical Control',
    (ua, keys, expected) => {
      expect(
        normalizeCanvasModifiers({ ...EMPTY_MODIFIERS, ...keys }, ua),
      ).toMatchObject({ primary: expected, snapBypass: keys.ctrlKey });
    },
  );

  it('keeps duplicate and snap bypass independent', () => {
    expect(
      normalizeCanvasModifiers(
        { ...EMPTY_MODIFIERS, altKey: true, ctrlKey: false },
        'Macintosh',
      ),
    ).toMatchObject({ duplicate: true, snapBypass: false });
  });

  it('reads snap bypass off PHYSICAL Control, even where Cmd is primary', () => {
    const held = normalizeCanvasModifiers(
      { ...EMPTY_MODIFIERS, ctrlKey: true },
      APPLE_UA,
    );

    expect(held).toMatchObject({ primary: false, snapBypass: true });
  });

  it('reads the axis lock off Shift', () => {
    expect(
      normalizeCanvasModifiers(
        { ...EMPTY_MODIFIERS, shiftKey: true },
        APPLE_UA,
      ),
    ).toMatchObject({ axisLock: true, primary: false, duplicate: false });
  });

  it('reports nothing held for an event with no modifiers', () => {
    expect(normalizeCanvasModifiers(EMPTY_MODIFIERS, APPLE_UA)).toEqual({
      primary: false,
      duplicate: false,
      snapBypass: false,
      axisLock: false,
    });
  });
});

describe('hasMod', () => {
  it('stays the platform-blind either-key read it has always been', () => {
    expect(hasMod({ metaKey: true, ctrlKey: false })).toBe(true);
    expect(hasMod({ metaKey: false, ctrlKey: true })).toBe(true);
    expect(hasMod({ metaKey: false, ctrlKey: false })).toBe(false);
  });
});
