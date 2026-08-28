import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetCurrentEditorToolbarTransientState,
  resetCurrentEditorTransientState,
  useEditorTransientStateReset,
} from '@/features/editor/lifecycle/useEditorTransientStateReset';

function Harness({
  resetDraft,
  resetAgentRun,
  resetWorkspace,
  resetPanel,
  resetToolbar,
}: Readonly<{
  resetDraft(): Promise<void>;
  resetAgentRun(): void;
  resetWorkspace(): void;
  resetPanel(): void;
  resetToolbar(): void;
}>) {
  useEditorTransientStateReset({
    resetDraft,
    resetAgentRun,
    resetWorkspace,
    resetPanel,
    resetToolbar,
  });
  return null;
}

afterEach(cleanup);

describe('editor transient-state reset', () => {
  it('does not clear workspace state until a committing draft settles', async () => {
    let releaseDraft!: () => void;
    const draftSettled = new Promise<void>((resolve) => {
      releaseDraft = resolve;
    });
    const trace: string[] = [];
    render(
      <Harness
        resetDraft={vi.fn(async () => {
          trace.push('draft-start');
          await draftSettled;
          trace.push('draft-settled');
        })}
        resetAgentRun={() => trace.push('agent-run')}
        resetWorkspace={() => trace.push('workspace')}
        resetPanel={() => trace.push('panel')}
        resetToolbar={() => trace.push('toolbar')}
      />,
    );

    const reset = resetCurrentEditorTransientState();
    expect(trace).toEqual(['draft-start']);

    releaseDraft();
    await reset;

    expect(trace).toEqual([
      'draft-start',
      'draft-settled',
      'agent-run',
      'workspace',
      'panel',
    ]);

    resetCurrentEditorToolbarTransientState();
    expect(trace.at(-1)).toBe('toolbar');
  });
});
