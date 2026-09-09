import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  type DesignRunProductRuntimeV2,
} from '@/features/design-agent/DesignRunWorkspaceProvider';
import { createDesignRunViewState } from '@/features/design-agent/designRunReducer';
import type { DesignRunSessionV2 } from '@/features/design-agent/designRunSession';
import type { DesignRunStartOptionsV2 } from '@/features/design-agent/ui/types';
import { AiChatSpace } from '@/features/editor/ai-chat/AiChatSpace';
import { snapshot } from '../_eventFixtures';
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

async function stateEveryRequiredChoice(
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Destination' }),
    'artboard-1',
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Autonomy' }),
    'DRAFT',
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Latency priority' }),
    'BALANCED',
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Diversity' }),
    'MEDIUM',
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Explanation depth' }),
    'EXPANDED',
  );
}


const task: AiTask = {
  id: 'task-1',
  title: 'Design task',
  selectedModel: 'chat-model-1',
  messages: [],
};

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
  void createDesignRunViewState(snapshot());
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

afterEach(cleanup);

describe('AiChatSpace design run integration', () => {
  it('keeps chat model selection separate and never passes the model into design start', async () => {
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
      startOptions: publishedStartOptions(),
      canonicalSyncStatus: 'UNKNOWN' as const,
    };
    const runtime: DesignRunProductRuntimeV2 = {
      registry: { forDocument: () => designSession },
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
          <AiChatSpace
            task={task}
            availableModels={[
              { id: 'chat-model-1', displayName: 'Chat Model One' },
              { id: 'chat-model-2', displayName: 'Chat Model Two' },
            ]}
            onSelectModel={vi.fn()}
            onRecordPrompt={vi.fn()}
          />
        </DesignRunWorkspaceProvider>
      </DesignRunApplicationProvider>,
    );

    expect(screen.getByText('Chat model')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'AI model' })).toBeTruthy();
    await stateEveryRequiredChoice(user);
    await user.type(
      screen.getByRole('textbox', { name: 'Design request' }),
      'Design a settings screen',
    );
    await user.keyboard('{Enter}');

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
