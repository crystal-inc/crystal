/**
 * `formatShortcutKeys` on both platform branches.
 *
 * `keyboard.ts` reads `navigator.userAgent` once at MODULE LOAD to decide which
 * shortcut vocabulary is in use, so the only way to see both branches is to
 * re-import it against a stubbed navigator. `.dom.test.ts` rather than a plain
 * unit test: there is nothing to render, but the module needs `navigator` to
 * exist at all.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';

const APPLE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** Load a fresh copy of the module against `userAgent`. */
async function loadKeyboardFor(userAgent: string) {
  vi.stubGlobal('navigator', { ...navigator, userAgent });
  vi.resetModules();
  return import('@/shared/utils/keyboard');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('formatShortcutKeys', () => {
  it('runs the glyphs together on Apple', async () => {
    const { formatShortcutKeys } = await loadKeyboardFor(APPLE_UA);
    // Order follows the shortcut table's own modifier order (`['ctrl','alt']`),
    // which is why the primary modifier comes first.
    expect(formatShortcutKeys(['ctrl', 'alt', 'B'])).toBe('⌘⌥B');
    expect(formatShortcutKeys(['ctrl', 'shift', 'G'])).toBe('⌘⇧G');
    expect(formatShortcutKeys(['ctrl', 'Backspace'])).toBe('⌘⌫');
  });

  it('separates the spelled-out modifier names elsewhere', async () => {
    const { formatShortcutKeys } = await loadKeyboardFor(WINDOWS_UA);
    // Without the separator these fuse into `CtrlAltB`.
    expect(formatShortcutKeys(['ctrl', 'alt', 'B'])).toBe('Ctrl+Alt+B');
    expect(formatShortcutKeys(['ctrl', 'shift', 'G'])).toBe('Ctrl+⇧+G');
    expect(formatShortcutKeys(['ctrl', 'Backspace'])).toBe('Ctrl+Backspace');
  });

  it('leaves a lone key alone on either platform — the toolbar badge case', async () => {
    // `MenuShortcutBadge` formats ONE key per `<kbd>`, so the separator must
    // never appear in its output.
    const apple = await loadKeyboardFor(APPLE_UA);
    expect(apple.formatShortcutKeys(['r'])).toBe('R');
    expect(apple.formatShortcutKeys(['ctrl'])).toBe('⌘');

    const windows = await loadKeyboardFor(WINDOWS_UA);
    expect(windows.formatShortcutKeys(['r'])).toBe('R');
    expect(windows.formatShortcutKeys(['ctrl'])).toBe('Ctrl');
  });
});

describe('isTypingInInput', () => {
  it('keeps text-entry controls inside their own keyboard editing scope', async () => {
    const { isTypingInInput } = await loadKeyboardFor(APPLE_UA);
    for (const type of ['text', 'number', 'email', 'date']) {
      const input = document.createElement('input');
      input.type = type;
      expect(isTypingInInput(input), type).toBe(true);
    }
    expect(isTypingInInput(document.createElement('textarea'))).toBe(true);
    expect(isTypingInInput(document.createElement('select'))).toBe(true);
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    expect(isTypingInInput(editable)).toBe(true);
  });

  it('does not let a focused checkbox or other non-text input swallow global shortcuts', async () => {
    const { isTypingInInput } = await loadKeyboardFor(APPLE_UA);
    for (const type of [
      'checkbox',
      'radio',
      'range',
      'color',
      'file',
      'button',
    ]) {
      const input = document.createElement('input');
      input.type = type;
      expect(isTypingInInput(input), type).toBe(false);
    }
  });
});
