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

vi.mock('@/features/editor/core/hooks/useCanvasState', async (importOriginal) => {
  const { createSceneSelection } = await import('@/features/editor/core/selection/sceneSelection');
  const ports = {
    page: { getState: () => ({ activePageId: 'page-1' }) },
    selection: {
      getState: () => ({
        selection: createSceneSelection(
          editorSelection.selectedIds.map((nodeId) => ({ kind: 'node', nodeId })),
        ),
      }),
    },
  };
  return {
    ...await importOriginal<typeof import('@/features/editor/core/hooks/useCanvasState')>(),
    useCanvasPorts: () => ports,
  };
});
vi.mock('@/features/editor/core/hooks', () => ({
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
  let undoable = ['t1'];
  vi.mocked(fake.service.listUndoableTurns).mockImplementation(
    async () => undoable,
  );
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
  return {
    fake,
    client,
    mount,
    setUndoable(ids: string[]) {
      undoable = ids;
    },
  };
}

describe('useAgentChat durable Undo', () => {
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
      editorContext: { mode: 'design', pageId: 'page-1', selectedIds: [] },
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
  it('refreshes server eligibility when a streamed turn becomes terminal', async () => {
    const h = setup();
    h.setUndoable([]);
    const hook = h.mount();
    await waitFor(() =>
      expect(h.fake.service.listUndoableTurns).toHaveBeenCalledTimes(1),
    );
    h.fake.emit('s1', 't1', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Dodaj kartę',
      attachmentIds: [],
    });
    h.setUndoable(['t1']);
    h.fake.emit('s1', 't1', { kind: 'turn.completed' });
    await waitFor(() =>
      expect(hook.result.current.meta.undoableTurnIds.has('t1')).toBe(true),
    );
    expect(h.fake.service.listUndoableTurns).toHaveBeenCalledTimes(2);
    h.fake.service.dispose();
  });

  it('loads server eligibility again after a remount', async () => {
    const h = setup();
    const first = h.mount();
    await waitFor(() =>
      expect(first.result.current.meta.undoableTurnIds.has('t1')).toBe(true),
    );
    first.unmount();
    const second = h.mount();
    await waitFor(() =>
      expect(second.result.current.meta.undoableTurnIds.has('t1')).toBe(true),
    );
    expect(h.fake.service.listUndoableTurns).toHaveBeenCalled();
    h.fake.service.dispose();
  });

  it('removes Undo when a replayed event arrives from another tab', async () => {
    const h = setup();
    const hook = h.mount();
    await waitFor(() =>
      expect(hook.result.current.meta.undoableTurnIds.has('t1')).toBe(true),
    );
    h.setUndoable([]);
    h.fake.emit('s1', 't1', {
      kind: 'turn.undone',
      result: 'undone',
      reverted: 1,
      skipped: 0,
    });
    await waitFor(() =>
      expect(hook.result.current.meta.undoableTurnIds.has('t1')).toBe(false),
    );
    await waitFor(() =>
      expect(h.fake.service.listUndoableTurns).toHaveBeenCalledTimes(2),
    );
    h.fake.service.dispose();
  });

  it.each([
    [
      { result: 'partial', reverted: 1, skipped: 2 } as const,
      'agent-undo:partial',
      false,
    ],
    [
      { result: 'conflict', reverted: 0, skipped: 2 } as const,
      'agent-undo:conflict',
      true,
    ],
    [
      { result: 'already-undone', reverted: 1, skipped: 0 } as const,
      'agent-undo:already-undone',
      false,
    ],
    [
      { result: 'no-writes', reverted: 0, skipped: 0 } as const,
      'agent-undo:no-writes',
      false,
    ],
  ])(
    'uses server result %o for the notice and eligibility',
    async (serverResult, noticeId, remains) => {
      const h = setup();
      vi.mocked(h.fake.service.undoTurn).mockResolvedValueOnce(serverResult);
      const hook = h.mount();
      await waitFor(() =>
        expect(hook.result.current.meta.undoableTurnIds.has('t1')).toBe(true),
      );
      h.setUndoable(remains ? ['t1'] : []);
      await act(async () => {
        await hook.result.current.actions.undoTurn('t1');
      });
      expect(
        hook.result.current.state.notices.some(
          (notice) => notice.id === noticeId,
        ),
      ).toBe(true);
      await waitFor(() =>
        expect(hook.result.current.meta.undoableTurnIds.has('t1')).toBe(
          remains,
        ),
      );
      h.fake.service.dispose();
    },
  );

  it('keeps eligibility and offers retry after an RPC error', async () => {
    const h = setup();
    vi.mocked(h.fake.service.undoTurn).mockRejectedValueOnce(
      new Error('offline'),
    );
    const hook = h.mount();
    await waitFor(() =>
      expect(hook.result.current.meta.undoableTurnIds.has('t1')).toBe(true),
    );
    await act(async () => {
      await hook.result.current.actions.undoTurn('t1');
    });
    expect(hook.result.current.meta.undoableTurnIds.has('t1')).toBe(true);
    expect(hook.result.current.state.notices).toContainEqual(
      expect.objectContaining({ id: 'agent-undo:failed', severity: 'error' }),
    );
    await act(async () => {
      await hook.result.current.actions.undoTurn('t1');
    });
    expect(h.fake.service.undoTurn).toHaveBeenCalledTimes(2);
    h.fake.service.dispose();
  });
});
