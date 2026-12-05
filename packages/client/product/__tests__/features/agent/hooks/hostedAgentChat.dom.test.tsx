import { transferableAbortController } from 'node:util';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentSessionEvent } from '@repo/api-contracts';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

vi.mock('@/features/editor/core/hooks', () => ({
  usePages: () => ({ activePageId: 'page' }),
  useSelectedIds: () => [],
  useSceneGraph: () => null,
  useSelectionActions: () => ({ setSelection: () => {} }),
}));
beforeEach(() => {
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(events: AgentSessionEvent[] = [], failCancelOnce = false) {
  const calls: Request[] = [];
  let settleSend!: (value: { turnId: string } | Error) => void;
  const sendReply = new Promise<{ turnId: string } | Error>((resolve) => {
    settleSend = resolve;
  });
  let releaseSessions!: () => void;
  const sessionsReady = new Promise<void>((resolve) => {
    releaseSessions = resolve;
  });
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.crystal.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      calls.push(request);
      const path = new URL(request.url).pathname;
      if (path.endsWith('/listModels'))
        return Response.json({ json: { models: [] } });
      if (path.endsWith('/listSessions')) {
        await sessionsReady;
        return Response.json({
          json: {
            sessions: [
              {
                sessionId: 'chat',
                documentId: 'file',
                model: { id: 'model', executionLocation: 'crystal' },
                title: 'Recovered chat',
                lastTurn: null,
                createdAt: '2026-01-01T00:00:00Z',
              },
            ],
          },
        });
      }
      if (path.endsWith('/eventsMany'))
        return new Response(
          new ReadableStream({
            start(controller) {
              // History, then the `caught-up` control item the server sends
              // once it has drained — the chat shows nothing before it.
              const items = [
                ...events,
                { kind: 'caught-up', seq: events.at(-1)?.seq ?? 0 },
              ];
              for (const item of items)
                controller.enqueue(
                  new TextEncoder().encode(
                    `event: message\ndata: ${JSON.stringify({ json: { kind: 'event', sessionId: 'chat', item } })}\n\n`,
                  ),
                );
              request.signal.addEventListener(
                'abort',
                () => controller.close(),
                { once: true },
              );
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      if (path.endsWith('/sendMessage')) {
        const reply = await sendReply;
        if (reply instanceof Error) throw reply;
        return Response.json({ json: reply });
      }
      if (path.endsWith('/cancelTurn')) {
        if (failCancelOnce) {
          failCancelOnce = false;
          throw new TypeError('fetch failed');
        }
        return Response.json({ json: { result: 'requested' } });
      }
      if (path.endsWith('/listUndoableTurns'))
        return Response.json({ json: { turnIds: ['ambiguous-turn'] } });
      if (path.endsWith('/undoTurn'))
        return Response.json({
          json: { result: 'undone', reverted: 1, skipped: 0 },
        });
      throw new Error(`Unexpected request ${path}`);
    },
  });
  const links = createResourceLinkContext({ scope });
  links.remember('https://crystal.test/workspace/file?linkId=first');
  const service = createAgentSessionService({
    api: createHostedCatalogApi(scope),
    uploadBaseUrl: scope.endpoint,
    getAuthorization: scope.session.getRequestAuthorization,
    captureRequest: (documentId) => ({
      api: createHostedCatalogApi(
        scope,
        documentId
          ? links.capture({ kind: 'workspace', id: documentId })
          : undefined,
      ),
      getAuthorization: scope.session.getRequestAuthorization,
      signal: scope.signal,
    }),
    connectDevice: async () => ({
      kind: 'unavailable',
      diagnostic: { code: 'agent.device-required', message: 'test' },
    }),
    graceMs: 0,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={service}>{children}</AgentSessionProvider>
    </QueryClientProvider>
  );
  const mount = () =>
    renderHook(
      () =>
        useAgentChatCore({
          documentId: 'file',
          sessionId: 'chat',
          draftModelId: null,
          onOpenSession: () => {},
          onNewChat: () => {},
        }),
      { wrapper },
    );
  return {
    scope,
    links,
    service,
    calls,
    mount,
    releaseSessions,
    settleSend,
    close: () => {
      service.dispose();
      scope.destroy();
      client.clear();
    },
  };
}

it('cold-opens the actual hosted chat while the initial session list is still pending', async () => {
  const h = setup();
  try {
    const chat = h.mount();
    await waitFor(() =>
      expect(
        h.calls.some((request) => request.url.endsWith('/eventsMany')),
      ).toBe(true),
    );
    expect(chat.result.current.state.title).toBeNull();
    expect(
      h.calls
        .find((request) => request.url.endsWith('/eventsMany'))
        ?.headers.get('x-crystal-resource-link'),
    ).toBe('first');
    await act(async () => h.releaseSessions());
    await waitFor(() =>
      expect(chat.result.current.state.title).toBe('Recovered chat'),
    );
    chat.unmount();
  } finally {
    h.close();
  }
});

it('retries pending Stop with its original HTTP origin after a new foreground reader', async () => {
  const h = setup(
    [
      {
        seq: 1,
        turnId: 'replayed-turn',
        sessionPath: [],
        createdAt: '2026-01-01T00:00:00Z',
        payload: {
          kind: 'turn.queued',
          ordinal: 1,
          text: 'Recovered work',
          attachmentIds: [],
        },
      },
    ],
    true,
  );
  try {
    const chat = h.mount();
    await waitFor(() => expect(chat.result.current.state.running).toBe(true));
    act(() => chat.result.current.actions.stop());
    await waitFor(() =>
      expect(
        h.calls.filter((request) => request.url.endsWith('/cancelTurn')),
      ).toHaveLength(1),
    );
    expect(
      h.calls
        .find((request) => request.url.endsWith('/cancelTurn'))
        ?.headers.get('x-crystal-resource-link'),
    ).toBe('first');
    expect(h.service.isStopping('replayed-turn')).toBe(true);
    await act(async () => h.releaseSessions());
    chat.unmount();
    h.links.remember('https://crystal.test/workspace/file?linkId=replacement');
    const reopened = h.mount();
    // The new foreground reader retries the unconfirmed Stop before replay.
    await waitFor(() => {
      expect(reopened.result.current.state.loading).toBe(false);
      expect(reopened.result.current.state.turns).toContainEqual(
        expect.objectContaining({
          turnId: 'replayed-turn',
          userText: 'Recovered work',
          phase: 'cancelled',
          pending: false,
        }),
      );
      expect(reopened.result.current.state.running).toBe(false);
      expect(
        h.calls.filter((request) => request.url.endsWith('/cancelTurn')),
      ).toHaveLength(2);
    });
    await h.service.undoTurn('replayed-turn');
    expect(
      h.calls
        .filter(
          (request) =>
            request.url.endsWith('/cancelTurn') ||
            request.url.endsWith('/undoTurn'),
        )
        .map((request) => request.headers.get('x-crystal-resource-link')),
    ).toEqual(['first', 'first', 'first']);
    expect(
      h.calls
        .filter((request) => request.url.endsWith('/eventsMany'))
        .map((request) => request.headers.get('x-crystal-resource-link')),
    ).toEqual(['first', 'replacement']);
    reopened.unmount();
  } finally {
    h.close();
  }
});

it('displays Link2 replay while Stop waits for a pending Link1 send to identify its original turn', async () => {
  const events: AgentSessionEvent[] = [];
  const h = setup(events);
  try {
    const first = h.mount();
    await act(async () => h.releaseSessions());
    const send = h.service.sendMessage({
      documentId: 'file',
      sessionId: 'chat',
      text: 'Pending',
      editorContext: { pageId: 'page', selectedIds: [] },
    });
    await waitFor(() =>
      expect(
        h.calls.some((request) => request.url.endsWith('/sendMessage')),
      ).toBe(true),
    );
    first.unmount();
    h.links.remember('https://crystal.test/workspace/file?linkId=replacement');
    events.push({
      seq: 1,
      turnId: 'pending-turn',
      sessionPath: [],
      createdAt: '2026-01-01T00:00:00Z',
      payload: {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Pending',
        attachmentIds: [],
      },
    });
    const reopened = h.mount();
    await waitFor(() =>
      expect(reopened.result.current.state.running).toBe(true),
    );
    await act(async () => reopened.result.current.actions.stop());
    expect(
      h.calls.filter((request) => request.url.endsWith('/cancelTurn')),
    ).toHaveLength(0);
    await act(async () => {
      h.settleSend({ turnId: 'pending-turn' });
      await send;
    });
    await waitFor(() =>
      expect(
        h.calls.filter((request) => request.url.endsWith('/cancelTurn')),
      ).toHaveLength(1),
    );
    expect(
      h.calls
        .find((request) => request.url.endsWith('/cancelTurn'))
        ?.headers.get('x-crystal-resource-link'),
    ).toBe('first');
    reopened.unmount();
  } finally {
    h.close();
  }
});

it('keeps ambiguous failed-send actions unresolved until an explicit fresh foreground recovery', async () => {
  const events: AgentSessionEvent[] = [];
  const h = setup(events);
  try {
    const first = h.mount();
    await act(async () => h.releaseSessions());
    const send = h.service.sendMessage({
      documentId: 'file',
      sessionId: 'chat',
      text: 'Pending',
      editorContext: { pageId: 'page', selectedIds: [] },
    });
    const failedSend = expect(send).rejects.toThrow();
    await waitFor(() =>
      expect(
        h.calls.some((request) => request.url.endsWith('/sendMessage')),
      ).toBe(true),
    );
    first.unmount();
    h.links.remember('https://crystal.test/workspace/file?linkId=replacement');
    events.push({
      seq: 1,
      turnId: 'ambiguous-turn',
      sessionPath: [],
      createdAt: '2026-01-01T00:00:00Z',
      payload: {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Pending',
        attachmentIds: [],
      },
    });
    const reopened = h.mount();
    await waitFor(() =>
      expect(reopened.result.current.state.running).toBe(true),
    );
    const cancel = h.service.cancelTurn('ambiguous-turn');
    const unresolved = expect(cancel).rejects.toMatchObject({
      code: 'AGENT_TURN_ORIGIN_UNRESOLVED',
    });
    h.settleSend(new Error('Reply lost after server may have accepted'));
    await failedSend;
    await unresolved;
    await h.service.listUndoableTurns('chat');
    await expect(h.service.cancelTurn('ambiguous-turn')).rejects.toMatchObject({
      code: 'AGENT_TURN_ORIGIN_UNRESOLVED',
    });
    expect(
      h.calls.filter((request) => request.url.endsWith('/cancelTurn')),
    ).toHaveLength(0);
    reopened.unmount();
    const recovered = h.mount();
    await waitFor(() =>
      expect(recovered.result.current.state.running).toBe(true),
    );
    await h.service.cancelTurn('ambiguous-turn');
    expect(
      h.calls
        .find((request) => request.url.endsWith('/cancelTurn'))
        ?.headers.get('x-crystal-resource-link'),
    ).toBe('replacement');
    recovered.unmount();
  } finally {
    h.close();
  }
});

it.each(['reader-reset', 'scope-retirement'] as const)(
  'cancels uncertain action waits on %s without late dispatch',
  async (retirement) => {
    const events: AgentSessionEvent[] = [];
    const h = setup(events);
    try {
      const first = h.mount();
      await act(async () => h.releaseSessions());
      const send = h.service.sendMessage({
        documentId: 'file',
        sessionId: 'chat',
        text: 'Pending',
        editorContext: { pageId: 'page', selectedIds: [] },
      });
      const finishedSend = send.catch(() => undefined);
      await waitFor(() =>
        expect(
          h.calls.some((request) => request.url.endsWith('/sendMessage')),
        ).toBe(true),
      );
      first.unmount();
      h.links.remember(
        'https://crystal.test/workspace/file?linkId=replacement',
      );
      events.push({
        seq: 1,
        turnId: 'pending-turn',
        sessionPath: [],
        createdAt: '2026-01-01T00:00:00Z',
        payload: {
          kind: 'turn.queued',
          ordinal: 1,
          text: 'Pending',
          attachmentIds: [],
        },
      });
      const reopened = h.mount();
      await waitFor(() =>
        expect(reopened.result.current.state.running).toBe(true),
      );
      const stopped = expect(
        h.service.cancelTurn('pending-turn'),
      ).rejects.toThrow();
      await act(async () => {
        if (retirement === 'reader-reset')
          h.service.openReader!('file', 'chat');
        else h.scope.destroy();
      });
      await stopped;
      await act(async () => {
        h.settleSend({ turnId: 'pending-turn' });
        await finishedSend;
      });
      expect(
        h.calls.filter((request) => request.url.endsWith('/cancelTurn')),
      ).toHaveLength(0);
      reopened.unmount();
    } finally {
      h.close();
    }
  },
);
