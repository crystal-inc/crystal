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
  timer: ReturnType<typeof setTimeout> | null;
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
  listSessions(documentId: string): Promise<readonly AgentSessionSummary[]>;
}): AgentCanvasActivityRegistry {
  const entries = new Map<WorkspaceDoc, Entry>();
  let disposed = false;
  const attach = (entry: Entry, sessionId: string) => {
    if (entry.disposed || entry.sessions.has(sessionId)) return;
    const release = input.timelines.observe(sessionId, (observation) => {
      if (entry.disposed) return;
      if (observation.kind === 'event')
        entry.store.receive(sessionId, observation.event, observation.delivery);
      else if (observation.kind === 'ready') entry.store.ready(sessionId);
      else entry.store.disconnected(sessionId);
    });
    entry.sessions.set(sessionId, release);
  };
  const releaseEntry = (entry: Entry) => {
    if (entry.disposed) return;
    entry.disposed = true;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.releaseCanonical();
    for (const release of entry.sessions.values()) release();
    entry.sessions.clear();
    entry.store.dispose();
    entries.delete(entry.document);
  };
  const discover = async (entry: Entry): Promise<void> => {
    try {
      const sessions = await input.listSessions(entry.document.id);
      if (entry.disposed) return;
      const active = sessions.filter(
        (s) =>
          s.lastTurn?.status === 'queued' || s.lastTurn?.status === 'running',
      );
      const present = new Set(active.map((s) => s.sessionId));
      for (const [id, release] of entry.sessions) {
        if (
          !present.has(id) &&
          !entry.store
            .getSnapshot()
            .runs.some((run) => run.key.startsWith(`${id}:`))
        ) {
          release();
          entry.sessions.delete(id);
          entry.store.disconnected(id);
        }
      }
      for (const session of active) attach(entry, session.sessionId);
    } catch {
      // Session discovery does not own backend work; streams own access/disconnect state.
    } finally {
      if (!entry.disposed)
        entry.timer = setTimeout(
          () => {
            void discover(entry);
          },
          entry.store.getSnapshot().runs.length > 0 ? 3_000 : 30_000,
        );
    }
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
          timer: null,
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
        void discover(created);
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
