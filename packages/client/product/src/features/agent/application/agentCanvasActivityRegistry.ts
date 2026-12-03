import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { WorkspaceDoc } from '@repo/workspace';
import type {
  AgentSessionEvent,
  AgentSessionSummary,
} from '@repo/api-contracts';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import {
  attachAgentTurnLifecycle,
  forgetAgentTurn,
  releaseLiveAgentTurn,
  reportAgentTurn,
  type AgentTurnAuthority,
  type AgentTurnState,
} from '@/features/editor/core/workspace/agentTurnHistory';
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
  readonly releaseTurns: () => void;
  /** Per session, the turns reported for it that have not ended. */
  readonly openTurns: Map<string, Set<string>>;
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

/** What a session event says of its turn's state, for the turn's undo step. */
function turnStateOf(
  kind: AgentSessionEvent['payload']['kind'],
): AgentTurnState | null {
  switch (kind) {
    case 'turn.queued':
    case 'turn.started':
    case 'turn.resumed':
      return 'running';
    case 'turn.paused':
      return 'paused';
    case 'turn.completed':
    case 'turn.failed':
    case 'turn.cancelled':
      return 'ended';
    default:
      return null;
  }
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
  const report = (
    entry: Entry,
    sessionId: string,
    turnId: string,
    state: AgentTurnState,
    authority: AgentTurnAuthority,
  ) => {
    reportAgentTurn(entry.document, turnId, state, authority);
    let open = entry.openTurns.get(sessionId);
    if (state === 'ended') {
      open?.delete(turnId);
      if (open?.size === 0) entry.openTurns.delete(sessionId);
      return;
    }
    if (!open) entry.openTurns.set(sessionId, (open = new Set()));
    open.add(turnId);
  };
  // The log that reported these turns' states is gone: summaries decide them again.
  const releaseLive = (entry: Entry, sessionId: string) => {
    for (const turnId of entry.openTurns.get(sessionId) ?? [])
      releaseLiveAgentTurn(entry.document, turnId);
  };
  const attach = (entry: Entry, sessionId: string) => {
    if (entry.disposed || entry.sessions.has(sessionId)) return;
    const release = input.timelines.observe(sessionId, (observation) => {
      if (entry.disposed) return;
      if (observation.kind === 'event') {
        entry.store.receive(sessionId, observation.event, observation.delivery);
        const { turnId, payload } = observation.event;
        const state = turnStateOf(payload.kind);
        if (turnId && state) report(entry, sessionId, turnId, state, 'live');
        // Its Undo turn landed: the turn's step leaves the user's history.
        if (turnId && payload.kind === 'turn.undone')
          forgetAgentTurn(entry.document, turnId);
      } else if (observation.kind === 'ready') entry.store.ready(sessionId);
      else {
        entry.store.disconnected(sessionId);
        releaseLive(entry, sessionId);
      }
    });
    entry.sessions.set(sessionId, release);
  };
  const releaseEntry = (entry: Entry) => {
    if (entry.disposed) return;
    entry.disposed = true;
    entry.releaseSessions?.();
    entry.releaseCanonical();
    entry.releaseTurns();
    for (const release of entry.sessions.values()) release();
    entry.sessions.clear();
    entry.store.dispose();
    entries.delete(entry.document);
  };
  const reconcile = (
    entry: Entry,
    sessions: readonly AgentSessionSummary[] | undefined,
  ): void => {
    if (entry.disposed) return;
    for (const { sessionId, lastTurn } of sessions ?? []) {
      if (!lastTurn) continue;
      // A session runs its turns one at a time: once a later one is under way or done,
      // the earlier ones are not running.
      if (lastTurn.status !== 'queued')
        for (const turnId of [...(entry.openTurns.get(sessionId) ?? [])])
          if (turnId !== lastTurn.turnId)
            report(entry, sessionId, turnId, 'ended', 'summary');
      report(
        entry,
        sessionId,
        lastTurn.turnId,
        lastTurn.status === 'queued' || lastTurn.status === 'running'
          ? 'running'
          : lastTurn.status === 'paused'
            ? 'paused'
            : 'ended',
        'summary',
      );
    }
    if (!sessions) {
      for (const [id, release] of entry.sessions) {
        release();
        releaseLive(entry, id);
      }
      entry.sessions.clear();
      entry.store.reset();
      return;
    }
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
        releaseLive(entry, id);
      }
    }
    for (const session of active) attach(entry, session.sessionId);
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
          openTurns: new Map(),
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
          releaseTurns: attachAgentTurnLifecycle(document),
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
        report(entry, sessionId, turnId, 'running', 'live');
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
