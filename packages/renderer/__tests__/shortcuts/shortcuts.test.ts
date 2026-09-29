import { describe, expect, it, vi } from 'vitest';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { KeyboardHandler } from '../../src/shortcuts/KeyboardHandler';
import { KEYBOARD_SHORTCUTS } from '../../src/shortcuts/shortcuts';

function componentShortcutHarness() {
  const interactionTasks = new InteractionTaskScope();
  const createComponentFromSelection = vi.fn();
  let keydown!: (event: KeyboardEvent) => void;
  const context = {
    interactionTasks,
    keyboard: { onKeydown: (listener: typeof keydown) => {
      keydown = listener;
      return () => {};
    } },
    state: {
      createComponentFromSelection,
      getEditingState: () => ({ nodeId: null }),
      getGraph: () => null,
    },
  } as unknown as SharedEngineContext;
  const handler = new KeyboardHandler();
  handler.init(context);
  return {
    interactionTasks,
    createComponentFromSelection,
    press: () => keydown(new KeyboardEvent('keydown', {
      key: 'k', code: 'KeyK', metaKey: true, altKey: true, cancelable: true,
    })),
    destroy: () => handler.destroy(),
  };
}

describe('canvas keyboard shortcuts', () => {
  it('waits for a released rotation to settle before creating a component', async () => {
    const t = componentShortcutHarness();
    let releaseRotation!: () => void;
    const rotation = new Promise<void>((resolve) => {
      releaseRotation = resolve;
    });
    t.interactionTasks.track(rotation);

    t.press();
    expect(t.createComponentFromSelection).not.toHaveBeenCalled();
    releaseRotation();
    await t.interactionTasks.awaitCurrentTasks();
    expect(t.createComponentFromSelection).toHaveBeenCalledTimes(1);
    t.destroy();
  });

  it('drops a queued component shortcut if the canvas resets before the rotation settles', async () => {
    const t = componentShortcutHarness();
    let releaseRotation!: () => void;
    t.interactionTasks.track(new Promise<void>((resolve) => {
      releaseRotation = resolve;
    }));

    t.press();
    const reset = t.interactionTasks.beginReset();
    releaseRotation();
    await reset;
    expect(t.createComponentFromSelection).not.toHaveBeenCalled();
    t.destroy();
  });

  it('prevents the browser default when Delete or Backspace removes the selection', () => {
    const deletion = KEYBOARD_SHORTCUTS.find(
      ({ key }) =>
        Array.isArray(key) &&
        key.includes('delete') &&
        key.includes('backspace'),
    );

    expect(deletion).toBeDefined();
    expect(deletion?.preventDefault).not.toBe(false);
  });
});
