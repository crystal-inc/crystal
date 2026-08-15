import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useUndoKeyboard } from '@/features/editor/core/workspace/useUndoKeyboard';
import {
  publishCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { renderWithDoc } from '../../../_test-utils';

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

      // A second press while the first is still settling is QUEUED, not
      // dropped. Someone stepping back through history presses faster than the
      // canvas settles, and every press is a step they expect to get back.
      await rendered.user.keyboard(shortcut);
      expect(history).toHaveBeenCalledTimes(1);

      historySettlement.resolve();
      await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
      expect(engine.beginReset).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(engine.endReset).toHaveBeenCalledTimes(2));
    },
  );

  it('drops queued presses once the editor unmounts', async () => {
    const settlement = deferred();
    const engine: CanvasEngineResetPort = {
      id: 'settling-engine',
      beginReset: vi.fn(() => settlement.promise),
      endReset: vi.fn(),
      settleApplied: vi.fn(async () => true),
    };
    publishCurrentCanvasEngine(engine);
    const rendered = await renderWithDoc(<UndoKeyboardHarness />);
    const history = vi
      .spyOn(rendered.doc.undo, 'undoAsync')
      .mockImplementation(async () => {});

    // Two presses: the first is settling, the second is waiting behind it.
    await rendered.user.keyboard(`{${META}>}z{/${META}}`);
    await rendered.user.keyboard(`{${META}>}z{/${META}}`);

    // A page switch or a closed workspace takes the editor away mid-burst.
    cleanup();
    settlement.resolve();
    for (let index = 0; index < 10; index += 1) await Promise.resolve();

    // The first press was already in flight and completes; the queued one must
    // not run history against a torn-down engine and document.
    expect(history).toHaveBeenCalledTimes(1);
  });
});
