import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandKeyHints } from '@/features/editor/core/editor-tabs/commandKeyHints';

let hints: ReturnType<typeof createCommandKeyHints>;
let detach: () => void;

beforeEach(() => {
  hints = createCommandKeyHints();
  detach = hints.attach();
});

afterEach(() => {
  detach();
  vi.restoreAllMocks();
});

function pressCommand(modifiers: KeyboardEventInit = {}) {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { metaKey: true, ...modifiers }),
  );
}

describe('Command tab hints', () => {
  it('shows Command immediately and clears it on keyup, other modifiers, blur and document hiding', () => {
    pressCommand();
    expect(hints.getSnapshot()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { metaKey: false }));
    expect(hints.getSnapshot()).toBe(false);

    for (const modifier of ['altKey', 'ctrlKey', 'shiftKey'] as const) {
      pressCommand({ [modifier]: true });
      expect(hints.getSnapshot(), modifier).toBe(false);
      pressCommand();
      expect(hints.getSnapshot(), modifier).toBe(true);
      pressCommand({ [modifier]: true });
      expect(hints.getSnapshot(), modifier).toBe(false);
    }

    pressCommand();
    window.dispatchEvent(new Event('blur'));
    expect(hints.getSnapshot()).toBe(false);

    pressCommand();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(hints.getSnapshot()).toBe(false);
  });

  it('notifies subscribers only when visibility changes', () => {
    const listener = vi.fn();
    const unsubscribe = hints.subscribe(listener);
    pressCommand();
    pressCommand();
    expect(listener).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new KeyboardEvent('keyup', { metaKey: false }));
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    pressCommand();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('hides a visible hint on detach, ignores keys while detached, and works again once reattached', () => {
    pressCommand();
    expect(hints.getSnapshot()).toBe(true);
    detach();
    expect(hints.getSnapshot()).toBe(false);
    pressCommand();
    expect(hints.getSnapshot()).toBe(false);

    detach = hints.attach();
    pressCommand();
    expect(hints.getSnapshot()).toBe(true);
  });
});
