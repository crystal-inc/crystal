import { bindLocalAgentTestDocument } from './_localAgentDocument';
import { RouterProvider } from '@/navigation/RouterProvider';
import { useRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { LocalAgentHost } from '@/platform';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentChat } from '@/features/agent/hooks/useAgentChat';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { AgentChat } from '@/features/editor/ui/agent-chat';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import {
  SCRIPTED_MODEL,
  createFakeAgentSessionService,
} from '../_fakeAgentSessionService';

vi.mock('@/features/editor/core/hooks', () => ({
  usePages: () => ({ activePageId: 'page-1' }),
  useSelectedIds: () => [],
  useSceneGraph: () => null,
  useSelectionActions: () => ({ setSelection: vi.fn() }),
}));
vi.mock(
  '@/features/editor/core/workspace/WorkspaceDocContext',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceDocContext')
    >()),
    useWorkspaceDoc: () => ({ getPages: () => [] }),
  }),
);

beforeAll(() => {
  if (!document.elementFromPoint) document.elementFromPoint = () => null;
  Range.prototype.getClientRects ??= () =>
    Object.assign([], { item: () => null });
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const releases: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  cleanup();
  for (const release of releases.splice(0)) await release();
});

function helper(fail?: { sync?: Error; open?: Error }): LocalAgentHost {
  let open = false;
  return {
    bindPrincipal: vi.fn(async () => {}),
    fetch: vi.fn(),
    openDocument: vi.fn(async () => {
      if (fail?.open) throw fail.open;
      open = true;
    }),
    pushEditorUpdate: vi.fn(async () => {}),
    syncDocument: vi.fn(async () => {
      if (fail?.sync) throw fail.sync;
      if (!open)
        throw Object.assign(new Error('LOCAL_AGENT_NOT_OPEN'), {
          code: 'NOT_OPEN',
        });
      return new Uint8Array([0]);
    }),
    closeDocument: vi.fn(async () => {}),
    subscribeAgentUpdates: vi.fn(() => () => undefined),
    handleEditorRequests: vi.fn(() => () => undefined),
  };
}

function Panel({
  documentId,
  sessionId = null,
}: {
  documentId: string;
  sessionId?: string | null;
}) {
  const chat = useAgentChat({
    documentId,
    sessionId,
    draftModelId: null,
    onOpenSession: () => {},
    onNewChat: () => {},
  });
  const composerRef = useRef<AiPromptEditorHandle>(null);
  return (
    <AgentChat.Provider
      value={{ ...chat, meta: { ...chat.meta, renderLookImage: () => null } }}
      composerRef={composerRef}
    >
      <AgentChat.Timeline />
      <AgentChat.Composer />
    </AgentChat.Provider>
  );
}

async function renderPanel(options: {
  host: LocalAgentHost;
  attachments: boolean;
  interrupted?: boolean;
  legacyContext?: boolean;
}) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `local-${crypto.randomUUID()}`,
  });
  const view = new AbortController();
  localAgentDocuments.retainEditor(doc, view.signal);
  releases.push(
    () => view.abort(),
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), options.host),
  );
  const fake = createFakeAgentSessionService();
  if (options.interrupted) {
    fake.setSessions([
      {
        sessionId: 'interrupted-session',
        documentId: doc.id,
        model: {
          id: SCRIPTED_MODEL.id,
          executionLocation: SCRIPTED_MODEL.executionLocation,
        },
        title: null,
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
      },
    ]);
    fake.emit(
      'interrupted-session',
      'old-turn',
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a card',
        attachmentIds: ['original-attachment'],
        ...(options.legacyContext
          ? {}
          : {
              editorContext: {
                pageId: 'original-page',
                selectedIds: ['original-layer'],
              },
            }),
      },
      { kind: 'turn.started', ordinal: 1 },
      { kind: 'turn.failed', code: 'interrupted' },
    );
  }
  releases.push(() => fake.service.dispose());
  const service = {
    ...fake.service,
    attachmentsAvailable: () => options.attachments,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RouterProvider>
      <QueryClientProvider client={client}>
        <AgentSessionProvider service={service}>
          {children}
        </AgentSessionProvider>
      </QueryClientProvider>
    </RouterProvider>
  );
  render(
    <Panel
      documentId={doc.id}
      sessionId={options.interrupted ? 'interrupted-session' : null}
    />,
    { wrapper },
  );
  return { doc, fake };
}

