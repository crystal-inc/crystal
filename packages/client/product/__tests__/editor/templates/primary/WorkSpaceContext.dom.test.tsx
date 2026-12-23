import { StrictMode, useState } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
import {
  WorkspaceDocumentBindingProvider,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { WorkSpaceTokens } from '@/features/editor/templates/primary/WorkSpaceTokens';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';
import { PendingPromptBridge } from '@/features/editor/templates/primary/PendingPromptBridge';
import {
  setPendingEditorPrompt,
  takePendingEditorPrompt,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';

const documentSync = vi.hoisted(() => ({
  current: null as null | { waitForReady(documentId: string): Promise<void> },
}));
vi.mock(
  '@/features/editor/core/workspace/documentSync/DocumentSyncProvider',
  () => ({
    useDocumentSync: () => documentSync.current,
  }),
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  documentSync.current = null;
  localStorage.clear();
});

const view = () =>
  screen.getByRole('status', { name: 'Workspace view' }).textContent;

it('captures the chat launch before sync and does not send after navigation', async () => {
  let release!: () => void;
  documentSync.current = {
    waitForReady: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  };
  const fake = createFakeAgentSessionService();
  const capture = vi.spyOn(fake.service, 'captureLaunch');
  const { user, doc } = await renderWithProductData(
    <WorkSpaceHarness>
      <WorkSpaceProbe />
    </WorkSpaceHarness>,
    { agentService: fake.service },
  );
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Can create chat' }).textContent,
    ).toBe('true'),
  );
  await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
  expect(capture).toHaveBeenCalledWith(doc.id);
  expect(fake.service.createSession).not.toHaveBeenCalled();
  setCurrentDoc(null);
  try {
    await act(async () => release());
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Draft error' }).textContent,
      ).not.toBe(''),
    );
    expect(fake.service.createSession).not.toHaveBeenCalled();
    expect(fake.service.sendMessage).not.toHaveBeenCalled();
  } finally {
    setCurrentDoc(doc);
  }
});

it('keeps the chat open for a prompt started while StrictMode replays the mount effects', async () => {
  const fake = createFakeAgentSessionService();
  // From the dashboard the catalog is loaded, so the prompt starts in the mount commit.
  await fake.service.queries.client.fetchQuery(
    fake.service.queries.modelsOptions(),
  );
  const { doc, rerender } = await renderWithProductData(<StrictMode />, {
    agentService: fake.service,
    setup: (doc) => setPendingEditorPrompt(doc.id, 'Build a landing page'),
  });
  try {
    // Mounted into StrictMode as the apps mount the editor, so React replays
    // this subtree's effects after the prompt has started.
    rerender(
      <StrictMode>
        <WorkSpaceHarness>
          <PendingPromptBridge />
          <WorkSpaceProbe />
        </WorkSpaceHarness>
      </StrictMode>,
    );
    await waitFor(() => expect(view()).toMatch(/^chat:/));
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    expect(fake.service.createSession).toHaveBeenCalledOnce();
  } finally {
    takePendingEditorPrompt(doc.id);
  }
});

async function render(
  fake = createFakeAgentSessionService(),
  initialSessionId?: string,
) {
  return {
    fake,
    ...(await renderWithProductData(
      <WorkSpaceHarness {...(initialSessionId ? { initialSessionId } : {})}>
        <WorkSpaceProbe />
      </WorkSpaceHarness>,
      { agentService: fake.service },
    )),
  };
}

function ActiveTokensSurface() {
  const { tokensOpen } = useWorkSpace();
  return tokensOpen ? (
    <section aria-label='Tokens work space'>
      <WorkSpaceTokens />
    </section>
  ) : null;
}

