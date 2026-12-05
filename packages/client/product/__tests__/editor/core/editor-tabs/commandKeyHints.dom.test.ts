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

  it('shows Command immediately and clears it on keyup, modifiers, blur and document hiding', () => {
    pressCommand();
    expect(hints.getSnapshot()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { metaKey: false }));
    expect(hints.getSnapshot()).toBe(false);

    for (const modifier of ['altKey', 'ctrlKey', 'shiftKey'] as const) {
      pressCommand({ [modifier]: true });
      vi.advanceTimersByTime(500);
      expect(hints.getSnapshot(), modifier).toBe(false);

      pressCommand();
      expect(hints.getSnapshot(), modifier).toBe(true);
      pressCommand({ [modifier]: true });
      vi.advanceTimersByTime(500);
      expect(hints.getSnapshot(), modifier).toBe(false);
    }

    pressCommand();
    expect(hints.getSnapshot()).toBe(true);
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(false);

    pressCommand();
    expect(hints.getSnapshot()).toBe(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(hints.getSnapshot()).toBe(false);
  });

  it('tracks native keyboard focus, retires listeners, and allows reattachment', () => {
    reportCommandModifier(true);
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(true);
    reportCommandModifier(false);
    expect(hints.getSnapshot()).toBe(false);

    pressCommand();
    expect(hints.getSnapshot()).toBe(true);
    detach();
    expect(hints.getSnapshot()).toBe(false);
    reportCommandModifier(true);
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(false);

    detach = hints.attach();
    reportCommandModifier(true);
    vi.advanceTimersByTime(500);
    expect(hints.getSnapshot()).toBe(true);
  });
});