it('a helper that cannot take the document shows the on-device unavailable copy', async () => {
  const host = helper({
    sync: Object.assign(new Error('LOCAL_AGENT_UNAVAILABLE'), {
      code: 'UNAVAILABLE',
    }),
  });
  await renderPanel({ host, attachments: false });
  expect(
    await screen.findByText('Local AI is currently unavailable.'),
  ).toBeTruthy();
  // Showing the panel is what mirrored the document into the helper.
  expect(host.syncDocument).toHaveBeenCalled();
});

it('a document too large for the helper says so', async () => {
  const host = helper({
    open: Object.assign(new Error('LOCAL_AGENT_TOO_LARGE'), {
      code: 'TOO_LARGE',
    }),
  });
  await renderPanel({ host, attachments: false });
  expect(
    await screen.findByText('This file is too large for AI on this device.'),
  ).toBeTruthy();
});

it('the composer offers no attachments on a local document', async () => {
  await renderPanel({ host: helper(), attachments: false });
  expect(await screen.findByRole('region', { name: 'AI prompt' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
  expect(screen.queryByText('Local AI is currently unavailable.')).toBeNull();
});

it('the composer keeps offering attachments where the agent takes them', async () => {
  await renderPanel({ host: helper(), attachments: true });
  expect(await screen.findByRole('region', { name: 'AI prompt' })).toBeTruthy();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Add' }));
  expect(screen.getByRole('menuitem', { name: 'Add files' })).toBeTruthy();
});

it('reopening an interrupted turn shows its failure and Try again starts a new turn', async () => {
  const { fake } = await renderPanel({
    host: helper(),
    attachments: false,
    interrupted: true,
  });
  expect(
    await screen.findByText(
      'This turn was interrupted. Try again to continue.',
    ),
  ).toBeTruthy();
  const retry = (await screen.findByRole('button', {
    name: 'Try again',
  })) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  const user = userEvent.setup();
  const draft = screen.getByRole('textbox');
  await user.click(draft);
  await user.type(draft, 'Keep this unsent draft');
  await user.click(retry);
  await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalledOnce());
  expect(draft.textContent).toContain('Keep this unsent draft');
  const result = await vi.mocked(fake.service.sendMessage).mock.results[0]!
    .value;
  expect(result.turnId).not.toBe('old-turn');
  expect(vi.mocked(fake.service.sendMessage).mock.calls[0]![0]).toMatchObject({
    sessionId: 'interrupted-session',
    text: 'Make a card',
    editorContext: { pageId: 'original-page', selectedIds: ['original-layer'] },
    attachmentIds: ['original-attachment'],
  });
});

it('retained legacy history is explained without blocking new library chat', async () => {
  const host = helper();
  let listener:
    | Parameters<LocalAgentHost['subscribeAgentUpdates']>[0]
    | undefined;
  host.subscribeAgentUpdates = (next) => {
    listener = next;
    return () => {
      listener = undefined;
    };
  };
  const open = host.openDocument;
  host.openDocument = async (documentId, snapshot, libraryId) => {
    await open(documentId, snapshot, libraryId);
    listener?.({ kind: 'legacy-history-retained', documentId, libraryId });
  };
  const { doc } = await renderPanel({ host, attachments: true });
  expect(
    await screen.findByText(
      /Earlier on-device AI history is preserved on this Mac/,
    ),
  ).toBeTruthy();
  await expect(localAgentDocuments.whenReady(doc.id)).resolves.toBeUndefined();
  expect(screen.queryByText('Local AI is currently unavailable.')).toBeNull();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Add' }));
  expect(screen.getByRole('menuitem', { name: 'Add files' })).toBeTruthy();
});

it('an older local turn without captured context asks for a new message instead of guessing the current page', async () => {
  const { fake } = await renderPanel({
    host: helper(),
    attachments: false,
    interrupted: true,
    legacyContext: true,
  });
  const retry = await screen.findByRole('button', { name: 'Try again' });
  await userEvent.setup().click(retry);
  expect(
    await screen.findByText(
      'Could not restore this message’s original page and selection. Send a new message to continue.',
    ),
  ).toBeTruthy();
  expect(fake.service.sendMessage).not.toHaveBeenCalled();
});
