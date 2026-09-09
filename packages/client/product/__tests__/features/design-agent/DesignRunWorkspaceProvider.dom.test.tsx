import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { DesignRunSessionV2 } from '@/features/design-agent/designRunSession';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  type DesignRunProductRuntimeV2,
} from '@/features/design-agent/DesignRunWorkspaceProvider';
import { AiChatSpace } from '@/features/editor/ai-chat/AiChatSpace';

const TASK: AiTask = {
  id: 'task-1',
  title: 'Design task',
  selectedModel: 'chat-model-1',
  messages: [],
};

function createSession(): DesignRunSessionV2 {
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
    viewCount: 0,
    viewReady: false,
    failure: null,
  };
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    start: vi.fn(),
    restore: vi.fn(async () => state),
    commandAvailability: () => ({ enabled: false, reason: 'RUN_UNAVAILABLE' }),
    dispatchCommand: vi.fn(),
    retryCommand: vi.fn(),
    acquireView: vi.fn(async () => undefined),
    disposeView: vi.fn(),
    disposeApplication: vi.fn(),
  };
}

function createRuntime(session: DesignRunSessionV2): DesignRunProductRuntimeV2 {
  const snapshot = {
    allowedCommands: [],
    evidence: {
      selected: [],
      available: [],
      onSelect: vi.fn(),
      onRemove: vi.fn(),
    },
    review: null,
    reviewArtifacts: null,
    startOptions: null,
    canonicalSyncStatus: 'UNKNOWN' as const,
  };
  return {
    registry: { forDocument: vi.fn(() => session) },
    bindDocument: vi.fn(() => ({
      getSnapshot: () => snapshot,
      subscribe: () => () => undefined,
      start: vi.fn(() => true),
    })),
  };
}

function Chat({ taskId }: Readonly<{ taskId: string }>) {
  return (
    <AiChatSpace
      key={taskId}
      task={{ ...TASK, id: taskId }}
      availableModels={[{ id: 'chat-model-1', displayName: 'Chat Model One' }]}
      onSelectModel={vi.fn()}
      onRecordPrompt={vi.fn()}
    />
  );
}

function Harness({
  runtime,
  taskId,
}: Readonly<{
  runtime: DesignRunProductRuntimeV2 | null;
  taskId: string;
}>) {
  return (
    <DesignRunApplicationProvider runtime={runtime}>
      <DesignRunWorkspaceProvider
        workspaceId='workspace-1'
        documentId='document-1'
      >
        <Chat taskId={taskId} />
      </DesignRunWorkspaceProvider>
    </DesignRunApplicationProvider>
  );
}

afterEach(cleanup);

describe('DesignRunWorkspaceProvider', () => {
  it('owns one document session while keyed chat views remount', async () => {
    const session = createSession();
    const runtime = createRuntime(session);
    const view = render(<Harness runtime={runtime} taskId='task-1' />);

    await waitFor(() => {
      expect(session.acquireView).toHaveBeenCalledOnce();
      expect(session.restore).toHaveBeenCalledOnce();
    });
    expect(screen.getByRole('region', { name: 'Design run' })).toBeTruthy();

    view.rerender(<Harness runtime={runtime} taskId='task-2' />);

    expect(runtime.registry.forDocument).toHaveBeenCalledOnce();
    expect(runtime.bindDocument).toHaveBeenCalledOnce();
    expect(session.acquireView).toHaveBeenCalledOnce();
    expect(session.disposeView).not.toHaveBeenCalled();
    expect(session.disposeApplication).not.toHaveBeenCalled();

    view.unmount();
    expect(session.disposeView).toHaveBeenCalledOnce();
    expect(session.disposeApplication).not.toHaveBeenCalled();
  });

  it('fails closed without an authenticated product runtime', () => {
    render(<Harness runtime={null} taskId='task-1' />);

    expect(screen.queryByRole('region', { name: 'Design run' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
  });
});
