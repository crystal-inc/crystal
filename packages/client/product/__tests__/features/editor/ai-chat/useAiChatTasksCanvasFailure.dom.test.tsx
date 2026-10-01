import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { CANVAS_WORK_FAILURE } from '@/features/ai-agent/domain/aiNotices';
import type { EditorConversationPersistence } from '@/features/conversations';
import { useAiChatTasks } from '@/features/editor/ai-chat/useAiChatTasks';
import { renderWithDoc } from '../../../_test-utils';

vi.mock('@/shared/api/client', () => ({
  apiClient: { ai: { stopNode: vi.fn(async () => false) } },
}));

const MODELS: readonly AgentModelSummary[] = [
  {
    id: 'crystal:google-vertex:gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    executionLocation: 'crystal',
    availability: 'available',
  },
];
const task: AiTask = {
  id: 'conversation-1',
  title: 'Canvas conversation',
  selectedModel: MODELS[0]!.id,
  messages: [],
};
const scopeOpened: SpecializedWorkScopeOpenedEvent = {
  kind: 'specialized-work.scope-opened',
  capability: 'executor-capability-12345678901234567890' as never,
  scope: {
    conversationId: task.id,
    workspaceId: 'workspace-1',
    rootRunId: 'run-1',
    target: { kind: 'canvas', canvasTargetId: 'page-1' },
  },
};

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function Harness({
  persistence,
  connectCanvasWorkScope,
}: Readonly<{
  persistence: EditorConversationPersistence;
  connectCanvasWorkScope: () => Promise<void>;
}>) {
  const tasks = useAiChatTasks({
    availableModels: MODELS,
    conversationPersistence: persistence,
    connectCanvasWorkScope,
  });
  const state = tasks.agentRun(task.id).state;
  return (
    <>
      <ul aria-label='run diagnostics'>
        {(state.kind === 'idle' ? [] : (state.projection?.diagnostics ?? [])).map(
          (diagnostic) => (
            <li key={diagnostic.code}>{diagnostic.message}</li>
          ),
        )}
      </ul>
      <button
        type='button'
        onClick={() => void tasks.sendMessage(task.id, 'Zaprojektuj ekran')}
      >
        Send
      </button>
    </>
  );
}

it('tells the user when the canvas executor fails instead of dropping the error', async () => {
  let releaseTurn!: () => void;
  const persistence: EditorConversationPersistence = {
    initialTasks: [task],
    selectedConversationId: task.id,
    sendMessage: vi.fn(async (_task, text, onAccepted, onEvent, onScopeOpened) => {
      onAccepted?.({
        ...task,
        messages: [{ id: 'user-1', turnId: 'turn-1', role: 'user', content: text }],
      });
      onEvent?.({ kind: 'run.opened', runId: 'run-1' as never, rootNodeId: 'root-1' as never });
      onScopeOpened?.(scopeOpened);
      await new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      return task;
    }),
    rename: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  };
  const { user } = await renderWithDoc(
    <Harness
      persistence={persistence}
      connectCanvasWorkScope={() =>
        Promise.reject(new Error('settlement rejected'))
      }
    />,
  );

  await user.click(screen.getByRole('button', { name: 'Send' }));

  const diagnostics = screen.getByRole('list', { name: 'run diagnostics' });
  await waitFor(() => expect(diagnostics.textContent).toBe(CANVAS_WORK_FAILURE));
  expect(diagnostics.textContent).not.toContain('settlement rejected');
  releaseTurn();
});
