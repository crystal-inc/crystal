import type { AgentTimelineRegistry } from '../application/agentTimelineRegistry';
import type { WorkspaceHeadStore } from '@/features/editor/core/workspace/workspaceHead';
import {
  EMPTY_AGENT_CANVAS_ACTIVITY,
  commitAgentCanvasActivity,
  expireAgentCanvasActivity,
  projectAgentCanvasEvent,
  visibleAgentCanvasActivity,
  type AgentCanvasActivityItem,
  type AgentCanvasActivityState,
} from './canvasActivity';

/** One mounted document/page/session; bounded canonical activity, disposed with that owner. */
export function createAgentCanvasRuntime(input: {
  timelines: AgentTimelineRegistry;
  sessionId: string;
  pageId: string;
  head?: Pick<WorkspaceHeadStore, 'getSnapshot' | 'subscribe'>;
  now?: () => number;
}) {
  const now = input.now ?? Date.now;
  const listeners = new Set<() => void>();
  let state: AgentCanvasActivityState = EMPTY_AGENT_CANVAS_ACTIVITY;
  let visible: readonly AgentCanvasActivityItem[] =
    EMPTY_AGENT_CANVAS_ACTIVITY.items;
  let frozen: readonly AgentCanvasActivityItem[] | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let releases: readonly (() => void)[] = [];

  const publish = (
    next: AgentCanvasActivityState,
    visibilityChanged = false,
  ): void => {
    const changed =
      visibilityChanged ||
      next.items !== state.items ||
      next.ready !== state.ready;
    state = next;
    if (!changed) return;
    visible =
      frozen === null
        ? state.ready
          ? visibleAgentCanvasActivity(state)
          : EMPTY_AGENT_CANVAS_ACTIVITY.items
        : [
            ...frozen,
            ...state.items.filter(
              (item) =>
                item.phase === 'awaiting-commit' && item.operation === 'remove',
            ),
          ];
    for (const listener of listeners) listener();
  };
  const advance = (): void => {
    const current = expireAgentCanvasActivity(state, now());
    publish(
      commitAgentCanvasActivity(
        current,
        input.head?.getSnapshot().serverSequence ?? null,
        now(),
      ),
    );
  };
  const scheduleExpiry = (): void => {
    clearTimeout(timer);
    timer = undefined;
    const deadlines = state.items.flatMap((item) => {
      const deadline = item.expiresAtMs ?? item.commitWaitUntilMs;
      return deadline === undefined ? [] : [deadline];
    });
    if (deadlines.length === 0) return;
    timer = setTimeout(
      () => {
        advance();
        scheduleExpiry();
      },
      Math.max(0, Math.min(...deadlines) - now()),
    );
  };
  const hydrate = (): AgentCanvasActivityState => {
    const snapshot = input.timelines.getSnapshot(input.sessionId);
    // Closed streams cannot produce another state transition to drain hydrated
    // work. Late page/session subscribers must start empty at that terminal boundary.
    if (snapshot.connection === 'closed')
      return {
        ...EMPTY_AGENT_CANVAS_ACTIVITY,
        lastSeq: snapshot.timeline.lastSeq,
      };
    let next = EMPTY_AGENT_CANVAS_ACTIVITY;
    for (const event of snapshot.activeCanvasTargets ?? [])
      next = projectAgentCanvasEvent(next, event, {
        pageId: input.pageId,
        nowMs: now(),
      });
    return {
      ...next,
      lastSeq: snapshot.timeline.lastSeq,
      ready: snapshot.readyAtMs !== undefined,
    };
  };

  return {
    getSnapshot: () => visible,
    hasActivity: () => state.items.length > 0 || (frozen?.length ?? 0) > 0,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (releases.length === 0) {
        frozen = null;
        publish(hydrate());
        const connection = input.timelines.subscribe(input.sessionId, () => {
          const snapshot = input.timelines.getSnapshot(input.sessionId);
          if (snapshot.connection === 'closed') {
            frozen = null;
            publish({ ...state, ready: false, items: [] });
          } else if (snapshot.connection === 'lost') {
            // Progress is unknown until replay is ready; retain scopes without claiming live work.
            const wasFrozen = frozen !== null;
            frozen = null;
            publish({ ...state, ready: false }, wasFrozen);
          } else if (snapshot.readyAtMs === undefined && state.ready) {
            // Keep live work and locally received receipts while replay updates
            // the private model. Replayed completions cannot start fresh pulses;
            // known removals stay visible until their workspace head or deadline.
            frozen = visible.filter((item) => item.phase === 'working');
            publish({
              ...state,
              ready: false,
              items: state.items.filter(
                (item) =>
                  item.phase === 'working' || item.phase === 'awaiting-commit',
              ),
            });
          }
          scheduleExpiry();
        });
        const events = input.timelines.subscribeEvents(
          input.sessionId,
          (event) => {
            if (event.payload.kind === 'stream.ready') {
              frozen = null;
              const working = hydrate();
              publish({
                ...working,
                ready: true,
                items: [
                  ...state.items.filter((item) => item.phase !== 'working'),
                  ...working.items,
                ],
              });
            } else
              publish(
                projectAgentCanvasEvent(state, event, {
                  pageId: input.pageId,
                  nowMs: now(),
                }),
              );
            advance();
            scheduleExpiry();
          },
        );
        const head = input.head?.subscribe(() => {
          advance();
          scheduleExpiry();
        });
        releases = head ? [connection, events, head] : [connection, events];
        advance();
        scheduleExpiry();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size !== 0) return;
        for (const release of releases) release();
        releases = [];
        clearTimeout(timer);
        timer = undefined;
        frozen = null;
        state = EMPTY_AGENT_CANVAS_ACTIVITY;
        visible = EMPTY_AGENT_CANVAS_ACTIVITY.items;
      };
    },
  };
}
