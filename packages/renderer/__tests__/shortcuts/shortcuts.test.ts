import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { nodeSelection } from '../_sceneSelection';
import { isApplePlatformUA } from '@repo/shared';
import { describe, expect, it, vi } from 'vitest';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { KeyboardHandler } from '../../src/shortcuts/KeyboardHandler';
import { KEYBOARD_SHORTCUTS } from '../../src/shortcuts/shortcuts';

/** The platform primary modifier the matcher reads `ctrl` as. */
const PRIMARY = isApplePlatformUA(navigator.userAgent)
  ? { metaKey: true }
  : { ctrlKey: true };

function editableSelection() {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  let editable = true;
  let presenting = false;
  return {
    graph,
    node,
    setEditable: (value: boolean) => {
      editable = value;
    },
    setPresenting: (value: boolean) => {
      presenting = value;
    },
    state: {
      isEditable: () => editable,
      isPresenting: () => presenting,
      getGraph: () => graph,
      getSelection: () => nodeSelection([node.id]),
      getActivePageId: () => 'page',
      getComponentIndex: () => createTestComponentIndex(graph),
    },
  };
}

function componentShortcutHarness() {
  const interactionTasks = new InteractionTaskScope();
  const selection = editableSelection();
  const createComponentFromSelection = vi.fn();
  let keydown!: (event: KeyboardEvent) => void;
  const context = {
    interactionTasks,
    keyboard: {
      onKeydown: (listener: typeof keydown) => {
        keydown = listener;
        return () => {};
      },
    },
    state: {
      createComponentFromSelection,
      getEditingState: () => ({ nodeId: null }),
      ...selection.state,
    },
  } as unknown as SharedEngineContext;
  const handler = new KeyboardHandler();
  handler.init(context);
  return {
    interactionTasks,
    selection,
    createComponentFromSelection,
    press: (
      init: KeyboardEventInit = {},
      target?: EventTarget,
      handledByControl = false,
    ) => {
      const event = new KeyboardEvent('keydown', {
        key: 'k',
        code: 'KeyK',
        ...PRIMARY,
        altKey: true,
        cancelable: true,
        ...init,
      });
      if (target) Object.defineProperty(event, 'target', { value: target });
      if (handledByControl) event.preventDefault();
      keydown(event);
      return event;
    },
    destroy: () => handler.destroy(),
  };
}

function nudgeShortcutHarness() {
  const interactionTasks = new InteractionTaskScope();
  const selection = editableSelection();
  const nudgeSelection = vi.fn();
  let keydown!: (event: KeyboardEvent) => void;
  const context = {
    interactionTasks,
    keyboard: {
      onKeydown: (listener: typeof keydown) => {
        keydown = listener;
        return () => {};
      },
    },
    state: {
      nudgeSelection,
      getEditingState: () => ({ nodeId: null }),
      ...selection.state,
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
  it.each(['locked', 'read-only'] as const)(
    'rejects a %s selection using inspector permission',
    async (reason) => {
      const t = componentShortcutHarness();
      if (reason === 'locked')
        t.selection.graph.updateComponent(t.selection.node.id, 'appearance', {
          locked: true,
        });
      else t.selection.setEditable(false);
      t.press();
      await t.interactionTasks.awaitCurrentTasks();
      expect(t.createComponentFromSelection).not.toHaveBeenCalled();
      t.destroy();
    },
  );

  it('runs no editing shortcut while the canvas is presented', async () => {
    const t = componentShortcutHarness();
    t.selection.setPresenting(true);
    const event = t.press();
    await t.interactionTasks.awaitCurrentTasks();
    expect(t.createComponentFromSelection).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    t.selection.setPresenting(false);
    t.press();
    await t.interactionTasks.awaitCurrentTasks();
    expect(t.createComponentFromSelection).toHaveBeenCalledTimes(1);
    t.destroy();
  });

  it('rechecks the lock after a pending gesture settles', async () => {
    const t = componentShortcutHarness();
    let release!: () => void;
    t.interactionTasks.track(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    t.press();
    t.selection.graph.updateComponent(t.selection.node.id, 'appearance', {
      locked: true,
    });
    release();
    await t.interactionTasks.awaitCurrentTasks();
    expect(t.createComponentFromSelection).not.toHaveBeenCalled();
    t.destroy();
  });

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
    t.interactionTasks.track(
      new Promise<void>((resolve) => {
        releaseRotation = resolve;
      }),
    );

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

describe('rich text keyboard ownership', () => {
  it.each(['Backspace', 'Delete'])(
    'leaves %s to editable content, including a read-only canvas',
    async (key) => {
      const t = componentShortcutHarness();
      t.selection.setEditable(false);
      const editor = document.createElement('div');
      editor.contentEditable = 'true';
      Object.defineProperty(editor, 'isContentEditable', { value: true });
      try {
        const event = t.press(
          { key, code: key, metaKey: false, ctrlKey: false, altKey: false },
          editor,
        );
        await t.interactionTasks.awaitCurrentTasks();
        expect(event.defaultPrevented).toBe(false);
        expect(t.createComponentFromSelection).not.toHaveBeenCalled();
      } finally {
        t.destroy();
      }
    },
  );

  it('does not create a canvas component while a rich text editor owns focus', async () => {
    const t = componentShortcutHarness();
    const paragraph = document.createElement('p');
    Object.defineProperty(paragraph, 'isContentEditable', { value: true });
    try {
      const event = t.press({}, paragraph);
      await t.interactionTasks.awaitCurrentTasks();
      expect(event.defaultPrevented).toBe(false);
      expect(t.createComponentFromSelection).not.toHaveBeenCalled();
    } finally {
      t.destroy();
    }
  });

  it('does not run a canvas shortcut already handled by a focused control', async () => {
    const t = componentShortcutHarness();
    try {
      t.press({}, undefined, true);
      await t.interactionTasks.awaitCurrentTasks();
      expect(t.createComponentFromSelection).not.toHaveBeenCalled();
    } finally {
      t.destroy();
    }
  });
});
