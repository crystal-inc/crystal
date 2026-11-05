import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  AgentSessionEvent,
  AgentSessionModelOption,
  AgentSessionStreamItem,
  AgentSessionSummary,
  LocalAiAssignment,
  LocalAiDeviceFrame,
  LocalAiPublication,
} from '@repo/api-contracts';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createAiExecutionService } from '@/features/ai-agent/aiExecutionService';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { LocalAiHost } from '@/platform/ClientHost';
import type { ApiClient } from '@/shared/api/client';
import { fakeAgentEventsMany } from '../_agentEventsMany';

// Only the editor presentation inputs and network/native ports are faked.
// Execution, session, timeline, query and draft modules under test are real.
const editor = vi.hoisted(() => ({ pageId: 'page-first' }));
vi.mock('@/features/editor/core/hooks', () => ({
  usePages: () => ({ activePageId: editor.pageId }),
  useSelectedIds: () => [],
  useSceneGraph: () => ({ getNode: () => undefined }),
  useSelectionActions: () => ({ setSelection: () => undefined }),
}));
vi.mock(
  '@/features/editor/core/workspace/documentSync/DocumentSyncProvider',
  () => ({ useDocumentSync: () => null }),
);

afterEach(() => {
  cleanup();
  setCurrentDoc(null);
  editor.pageId = 'page-first';
});

function gate() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release };
}

/** Abortable port stream. Closing a reader does not delete durable history. */
function channel<T>() {
  const values: T[] = [];
  const listeners = new Set<() => void>();
  return {
    push(value: T) {
      values.push(value);
      for (const listener of [...listeners]) listener();
    },
    async *read(signal: AbortSignal): AsyncIterable<T> {
      let cursor = 0;
      while (!signal.aborted) {
        while (cursor < values.length) yield values[cursor++]!;
        await new Promise<void>((resolve) => {
          const wake = () => {
            listeners.delete(wake);
            signal.removeEventListener('abort', wake);
            resolve();
          };
          listeners.add(wake);
          signal.addEventListener('abort', wake, { once: true });
          if (signal.aborted) wake();
        });
      }
    },
  };
}
const model: AgentSessionModelOption = {
  id: 'device:codex:model',
  displayName: 'Fixture model',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};

