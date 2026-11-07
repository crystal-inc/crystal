import { useState } from 'react';
import { WorkspaceDocumentBindingProvider, useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from './_workSpaceHarness';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';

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
  it('starts a new workspace in empty chat and restores each workspace own panel', async () => {
    const fake = createFakeAgentSessionService();
    const firstId = crypto.randomUUID();
    const secondId = crypto.randomUUID();
    const open = (workspaceId: string) => renderWithProductData(
      <WorkSpaceHarness><WorkSpaceProbe /></WorkSpaceHarness>,
      { workspaceId, agentService: fake.service },
    );
    const first = await open(firstId);
    expect(view()).toBe('new-chat');
    await first.user.click(screen.getByRole('button', { name: 'Probe tokens' }));
    first.unmount();

    const second = await open(secondId);
    expect(view()).toBe('new-chat');
    await second.user.click(screen.getByRole('button', { name: 'Probe new chat' }));
    second.unmount();

    const restoredFirst = await open(firstId);
    expect(view()).toBe('tokens');
    restoredFirst.unmount();
    const restoredSecond = await open(secondId);
    expect(view()).toBe('new-chat');
    restoredSecond.unmount();
    expect(fake.service.createSession).not.toHaveBeenCalled();
    expect(fake.service.sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['Probe new chat', 'new-chat'],
    ['Probe tokens', 'tokens'],
    ['Probe start chat', 'chat:s1'],
  ])('restores the chosen panel after remount: %s', async (action, expected) => {
    function Fixture() {
      const [generation, setGeneration] = useState(0);
      return <>
        <button onClick={() => setGeneration(value => value + 1)}>Remount panel</button>
        <WorkSpaceHarness key={generation}><WorkSpaceProbe /></WorkSpaceHarness>
      </>;
    }
    const fake = createFakeAgentSessionService();
    const { user } = await renderWithProductData(<Fixture />, { agentService: fake.service });
    await waitFor(() => expect(screen.getByRole('status', { name: 'Can create chat' }).textContent).toBe('true'));
    await user.click(screen.getByRole('button', { name: action }));
    await waitFor(() => expect(view()).toBe(expected));
    await user.click(screen.getByRole('button', { name: 'Remount panel' }));
    expect(view()).toBe(expected);
    if (expected === 'new-chat') {
      expect(fake.service.createSession).not.toHaveBeenCalled();
      expect(fake.service.sendMessage).not.toHaveBeenCalled();
    }
  });

  it('opens a draft, Tokens and back in the same slot', async () => {
    const { user } = await render();
    expect(view()).toBe('new-chat');
    await user.click(screen.getByRole('button', { name: 'Probe new chat' }));
    expect(view()).toBe('new-chat');
    expect(screen.getByRole('status', { name: 'Panel open' }).textContent).toBe(
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Probe tokens' }));
    expect(view()).toBe('tokens');
    await user.click(screen.getByRole('button', { name: 'Probe reset' }));
    expect(view()).toBe('tokens');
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

  it('uses the service session query without adding a second document sync gate in the panel', async () => {
    const waitForReady = vi.fn(async () => {});
    documentSync.current = { waitForReady };
    const fake = createFakeAgentSessionService();
    const { doc } = await render(fake);
    await waitFor(() => expect(fake.service.listSessions).toHaveBeenCalledOnce());
    expect(fake.service.listSessions).toHaveBeenCalledWith(doc.id, undefined);
    expect(waitForReady).not.toHaveBeenCalled();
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

  it('does not reopen a submitted canvas chat after the reader switches to Tokens', async () => {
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
    expect(view()).toBe('tokens');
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
    ['Probe tokens', 'tokens', 'true'],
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
    return <WorkspaceDocumentBindingProvider value={{ ref: { workspaceId: doc.id, origin: { kind: 'local', accountId: 'owner', libraryId } } }}>
      <button onClick={() => setLibraryId('restored')}>Restore library</button>
      <WorkSpaceHarness initialSessionId="original-session"><WorkSpaceProbe /></WorkSpaceHarness>
    </WorkspaceDocumentBindingProvider>;
  }
  const fake = createFakeAgentSessionService();
  const { user } = await renderWithProductData(<ScopedPanel />, { agentService: fake.service });
  expect(view()).toBe('chat:original-session');
  await user.click(screen.getByRole('button', { name: 'Restore library' }));
  expect(view()).toBe('new-chat');
});
