import { QueryClient } from '@tanstack/react-query';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
import { createAgentChatNames } from '@/features/agent/application/agentChatNames';
import { createAgentNews } from '@/features/agent/application/agentNews';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import type {
  AgentSessionEvent,
  AgentSessionEventPayload,
  AgentSessionModelOption,
  AgentSessionSummary,
} from '@repo/api-contracts';
import { vi } from 'vitest';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { createAgentCanvasActivityRegistry } from '@/features/agent/application/agentCanvasActivityRegistry';
import { createAgentTimelineRegistry } from '@/features/agent/application/agentTimelineRegistry';

export const SCRIPTED_MODEL: AgentSessionModelOption = {
  id: 'crystal:e2e:scripted',
  displayName: 'E2E scripted model',
  executionLocation: 'crystal',
  availability: 'available',
  vision: false,
};

/**
 * An in-memory `agent` backend for DOM tests: real timeline registry and stream, events pushed by
 * the test with `emit`. Every RPC method is a `vi.fn` so a test can assert or override it.
 */
export function createFakeAgentSessionService(
  options: {
    models?: readonly AgentSessionModelOption[];
    sessions?: readonly AgentSessionSummary[];
  } = {},
) {
  const logs = new Map<string, AgentSessionEvent[]>();
  const wakers = new Map<string, Set<() => void>>();
  let models = options.models ?? [SCRIPTED_MODEL];
  let sessions: AgentSessionSummary[] = [...(options.sessions ?? [])];
  const usedSessionIds = new Set(sessions.map((session) => session.sessionId));
  let ids = 0;
  const timelines = createAgentTimelineRegistry({
    graceMs: 0,
    open: (sessionId) => async (sinceSeq, signal) =>
      (async function* () {
        let cursor = sinceSeq;
        let nextIndex = 0;
        let caughtUp = false;
        while (!signal.aborted) {
          const log = logs.get(sessionId) ?? [];
          while (nextIndex < log.length) {
            const event = log[nextIndex++]!;
            if (event.payload.kind === 'stream.ready') {
              if (event.seq === cursor) yield event;
            } else if (event.seq > cursor) {
              cursor = event.seq;
              yield event;
            }
          }
          if (!caughtUp) {
            caughtUp = true;
            yield { kind: 'caught-up' as const, seq: cursor };
          }
          await new Promise<void>((resolve) => {
            const set = wakers.get(sessionId) ?? new Set<() => void>();
            set.add(resolve);
            wakers.set(sessionId, set);
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
        }
      })(),
  });
  const queries = createAgentMetadataQueries(new QueryClient(), {
    models: (_signal, documentId) => service.listModels(documentId),
    async sessions(documentId, _signal, libraryId) {
      const listed = await service.listSessions(documentId, libraryId);
      chatNews.noteChats(listed);
      return listed;
    },
  });
  const canvas = createAgentCanvasActivityRegistry({
    timelines,
    observeSessions: (documentId, notify, active, libraryId) =>
      queries.observeSessions(documentId, notify, active, libraryId),
  });
  const drafts = createAgentComposerDrafts();
  const chatNews = createAgentNews();
  const service: AgentSessionService = {
    queries,
    drafts,
    chatNames: createAgentChatNames(),
    chatNews,
    captureLaunch: () => ({
      createSession: (input) => service.createSession(input),
      sendMessage: (input) => service.sendMessage(input),
    }),
    listModels: vi.fn(async () => ({ models, diagnostics: [] })),
    listSessions: vi.fn(async (documentId: string) =>
      sessions.filter((session) => session.documentId === documentId),
    ),
    createSession: vi.fn(async ({ documentId, model }) => {
      let sessionId: string;
      do {
        sessionId = `s${++ids}`;
      } while (usedSessionIds.has(sessionId));
      usedSessionIds.add(sessionId);
      const summary: AgentSessionSummary = {
        sessionId,
        documentId,
        model: { id: model.id, executionLocation: model.executionLocation },
        title: null,
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
      };
      sessions = [summary, ...sessions];
      void queries.invalidateSessions(documentId);
      return summary;
    }),
    sendMessage: vi.fn(async ({ sessionId, text }) => {
      const turnId = `t${++ids}`;
      timelines.notePending(sessionId, { turnId, text });
      return { turnId };
    }),
    registerPickedFile: async () => null,
    readLocalFile: async () => null,
    openLocalFile: async () => undefined,
    isStopping: () => false,
    subscribeStatus: () => () => undefined,
    subscribeProjectChanges: () => () => undefined,
    getConnectionStatus: () => 'idle',
    retryConnection: vi.fn(async (sessionId: string | null) => {
      if (sessionId !== null) timelines.retryConnection(sessionId);
    }),
    cancelTurn: vi.fn(async () => 'requested' as const),
    readAttachment: vi.fn(async () => ({
      name: 'file.txt',
      mediaType: 'text/plain',
      base64: 'eA==',
    })),
    readLookImage: vi.fn(async () => ({
      mediaType: 'image/png' as const,
      base64: 'iVBORw0KGgo=',
    })),
    timelines,
    canvas,
    dispose: () => {
      queries.dispose();
      drafts.clear();
      canvas.dispose();
      timelines.dispose();
    },
  };
  const emitAtPath = (
    sessionId: string,
    turnId: string | null,
    sessionPath: readonly string[],
    payloads: readonly AgentSessionEventPayload[],
  ) => {
    const log = logs.get(sessionId) ?? [];
    for (const payload of payloads) {
      const cursor = log.at(-1)?.seq ?? 0;
      log.push({
        seq: cursor + (payload.kind === 'stream.ready' ? 0 : 1),
        turnId,
        sessionPath: [...sessionPath],
        payload,
        createdAt: new Date(0).toISOString(),
      });
    }
    logs.set(sessionId, log);
    const set = wakers.get(sessionId);
    wakers.delete(sessionId);
    set?.forEach((wake) => wake());
  };
  return {
    service,
    emit(
      sessionId: string,
      turnId: string | null,
      ...payloads: AgentSessionEventPayload[]
    ) {
      emitAtPath(sessionId, turnId, [], payloads);
    },
    emitChild(
      sessionId: string,
      turnId: string | null,
      sessionPath: readonly string[],
      ...payloads: AgentSessionEventPayload[]
    ) {
      emitAtPath(sessionId, turnId, sessionPath, payloads);
    },
    setModels(next: readonly AgentSessionModelOption[]) {
      models = next;
      void queries.invalidateModels();
    },
    setSessions(next: readonly AgentSessionSummary[]) {
      sessions = [...next];
      for (const session of next) usedSessionIds.add(session.sessionId);
      for (const id of new Set(next.map((session) => session.documentId)))
        void queries.invalidateSessions(id);
    },
  };
}
