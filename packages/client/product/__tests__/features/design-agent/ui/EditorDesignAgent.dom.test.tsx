import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  type DesignRunProductRuntimeV2,
} from '@/features/design-agent/DesignRunWorkspaceProvider';
import type { DesignRunSessionV2 } from '@/features/design-agent/designRunSession';
import type { DesignRunStartOptionsV2 } from '@/features/design-agent/ui/types';
import { DesignAgentSpace } from '@/features/editor/templates/primary/DesignAgentSpace';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { WorkSpaceHarness } from '../../../editor/templates/primary/_workSpaceHarness';
const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

function publishedStartOptions(): DesignRunStartOptionsV2 {
  return {
    policy: {
      schemaVersion: 1,
      policyVersion: 4,
      policyHash: digest('b'),
      policyDefaultsHash: digest('c'),
      budget: {
        wallClockMs: 60_000,
        providerAttempts: 3,
        generatedCandidates: 2,
        outputBytes: 1_000_000,
      },
      autonomyOptions: ['DRAFT'],
      latencyOptions: ['BALANCED'],
      diversityOptions: ['MEDIUM'],
      explanationOptions: ['EXPANDED'],
      maxEvidenceCount: 4,
    },
    destinations: [
      {
        optionId: 'artboard-1',
        label: 'New artboard',
        destination: { kind: 'NEW_ARTBOARD', parentId: null },
      },
    ],
  };
}

function session(): DesignRunSessionV2 {
  const state = {
    scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
    phase: 'IDLE' as const,
    requestId: null,
    runId: null,
    viewState: null,
    connectionStatus: null,
    pendingCommandIds: [],
    retryableCommandIds: [],
    lastCommandReceipt: null,
    viewCount: 1,
    viewReady: true,
    failure: null,
  };
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    start: vi.fn(),
    restore: vi.fn(),
    commandAvailability: () => ({ enabled: false, reason: 'RUN_UNAVAILABLE' }),
    dispatchCommand: vi.fn(),
    retryCommand: vi.fn(),
    acquireView: vi.fn(async () => undefined),
    disposeView: vi.fn(),
    disposeApplication: vi.fn(),
  };
}

function EditorAi() {
  const workSpace = useWorkSpace();
  return (
    <>
      <PrimaryToolbar forceAiOpen />
      {workSpace.open && workSpace.view.kind === 'design-agent' ? (
        <DesignAgentSpace />
      ) : null}
      <button onClick={workSpace.showTokens}>Tokens</button>
      <button onClick={workSpace.showDesignAgent}>AI</button>
    </>
  );
}

afterEach(cleanup);

describe('Editor design agent integration', () => {
  it('carries the toolbar draft into the real document panel and submits the selected design options', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn(() => true);
    const designSession = session();
    const presentation = {
      allowedCommands: [],
      evidence: {
        selected: [],
        available: [],
        onSelect: vi.fn(),
        onRemove: vi.fn(),
      },
      review: null,
      reviewArtifacts: null,
      startReadiness: { status: 'READY' as const, message: null },
      onRetryStartPolicy: vi.fn(),
      startOptions: publishedStartOptions(),
      canonicalSyncStatus: 'UNKNOWN' as const,
    };
    const runtime: DesignRunProductRuntimeV2 = {
      disposeApplication:vi.fn(async()=>{}),
      registry: {disposeApplication:vi.fn(async()=>{}), forDocument: () => designSession },
      bindDocument: () => ({
        getSnapshot: () => presentation,
        subscribe: () => () => undefined,
        start: onStart,
      }),
    };
    render(
      <DesignRunApplicationProvider runtime={runtime}>
        <DesignRunWorkspaceProvider
          workspaceId='workspace-1'
          documentId='document-1'
        >
          <WorkSpaceHarness>
            <EditorAi />
          </WorkSpaceHarness>
        </DesignRunWorkspaceProvider>
      </DesignRunApplicationProvider>,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Design a settings screen',
    );
    await user.click(screen.getByRole('button', { name: 'Send to AI' }));
    expect(screen.queryByRole('combobox', { name: 'AI model' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
    expect(onStart).toHaveBeenCalledOnce();
    await user.type(
      screen.getByRole('textbox', { name: 'Design request' }),
      'Create another settings screen',
    );
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'AI' }));
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Design request',
      }).value,
    ).toBe('Create another settings screen');

    expect(onStart).toHaveBeenCalledWith({
      prompt: 'Design a settings screen',
      evidenceIds: [],
      destination: { kind: 'NEW_ARTBOARD', parentId: null },
      autonomy: 'DRAFT',
      latencyPriority: 'BALANCED',
      requestedDiversity: 'MEDIUM',
      explanationDepth: 'EXPANDED',
    });
    expect(onStart.mock.calls[0]).toHaveLength(1);
  });
});