describe('work space value', () => {
  it('shows Tokens or Components in the one left panel, and closes it from the open one', async () => {
    const { user } = await renderWithProductData(
      <WorkSpaceHarness>
        <WorkSpaceProbe />
        <ActiveTokensSurface />
      </WorkSpaceHarness>,
      { agentService: createFakeAgentSessionService().service },
    );
    const state = () => [
      screen.getByRole('status', { name: 'Tokens open' }).textContent,
      screen.getByRole('status', { name: 'Components open' }).textContent,
    ];
    const tokens = screen.getByRole('button', { name: 'Probe tokens' });
    const components = screen.getByRole('button', { name: 'Probe components' });

    const tokensSurface = () =>
      screen.queryByRole('region', { name: 'Tokens work space' });
    expect(state()).toEqual(['false', 'false']);
    expect(tokensSurface()).toBeNull();

    await user.click(components);
    expect(state()).toEqual(['false', 'true']);
    // The other view switches the panel over rather than closing it.
    await user.click(tokens);
    expect(state()).toEqual(['true', 'false']);
    const region = screen.getByRole('region', { name: 'Tokens work space' });
    const createToken = await within(region).findByRole('button', {
      name: 'Create first token',
    });
    expect(
      screen.getAllByRole('button', { name: 'Create first token' }),
    ).toEqual([createToken]);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Open in manager' }),
    ).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Tokens manager' })).toBeNull();

    await user.click(components);
    expect(state()).toEqual(['false', 'true']);
    expect(tokensSurface()).toBeNull();
    await user.click(components);
    expect(state()).toEqual(['false', 'false']);
  });

  it('keeps the Agents panel on its chat while Tokens opens beside it', async () => {
    const { user } = await render();
    expect(view()).toBe('new-chat');
    await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
    expect(view()).toBe('new-chat');
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Probe tokens' }));
    expect(view()).toBe('new-chat');
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Probe reset' }));
    expect(view()).toBe('new-chat');
  });

  it('starts a chat from a canvas prompt and switches to its session', async () => {
    const { user, fake } = await render();
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Can create chat' }).textContent,
      ).toBe('true'),
    );
    await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(fake.service.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ model: SCRIPTED_MODEL }),
    );
    expect(fake.service.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 's1',
        text: 'Build a pricing page',
      }),
    );
  });

  it('holds a canvas prompt until the document sync has finished', async () => {
    let release!: () => void;
    const waitForReady = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    documentSync.current = { waitForReady };
    const { user, fake, doc } = await render();
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Can create chat' }).textContent,
      ).toBe('true'),
    );
    await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
    expect(waitForReady).toHaveBeenCalledWith(doc.id);
    expect(fake.service.createSession).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() =>
      expect(fake.service.createSession).toHaveBeenCalledOnce(),
    );
  });

  it('does not list chats before a persisted local document is available on the server', async () => {
    let release!: () => void;
    let ready = false;
    const waitForReady = vi.fn(
      (_documentId: string) =>
        new Promise<void>((resolve) => {
          release = () => {
            ready = true;
            resolve();
          };
        }),
    );
    documentSync.current = { waitForReady };
    const fake = createFakeAgentSessionService();
    fake.service.listSessions = vi.fn(async () => {
      if (!ready)
        throw Object.assign(new Error('AGENT_NOT_FOUND'), {
          code: 'AGENT_NOT_FOUND',
        });
      return [];
    });

    // Readiness belongs to the shared service query source, not its React observer.
    const queries = createAgentMetadataQueries(new QueryClient(), {
      models: (_signal, documentId) => fake.service.listModels(documentId),
      sessions: async (documentId) => {
        await waitForReady(documentId);
        return fake.service.listSessions(documentId);
      },
    });
    const { doc } = await renderWithProductData(
      <WorkSpaceHarness>
        <WorkSpaceProbe />
      </WorkSpaceHarness>,
      { agentService: { ...fake.service, queries } },
    );
    expect(waitForReady).toHaveBeenCalledWith(doc.id);
    expect(fake.service.listSessions).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() =>
      expect(fake.service.listSessions).toHaveBeenCalledOnce(),
    );
  });

  it('restores the prompt in its draft when the server refuses it', async () => {
    const fake = createFakeAgentSessionService();
    fake.service.createSession = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const { user } = await render(fake);
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Can create chat' }).textContent,
      ).toBe('true'),
    );
    await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Draft text' }).textContent,
      ).toBe('Build a pricing page'),
    );
    expect(
      screen.getByRole('status', { name: 'Draft error' }).textContent,
    ).toBe(
      'Cannot connect to the Crystal server. Check your internet connection.',
    );
  });

  it('opens on the session a deep link names', async () => {
    const session: AgentSessionSummary = {
      sessionId: 's9',
      documentId: 'x',
      model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
      title: 'Hi',
      lastTurn: null,
      createdAt: new Date(0).toISOString(),
    };
    await render(createFakeAgentSessionService({ sessions: [session] }), 's9');
    expect(view()).toBe('chat:s9');
  });

  it('opens a submitted canvas chat even when the reader opened Tokens meanwhile', async () => {
    const fake = createFakeAgentSessionService();
    const createSession = fake.service.createSession;
    let release!: () => void;
    fake.service.createSession = vi.fn(async (input) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return createSession(input);
    });
    const { user } = await render(fake);
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Can create chat' }).textContent,
      ).toBe('true'),
    );
    await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
    await user.click(screen.getByRole('button', { name: 'Probe tokens' }));
    await act(async () => release());
    await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalled());
    await waitFor(() => expect(view()).toBe('chat:s1'));
  });
});

