import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';
import {
  resetE2EEditorToolbarTransientState,
  resetE2EEditorTransientState,
} from '@/features/e2e-fixtures/editorTransientStateReset';

function Harness({
  resetAgentRun,
  resetWorkspace,
  resetPanel,
  resetToolbarTransientState,
}: Readonly<{
  resetAgentRun(): void;
  resetWorkspace(): void;
  resetPanel(): void;
  resetToolbarTransientState(): void;
}>) {
  usePublishEditorTransientStateResetPort({
    resetAgentRun,
    resetWorkspace,
    resetPanel,
    resetToolbarTransientState,
  });
  return null;
}

afterEach(cleanup);

describe('E2E editor transient-state reset', () => {
  it('clears editor state and resets the toolbar separately', async () => {
    const trace: string[] = [];
    render(
      <Harness
        resetAgentRun={() => trace.push('agent-run')}
        resetWorkspace={() => trace.push('workspace')}
        resetPanel={() => trace.push('panel')}
        resetToolbarTransientState={() => trace.push('toolbar')}
      />,
    );

    await resetE2EEditorTransientState();

    expect(trace).toEqual(['agent-run', 'workspace', 'panel']);

    resetE2EEditorToolbarTransientState();
    expect(trace.at(-1)).toBe('toolbar');
  });
});
