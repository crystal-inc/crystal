import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetCurrentEditorTransientState,
  useEditorTransientStateReset,
} from '@/features/editor/lifecycle/useEditorTransientStateReset';

function Harness({
  resetCanvasWork,
  resetAgentRun,
  resetWorkspace,
  resetPanel,
}: Readonly<{
  resetCanvasWork(): Promise<void>;
  resetAgentRun(): void;
  resetWorkspace(): void;
  resetPanel(): void;
}>) {
  useEditorTransientStateReset({
    resetCanvasWork,
    resetAgentRun,
    resetWorkspace,
    resetPanel,
  });
  return null;
}

afterEach(cleanup);

describe('editor transient-state reset', () => {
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
      />,
    );

    const reset = resetCurrentEditorTransientState();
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
  });
});
