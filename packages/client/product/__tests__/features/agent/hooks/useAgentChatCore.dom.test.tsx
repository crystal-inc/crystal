import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentSessionModelOption,
  AgentSessionSummary,
} from '@repo/api-contracts';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import {
  useAgentChatCore,
  type UseAgentChatInput,
} from '@/features/agent/hooks/useAgentChatCore';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../_fakeAgentSessionService';

const editor = vi.hoisted(() => ({
  setSelection: vi.fn(),
  getNode: vi.fn((id: string) => (id === 'exists' ? { id } : undefined)),
}));
const documentSync = vi.hoisted(() => ({
  current: null as null | { waitForReady(documentId: string): Promise<void> },
}));
vi.mock(
  '@/features/editor/core/workspace/documentSync/DocumentSyncProvider',
  () => ({
    useDocumentSync: () => documentSync.current,
  }),
);
vi.mock('@/features/editor/core/hooks', () => ({
  usePages: () => ({ activePageId: 'page-1' }),
  useSelectedIds: () => ['exists'],
  useSceneGraph: () => ({ getNode: editor.getNode }),
  useSelectionActions: () => ({ setSelection: editor.setSelection }),
}));

let localDoc: Awaited<ReturnType<typeof WorkspaceTesting.open>>;
beforeEach(async () => {
  localDoc = await WorkspaceTesting.open({ workspaceId: 'doc-1' });
  setCurrentDoc(localDoc);
});
afterEach(async () => {
  setCurrentDoc(null);
  await localDoc.destroy();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  documentSync.current = null;
});

const session = (sessionId: string): AgentSessionSummary => ({
  sessionId,
  documentId: 'doc-1',
  model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
  title: 'Existing task',
  lastTurn: null,
  createdAt: new Date(0).toISOString(),
});