function DraftDeliveryProbe() {
  const workSpace = useWorkSpace();
  return (
    <>
      <output aria-label='Session list'>
        {workSpace.sessions.map((session) => session.id).join(',')}
      </output>
      <button type='button' onClick={() => workSpace.selectSession('existing')}>
        Select existing chat
      </button>
      {workSpace.view.kind === 'new-chat' ? <DraftSender /> : null}
    </>
  );
}
function DraftSender() {
  const workSpace = useWorkSpace();
  const chat = useAgentChatCore({
    documentId: workSpace.documentId,
    sessionId: null,
    draftModelId:
      workSpace.view.kind === 'new-chat' ? workSpace.view.modelId : null,
    onOpenSession: workSpace.openSession,
    onNewChat: workSpace.newChat,
  });
  return (
    <>
      <output aria-label='Draft model'>{chat.state.selectedModelId}</output>
      <button
        type='button'
        onClick={() => chat.actions.selectModel(OTHER_MODEL.id)}
      >
        Pick other model
      </button>
      <button
        type='button'
        onClick={() => void chat.actions.send('Build a pricing page')}
      >
        Send first message
      </button>
    </>
  );
}

const OTHER_MODEL = {
  ...SCRIPTED_MODEL,
  id: 'other-model',
  displayName: 'Other',
};

it('picks a model in the unsent chat a second new chat returned to, and sends with it', async () => {
  const fake = createFakeAgentSessionService({
    models: [SCRIPTED_MODEL, OTHER_MODEL],
  });
  const { user } = await renderWithProductData(
    <WorkSpaceHarness>
      <WorkSpaceProbe />
      <DraftDeliveryProbe />
    </WorkSpaceHarness>,
    { agentService: fake.service },
  );
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Can create chat' }).textContent,
    ).toBe('true'),
  );
  await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
  await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
  const model = () =>
    screen.getByRole('status', { name: 'Draft model' }).textContent;
  await waitFor(() => expect(model()).toBe(SCRIPTED_MODEL.id));
  await user.click(screen.getByRole('button', { name: 'Pick other model' }));
  expect(model()).toBe(OTHER_MODEL.id);
  // Asking for a new chat again returns to it on the model just picked.
  await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
  expect(model()).toBe(OTHER_MODEL.id);
  await user.click(screen.getByRole('button', { name: 'Send first message' }));
  await waitFor(() =>
    expect(fake.service.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        model: expect.objectContaining({ id: OTHER_MODEL.id }),
      }),
    ),
  );
});

