import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetCurrentEditorTransientState,
  useEditorTransientStateReset,
} from '@/features/editor/lifecycle/useEditorTransientStateReset';

function Harness({
  resetDraft,
  resetAgentRun,
  resetWorkspace,
  resetPanel,
}: Readonly<{
  resetDraft(): Promise<void>;
  resetAgentRun(): void;
  resetWorkspace(): void;
  resetPanel(): void;
}>) {
  useEditorTransientStateReset({
    resetDraft,
    resetAgentRun,
    resetWorkspace,
    resetPanel,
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
  });
});
