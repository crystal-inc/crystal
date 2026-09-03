import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';
import {
  resetE2EEditorToolbarTransientState,
  resetE2EEditorTransientState,
} from '@/features/e2e-fixtures/editorTransientStateReset';

function Harness({
  resetCanvasWork,
  resetAgentRun,
  resetWorkspace,
  resetPanel,
  resetToolbarTransientState,
}: Readonly<{
  resetCanvasWork(): Promise<void>;
  resetAgentRun(): void;
  resetWorkspace(): void;
  resetPanel(): void;
  resetToolbarTransientState(): void;
}>) {
  usePublishEditorTransientStateResetPort({
    resetCanvasWork,
    resetAgentRun,
    resetWorkspace,
    resetPanel,
    resetToolbarTransientState,
  });
  return null;
}

afterEach(cleanup);

describe('E2E editor transient-state reset', () => {
  it('does not clear workspace state until canvas work settles', async () => {
    let releaseCanvasWork!: () => void;
    const canvasWorkSettled = new Promise<void>((resolve) => {
      releaseCanvasWork = resolve;
    });
    const trace: string[] = [];
    render(
      <Harness
        resetCanvasWork={vi.fn(async () => {
          trace.push('canvas-work-start');
          await canvasWorkSettled;
          trace.push('canvas-work-settled');
        })}
        resetAgentRun={() => trace.push('agent-run')}
        resetWorkspace={() => trace.push('workspace')}
        resetPanel={() => trace.push('panel')}
        resetToolbarTransientState={() => trace.push('toolbar')}
      />,
    );

    const reset = resetE2EEditorTransientState();
    expect(trace).toEqual(['canvas-work-start']);

    releaseCanvasWork();
    await reset;

    expect(trace).toEqual([
      'canvas-work-start',
      'canvas-work-settled',
      'agent-run',
      'workspace',
      'panel',
    ]);

    resetE2EEditorToolbarTransientState();
    expect(trace.at(-1)).toBe('toolbar');
  });
});