describe('first-message publication ownership', () => {
  it('opens the submitted session while its draft still owns the panel', async () => {
    const fake = createFakeAgentSessionService();
    const { user } = await renderWithProductData(
      <WorkSpaceHarness>
        <WorkSpaceProbe />
        <DraftDeliveryProbe />
      </WorkSpaceHarness>,
      { agentService: fake.service },
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Can create chat' }).textContent,
      ).toBe('true'),
    );
    await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
    await user.click(
      screen.getByRole('button', { name: 'Send first message' }),
    );
    await waitFor(() => expect(view()).toBe('chat:s1'));
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
  });
  it.each([
    ['Select existing chat', 'chat:existing', 'true'],
    ['Probe new chat', 'new-chat', 'true'],
    ['Probe toggle panel', 'new-chat', 'false'],
    ['Close and reopen', 'new-chat', 'true'],
  ])(
    'keeps the reader choice after %s while the first message is pending',
    async (choice, expectedView, expectedOpen) => {
      const existing: AgentSessionSummary = {
        sessionId: 'existing',
        documentId: 'x',
        model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
        title: 'Existing',
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
      };
      const fake = createFakeAgentSessionService({ sessions: [existing] });
      const createSession = fake.service.createSession;
      let release!: () => void;
      fake.service.createSession = vi.fn(async (input) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return createSession(input);
      });
      const { user } = await renderWithProductData(
        <WorkSpaceHarness>
          <WorkSpaceProbe />
          <DraftDeliveryProbe />
        </WorkSpaceHarness>,
        { agentService: fake.service, workspaceId: existing.documentId },
      );
      await waitFor(() =>
        expect(
          screen.getByRole('status', { name: 'Can create chat' }).textContent,
        ).toBe('true'),
      );
      await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
      await user.click(
        screen.getByRole('button', { name: 'Send first message' }),
      );
      await waitFor(() =>
        expect(fake.service.createSession).toHaveBeenCalledOnce(),
      );
      if (choice === 'Close and reopen') {
        await user.click(
          screen.getByRole('button', { name: 'Probe toggle panel' }),
        );
        await user.click(
          screen.getByRole('button', { name: 'Probe toggle panel' }),
        );
      } else await user.click(screen.getByRole('button', { name: choice }));
      expect(view()).toBe(expectedView);
      expect(
        screen.getByRole('status', { name: 'Panel open' }).textContent,
      ).toBe(expectedOpen);
      await act(async () => release());
      await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalled());
      await waitFor(() =>
        expect(
          screen.getByRole('status', { name: 'Session list' }).textContent,
        ).toContain('s1'),
      );
      expect(view()).toBe(expectedView);
      expect(
        screen.getByRole('status', { name: 'Panel open' }).textContent,
      ).toBe(expectedOpen);
    },
  );
});

describe('canvas prompt publication ownership', () => {
  it.each([
    ['success', false],
    ['failure', false],
    ['success', true],
    ['failure', true],
  ] as const)(
    'preserves the abandoned draft on %s after closing the panel (reopen: %s)',
    async (outcome, reopen) => {
      const fake = createFakeAgentSessionService();
      const createSession = fake.service.createSession;
      let release!: () => void;
      fake.service.createSession = vi.fn(async (input) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        if (outcome === 'failure') throw new TypeError('Failed to fetch');
        return createSession(input);
      });
      const { user } = await renderWithProductData(
        <WorkSpaceHarness>
          <WorkSpaceProbe />
          <DraftDeliveryProbe />
        </WorkSpaceHarness>,
        { agentService: fake.service },
      );
      await waitFor(() =>
        expect(
          screen.getByRole('status', { name: 'Can create chat' }).textContent,
        ).toBe('true'),
      );
      expect(
        screen.getByRole('status', { name: 'Panel open' }).textContent,
      ).toBe('false');
      await user.click(
        screen.getByRole('button', { name: 'Probe start chat' }),
      );
      await waitFor(() =>
        expect(fake.service.createSession).toHaveBeenCalledOnce(),
      );
      expect(
        screen.getByRole('status', { name: 'Panel open' }).textContent,
      ).toBe('true');
      await user.click(
        screen.getByRole('button', { name: 'Probe toggle panel' }),
      );
      if (reopen)
        await user.click(
          screen.getByRole('button', { name: 'Probe toggle panel' }),
        );
      await act(async () => {
        release();
        await vi
          .mocked(fake.service.createSession)
          .mock.results[0]!.value.catch(() => undefined);
      });
      if (outcome === 'success')
        await waitFor(() =>
          expect(
            screen.getByRole('status', { name: 'Session list' }).textContent,
          ).toContain('s1'),
        );
      expect(view()).toBe('new-chat');
      expect(
        screen.getByRole('status', { name: 'Draft text' }).textContent,
      ).toBe('');
      expect(
        screen.getByRole('status', { name: 'Draft error' }).textContent,
      ).toBe('');
      expect(
        screen.getByRole('status', { name: 'Panel open' }).textContent,
      ).toBe(String(reopen));
    },
  );
});

