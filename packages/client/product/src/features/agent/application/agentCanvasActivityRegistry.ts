import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { WorkspaceDoc } from '@repo/workspace';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import {
  createAgentCanvasActivityStore,
  type AgentCanvasActivityStore,
} from './agentCanvasActivity';
import type { AgentTimelineRegistry } from './agentTimelineRegistry';

interface Entry {
  readonly document: WorkspaceDoc;
  readonly store: AgentCanvasActivityStore;
  readonly sessions: Map<string, () => void>;
  readonly releaseCanonical: () => void;
  borrowers: number;
  disposed: boolean;
  releaseSessions: (() => void) | null;
}
export interface AgentCanvasActivityRegistry {
  peek(document: WorkspaceDoc): AgentCanvasActivityStore | null;
  acquire(document: WorkspaceDoc): {
    store: AgentCanvasActivityStore;
    release(): void;
  };
  notePending(
    documentId: string,
    sessionId: string,
    turnId: string,
    frameIds: readonly string[],
    pageId?: string | null,
  ): void;
  dispose(): void;
}

/** One acquired document observes all its own sessions even when no chat is open. */
export function createAgentCanvasActivityRegistry(input: {
  timelines: AgentTimelineRegistry;
  observeSessions(
    documentId: string,
    notify: (sessions: readonly AgentSessionSummary[] | undefined) => void,
    active: () => boolean,
    libraryId?: string,
  ): () => void;
}): AgentCanvasActivityRegistry {
  const entries = new Map<WorkspaceDoc, Entry>();
  let disposed = false;
  const releaseReader = (entry: Entry, sessionId: string) => {
    const release = entry.sessions.get(sessionId);
    if (!release) return;
    entry.sessions.delete(sessionId);
    release();
  };
  const attach = (entry: Entry, sessionId: string) => {
    if (entry.disposed || entry.sessions.has(sessionId)) return;
    let closed = false;
    const release = input.timelines.observe(sessionId, (observation) => {
      if (entry.disposed) return;
      if (observation.kind === 'event') {
        entry.store.receive(sessionId, observation.event, observation.delivery);
      } else if (observation.kind === 'ready') entry.store.ready(sessionId);
      else {
        entry.store.disconnected(sessionId);
        if (observation.kind === 'closed') {
          closed = true;
          releaseReader(entry, sessionId);
        }
      }
    });
    // A shared reader can already be permanently closed when attached.
    if (closed) release();
    else entry.sessions.set(sessionId, release);
  };
  const releaseEntry = (entry: Entry) => {
    if (entry.disposed) return;
    entry.disposed = true;
    entry.releaseSessions?.();
    entry.releaseCanonical();
    for (const id of entry.sessions.keys()) releaseReader(entry, id);
    entry.store.dispose();
    entries.delete(entry.document);
  };
  const reconcile = (
    entry: Entry,
    sessions: readonly AgentSessionSummary[] | undefined,
  ): void => {
    if (entry.disposed) return;
    if (!sessions) {
      for (const id of entry.sessions.keys()) releaseReader(entry, id);
      entry.store.reset();
      return;
    }
    const active = new Set<string>();
    for (const { sessionId, lastTurn } of sessions) {
      if (lastTurn?.status === 'queued' || lastTurn?.status === 'running')
        active.add(sessionId);
    }
    for (const id of entry.sessions.keys()) {
      if (
        !active.has(id) &&
        !entry.store
          .getSnapshot()
          .runs.some((run) => run.key.startsWith(`${id}:`))
      ) {
        releaseReader(entry, id);
        entry.store.disconnected(id);
      }
    }
    for (const id of active) attach(entry, id);
  };
  return {
    peek(document) {
      return entries.get(document)?.store ?? null;
    },
    acquire(document) {
      if (disposed) throw new Error('Agent activity service is disposed');
      let entry = entries.get(document);
      if (!entry) {
        const store = createAgentCanvasActivityStore();
        const created: Entry = {
          document,
          store,
          sessions: new Map(),
          borrowers: 0,
          disposed: false,
          releaseSessions: null,
          releaseCanonical: subscribeWorkspaceCanonicalActivity(
            document,
            (activity) => {
              if (
                !created.disposed &&
                activity.phase === 'applied' &&
                activity.delivery !== 'backfill'
              )
                store.applied(activity);
            },
            'after-presentation',
          ),
        };
        entries.set(document, created);
        entry = created;
        const ref = getWorkspaceDocumentRef(document);
        created.releaseSessions = input.observeSessions(
          document.id,
          (sessions) => reconcile(created, sessions),
          () => created.store.getSnapshot().runs.length > 0,
          ref?.origin.kind === 'local' ? ref.origin.libraryId : undefined,
        );
      }
      const owned = entry;
      owned.borrowers++;
      let released = false;
      return {
        store: owned.store,
        release() {
          if (released) return;
          released = true;
          if (--owned.borrowers === 0) releaseEntry(owned);
        },
      };
    },
    notePending(documentId, sessionId, turnId, frameIds, pageId) {
      for (const entry of entries.values()) {
        if (entry.document.id !== documentId) continue;
        entry.store.notePending(sessionId, turnId, frameIds, pageId);
        attach(entry, sessionId);
      }
    },
    dispose() {
      disposed = true;
      for (const entry of [...entries.values()]) releaseEntry(entry);
    },
  };
}