function setup(
  override: Partial<UseAgentChatInput> = {},
  sessions: readonly AgentSessionSummary[] = [],
  models?: readonly AgentSessionModelOption[],
) {
  const fake = createFakeAgentSessionService({
    sessions,
    ...(models ? { models } : {}),
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onOpenSession = vi.fn();
  const onNewChat = vi.fn();
  const input: UseAgentChatInput = {
    documentId: 'doc-1',
    sessionId: null,
    draftModelId: null,
    onOpenSession,
    onNewChat,
    ...override,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={fake.service}>
        {children}
      </AgentSessionProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(
    ({ value }: { value: UseAgentChatInput }) => useAgentChatCore(value),
    { initialProps: { value: input }, wrapper },
  );
  return { ...hook, fake, client, input, wrapper, onOpenSession, onNewChat };
}

describe('useAgentChatCore', () => {
  it('restores text and inline files after leaving and reopening a chat, isolated by document and session', () => {
    const h = setup({ sessionId: 's-existing' });
    act(() => {
      const [file] = h.result.current.actions.addPickedFiles([
        { name: 'brief.pdf', toFile: async () => new File([], 'brief.pdf') },
      ]);
      h.result.current.actions.setDraft(`Use [[attachment:${file.id}]] later`);
    });
    const saved = h.result.current.state;
    h.unmount();
    const reopen = (input: UseAgentChatInput) =>
      renderHook(() => useAgentChatCore(input), { wrapper: h.wrapper });
    const otherSession = reopen({ ...h.input, sessionId: 's-other' });
    expect(otherSession.result.current.state.draft).toBe('');
    expect(otherSession.result.current.state.attachments).toEqual([]);
    otherSession.unmount();
    const otherDocument = reopen({ ...h.input, documentId: 'doc-other' });
    expect(otherDocument.result.current.state.draft).toBe('');
    otherDocument.unmount();
    const restored = reopen(h.input);
    expect(restored.result.current.state.draft).toBe(saved.draft);
    expect(restored.result.current.state.attachments).toEqual(
      saved.attachments,
    );
    restored.unmount();
    h.fake.service.dispose();
  });

  it('keeps an explicitly emptied new-chat draft empty on return instead of restoring its initial text', () => {
    const h = setup({ initialDraft: 'Initial prompt' });
    act(() => h.result.current.actions.setDraft(''));
    h.unmount();
    const restored = renderHook(() => useAgentChatCore(h.input), {
      wrapper: h.wrapper,
    });
    expect(restored.result.current.state.draft).toBe('');
    restored.unmount();
    h.fake.service.dispose();
  });

  it('does not restore a successfully sent draft when returning to the chat', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    act(() => h.result.current.actions.setDraft('Send this'));
    await act(async () => {
      expect(await h.result.current.actions.send('Send this')).toBe(true);
    });
    h.unmount();
    const restored = renderHook(() => useAgentChatCore(h.input), {
      wrapper: h.wrapper,
    });
    expect(restored.result.current.state.draft).toBe('');
    expect(restored.result.current.state.attachments).toEqual([]);
    restored.unmount();
    h.fake.service.dispose();
  });

  it('accepts steering during an active response and releases sending after the RPC while preserving newer draft edits', async () => {
    const h = setup({ sessionId: 's-existing', initialDraft: 'Make it blue' }, [
      session('s-existing'),
    ]);
    h.fake.emit(
      's-existing',
      'active',
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Original',
        attachmentIds: ['original'],
      },
      { kind: 'turn.started', ordinal: 1 },
      { kind: 'message.delta', step: 0, attempt: 1, delta: 'Working' },
    );
    await waitFor(() => expect(h.result.current.state.running).toBe(true));
    act(() => h.result.current.actions.attachLink('https://blue.example/'));
    let accept!: (value: { turnId: string }) => void;
    vi.mocked(h.fake.service.sendMessage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve;
        }),
    );
    let sent!: Promise<boolean>;
    act(() => {
      sent = h.result.current.actions.send('Make it blue');
    });
    expect(h.result.current.state.sending).toBe(true);
    expect(await h.result.current.actions.send('duplicate')).toBe(false);
    act(() => h.result.current.actions.setDraft('Next follow-up'));
    h.fake.emit('s-existing', 'active', {
      kind: 'message.received',
      messageId: 'm1',
      text: 'Make it blue',
      attachmentIds: ['blue'],
    });
    await waitFor(() =>
      expect(h.result.current.state.turns[0]?.items).toContainEqual(
        expect.objectContaining({
          kind: 'user-message',
          text: 'Make it blue',
          attachmentCount: 1,
        }),
      ),
    );
    await act(async () => {
      accept({ turnId: 'active' });
      expect(await sent).toBe(true);
    });
    expect(h.result.current.state).toMatchObject({
      sending: false,
      running: true,
      draft: 'Next follow-up',
      attachments: [],
    });
    expect(h.result.current.state.turns).toHaveLength(1);
    expect(h.result.current.state.turns[0]?.items).toContainEqual(
      expect.objectContaining({ kind: 'text', text: 'Working' }),
    );
    vi.mocked(h.fake.service.sendMessage).mockResolvedValueOnce({
      turnId: 'active',
    });
    await act(async () => {
      expect(await h.result.current.actions.send('Next follow-up')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledTimes(2);
    act(() => h.result.current.actions.stop());
    expect(h.fake.service.cancelTurn).toHaveBeenCalledWith('active');
    h.fake.service.dispose();
  });

  it('sends a draft link with the first message and clears it only after acceptance', async () => {
    const h = setup({ initialDraft: 'Like this page' });
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    act(() =>
      h.result.current.actions.attachLink('https://stripe.com/pricing'),
    );
    expect(h.result.current.state.attachments).toEqual([
      expect.objectContaining({
        kind: 'link',
        url: 'https://stripe.com/pricing',
      }),
    ]);
    await act(async () => {
      expect(await h.result.current.actions.send('Like this page')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledWith({
      documentId: 'doc-1',
      sessionId: 's1',
      text: 'Like this page',
      editorContext: { pageId: 'page-1', selectedIds: ['exists'] },
      attachments: [
        expect.objectContaining({ url: 'https://stripe.com/pricing' }),
      ],
    });
    expect(h.result.current.state.attachments).toEqual([]);
    h.fake.service.dispose();
  });
  it('deduplicates pasted local files and delivers readable inline references with the original file', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    const file = {
      name: 'reference.png',
      localReference: {
        name: 'reference.png',
        path: '/Users/test/reference.png',
      },
      toFile: vi.fn(async () => new File([], 'reference.png')),
    };
    let id = '';
    act(() => {
      const first = h.result.current.actions.addPickedFiles([file]);
      const second = h.result.current.actions.addPickedFiles([file]);
      id = first[0].id;
      expect(second[0].id).toBe(id);
      h.result.current.actions.setDraft(`Use [[attachment:${id}]] here`);
    });
    expect(h.result.current.state.attachments).toHaveLength(1);
    await act(async () => {
      expect(
        await h.result.current.actions.send(h.result.current.state.draft),
      ).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Use [F1] here',
        attachments: [
          expect.objectContaining({ path: '/Users/test/reference.png' }),
        ],
      }),
    );
    expect(file.toFile).not.toHaveBeenCalled();
    expect(h.result.current.state.attachments).toEqual([]);
    expect(h.result.current.state.draft).toBe('');
    h.fake.service.dispose();
  });
  it('reconciles removal and undo from the editor without changing attachment identity', () => {
    const h = setup();
    let reference!: ReturnType<
      typeof h.result.current.actions.addPickedFiles
    >[number];
    act(() => {
      [reference] = h.result.current.actions.addPickedFiles([
        {
          name: 'photo.png',
          localReference: { path: '/Users/test/photo.png', name: 'photo.png' },
          toFile: async () => new File([], 'photo.png'),
        },
      ]);
    });
    act(() => h.result.current.actions.syncDraftAttachments([]));
    expect(h.result.current.state.attachments).toEqual([]);
    act(() => h.result.current.actions.syncDraftAttachments([reference]));
    expect(h.result.current.state.attachments).toEqual([reference]);
    h.fake.service.dispose();
  });

  it('restores attachment numbering order when undo brings back an earlier file', () => {
    const h = setup();
    let files: ReturnType<typeof h.result.current.actions.addPickedFiles> = [];
    act(() => {
      files = h.result.current.actions.addPickedFiles(
        ['first.pdf', 'second.pdf'].map((name) => ({
          name,
          toFile: async () => new File([], name),
        })),
      );
    });
    act(() => h.result.current.actions.syncDraftAttachments([files[1]]));
    act(() => h.result.current.actions.syncDraftAttachments(files));
    expect(h.result.current.state.attachments.map((file) => file.name)).toEqual(
      ['first.pdf', 'second.pdf'],
    );
    h.fake.service.dispose();
  });

  it('removes every inline reference when its attachment is removed', async () => {
    const h = setup();
    act(() => {
      const [file] = h.result.current.actions.addPickedFiles([
        { name: 'brief.pdf', toFile: async () => new File([], 'brief.pdf') },
      ]);
      h.result.current.actions.setDraft(
        `Use [[attachment:${file.id}]] and [[attachment:${file.id}]]`,
      );
      h.result.current.actions.removeAttachment(file.id);
    });
    expect(h.result.current.state.draft).toBe('Use  and ');
    expect(h.result.current.state.attachments).toEqual([]);
    h.fake.service.dispose();
  });

  it('creates a session with the draft model and editor context on first send', async () => {
    const h = setup({ initialDraft: 'Make a card' });
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    let accepted = false;
    await act(async () => {
      accepted = await h.result.current.actions.send('  Make a card  ');
    });
    expect(accepted).toBe(true);
    expect(h.fake.service.createSession).toHaveBeenCalledWith({
      documentId: 'doc-1',
      model: SCRIPTED_MODEL,
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledWith({
      documentId: 'doc-1',
      sessionId: 's1',
      text: 'Make a card',
      editorContext: { pageId: 'page-1', selectedIds: ['exists'] },
    });
    expect(h.onOpenSession).toHaveBeenCalledWith('s1');
    expect(h.result.current.state.draft).toBe('');
    h.fake.service.dispose();
  });

  it('keeps the first message pending until the document is available on the server', async () => {
    let release!: () => void;
    const waitForReady = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    documentSync.current = { waitForReady };
    const h = setup({ initialDraft: 'Make a card' });
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    let sent!: Promise<boolean>;
    act(() => {
      sent = h.result.current.actions.send('Make a card');
    });
    expect(waitForReady).toHaveBeenCalledWith('doc-1');
    expect(h.fake.service.createSession).not.toHaveBeenCalled();
    await act(async () => {
      release();
      expect(await sent).toBe(true);
    });
    expect(h.fake.service.createSession).toHaveBeenCalledOnce();
    h.fake.service.dispose();
  });

  it('keeps edits typed while a send is pending', async () => {
    let resolveSend!: (value: { turnId: string }) => void;
    const h = setup({ sessionId: 's-existing', initialDraft: 'first' }, [
      session('s-existing'),
    ]);
    vi.mocked(h.fake.service.sendMessage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    let sent!: Promise<boolean>;
    act(() => {
      sent = h.result.current.actions.send('first');
    });
    act(() => h.result.current.actions.setDraft('new edit'));
    await act(async () => {
      resolveSend({ turnId: 't1' });
      await sent;
    });
    expect(h.result.current.state.draft).toBe('new edit');
    h.fake.service.dispose();
  });

  it('keeps the referenced file when text changes during a pending send', async () => {
    let resolveSend!: (value: { turnId: string }) => void;
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    act(() =>
      h.result.current.actions.addPickedFiles([
        {
          name: 'reference.png',
          localReference: {
            name: 'reference.png',
            path: '/Users/test/reference.png',
          },
          toFile: async () => new File([], 'reference.png'),
        },
      ]),
    );
    const attachment = h.result.current.state.attachments[0]!;
    const first = `Use [[attachment:${attachment.id}]]`;
    act(() => h.result.current.actions.setDraft(first));
    vi.mocked(h.fake.service.sendMessage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    let sent!: Promise<boolean>;
    act(() => {
      sent = h.result.current.actions.send(first);
    });
    const next = `${first} with a blue background`;
    act(() => h.result.current.actions.setDraft(next));
    await act(async () => {
      resolveSend({ turnId: 't1' });
      expect(await sent).toBe(true);
    });
    expect(h.result.current.state.draft).toBe(next);
    expect(h.result.current.state.attachments).toEqual([attachment]);
    await act(async () => {
      await h.result.current.actions.send(next);
    });
    expect(
      vi.mocked(h.fake.service.sendMessage).mock.calls.at(-1)?.[0],
    ).toMatchObject({
      text: expect.stringContaining('with a blue background'),
      attachments: expect.arrayContaining([
        expect.objectContaining({
          id: attachment.id,
          path: '/Users/test/reference.png',
        }),
      ]),
    });
    h.fake.service.dispose();
  });

  it('keeps attachments added while an earlier message is pending', async () => {
    let resolveSend!: (value: { turnId: string }) => void;
    const h = setup({ sessionId: 's-existing', initialDraft: 'first' }, [
      session('s-existing'),
    ]);
    act(() => h.result.current.actions.attachLink('https://first.example/'));
    vi.mocked(h.fake.service.sendMessage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    let sent!: Promise<boolean>;
    act(() => {
      sent = h.result.current.actions.send('first');
    });
    act(() => h.result.current.actions.attachLink('https://second.example/'));
    await act(async () => {
      resolveSend({ turnId: 't1' });
      await sent;
    });
    expect(h.result.current.state.attachments.map((item) => item.url)).toEqual([
      'https://first.example/',
      'https://second.example/',
    ]);
    h.fake.service.dispose();
  });

  it('keeps the newly pinned model selected after the draft remounts as a session while its list refresh is pending', async () => {
    const secondModel = {
      ...SCRIPTED_MODEL,
      id: 'crystal:second',
      displayName: 'Second model',
    };
    const h = setup(
      { draftModelId: secondModel.id },
      [],
      [SCRIPTED_MODEL, secondModel],
    );
    await waitFor(() =>
      expect(h.result.current.state.selectedModelId).toBe(secondModel.id),
    );
    let resolveSessions!: (sessions: readonly AgentSessionSummary[]) => void;
    vi.mocked(h.fake.service.listSessions).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSessions = resolve;
        }),
    );
    await act(async () => {
      expect(await h.result.current.actions.send('Make a card')).toBe(true);
    });
    h.unmount();
    const opened = renderHook(
      () =>
        useAgentChatCore({ ...h.input, sessionId: 's1', draftModelId: null }),
      { wrapper: h.wrapper },
    );
    expect(opened.result.current.state.selectedModelId).toBe(secondModel.id);
    await act(async () => {
      resolveSessions([
        {
          ...session('s1'),
          model: { id: secondModel.id, executionLocation: 'crystal' },
        },
      ]);
    });
    expect(opened.result.current.state.selectedModelId).toBe(secondModel.id);
    h.fake.service.dispose();
  });

  it('retains the draft when the server refuses a second active turn', async () => {
    const h = setup({ sessionId: 's-existing', initialDraft: 'follow-up' }, [
      session('s-existing'),
    ]);
    vi.mocked(h.fake.service.sendMessage).mockRejectedValueOnce(
      new Error('Conversation already has a nonterminal turn'),
    );
    let accepted = true;
    await act(async () => {
      accepted = await h.result.current.actions.send('follow-up');
    });
    expect(accepted).toBe(false);
    expect(h.result.current.state.draft).toBe('follow-up');
    expect(
      h.result.current.state.notices.some(
        (notice) => notice.id === 'submission:failed',
      ),
    ).toBe(true);
    h.fake.service.dispose();
  });

  it('stops the active turn and retries its original text after cancellation', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    h.fake.emit('s-existing', 't-original', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'make a logo',
      attachmentIds: ['attachment-1'],
    });
    await waitFor(() => expect(h.result.current.state.running).toBe(true));
    act(() => h.result.current.actions.stop());
    expect(h.fake.service.cancelTurn).toHaveBeenCalledWith('t-original');
    h.fake.emit('s-existing', 't-original', { kind: 'turn.cancelled' });
    await waitFor(() =>
      expect(h.result.current.meta.retryableTurnId).toBe('t-original'),
    );
    await act(async () => {
      expect(await h.result.current.actions.retryTurn('t-original')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledWith({
      documentId: 'doc-1',
      sessionId: 's-existing',
      text: 'make a logo',
      editorContext: { pageId: 'page-1', selectedIds: ['exists'] },
      attachmentIds: ['attachment-1'],
    });
    h.fake.service.dispose();
  });

  it('opens a new draft when another model is selected and filters missing layers', async () => {
    const h = setup();
    await waitFor(() =>
      expect(h.result.current.state.selectedModelId).toBe(SCRIPTED_MODEL.id),
    );
    act(() => h.result.current.actions.selectModel('other-model'));
    expect(h.onNewChat).toHaveBeenCalledWith('other-model');
    act(() => h.result.current.actions.selectLayers(['missing', 'exists']));
    expect(editor.setSelection).toHaveBeenCalledWith([
      { kind: 'node', nodeId: 'exists' },
    ]);
    h.fake.service.dispose();
  });
});

it.each(['replacement', 'closed'] as const)(
  'does not adopt the %s editor after pending document readiness',
  async (next) => {
    const original = await WorkspaceTesting.open({ workspaceId: 'doc-1' });
    const retire = bindWorkspaceEditAuthority(
      original,
      createWorkspaceEditAuthority({
        capabilities: { canView: true, canEdit: true },
        authorizationVersion: 'original',
      }),
    );
    setCurrentDoc(original);
    let release!: () => void;
    documentSync.current = {
      waitForReady: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    };
    const h = setup();
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    let pending!: Promise<boolean>;
    act(() => {
      pending = h.result.current.actions.send('Queued original');
    });
    retire();
    const replacement =
      next === 'replacement'
        ? await WorkspaceTesting.open({ workspaceId: 'doc-1' })
        : null;
    if (replacement)
      bindWorkspaceEditAuthority(
        replacement,
        createWorkspaceEditAuthority({
          capabilities: { canView: true, canEdit: true },
          authorizationVersion: 'replacement',
        }),
      );
    setCurrentDoc(replacement);
    try {
      await act(async () => {
        release();
        expect(await pending).toBe(false);
      });
      expect(h.fake.service.createSession).not.toHaveBeenCalled();
      expect(h.fake.service.sendMessage).not.toHaveBeenCalled();
      expect(h.onOpenSession).not.toHaveBeenCalled();
    } finally {
      h.unmount();
      h.fake.service.dispose();
      setCurrentDoc(null);
      await original.destroy();
      await replacement?.destroy();
    }
  },
);
