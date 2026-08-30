import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';
import {
  resetE2EEditorToolbarTransientState,
  resetE2EEditorTransientState,
} from '@/features/e2e-fixtures/editorTransientStateReset';

function Harness({
  resetDraft,
  resetAgentRun,
  resetWorkspace,
  resetPanel,
  resetToolbarTransientState,
}: Readonly<{
  resetDraft(): Promise<void>;
  resetAgentRun(): void;
  resetWorkspace(): void;
  resetPanel(): void;
  resetToolbarTransientState(): void;
}>) {
  usePublishEditorTransientStateResetPort({
    resetDraft,
    resetAgentRun,
    resetWorkspace,
    resetPanel,
    resetToolbarTransientState,
  });
  return null;
}

afterEach(cleanup);

describe('E2E editor transient-state reset', () => {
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
        resetToolbarTransientState={() => trace.push('toolbar')}
      />,
    );

    const reset = resetE2EEditorTransientState();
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

    resetE2EEditorToolbarTransientState();
    expect(trace.at(-1)).toBe('toolbar');
  });
});
