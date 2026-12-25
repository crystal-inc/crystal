import { pickFiles } from '../../../_setup/clientHost';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';
import {
  createAgentSessionService,
  type AgentSessionService,
} from '@/features/agent/application/agentSessionService';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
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
  AgentCatalog,
  AgentSessionModelOption,
  AgentSessionSummary,
} from '@repo/api-contracts';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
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
  activePageId: 'page-1',
  selectedIds: ['exists'],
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
  usePages: () => ({ activePageId: editor.activePageId }),
  useSelectedIds: () => editor.selectedIds,
  useSceneGraph: () => ({ getNode: editor.getNode }),
  useSelectionActions: () => ({ setSelection: editor.setSelection }),
}));

// A pass-through spy: what the hook tells the chat view about the session's agent.
const chatView = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('@/features/agent/domain/agentChatView', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('@/features/agent/domain/agentChatView')
    >();
  return {
    ...original,
    buildAgentChatView: (
      input: Parameters<typeof original.buildAgentChatView>[0],
    ) => {
      chatView.calls.push(input.sessionAgent);
      return original.buildAgentChatView(input);
    },
  };
});

let localDoc: Awaited<ReturnType<typeof WorkspaceTesting.open>>;
beforeEach(async () => {
  editor.activePageId = 'page-1';
  editor.selectedIds = ['exists'];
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
  providedService?: AgentSessionService,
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
  let currentService = providedService ?? fake.service;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={currentService}>
        {children}
      </AgentSessionProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(
    ({ value }: { value: UseAgentChatInput }) => useAgentChatCore(value),
    { initialProps: { value: input }, wrapper },
  );
  return {
    ...hook,
    fake,
    client,
    input,
    wrapper,
    onOpenSession,
    onNewChat,
    changeService: (service: AgentSessionService) => {
      currentService = service;
    },
  };
}

describe('useAgentChatCore', () => {
  it('asks for action, with no composer notice, when the session’s model is signed out', async () => {
    const signedOut = {
      id: 'device:claude-code-cli:sonnet',
      displayName: 'Claude Sonnet',
      executionLocation: 'device',
      availability: 'unavailable',
      unavailableReason: 'agent.provider-not-authenticated',
    } as AgentSessionModelOption;
    const h = setup(
      { sessionId: 's-existing' },
      [
        {
          ...session('s-existing'),
          model: { id: signedOut.id, executionLocation: 'device' },
        },
      ],
      [signedOut],
    );
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    await waitFor(() =>
      expect(h.result.current.state.modelNeedsAction).toBe(true),
    );
    expect(h.result.current.state.selectedModelId).toBe(signedOut.id);
    expect(h.result.current.state.notices).toEqual([]);
  });

  describe('names the session’s agent as the picker does', () => {
    const signedOut = {
      id: 'device:claude-code-cli:sonnet',
      displayName: 'Claude Sonnet',
      executionLocation: 'device',
      availability: 'unavailable',
      unavailableReason: 'agent.provider-not-authenticated',
    } as AgentSessionModelOption;
    const signedOutSession = (
      catalog?: AgentCatalog,
    ): ReturnType<typeof setup> => {
      chatView.calls = [];
      const h = setup(
        { sessionId: 's-existing' },
        [
          {
            ...session('s-existing'),
            model: { id: signedOut.id, executionLocation: 'device' },
          },
        ],
        [signedOut],
      );
      if (catalog)
        act(() =>
          h.fake.service.queries.client.setQueryData(
            agentQueryKeys.catalog(),
            catalog,
          ),
        );
      return h;
    };

    it('by its native name while the catalog does not list it', async () => {
      const h = signedOutSession();
      await waitFor(() =>
        expect(h.result.current.state.models).toHaveLength(1),
      );
      expect(chatView.calls.at(-1)).toEqual({
        signIn: 'never-signed-in',
        displayName: 'Claude Code',
      });
    });

    it('by its catalog name once listed, in the signed-out outcome of its last failed turn', async () => {
      const h = signedOutSession({
        registry: 'current',
        agents: [
          {
            id: 'claude',
            displayName: 'Claude Code (catalog)',
            tier: 'popular',
            everSignedIn: true,
          },
        ],
      } as AgentCatalog);
      h.fake.emit(
        's-existing',
        't-failed',
        {
          kind: 'turn.queued',
          ordinal: 1,
          text: 'Make a card',
          editorContext: { pageId: 'page-1', selectedIds: [] },
          attachmentIds: [],
        },
        { kind: 'turn.failed', code: 'model-failed' },
      );
      await waitFor(() =>
        expect(h.result.current.state.turns.at(-1)?.outcome?.message).toBe(
          'You’ve been signed out of Claude Code (catalog).',
        ),
      );
      expect(chatView.calls.at(-1)).toEqual({
        signIn: 'signed-out',
        displayName: 'Claude Code (catalog)',
      });
    });
  });

  it('asks for no action when the session’s model is available', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    expect(h.result.current.state.modelNeedsAction).toBe(false);
  });

  it('sends the inline canvas IDs in order even when another node is selected', async () => {
    const h = setup({ sessionId: 's-existing' });
    const text =
      'Compare [Hero](crystal-node:hero) to [2 nodes](crystal-node:hero,footer)';
    await act(async () => {
      expect(await h.result.current.actions.send(text)).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledWith({
      documentId: 'doc-1',
      sessionId: 's-existing',
      text,
      editorContext: { pageId: 'page-1', selectedIds: ['hero', 'footer'] },
    });
    h.fake.service.dispose();
  });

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
    const canvasState = h.result.current.meta.canvasReferenceState!;
    canvasState.submittedIds = new Set(['exists']);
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
    expect(canvasState.submittedIds).toBeNull();
    expect(
      h.fake.service.drafts.get('doc-1', 's1').canvasReferenceState
        .submittedIds,
    ).toEqual(new Set(['exists']));
    expect(
      h.fake.service.drafts.get('doc-2', 's1').canvasReferenceState
        .submittedIds,
    ).toBeNull();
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

  it('stops a first message before document readiness without creating a session', async () => {
    let release!: () => void;
    documentSync.current = {
      waitForReady: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    };
    const h = setup({ initialDraft: 'Make a card' });
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    let sent!: Promise<boolean>;
    act(() => {
      sent = h.result.current.actions.send('Make a card');
    });
    act(() => h.result.current.actions.stop());
    await act(async () => {
      release();
      expect(await sent).toBe(false);
    });
    expect(h.fake.service.createSession).not.toHaveBeenCalled();
    expect(h.result.current.state.draft).toBe('Make a card');
    h.fake.service.dispose();
  });

  it('cancels the first turn when Stop is pressed before its ID is available', async () => {
    let resolveSend!: (value: { turnId: string }) => void;
    const h = setup({ initialDraft: 'Make a card' });
    vi.mocked(h.fake.service.sendMessage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(1));
    let sent!: Promise<boolean>;
    act(() => {
      sent = h.result.current.actions.send('Make a card');
    });
    await waitFor(() => expect(h.fake.service.sendMessage).toHaveBeenCalled());
    act(() => h.result.current.actions.stop());
    await act(async () => {
      resolveSend({ turnId: 'first-turn' });
      expect(await sent).toBe(true);
    });
    expect(h.fake.service.cancelTurn).toHaveBeenCalledWith('first-turn');
    expect(h.onOpenSession).toHaveBeenCalledWith('s1');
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

  it('pauses a native turn and resumes the same turn without resending its message', async () => {
    const model = {
      ...session('s-existing').model,
      canPauseTurn: true as const,
    };
    const h = setup({ sessionId: 's-existing' }, [
      { ...session('s-existing'), model },
    ]);
    const pauseTurn = vi.fn(async () => 'requested' as const);
    const resumeTurn = vi.fn(async () => 'requested' as const);
    Object.assign(h.fake.service, { pauseTurn, resumeTurn });
    h.fake.emit('s-existing', 't-original', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'make a dashboard',
      editorContext: { pageId: 'page-1', selectedIds: [] },
      attachmentIds: [],
    });
    await waitFor(() => {
      expect(h.result.current.state.running).toBe(true);
      expect(h.result.current.state.title).toBe('Existing task');
    });
    act(() => h.result.current.actions.stop());
    expect(pauseTurn).toHaveBeenCalledWith('t-original');
    expect(h.fake.service.cancelTurn).not.toHaveBeenCalled();

    h.fake.emit('s-existing', 't-original', { kind: 'turn.paused' });
    await waitFor(() => expect(h.result.current.state.paused).toBe(true));
    expect(h.result.current.state.running).toBe(false);
    expect(h.result.current.meta.retryableTurnId).toBeNull();
    act(() => h.result.current.actions.resume?.());
    expect(resumeTurn).toHaveBeenCalledWith('t-original');
    expect(h.fake.service.sendMessage).not.toHaveBeenCalled();

    h.fake.emit('s-existing', 't-original', { kind: 'turn.resumed' });
    await waitFor(() => expect(h.result.current.state.running).toBe(true));
    expect(h.result.current.state.paused).toBe(false);
    expect(h.result.current.state.turns.map((turn) => turn.turnId)).toEqual([
      't-original',
    ]);
    h.fake.service.dispose();
  });

  it('lets a paused chat pick a model and continue the task with that model', async () => {
    const current = {
      ...SCRIPTED_MODEL,
      id: 'device:codex-cli:gpt-6.1-sol',
      executionLocation: 'device' as const,
    };
    const next = { ...current, id: 'device:codex-cli:gpt-6.1-terra' };
    const h = setup(
      { sessionId: 's-existing', initialDraft: 'My unsent draft' },
      [
        {
          ...session('s-existing'),
          model: {
            id: current.id,
            executionLocation: 'device',
            canPauseTurn: true,
          },
        },
      ],
      [current, next],
    );
    const pauseTurn = vi.fn(async () => 'requested' as const);
    const resumeTurn = vi.fn(async () => 'requested' as const);
    Object.assign(h.fake.service, { pauseTurn, resumeTurn });
    const context = { pageId: 'page-1', selectedIds: ['exists'] };
    h.fake.emit('s-existing', 't-original', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Make a dashboard',
      editorContext: context,
      attachmentIds: [],
    });
    await waitFor(() => expect(h.result.current.state.running).toBe(true));

    act(() => h.result.current.actions.stop());
    expect(pauseTurn).toHaveBeenCalledWith('t-original');
    h.fake.emit('s-existing', 't-original', { kind: 'turn.paused' });
    await waitFor(() => expect(h.result.current.state.paused).toBe(true));
    act(() => h.result.current.actions.selectModel(next.id));
    expect(h.result.current.state.selectedModelId).toBe(next.id);
    expect(h.fake.service.sendMessage).not.toHaveBeenCalled();
    expect(h.fake.service.cancelTurn).not.toHaveBeenCalled();

    await act(async () => h.result.current.actions.resume?.());
    expect(resumeTurn).not.toHaveBeenCalled();
    expect(h.fake.service.sendMessage).toHaveBeenCalledExactlyOnceWith({
      documentId: 'doc-1',
      sessionId: 's-existing',
      text: 'Continue the interrupted task from where you left off.\n\nOriginal request:\nMake a dashboard',
      model: expect.objectContaining({ id: next.id }),
      editorContext: context,
      replacePausedTurnId: 't-original',
    });
    expect(h.result.current.state.draft).toBe('My unsent draft');
    h.fake.service.dispose();
  });

  it('sends a new message in the stopped chat with its existing model', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    h.fake.emit('s-existing', 't-original', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'First request',
      attachmentIds: [],
    });
    h.fake.emit('s-existing', 't-original', { kind: 'turn.paused' });
    await waitFor(() => expect(h.result.current.state.paused).toBe(true));

    act(() => h.result.current.actions.setDraft('New request'));
    await act(async () => {
      expect(await h.result.current.actions.send('New request')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledExactlyOnceWith({
      documentId: 'doc-1',
      sessionId: 's-existing',
      text: 'New request',
      editorContext: { pageId: 'page-1', selectedIds: ['exists'] },
      replacePausedTurnId: 't-original',
    });
    expect(h.result.current.state.draft).toBe('');
    h.fake.service.dispose();
  });

  it('stops the active turn and retries its original text after cancellation', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    h.fake.emit('s-existing', 't-original', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'make a logo',
      editorContext: { pageId: 'page-1', selectedIds: ['exists'] },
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

  it('retries a replayed failed turn with its original context and files after changing pages', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    const localFiles = [
      {
        deviceId: 'original-device',
        path: '/design/brief.pdf',
        name: 'brief.pdf',
        mediaType: 'application/pdf',
        byteLength: 12,
        modifiedAt: 123,
      },
    ];
    const fileMentions = [
      {
        id: 'F1',
        name: 'brief.pdf',
        kind: 'file' as const,
        source: { kind: 'local-file' as const, path: '/design/brief.pdf' },
      },
    ];
    h.fake.emit(
      's-existing',
      't-original',
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Use @F1 to make a logo',
        editorContext: { pageId: 'page-1', selectedIds: ['original-layer'] },
        attachmentIds: ['attachment-1'],
        localFiles,
        fileMentions,
      },
      { kind: 'turn.failed', code: 'device-unreachable' },
    );
    await waitFor(() =>
      expect(h.result.current.meta.retryableTurnId).toBe('t-original'),
    );
    h.unmount();
    await waitFor(() =>
      expect(
        h.fake.service.timelines.getSnapshot('s-existing').timeline.turns,
      ).toHaveLength(0),
    );
    editor.activePageId = 'page-2';
    editor.selectedIds = ['different-layer'];
    const reopened = renderHook(() => useAgentChatCore(h.input), {
      wrapper: h.wrapper,
    });
    await waitFor(() =>
      expect(reopened.result.current.meta.retryableTurnId).toBe('t-original'),
    );
    act(() => {
      reopened.result.current.actions.setDraft('Unsent follow-up');
      reopened.result.current.actions.attachLink('https://next.example/');
    });
    const unsentAttachments = reopened.result.current.state.attachments;
    expect(h.fake.service.sendMessage).not.toHaveBeenCalled();
    await act(async () => {
      expect(
        await reopened.result.current.actions.retryTurn('t-original'),
      ).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledExactlyOnceWith({
      documentId: 'doc-1',
      sessionId: 's-existing',
      text: 'Use @F1 to make a logo',
      editorContext: { pageId: 'page-1', selectedIds: ['original-layer'] },
      attachmentIds: ['attachment-1'],
      localFiles,
      fileMentions,
    });
    expect(reopened.result.current.state.draft).toBe('Unsent follow-up');
    expect(reopened.result.current.state.attachments).toEqual(
      unsentAttachments,
    );
    reopened.unmount();
    h.fake.service.dispose();
  });

  it('does not retry an older turn whose original editor context was not recorded', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    h.fake.emit(
      's-existing',
      't-legacy',
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a logo',
        attachmentIds: [],
      },
      { kind: 'turn.failed', code: 'device-unreachable' },
    );
    await waitFor(() =>
      expect(h.result.current.meta.retryableTurnId).toBe('t-legacy'),
    );
    await act(async () => {
      expect(await h.result.current.actions.retryTurn('t-legacy')).toBe(false);
    });
    expect(h.fake.service.sendMessage).not.toHaveBeenCalled();
    expect(h.result.current.state.notices).toContainEqual(
      expect.objectContaining({
        id: 'submission:failed',
        message:
          'Could not restore this message’s original page and selection. Send a new message to continue.',
      }),
    );
    h.fake.service.dispose();
  });

  it('ignores repeated Retry clicks while the original retry is awaiting acceptance', async () => {
    const h = setup({ sessionId: 's-existing' }, [session('s-existing')]);
    h.fake.emit(
      's-existing',
      't-original',
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a logo',
        editorContext: { pageId: 'page-1', selectedIds: ['exists'] },
        attachmentIds: [],
      },
      { kind: 'turn.failed', code: 'device-unreachable' },
    );
    await waitFor(() =>
      expect(h.result.current.meta.retryableTurnId).toBe('t-original'),
    );
    let accept!: (value: { turnId: string }) => void;
    vi.mocked(h.fake.service.sendMessage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve;
        }),
    );
    let first!: Promise<boolean>;
    act(() => {
      first = h.result.current.actions.retryTurn('t-original');
    });
    expect(h.result.current.state.sending).toBe(true);
    expect(await h.result.current.actions.retryTurn('t-original')).toBe(false);
    expect(h.fake.service.sendMessage).toHaveBeenCalledTimes(1);
    await act(async () => {
      accept({ turnId: 't-retry' });
      expect(await first).toBe(true);
    });
    h.fake.service.dispose();
  });

  it('sends the new model on the next message in the existing chat', async () => {
    const nextModel = {
      ...SCRIPTED_MODEL,
      id: 'other-model',
      displayName: 'Other',
    };
    const h = setup(
      { sessionId: 's1' },
      [session('s1')],
      [SCRIPTED_MODEL, nextModel],
    );
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(2));
    act(() => h.result.current.actions.selectModel(nextModel.id));
    expect(h.result.current.state.selectedModelId).toBe(nextModel.id);
    expect(h.onNewChat).not.toHaveBeenCalled();
    await act(async () => {
      expect(await h.result.current.actions.send('Continue here')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 's1',
        model: nextModel,
      }),
    );
    h.fake.service.dispose();
  });

  it('takes a model picked while the agent works and switches to it on the next message after the turn', async () => {
    const nextModel = {
      ...SCRIPTED_MODEL,
      id: 'other-model',
      displayName: 'Other',
    };
    const h = setup(
      { sessionId: 's1' },
      [session('s1')],
      [SCRIPTED_MODEL, nextModel],
    );
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(2));
    h.fake.emit('s1', 't-running', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Make a dashboard',
      attachmentIds: [],
    });
    h.fake.emit('s1', 't-running', { kind: 'turn.started', ordinal: 1 });
    await waitFor(() => expect(h.result.current.state.running).toBe(true));

    act(() => h.result.current.actions.selectModel(nextModel.id));
    expect(h.result.current.state.selectedModelId).toBe(nextModel.id);
    expect(h.fake.service.sendMessage).not.toHaveBeenCalled();
    // A message sent now steers the running turn, which keeps its model.
    vi.mocked(h.fake.service.sendMessage).mockImplementationOnce(async () => ({
      turnId: 't-running',
    }));
    await act(async () => {
      expect(await h.result.current.actions.send('Make it darker')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ model: expect.anything() }),
    );
    expect(h.result.current.state.selectedModelId).toBe(nextModel.id);

    h.fake.emit('s1', 't-running', { kind: 'turn.completed' });
    await waitFor(() => expect(h.result.current.state.running).toBe(false));
    await act(async () => {
      expect(await h.result.current.actions.send('Now a footer')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: 's1', model: nextModel }),
    );
    h.fake.service.dispose();
  });

  it('queues a switch to another agent with its model while the turn runs', async () => {
    const codex = {
      ...SCRIPTED_MODEL,
      id: 'device:codex-cli:gpt-6.1-sol',
      executionLocation: 'device' as const,
    };
    const claude = {
      ...codex,
      id: 'device:claude-code-cli:sonnet',
      displayName: 'Claude Sonnet',
    };
    const h = setup(
      { sessionId: 's1' },
      [
        {
          ...session('s1'),
          model: { id: codex.id, executionLocation: 'device' },
        },
      ],
      [codex, claude],
    );
    await waitFor(() => expect(h.result.current.state.models).toHaveLength(2));
    h.fake.emit('s1', 't-running', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Make a dashboard',
      attachmentIds: [],
    });
    h.fake.emit('s1', 't-running', { kind: 'turn.started', ordinal: 1 });
    await waitFor(() => expect(h.result.current.state.running).toBe(true));

    act(() => h.result.current.actions.selectModel(claude.id));
    await act(async () => {
      expect(await h.result.current.actions.send('Over to Claude')).toBe(true);
    });
    expect(h.fake.service.sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        sessionId: 's1',
        model: claude,
        delivery: 'queue',
      }),
    );
    h.fake.service.dispose();
  });

  it('stops the live turn, not the switch waiting behind it', async () => {
    const h = setup({ sessionId: 's1' }, [session('s1')]);
    const cancelOutgoing = vi.fn();
    const waiting = {
      localId: 'l1',
      text: 'Over to Claude',
      attachmentCount: 0,
      baselineCount: 0,
      startsTurn: true,
    };
    Object.assign(h.fake.service, {
      getOutgoing: () => waiting,
      cancelOutgoing,
    });
    h.fake.emit('s1', 't-running', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Make a dashboard',
      attachmentIds: [],
    });
    h.fake.emit('s1', 't-running', { kind: 'turn.started', ordinal: 1 });
    await waitFor(() => expect(h.result.current.state.running).toBe(true));

    act(() => h.result.current.actions.stop());
    expect(h.fake.service.cancelTurn).toHaveBeenCalledExactlyOnceWith(
      't-running',
    );
    expect(cancelOutgoing).not.toHaveBeenCalled();
    h.fake.service.dispose();
  });

  it('opens a new draft when another model is selected and filters missing layers', async () => {
    const other = {
      ...SCRIPTED_MODEL,
      id: 'device:codex-cli:gpt-6.1-sol',
      executionLocation: 'device' as const,
    };
    const h = setup({}, [], [SCRIPTED_MODEL, other]);
    await waitFor(() =>
      expect(h.result.current.state.selectedModelId).toBe(SCRIPTED_MODEL.id),
    );
    act(() => h.result.current.actions.selectModel(other.id));
    expect(h.onNewChat).toHaveBeenCalledWith(other.id);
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

it('shows connection Retry for a running turn without resending the prompt or declaring completion', async () => {
  const h = setup({ sessionId: 's1' }, [session('s1')]);
  await waitFor(() => expect(h.result.current.state.loading).toBe(false));
  h.fake.service.getConnectionStatus = () => 'lost';
  act(() =>
    h.fake.emit(
      's1',
      't1',
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Draw a card',
        attachmentIds: [],
      },
      { kind: 'turn.started', ordinal: 1 },
    ),
  );
  await waitFor(() =>
    expect(
      h.result.current.state.notices.some(
        (notice) => notice.action === 'retry-connection',
      ),
    ).toBe(true),
  );
  expect(h.result.current.state.running).toBe(true);
  expect(h.result.current.state.turns[0]?.phase).toBe('running');
  act(() => h.result.current.actions.retryConnection());
  expect(h.fake.service.retryConnection).toHaveBeenCalledWith('s1', 'doc-1');
  expect(h.fake.service.sendMessage).not.toHaveBeenCalled();
  h.fake.service.dispose();
});

it('recovers initial device startup from the draft Retry without creating a chat or sending a turn', async () => {
  let recovered = false;
  const deviceId = vi.fn(async () => {
    if (!recovered) throw new TypeError('fetch failed');
    return 'device';
  });
  const localModel: AgentSessionModelOption = {
    id: 'device:codex:model',
    displayName: 'Codex',
    executionLocation: 'device',
    availability: 'available',
    vision: false,
  };
  const host = {
    bindPrincipal: async () => undefined,
    deviceId,
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
    discover: async (_signal: unknown, provider: string) => ({
      models:
        provider === 'codex'
          ? [
              {
                ...localModel,
                deviceModel: {
                  adapterId: 'codex-cli',
                  runtimeModelId: 'model',
                  capabilities: {
                    streaming: true,
                    tools: true,
                    structuredOutput: false,
                    vision: false,
                  },
                },
              },
            ]
          : [],
      diagnostics: [],
    }),
  } as unknown as LocalAiHost;
  const auth = {
    getSnapshot: () => ({
      status: 'authenticated',
      principal: { userId: 'user', sessionId: 'login' },
    }),
    subscribe: () => () => undefined,
  } as unknown as BrowserAuthSession;
  const createSession = vi.fn();
  const sendMessage = vi.fn();
  const api = {
    agent: {
      listSessions: async () => ({ sessions: [] }),
      listModels: async (input: { device?: unknown }) => ({
        models: input.device ? [localModel] : [],
      }),
      createSession,
      sendMessage,
    },
    localAi: {
      deviceChallenge: async () => ({
        challengeId: 'challenge',
        bytes: 'bytes',
        expiresAtMs: 1,
      }),
      updateDiscovery: async () => true,
      connect: async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          yield {
            kind: 'connected',
            connectionId: 'connection',
            generation: 1,
          };
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
    },
  } as unknown as ApiClient;
  const execution = createAiExecutionService({
    localHost: () => host,
    session: auth,
    api,
    reconnectDelaysMs: [0, 0, 0, 0],
  });
  const service = createAgentSessionService({
    api,
    connectDevice: () => execution.connectDevice(),
    retryDeviceConnection: () => execution.retryDeviceConnection(),
    discoverDeviceModels: () => execution.discoverDeviceModels(),
    getDeviceConnectionStatus: () => execution.getConnectionStatus(),
    subscribeDeviceConnectionStatus: (listener) =>
      execution.subscribeConnectionStatus(listener),
    uploadBaseUrl: '',
    getAuthorization: async () => ({
      credential: 'token',
      credentials: 'include',
      headers: {},
    }),
  });
  const h = setup({}, [], [], service);
  try {
    await waitFor(() =>
      expect(
        h.result.current.state.notices.some(
          (notice) => notice.action === 'retry-connection',
        ),
      ).toBe(true),
    );
    expect(deviceId).toHaveBeenCalledTimes(5);
    expect(h.result.current.meta.sessionId).toBeNull();
    recovered = true;
    act(() => h.result.current.actions.retryConnection());
    await waitFor(() =>
      expect(h.result.current.state.selectedModelId).toBe(localModel.id),
    );
    expect(
      h.result.current.state.notices.some(
        (notice) => notice.action === 'retry-connection',
      ),
    ).toBe(false);
    expect(deviceId).toHaveBeenCalledTimes(6);
    expect(createSession).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  } finally {
    h.unmount();
    h.fake.service.dispose();
    service.dispose();
    await execution.dispose();
  }
});

describe('pending mixed file and directory picker scope', () => {
  const selected = {
    status: 'selected',
    files: [
      {
        kind: 'file',
        name: 'selected',
        localReference: { path: '/selected', name: 'selected' },
        toFile: async () => new File([], 'selected'),
      },
      {
        kind: 'directory',
        name: 'folder',
        localReference: { path: '/folder', name: 'folder' },
        toFile: async () => new File([], 'folder'),
      },
    ],
  } as const;

  it.each([
    'chat',
    'document',
    'return-to-chat',
    'unmount',
    'account-service',
  ] as const)(
    'discards a picked attachment after %s changes',
    async (change) => {
      const h = setup({ sessionId: 'original-chat' });
      const anotherAccount = createFakeAgentSessionService();
      let finish!: (result: Awaited<ReturnType<typeof pickFiles>>) => void;
      pickFiles.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const onAdded = vi.fn();
      let work!: Promise<void>;
      act(() => {
        work = h.result.current.actions.addAttachments(onAdded);
      });
      await waitFor(() => expect(finish).toBeTypeOf('function'));
      if (change === 'unmount') h.unmount();
      else if (change === 'account-service') {
        h.changeService(anotherAccount.service);
        h.rerender({ value: h.input });
      } else {
        const next =
          change === 'document'
            ? { documentId: 'another-document' }
            : { sessionId: 'another-chat' };
        h.rerender({ value: { ...h.input, ...next } });
        if (change === 'return-to-chat') h.rerender({ value: h.input });
      }
      await act(async () => {
        finish(selected);
        await work;
      });
      expect(onAdded).not.toHaveBeenCalled();
      expect(
        h.fake.service.drafts.get('doc-1', 'original-chat').store.getState()
          .attachments,
      ).toEqual([]);
      if (change !== 'unmount')
        expect(h.result.current.state.attachments).toEqual([]);
      h.unmount();
      h.fake.service.dispose();
      anotherAccount.service.dispose();
      h.client.clear();
    },
  );
  it('keeps both selected attachment kinds when the originating chat remains mounted', async () => {
    const h = setup({ sessionId: 'original-chat' });
    pickFiles.mockResolvedValueOnce(selected);
    const onAdded = vi.fn();
    await act(() => h.result.current.actions.addAttachments(onAdded));
    expect(pickFiles).toHaveBeenLastCalledWith({
      selection: 'multiple',
      kind: 'file-or-directory',
    });
    expect(h.result.current.state.attachments).toMatchObject([
      { name: 'selected', kind: 'file', path: '/selected' },
      { name: 'folder', kind: 'folder', path: '/folder' },
    ]);
    expect(onAdded).toHaveBeenCalledExactlyOnceWith(
      h.result.current.state.attachments,
    );
    h.unmount();
    h.fake.service.dispose();
    h.client.clear();
  });
});
