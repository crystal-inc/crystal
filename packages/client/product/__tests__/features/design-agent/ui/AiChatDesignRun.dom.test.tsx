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
import { AiChatSpace } from '@/features/editor/ai-chat/AiChatSpace';
import { snapshot } from '../_eventFixtures';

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
    await user.type(
      screen.getByRole('textbox', { name: 'Design request' }),
      'Design a settings screen',
    );
    await user.keyboard('{Enter}');

    expect(onStart).toHaveBeenCalledWith({
      prompt: 'Design a settings screen',
      evidenceIds: [],
    });
    expect(onStart.mock.calls[0]).toHaveLength(1);
  });
});