function RecoverySubmissionProbe({
  onSettled,
}: {
  onSettled(sessionId: string | null): void;
}) {
  const workSpace = useWorkSpace();
  return (
    <button
      type='button'
      onClick={() =>
        workSpace.startChat(
          'Recover the project preview',
          SCRIPTED_MODEL.id,
          onSettled,
        )
      }
    >
      Start recovery chat
    </button>
  );
}

describe('recovery submission completion', () => {
  it.each(['success', 'failure', 'unavailable'] as const)(
    'settles its caller on %s',
    async (outcome) => {
      const fake = createFakeAgentSessionService({
        models: outcome === 'unavailable' ? [] : [SCRIPTED_MODEL],
      });
      if (outcome === 'failure')
        fake.service.sendMessage = vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        });
      const onSettled = vi.fn();
      const { user } = await renderWithProductData(
        <WorkSpaceHarness>
          <WorkSpaceProbe />
          <RecoverySubmissionProbe onSettled={onSettled} />
        </WorkSpaceHarness>,
        { agentService: fake.service },
      );
      await waitFor(() => expect(fake.service.listModels).toHaveBeenCalled());
      if (outcome !== 'unavailable')
        await waitFor(() =>
          expect(
            screen.getByRole('status', { name: 'Can create chat' }).textContent,
          ).toBe('true'),
        );
      await user.click(
        screen.getByRole('button', { name: 'Start recovery chat' }),
      );
      await waitFor(() =>
        expect(onSettled).toHaveBeenCalledWith(
          outcome === 'success' ? 's1' : null,
        ),
      );
      expect(onSettled).toHaveBeenCalledOnce();
    },
  );
});

it('captures the original recovery launch before sync and does not send after navigation', async () => {
  let release!: () => void;
  documentSync.current = {
    waitForReady: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  };
  const fake = createFakeAgentSessionService();
  const capture = vi.spyOn(fake.service, 'captureLaunch');
  const onSettled = vi.fn();
  const { user, doc } = await renderWithProductData(
    <WorkSpaceHarness>
      <WorkSpaceProbe />
      <RecoverySubmissionProbe onSettled={onSettled} />
    </WorkSpaceHarness>,
    { agentService: fake.service },
  );
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Can create chat' }).textContent,
    ).toBe('true'),
  );
  await user.click(screen.getByRole('button', { name: 'Start recovery chat' }));
  expect(capture).toHaveBeenCalledWith(doc.id);
  expect(fake.service.createSession).not.toHaveBeenCalled();
  setCurrentDoc(null);
  await act(async () => release());
  await waitFor(() => expect(onSettled).toHaveBeenCalledWith(null));
  expect(fake.service.createSession).not.toHaveBeenCalled();
  expect(fake.service.sendMessage).not.toHaveBeenCalled();
  setCurrentDoc(doc);
});