function fixture() {
  const frames = channel<LocalAiDeviceFrame>();
  frames.push({ kind: 'connected', connectionId: 'connection', generation: 1 });
  const logs = new Map<
    string,
    ReturnType<typeof channel<AgentSessionStreamItem>>
  >();
  const history = new Map<string, AgentSessionEvent[]>();
  const readerSignals = new Map<string, AbortSignal[]>();
  const nativeGates = new Map<string, ReturnType<typeof gate>>();
  const receiptGates = new Map<string, ReturnType<typeof gate>>();
  const sessions: AgentSessionSummary[] = ['first', 'other'].map((id) => ({
    sessionId: id,
    documentId: `doc-${id}`,
    model: { id: model.id, executionLocation: 'device' },
    title: id,
    lastTurn: null,
    createdAt: '2026-11-02T10:00:00Z',
  }));
  const eventsFor = (id: string) => {
    if (!logs.has(id)) logs.set(id, channel<AgentSessionStreamItem>());
    return logs.get(id)!;
  };
  const append = (id: string, payload: AgentSessionEvent['payload']) => {
    const log = history.get(id) ?? [];
    const event: AgentSessionEvent = {
      seq: log.length + 1,
      turnId: `turn-${id}`,
      sessionPath: [],
      createdAt: '2026-11-02T10:00:00Z',
      payload,
    };
    log.push(event);
    history.set(id, log);
    eventsFor(id).push(event);
  };
  let deviceSignal: AbortSignal | undefined;
  const bindPrincipal = vi.fn(async (_principal: string | null) => undefined);
  const acknowledge = vi.fn(async () => undefined);
  const execute = vi.fn(async function* (
    assignment: LocalAiAssignment,
    signal: AbortSignal,
  ) {
    const id = assignment.fence.assignmentId;
    await Promise.race([
      nativeGates.get(id)!.ready,
      new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      ),
    ]);
    if (signal.aborted) return;
    yield {
      fence: assignment.fence,
      sequence: 1,
      event: { kind: 'completed', outcome: 'completed' },
    } satisfies LocalAiPublication;
  });
  const host: LocalAiHost = {
    bindPrincipal,
    deviceId: async () => 'device',
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
    discover: async () => ({ models: [], diagnostics: [] }),
    execute,
    acknowledge,
    status: async () => null,
    dispose: vi.fn(async () => undefined),
  };
  const cancelTurn = vi.fn();
  const publish = vi.fn(async (publication: LocalAiPublication) => {
    const id = publication.fence.assignmentId;
    await receiptGates.get(id)!.ready;
    append(id, {
      kind: 'message.delta',
      step: 0,
      attempt: 1,
      delta: `Finished ${id}`,
    });
    append(id, { kind: 'turn.completed' });
    return { lastSequence: publication.sequence };
  });
  const sendMessage = vi.fn(
    async ({ sessionId, text }: { sessionId: string; text: string }) => {
      nativeGates.set(sessionId, gate());
      receiptGates.set(sessionId, gate());
      append(sessionId, {
        kind: 'turn.queued',
        ordinal: 1,
        text,
        attachmentIds: [],
      });
      append(sessionId, { kind: 'turn.started', ordinal: 1 });
      const assignment: LocalAiAssignment = {
        fence: {
          assignmentId: sessionId,
          connectionId: 'connection',
          generation: 1,
        },
        principalId: 'user',
        deviceId: 'device',
        offeringId: model.id,
        command: {
          kind: 'session.run-turn',
          sessionHandle: `handle-${sessionId}`,
          turn: {
            requestId: `host:turn-${sessionId}:step:0`,
            messages: [{ role: 'user', content: text }],
            params: { maxTokens: 100 },
            executionProfile: { timeoutMs: 10000 },
            output: { kind: 'text' },
          },
        },
      };
      frames.push({ kind: 'assignment', assignment });
      return { turnId: `turn-${sessionId}` };
    },
  );
  const api = {
    agent: {
      listModels: async () => ({ models: [model] }),
      listSessions: async ({ documentId }: { documentId: string }) => ({
        sessions: sessions.filter(
          (session) => session.documentId === documentId,
        ),
      }),
      rebindSession: async () => ({ connected: true }),
      sendMessage,
      cancelTurn,
      eventsMany: fakeAgentEventsMany(
        async (
          { sessionId, sinceSeq }: { sessionId: string; sinceSeq: number },
          { signal }: { signal: AbortSignal },
        ) => {
          readerSignals.set(sessionId, [
            ...(readerSignals.get(sessionId) ?? []),
            signal,
          ]);
          const stream = eventsFor(sessionId);
          const replay = [...(history.get(sessionId) ?? [])].filter(
            (event) => event.seq > sinceSeq,
          );
          return (async function* () {
            yield* replay;
            let cursor = replay.at(-1)?.seq ?? sinceSeq;
            yield { kind: 'caught-up' as const, seq: cursor };
            for await (const item of stream.read(signal)) {
              if (!('kind' in item) && item.seq > cursor) {
                cursor = item.seq;
                yield item;
              }
            }
          })();
        },
      ),
    },
    localAi: {
      deviceChallenge: async () => ({
        challengeId: 'challenge',
        bytes: 'bytes',
        expiresAtMs: 1,
      }),
      connect: async (_input: unknown, { signal }: { signal: AbortSignal }) => {
        deviceSignal = signal;
        return frames.read(signal);
      },
      updateDiscovery: async () => true,
      claim: vi.fn(async () => ({ stage: 'accepted', lastSequence: 0 })),
      started: vi.fn(async () => ({ stage: 'started', lastSequence: 0 })),
      publish,
    },
  } as unknown as ApiClient;
  const auth = {
    getSnapshot: () => ({
      status: 'authenticated',
      principal: { userId: 'user', sessionId: 'login' },
    }),
    subscribe: () => () => undefined,
  } as unknown as BrowserAuthSession;
  const execution = createAiExecutionService({
    localHost: () => host,
    session: auth,
    api,
  });
  const service = createAgentSessionService({
    api,
    connectDevice: () => execution.connectDevice(),
    discoverDeviceModels: () => execution.discoverDeviceModels(),
    subscribeDeviceConnected: (listener) =>
      execution.subscribeConnected(listener),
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
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={service}>{children}</AgentSessionProvider>
    </QueryClientProvider>
  );
  const open = (sessionId: string) =>
    renderHook(
      () =>
        useAgentChatCore({
          documentId: `doc-${sessionId}`,
          sessionId,
          draftModelId: null,
          onOpenSession: vi.fn(),
          onNewChat: vi.fn(),
        }),
      { wrapper },
    );
  return {
    open,
    execution,
    sendMessage,
    cancelTurn,
    execute,
    publish,
    bindPrincipal,
    acknowledge,
    host,
    nativeGates,
    receiptGates,
    readerSignals,
    deviceSignal: () => deviceSignal,
    async dispose() {
      for (const value of nativeGates.values()) value.release();
      for (const value of receiptGates.values()) value.release();
      service.dispose();
      await execution.dispose();
      client.clear();
    },
  };
}

