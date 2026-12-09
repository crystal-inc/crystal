import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentChat } from '@/features/agent/hooks/useAgentChat';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../_fakeAgentSessionService';

const editorSelection = vi.hoisted<{ selectedIds: readonly string[] }>(() => ({
  selectedIds: [],
}));

vi.mock('@/features/editor/core/hooks', () => ({
  usePages: () => ({ activePageId: 'page-1' }),
  useSelectedIds: () => editorSelection.selectedIds,
  useSceneGraph: () => null,
  useSelectionActions: () => ({ setSelection: vi.fn() }),
}));
vi.mock(
  '@/features/editor/core/workspace/WorkspaceDocContext',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceDocContext')
    >()),
    useWorkspaceDoc: () => ({
      getPages: () => [],
      getPage: () => undefined,
      createNodePageLookup: () => () => [],
    }),
  }),
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  editorSelection.selectedIds = [];
});

const session: AgentSessionSummary = {
  sessionId: 's1',
  documentId: 'doc-1',
  model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
  title: 'Chat',
  lastTurn: null,
  createdAt: new Date(0).toISOString(),
};

function setup() {
  const fake = createFakeAgentSessionService({ sessions: [session] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={fake.service}>
        {children}
      </AgentSessionProvider>
    </QueryClientProvider>
  );
  const input = {
    documentId: 'doc-1',
    sessionId: 's1',
    draftModelId: null,
    onOpenSession: vi.fn(),
    onNewChat: vi.fn(),
  };
  const mount = () => renderHook(() => useAgentChat(input), { wrapper });
  return { fake, mount };
}

describe('useAgentChat', () => {
  it('does not reinterpret a stored foreign reference as the current page selection', async () => {
    editorSelection.selectedIds = ['exists'];
    const h = setup();
    const hook = h.mount();
    const text =
      '[Foreign hero](crystal-node:exists?documentId=foreign-workspace&pageId=foreign-page)';
    await act(async () => {
      expect(await hook.result.current.actions.send(text)).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledWith({
      documentId: 'doc-1',
      sessionId: 's1',
      text,
      editorContext: { pageId: 'page-1', selectedIds: [] },
    });
    h.fake.service.dispose();
  });

  it('explains when a child frame is no longer in the document', () => {
    const h = setup();
    const hook = h.mount();
    act(() => hook.result.current.actions.zoomToFrame('deleted-frame'));
    expect(hook.result.current.state.notices).toContainEqual(
      expect.objectContaining({ id: 'agent-frame:gone' }),
    );
    h.fake.service.dispose();
  });

  it('shows a completed turn and replays its history without querying undo eligibility', async () => {
    const h = setup();
    const hook = h.mount();
    await act(async () => {
      h.fake.emit('s1', 't1', {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Add a card',
        attachmentIds: [],
      });
      h.fake.emit('s1', 't1', { kind: 'turn.completed' });
    });
    await waitFor(() =>
      expect(hook.result.current.state.turns[0]).toMatchObject({
        turnId: 't1',
        phase: 'completed',
      }),
    );
    await act(async () => {
      h.fake.emit('s1', 't1', {
        kind: 'turn.undone',
        result: 'undone',
        reverted: 1,
        skipped: 0,
      });
    });
    hook.unmount();
    const replay = h.mount();
    await waitFor(() =>
      expect(replay.result.current.state.turns[0]).toMatchObject({
        turnId: 't1',
        outcome: null,
      }),
    );
    replay.unmount();
    h.fake.service.dispose();
  });
});
