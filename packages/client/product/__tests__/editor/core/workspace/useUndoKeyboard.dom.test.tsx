import { act, cleanup, waitFor } from '@testing-library/react';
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

afterEach(() => {
  publishCurrentCanvasEngine(null);
  cleanup();
});

describe('useUndoKeyboard', () => {
  it.each([
    { name: 'undoAsync', key: 'z', shiftKey: false },
    { name: 'redoAsync', key: 'z', shiftKey: true },
  ] as const)(
    'waits for active canvas settlement before $name',
    async ({ name, key, shiftKey }) => {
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

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            ctrlKey: true,
            shiftKey,
            bubbles: true,
          }),
        );
      });
      for (let index = 0; index < 5; index += 1) {
        await Promise.resolve();
      }

      expect(engine.beginReset).toHaveBeenCalledTimes(1);
      expect(history).not.toHaveBeenCalled();

      settlement.resolve();
      await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
      expect(engine.endReset).not.toHaveBeenCalled();

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            ctrlKey: true,
            shiftKey,
            bubbles: true,
          }),
        );
      });
      expect(history).toHaveBeenCalledTimes(1);

      historySettlement.resolve();
      await waitFor(() => expect(engine.endReset).toHaveBeenCalledTimes(1));
    },
  );
});