it.each(['close-panel', 'switch-chat', 'switch-page'] as const)(
  'finishes accepted device work after %s outlives the chat reader and replays it once on reopen',
  async (mode) => {
    const firstDoc = await WorkspaceTesting.open({ workspaceId: 'doc-first' });
    const otherDoc = await WorkspaceTesting.open({ workspaceId: 'doc-other' });
    setCurrentDoc(firstDoc);
    const f = fixture();
    const first = f.open('first');
    const other = f.open('other');
    try {
      await waitFor(() =>
        expect(first.result.current.state.loading).toBe(false),
      );
      await act(async () => {
        expect(
          await first.result.current.actions.send('Finish the first task'),
        ).toBe(true);
        expect(
          await other.result.current.actions.send(
            'Keep the other task independent',
          ),
        ).toBe(true);
      });
      await waitFor(() => expect(f.execute).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(first.result.current.state.running).toBe(true),
      );
      await waitFor(() =>
        expect(other.result.current.state.running).toBe(true),
      );
      const firstReader = f.readerSignals.get('first')!.at(-1)!;
      const otherReader = f.readerSignals.get('other')!.at(-1)!;
      first.unmount();
      if (mode === 'close-panel') other.unmount();
      if (mode === 'switch-page') {
        editor.pageId = 'page-other';
        setCurrentDoc(otherDoc);
        other.rerender();
      }
      // The real default grace is 1,000ms: establish actual reader retirement.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1_100));
      });
      expect(firstReader.aborted).toBe(true);
      // Retiring one interest replaces the shared batch, while the remaining
      // chat keeps its own timeline and receives a live replacement reader.
      expect(otherReader.aborted).toBe(true);
      if (mode !== 'close-panel')
        expect(f.readerSignals.get('other')!.at(-1)!.aborted).toBe(false);
      expect(f.deviceSignal()?.aborted).toBe(false);
      expect(f.execution.getConnectionStatus()).toBe('connected');
      expect(f.bindPrincipal.mock.calls).toEqual([['user']]);
      expect(f.host.dispose).not.toHaveBeenCalled();
      expect(f.cancelTurn).not.toHaveBeenCalled();
      f.nativeGates.get('first')!.release();
      await waitFor(() => expect(f.publish).toHaveBeenCalledTimes(1));
      expect(f.acknowledge).not.toHaveBeenCalled();
      f.receiptGates.get('first')!.release();
      await waitFor(() => expect(f.acknowledge).toHaveBeenCalledTimes(1));
      expect(firstReader.aborted).toBe(true);
      expect(f.deviceSignal()?.aborted).toBe(false);
      if (mode !== 'close-panel') {
        expect(other.result.current.state.running).toBe(true);
        expect(other.result.current.state.turns[0]?.phase).toBe('running');
        expect(other.result.current.state.turns[0]?.items).not.toContainEqual(
          expect.objectContaining({ text: 'Finished first' }),
        );
      }
      f.nativeGates.get('other')!.release();
      f.receiptGates.get('other')!.release();
      await waitFor(() => expect(f.acknowledge).toHaveBeenCalledTimes(2));
      setCurrentDoc(firstDoc);
      const reopened = f.open('first');
      await waitFor(() =>
        expect(reopened.result.current.state.loading).toBe(false),
      );
      expect(reopened.result.current.state.running).toBe(false);
      expect(reopened.result.current.state.turns).toHaveLength(1);
      expect(reopened.result.current.state.turns[0]).toMatchObject({
        turnId: 'turn-first',
        phase: 'completed',
        userText: 'Finish the first task',
        items: [
          expect.objectContaining({ kind: 'text', text: 'Finished first' }),
        ],
      });
      reopened.unmount();
      other.unmount();
      const reopenedOther = f.open('other');
      await waitFor(() =>
        expect(reopenedOther.result.current.state.loading).toBe(false),
      );
      expect(reopenedOther.result.current.state.turns).toHaveLength(1);
      expect(reopenedOther.result.current.state.turns[0]).toMatchObject({
        turnId: 'turn-other',
        phase: 'completed',
        items: [
          expect.objectContaining({ kind: 'text', text: 'Finished other' }),
        ],
      });
      expect(f.sendMessage).toHaveBeenCalledTimes(2);
      expect(f.execute).toHaveBeenCalledTimes(2);
      expect(f.cancelTurn).not.toHaveBeenCalled();
      expect(f.bindPrincipal.mock.calls).toEqual([['user']]);
      reopenedOther.unmount();
    } finally {
      cleanup();
      await f.dispose();
      setCurrentDoc(null);
      await firstDoc.destroy();
      await otherDoc.destroy();
    }
  },
);
