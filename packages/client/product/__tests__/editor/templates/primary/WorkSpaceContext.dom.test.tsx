import { useState } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
import {
  WorkspaceDocumentBindingProvider,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';
import {
  CodeModeProvider,
  useCodeModeOwner,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';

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

describe('work space value', () => {
  it('replaces switches until the selected chat advances and persists the resulting history', async () => {
    function ModeHistoryProbe() {
      const workSpace = useWorkSpace();
      return (
        <>
          <button onClick={() => workSpace.showSession('existing')}>
            Select existing chat
          </button>
          <button onClick={() => workSpace.showSession('other')}>
            Select other chat
          </button>
          <button onClick={() => workSpace.recordChatModeChange('code')}>
            Record Code mode
          </button>
          <button onClick={() => workSpace.recordChatModeChange('design')}>
            Record Design mode
          </button>
          <output aria-label='Switch history'>
            {workSpace.chatModeChanges.map(({ mode }) => mode).join(', ')}
          </output>
        </>
      );
    }
    const fake = createFakeAgentSessionService();
    const content = (key: string) => (
      <WorkSpaceHarness key={key}>
        <ModeHistoryProbe />
      </WorkSpaceHarness>
    );
    const { user, rerender } = await renderWithProductData(content('initial'), {
      agentService: fake.service,
    });
    const click = (name: string) =>
      user.click(screen.getByRole('button', { name }));
    const history = () =>
      screen.getByRole('status', { name: 'Switch history' }).textContent;

    await click('Record Code mode');
    expect(history()).toBe('');
    await click('Select existing chat');
    const timelines = fake.service.timelines;
    onTestFinished(timelines.subscribe('existing', () => {}));
    fake.emit('existing', 'turn', {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Update the hero',
      attachmentIds: [],
    });
    await waitFor(() =>
      expect(timelines.getSnapshot('existing').timeline.lastSeq).toBe(1),
    );

    await click('Record Code mode');
    expect(history()).toBe('code');
    await click('Record Design mode');
    expect(history()).toBe('design');

    fake.emit('existing', 'turn', {
      kind: 'message.completed',
      step: 0,
      text: 'The hero was updated.',
    });
    await waitFor(() =>
      expect(timelines.getSnapshot('existing').timeline.lastSeq).toBe(2),
    );
    await click('Record Code mode');
    expect(history()).toBe('design, code');

    await click('Select other chat');
    expect(history()).toBe('');
    await click('Select existing chat');
    rerender(content('restored'));
    expect(history()).toBe('design, code');
    expect(fake.service.createSession).not.toHaveBeenCalled();
    expect(fake.service.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the selected chat and both Agents columns open or closed across editor modes', async () => {
    function ModeProbe() {
      const owner = useCodeModeOwner()!;
      const mode = useEditorMode();
      const workSpace = useWorkSpace();
      return (
        <>
          <output aria-label='Editor mode'>{mode}</output>
          <output aria-label='Agents list open'>
            {String(workSpace.listOpen)}
          </output>
          <button
            onClick={() => owner.setMode(mode === 'code' ? 'design' : 'code')}
          >
            Switch editor mode
          </button>
          <button onClick={workSpace.toggleList}>Toggle Agents list</button>
          <button onClick={() => workSpace.showSession('existing')}>
            Open existing chat
          </button>
        </>
      );
    }
    const { doc, user, rerender, unmount } = await renderWithProductData(<></>);
    const canvas = createPageCanvasSession(
      doc,
      doc.getPages()[0]!,
      {
        viewId: 'main-canvas',
        paneId: 'main',
        resource: { kind: 'canvas', key: doc.id },
      },
      () => true,
    );
    try {
      rerender(
        <CanvasSessionProvider value={canvas.session}>
          <CodeModeProvider>
            <WorkSpaceHarness>
              <ModeProbe />
              <WorkSpaceProbe />
            </WorkSpaceHarness>
          </CodeModeProvider>
        </CanvasSessionProvider>,
      );
      const switchMode = () =>
        user.click(screen.getByRole('button', { name: 'Switch editor mode' }));
      const toggleList = () =>
        user.click(screen.getByRole('button', { name: 'Toggle Agents list' }));
      const state = () =>
        ['Editor mode', 'Panel open', 'Agents list open'].map(
          (name) => screen.getByRole('status', { name }).textContent,
        );

      await switchMode();
      expect(state()).toEqual(['code', 'false', 'false']);
      await user.click(
        screen.getByRole('button', { name: 'Open existing chat' }),
      );
      await toggleList();
      await switchMode();
      expect(state()).toEqual(['design', 'true', 'true']);
      expect(view()).toBe('chat:existing');
      await user.click(
        screen.getByRole('button', { name: 'Probe toggle panel' }),
      );
      await toggleList();
      await switchMode();
      expect(state()).toEqual(['code', 'false', 'false']);
      expect(view()).toBe('chat:existing');
    } finally {
      unmount();
      canvas.close();
    }
  });

  it('shows Tokens or Components in the one left panel, and closes it from the open one', async () => {
    const { user } = await render();
    const state = () => [
      screen.getByRole('status', { name: 'Tokens open' }).textContent,
      screen.getByRole('status', { name: 'Components open' }).textContent,
    ];
    const tokens = screen.getByRole('button', { name: 'Probe tokens' });
    const components = screen.getByRole('button', { name: 'Probe components' });

    await user.click(components);
    expect(state()).toEqual(['false', 'true']);
    // The other view switches the panel over rather than closing it.
    await user.click(tokens);
    expect(state()).toEqual(['true', 'false']);
    await user.click(components);
    expect(state()).toEqual(['false', 'true']);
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

  it('adds the code request to the same draft and waits for the user to send', async () => {
    const fake = createFakeAgentSessionService();
    function Bring() {
      const workspace = useWorkSpace();
      const chat = useAgentChatCore({
        documentId: workspace.documentId,
        sessionId: 'previous',
        draftModelId: null,
        onOpenSession: workspace.openSession,
        onNewChat: workspace.newChat,
      });
      return (
        <>
          <button
            type='button'
            onClick={() =>
              workspace.prepareChatDraft(
                'Implement the selected canvas elements in code.',
              )
            }
          >
            Bring to code
          </button>
          <textarea
            aria-label='Current draft'
            value={chat.state.draft}
            onChange={(event) => chat.actions.setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter')
                void chat.actions.send(chat.state.draft);
            }}
          />
        </>
      );
    }
    const { user } = await renderWithProductData(
      <WorkSpaceHarness initialSessionId='previous'>
        <WorkSpaceProbe />
        <Bring />
      </WorkSpaceHarness>,
      {
        agentService: fake.service,
        setup: (doc) =>
          fake.setSessions([
            {
              sessionId: 'previous',
              documentId: doc.id,
              model: SCRIPTED_MODEL,
              title: 'Original design',
              createdAt: new Date(0).toISOString(),
              lastTurn: null,
            },
          ]),
      },
    );
    const draft = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Current draft',
    });
    await user.type(draft, 'Keep the existing navigation.');
    await user.click(
      screen.getByRole('button', { name: 'Probe toggle panel' }),
    );
    const bring = screen.getByRole('button', { name: 'Bring to code' });
    await user.click(bring);
    await user.click(bring);
    expect(view()).toBe('chat:previous');
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    expect(draft.value).toBe(
      'Implement the selected canvas elements in code.\nKeep the existing navigation.',
    );
    expect(fake.service.createSession).not.toHaveBeenCalled();
    expect(fake.service.sendMessage).not.toHaveBeenCalled();
    await user.click(draft);
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(fake.service.sendMessage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          sessionId: 'previous',
          text: 'Implement the selected canvas elements in code.\nKeep the existing navigation.',
        }),
      ),
    );
    expect(fake.service.createSession).not.toHaveBeenCalled();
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
    <button
      type='button'
      onClick={() => void chat.actions.send('Build a pricing page')}
    >
      Send first message
    </button>
  );
}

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
