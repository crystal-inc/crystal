import { transferableAbortController } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandKeyHints } from '@/features/editor/core/editor-tabs/commandKeyHints';
import { reportCommandModifier } from '@/features/editor/core/editor-tabs/tabShortcuts';

let hints: ReturnType<typeof createCommandKeyHints>;
let detach: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  hints = createCommandKeyHints();
  detach = hints.attach();
});

afterEach(() => {
  detach();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function pressCommand(modifiers: KeyboardEventInit = {}) {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { metaKey: true, ...modifiers }),
  );
}

describe('Command tab hints', () => {
  it('keeps DOM hint listeners independent of the request cancellation implementation', () => {
    detach();
    vi.stubGlobal(
      'AbortController',
      class {
        constructor() {
          return transferableAbortController();
        }
      },
    );
    detach = hints.attach();
    pressCommand();
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(true);
    detach();
    pressCommand();
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(false);
  });

  it('appears after a 500ms hold and disappears when Command is released', () => {
    pressCommand();
    vi.advanceTimersByTime(499);
    expect(hints.getSnapshot()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(hints.getSnapshot()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { metaKey: false }));
    expect(hints.getSnapshot()).toBe(false);
  });

  it('accepts the modifier reported while a native browser owns keyboard focus', () => {
    reportCommandModifier(true);
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(true);
    reportCommandModifier(false);
    expect(hints.getSnapshot()).toBe(false);
  });

  it.each(['altKey', 'ctrlKey', 'shiftKey'] as const)(
    'does not reveal hints with %s also held',
    (modifier) => {
      pressCommand({ [modifier]: true });
      vi.advanceTimersByTime(500);
      expect(hints.getSnapshot()).toBe(false);
    },
  );

  it('cancels a pending hold on blur and hides visible hints when the document is hidden', () => {
    pressCommand();
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(false);
    pressCommand();
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(hints.getSnapshot()).toBe(false);
  });

  it('retires pending work and listeners while allowing a fresh attachment', () => {
    pressCommand();
    detach();
    reportCommandModifier(true);
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(false);
    detach = hints.attach();
    reportCommandModifier(true);
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(true);
  });
});
