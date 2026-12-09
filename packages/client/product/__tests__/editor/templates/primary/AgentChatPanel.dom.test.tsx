import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalFileDragEvent, PickedFile } from '@/platform/ClientHost';
import { AgentChatPanel } from '@/features/editor/templates/primary/AgentChatPanel';

const drag = vi.hoisted(() => ({
  listener: null as ((event: LocalFileDragEvent) => void) | null,
  addPickedFiles: vi.fn(),
  native: true,
  attachmentsAvailable: true,
}));
vi.mock('@/features/agent/context/AgentSessionContext', () => ({
  useAgentSessionService: () => ({ subscribeProjectChanges: () => () => {} }),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    files: drag.native
      ? {
          subscribeLocalFileDrag: async (
            listener: (event: LocalFileDragEvent) => void,
          ) => {
            drag.listener = listener;
            return () => {
              drag.listener = null;
            };
          },
        }
      : {},
  }),
}));
vi.mock(
  '@/features/editor/core/code-projects/mutations/useWorkspaceProjects',
  () => ({
    useWorkspaceProjects: () => ({
      projects: [],
      available: false,
      pending: false,
      error: null,
    }),
  }),
);
vi.mock('@/features/agent/hooks/useAgentChat', () => ({
  useAgentChat: () => ({
    actions: { addPickedFiles: drag.addPickedFiles },
    meta: {},
    state: { attachmentsAvailable: drag.attachmentsAvailable },
  }),
}));
vi.mock('@/features/editor/ui/agent-chat/AgentChat', () => ({
  AgentChat: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
    Timeline: () => <p>Chat message</p>,
    Composer: () => null,
    LookThumbnail: () => null,
  },
}));

afterEach(() => {
  cleanup();
  drag.listener = null;
  drag.addPickedFiles.mockClear();
  drag.native = true;
  drag.attachmentsAvailable = true;
  Reflect.deleteProperty(document, 'elementFromPoint');
  vi.restoreAllMocks();
});

it('highlights the entire chat and accepts file drops on its header', async () => {
  drag.native = false;
  const props = {
    documentId: 'd1',
    sessionId: null,
    draftModelId: null,
    onOpenSession: vi.fn(),
    onNewChat: vi.fn(),
    header: <header>Pricing page</header>,
  };
  const { rerender } = render(<AgentChatPanel {...props} />);
  const panel = screen.getByRole('region', { name: 'AI conversation' });
  const header = screen.getByText('Pricing page');
  const message = screen.getByText('Chat message');
  fireEvent.dragEnter(message, { dataTransfer: { types: ['text/plain'] } });
  expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(false);

  const file = new File(['image'], 'reference.png', { type: 'image/png' });
  const dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' };
  fireEvent.dragEnter(header, { dataTransfer });
  expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(true);
  expect(screen.queryByText('Drop files to attach')).toBeNull();
  fireEvent(
    message,
    new MouseEvent('dragleave', {
      bubbles: true,
      relatedTarget: header,
    }),
  );
  expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(true);
  expect(fireEvent.dragOver(message, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe('copy');

  expect(fireEvent.drop(header, { dataTransfer })).toBe(false);
  expect(drag.addPickedFiles).toHaveBeenCalledOnce();
  const [picked] = drag.addPickedFiles.mock.calls[0]![0] as PickedFile[];
  expect(picked?.name).toBe('reference.png');
  await expect(picked?.toFile()).resolves.toBe(file);
  expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(false);

  drag.attachmentsAvailable = false;
  rerender(<AgentChatPanel {...props} />);
  fireEvent.dragOver(message, { dataTransfer });
  expect(dataTransfer.dropEffect).toBe('none');
  expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(false);
  fireEvent.drop(message, { dataTransfer });
  expect(drag.addPickedFiles).toHaveBeenCalledOnce();
});

describe('AgentChatPanel native file drop', () => {
  it('claims drops only when the visible chat owns the hit target', async () => {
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
    const panel = screen.getByRole('region', { name: 'AI conversation' });
    const hit = vi.fn((x: number) => (x >= 700 ? panel : document.body));
    Object.defineProperty(document, 'elementFromPoint', {
      value: hit,
      configurable: true,
    });
    act(() => drag.listener?.({ type: 'over', position: { x: 820, y: 120 } }));
    expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(true);
    await act(async () =>
      drag.listener?.({
        type: 'drop',
        position: { x: 840, y: 140 },
        pickFiles: async () => [picked],
      }),
    );
    expect(drag.addPickedFiles).toHaveBeenCalledWith([picked]);
    expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(false);
    await act(async () =>
      drag.listener?.({
        type: 'drop',
        position: { x: 410, y: 60 },
        pickFiles: async () => [picked],
      }),
    );
    panel.setAttribute('inert', '');
    const pickFiles = vi.fn(async () => [picked]);
    act(() =>
      drag.listener?.({
        type: 'drop',
        position: { x: 840, y: 140 },
        pickFiles,
      }),
    );
    expect(pickFiles).not.toHaveBeenCalled();
    expect(drag.addPickedFiles).toHaveBeenCalledTimes(1);
    panel.removeAttribute('inert');
    act(() => drag.listener?.({ type: 'over', position: { x: 820, y: 120 } }));
    act(() => drag.listener?.({ type: 'leave' }));
    expect(panel.hasAttribute('data-chat-file-drop-active')).toBe(false);
  });
});
