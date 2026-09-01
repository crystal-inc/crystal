/**
 * The canvas modifier vocabulary.
 *
 * A raw pointer or keyboard event carries KEYS; a canvas gesture cares about
 * MEANINGS — which one deep-selects, which one duplicates, which one lets a
 * drag off the snap grid, which one locks an axis. Naming the meanings once is
 * what keeps "Option duplicates" from being restated as `event.altKey` at every
 * call site, each free to drift.
 *
 * Two of those meanings ride on the same physical key on one platform and on
 * different keys on the other, which is the whole reason the platform is an
 * argument rather than a global: `primary` is Cmd on Apple and Ctrl elsewhere,
 * while `snapBypass` is PHYSICAL Control everywhere. On Windows the two
 * coincide; on macOS they must not.
 */
import { describe, it, expect } from 'vitest';
import {
  EMPTY_MODIFIERS,
  hasMod,
  isApplePlatformUA,
  normalizeCanvasModifiers,
  type CanvasModifiers,
} from '../../src/utils/modifiers';

const APPLE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36';
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Gecko/20100101';

describe('isApplePlatformUA', () => {
  it.each([
    ['Macintosh', true],
    ['iPhone', true],
    ['iPad', true],
    ['iPod', true],
    ['Windows NT 10.0', false],
    ['X11; Linux x86_64', false],
    ['', false],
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
    'normalizes the platform primary modifier',
    (ua, keys, expected) => {
      expect(
        normalizeCanvasModifiers({ ...EMPTY_MODIFIERS, ...keys }, ua).primary,
      ).toBe(expected);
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

  it('lets one Windows Control mean both primary and snap bypass', () => {
    expect(
      normalizeCanvasModifiers(
        { ...EMPTY_MODIFIERS, ctrlKey: true },
        WINDOWS_UA,
      ),
    ).toMatchObject({ primary: true, snapBypass: true });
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

  it('accepts a pointer event as readily as a keyboard one', () => {
    // The parameter is structural on purpose: the same vocabulary has to be
    // readable off a PointerEvent (a press) and a KeyboardEvent (a modifier
    // pressed mid-gesture) without either being converted first. Typing these
    // two adapters is the assertion — the compiler rejects the file if the
    // parameter narrows to one event kind.
    const fromPointer = (event: PointerEvent): CanvasModifiers =>
      normalizeCanvasModifiers(event, APPLE_UA);
    const fromKeyboard = (event: KeyboardEvent): CanvasModifiers =>
      normalizeCanvasModifiers(event, APPLE_UA);
    const held = {
      metaKey: false,
      ctrlKey: false,
      altKey: true,
      shiftKey: false,
    };

    expect(fromPointer(held as unknown as PointerEvent).duplicate).toBe(true);
    expect(fromKeyboard(held as unknown as KeyboardEvent).duplicate).toBe(true);
  });
});

describe('hasMod', () => {
  it('stays the platform-blind either-key read it has always been', () => {
    expect(hasMod({ metaKey: true, ctrlKey: false })).toBe(true);
    expect(hasMod({ metaKey: false, ctrlKey: true })).toBe(true);
    expect(hasMod({ metaKey: false, ctrlKey: false })).toBe(false);
  });
});