it('resets the selected chat when a restored library retains the physical document ID', async () => {
  function ScopedPanel() {
    const doc = useWorkspaceDoc();
    const [libraryId, setLibraryId] = useState('original');
    return (
      <WorkspaceDocumentBindingProvider
        value={{
          ref: {
            workspaceId: doc.id,
            origin: { kind: 'local', accountId: 'owner', libraryId },
          },
        }}
      >
        <button onClick={() => setLibraryId('restored')}>
          Restore library
        </button>
        <WorkSpaceHarness initialSessionId='original-session'>
          <WorkSpaceProbe />
        </WorkSpaceHarness>
      </WorkspaceDocumentBindingProvider>
    );
  }
  const fake = createFakeAgentSessionService();
  const { user } = await renderWithProductData(<ScopedPanel />, {
    agentService: fake.service,
  });
  expect(view()).toBe('chat:original-session');
  await user.click(screen.getByRole('button', { name: 'Restore library' }));
  expect(view()).toBe('new-chat');
});

it('shows a chat started before leaving the document once its session is created', async () => {
  let release!: () => void;
  documentSync.current = {
    waitForReady: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  };
  function ScopedPanel() {
    const doc = useWorkspaceDoc();
    const [libraryId, setLibraryId] = useState('a');
    return (
      <WorkspaceDocumentBindingProvider
        value={{
          ref: {
            workspaceId: doc.id,
            origin: { kind: 'local', accountId: 'owner', libraryId },
          },
        }}
      >
        <button onClick={() => setLibraryId(libraryId === 'a' ? 'b' : 'a')}>
          Switch document
        </button>
        <WorkSpaceHarness>
          <WorkSpaceProbe />
        </WorkSpaceHarness>
      </WorkspaceDocumentBindingProvider>
    );
  }
  const fake = createFakeAgentSessionService();
  const { user } = await renderWithProductData(<ScopedPanel />, {
    agentService: fake.service,
  });
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Can create chat' }).textContent,
    ).toBe('true'),
  );
  await user.click(screen.getByRole('button', { name: 'Probe start chat' }));
  await user.click(screen.getByRole('button', { name: 'Switch document' }));
  expect(view()).toBe('new-chat');
  await act(async () => release());
  await waitFor(() => expect(fake.service.sendMessage).toHaveBeenCalled());
  expect(view()).toBe('new-chat');
  await user.click(screen.getByRole('button', { name: 'Switch document' }));
  await waitFor(() => expect(view()).toMatch(/^chat:/));
  expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
    'true',
  );
});

function RemountPanelProbe() {
  const [generation, setGeneration] = useState(0);
  return (
    <>
      <button onClick={() => setGeneration((current) => current + 1)}>
        Reopen document
      </button>
      <WorkSpaceHarness key={generation}>
        <WorkSpaceProbe />
        <DraftDeliveryProbe />
      </WorkSpaceHarness>
    </>
  );
}

it('restores an empty new chat and its visibility after reopening the document', async () => {
  const fake = createFakeAgentSessionService();
  const { user } = await renderWithProductData(<RemountPanelProbe />, {
    agentService: fake.service,
  });
  await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
  await user.click(screen.getByRole('button', { name: 'Reopen document' }));
  expect(view()).toBe('new-chat');
  expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
    'true',
  );
  await user.click(screen.getByRole('button', { name: 'Probe toggle panel' }));
  await user.click(screen.getByRole('button', { name: 'Reopen document' }));
  expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
    'false',
  );
});

it('restores the selected session after reopening the document', async () => {
  const existing: AgentSessionSummary = {
    sessionId: 'existing',
    documentId: 'x',
    model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
    title: 'Existing',
    lastTurn: null,
    createdAt: new Date(0).toISOString(),
  };
  const fake = createFakeAgentSessionService({ sessions: [existing] });
  const { user } = await renderWithProductData(<RemountPanelProbe />, {
    agentService: fake.service,
    workspaceId: existing.documentId,
  });
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Session list' }).textContent,
    ).toBe('existing'),
  );
  await user.click(
    screen.getByRole('button', { name: 'Select existing chat' }),
  );
  await user.click(screen.getByRole('button', { name: 'Reopen document' }));
  expect(view()).toBe('chat:existing');
  expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
    'true',
  );
});
