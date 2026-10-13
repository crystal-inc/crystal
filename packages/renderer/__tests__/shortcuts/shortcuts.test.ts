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

function nudgeShortcutHarness() {
  const interactionTasks = new InteractionTaskScope();
  const nudgeSelection = vi.fn();
  let keydown!: (event: KeyboardEvent) => void;
  const context = {
    interactionTasks,
    keyboard: { onKeydown: (listener: typeof keydown) => {
      keydown = listener;
      return () => {};
    } },
    state: {
      nudgeSelection,
      getEditingState: () => ({ nodeId: null }),
      getGraph: () => null,
    },
  } as unknown as SharedEngineContext;
  const handler = new KeyboardHandler();
  handler.init(context);
  const press = (
    init: KeyboardEventInit,
    target?: EventTarget,
    handledByControl = false,
  ): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
    if (target) Object.defineProperty(event, 'target', { value: target });
    if (handledByControl) event.preventDefault();
    keydown(event);
    return event;
  };
  return {
    nudgeSelection,
    press,
    settle: () => interactionTasks.awaitCurrentTasks(),
    destroy: () => handler.destroy(),
  };
}

describe('arrow-key nudge shortcut', () => {
  it('maps each arrow to its direction, Shift to the big nudge', async () => {
    const t = nudgeShortcutHarness();
    const plain = t.press({ key: 'ArrowLeft', code: 'ArrowLeft' });
    t.press({ key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    await t.settle();

    expect(plain.defaultPrevented).toBe(true);
    expect(t.nudgeSelection.mock.calls).toEqual([
      ['left', 'nudge'],
      ['down', 'big-nudge'],
    ]);
    t.destroy();
  });

  it('leaves arrows alone with Cmd/Ctrl or Alt held', async () => {
    const t = nudgeShortcutHarness();
    t.press({ key: 'ArrowRight', code: 'ArrowRight', metaKey: true });
    t.press({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true });
    t.press({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    await t.settle();

    expect(t.nudgeSelection).not.toHaveBeenCalled();
    t.destroy();
  });

  it('ignores arrows typed into an input or editable content', async () => {
    const t = nudgeShortcutHarness();
    const input = document.createElement('input');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    Object.defineProperty(editable, 'isContentEditable', { value: true });

    const typed = t.press({ key: 'ArrowLeft', code: 'ArrowLeft' }, input);
    t.press({ key: 'ArrowLeft', code: 'ArrowLeft' }, editable);
    await t.settle();

    expect(typed.defaultPrevented).toBe(false);
    expect(t.nudgeSelection).not.toHaveBeenCalled();
    t.destroy();
  });

  it('yields to a focused control that already handled the arrow', async () => {
    const t = nudgeShortcutHarness();
    t.press({ key: 'ArrowRight', code: 'ArrowRight' }, undefined, true);
    await t.settle();
    expect(t.nudgeSelection).not.toHaveBeenCalled();

    t.press({ key: 'ArrowRight', code: 'ArrowRight' });
    await t.settle();
    expect(t.nudgeSelection).toHaveBeenCalledTimes(1);
    t.destroy();
  });
});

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
