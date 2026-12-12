import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useUndoKeyboard } from '@/features/editor/core/workspace/useUndoKeyboard';
import {
  publishCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { renderWithDoc } from '../../../_test-utils';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { isApplePlatform } from '@/shared/utils/keyboard';

function deferred(): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
} {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function UndoKeyboardHarness() {
  useUndoKeyboard(useWorkspaceDoc());
  return null;
}

const META = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';

afterEach(() => {
  publishCurrentCanvasEngine(null);
  cleanup();
});

describe('useUndoKeyboard', () => {
  it('waits for an in-flight property action before choosing the undo item', async () => {
    const mutationSettlement = deferred();
    const engine: CanvasEngineResetPort = {
      id: 'pending-action-engine',
      beginReset: vi.fn(async () => undefined),
      endReset: vi.fn(),
      resync: vi.fn(),
      settleApplied: vi.fn(async () => true),
    };
    publishCurrentCanvasEngine(engine);
    const rendered = await renderWithDoc(<UndoKeyboardHarness />);
    const history = vi
      .spyOn(rendered.doc.undo, 'undoAsync')
      .mockImplementation(async () => undefined);
    const pendingMutation = runWorkspaceAction(
      rendered.doc,
      'Pending property edit',
      () => mutationSettlement.promise,
    );

    await rendered.user.keyboard(`{${META}>}z{/${META}}`);
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
    }

    expect(engine.beginReset).not.toHaveBeenCalled();
    expect(history).not.toHaveBeenCalled();

    mutationSettlement.resolve();
    await pendingMutation;
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    expect(engine.beginReset).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(engine.endReset).toHaveBeenCalledTimes(1));
  });

  it.each([
    { name: 'undoAsync', shortcut: `{${META}>}z{/${META}}` },
    {
      name: 'redoAsync',
      shortcut: `{Shift>}{${META}>}z{/${META}}{/Shift}`,
    },
  ] as const)(
    'waits for active canvas settlement before $name',
    async ({ name, shortcut }) => {
      const settlement = deferred();
      const historySettlement = deferred();
      const engine: CanvasEngineResetPort = {
        id: 'settling-engine',
        beginReset: vi.fn(() => settlement.promise),
        endReset: vi.fn(),
        resync: vi.fn(),
        settleApplied: vi.fn(async () => true),
      };
      publishCurrentCanvasEngine(engine);
      const rendered = await renderWithDoc(<UndoKeyboardHarness />);
      const history = vi
        .spyOn(rendered.doc.undo, name)
        .mockImplementation(() => historySettlement.promise);

      await rendered.user.keyboard(shortcut);
      for (let index = 0; index < 5; index += 1) {
        await Promise.resolve();
      }

      expect(engine.beginReset).toHaveBeenCalledTimes(1);
      expect(history).not.toHaveBeenCalled();

      settlement.resolve();
      await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
      expect(engine.endReset).not.toHaveBeenCalled();

      // A second press while the first is still settling is DROPPED, not
      // queued: under lag nothing has come back yet, so honouring every press
      // would step far past what the user was aiming for.
      await rendered.user.keyboard(shortcut);
      expect(history).toHaveBeenCalledTimes(1);

      historySettlement.resolve();
      await waitFor(() => expect(engine.endReset).toHaveBeenCalledTimes(1));
    },
  );

  it('redoes on primary+Shift+Z although Shift reports the key as "Z"', async () => {
    const rendered = await renderWithDoc(<UndoKeyboardHarness />);
    const redo = vi
      .spyOn(rendered.doc.undo, 'redoAsync')
      .mockImplementation(async () => undefined);
    const event = new KeyboardEvent('keydown', {
      key: 'Z',
      code: 'KeyZ',
      shiftKey: true,
      ...(isApplePlatform ? { metaKey: true } : { ctrlKey: true }),
      cancelable: true,
    });

    act(() => window.dispatchEvent(event));

    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(redo).toHaveBeenCalledTimes(1));
  });
});
