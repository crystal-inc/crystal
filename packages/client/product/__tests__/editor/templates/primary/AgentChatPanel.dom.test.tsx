import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalFileDragEvent, PickedFile } from '@/platform/ClientHost';
import { AgentChatPanel } from '@/features/editor/templates/primary/AgentChatPanel';

const drag = vi.hoisted(() => ({
  listener: null as ((event: LocalFileDragEvent) => void) | null,
  addPickedFiles: vi.fn(),
}));
vi.mock('@/features/agent/context/AgentSessionContext', () => ({
  useAgentSessionService: () => ({ subscribeProjectChanges: () => () => {} }),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    files: {
      subscribeLocalFileDrag: async (
        listener: (event: LocalFileDragEvent) => void,
      ) => {
        drag.listener = listener;
        return () => {
          drag.listener = null;
        };
      },
    },
  }),
}));
vi.mock('@/features/editor/core/code-projects/useWorkspaceProjects', () => ({
  useWorkspaceProjects: () => ({
    projects: [],
    available: false,
    pending: false,
    error: null,
  }),
}));
vi.mock('@/features/agent/hooks/useAgentChat', () => ({
  useAgentChat: () => ({
    actions: { addPickedFiles: drag.addPickedFiles },
    meta: {},
    state: {},
  }),
}));
vi.mock('@/features/editor/ui/agent-chat/AgentChat', () => ({
  AgentChat: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
    Timeline: () => null,
    Composer: () => null,
    LookThumbnail: () => null,
  },
}));

afterEach(() => {
  cleanup();
  drag.listener = null;
  drag.addPickedFiles.mockClear();
  vi.restoreAllMocks();
});

describe('AgentChatPanel native file drop', () => {
  it('attaches only drops inside its viewport bounds and clears the highlight', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 600,
    } as DOMRect);
    const picked: PickedFile = {
      name: 'reference.png',
      toFile: async () => new File([], 'reference.png'),
    };
    render(
      <AgentChatPanel
        documentId='d1'
        sessionId={null}
        draftModelId={null}
        onOpenSession={vi.fn()}
        onNewChat={vi.fn()}
      />,
    );
    await waitFor(() => expect(drag.listener).not.toBeNull());
    act(() => drag.listener?.({ type: 'over', position: { x: 10, y: 10 } }));
    expect(
      screen.getByRole('status', { name: 'Drop files to attach' }),
    ).toBeTruthy();
    act(() =>
      drag.listener?.({
        type: 'drop',
        position: { x: 10, y: 10 },
        files: [],
        picked: [picked],
      }),
    );
    expect(drag.addPickedFiles).toHaveBeenCalledWith([picked]);
    expect(
      screen.queryByRole('status', { name: 'Drop files to attach' }),
    ).toBeNull();
    act(() =>
      drag.listener?.({
        type: 'drop',
        position: { x: 900, y: 10 },
        files: [],
        picked: [picked],
      }),
    );
    expect(drag.addPickedFiles).toHaveBeenCalledTimes(1);
    act(() => drag.listener?.({ type: 'over', position: { x: 10, y: 10 } }));
    act(() => drag.listener?.({ type: 'leave' }));
    expect(
      screen.queryByRole('status', { name: 'Drop files to attach' }),
    ).toBeNull();
  });
});
