import type { AgentSessionEventPayload } from '@repo/api-contracts';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import {
  readAgentCanvasGeometry,
  type CanvasQuad,
} from '@/features/agent/ui/agentCanvasGeometry';
import {
  animationPreviewTargetKey,
  subscribeAnimationPreviewTarget,
  type AnimationPreviewTarget,
} from './animationPreviewTarget';

export type AnimationPreviewKind =
  | 'read'
  | 'look'
  | 'review'
  | 'create'
  | 'edit'
  | 'resize'
  | 'delete'
  | 'loading';
export const ANIMATION_PREVIEW_LABELS: Record<AnimationPreviewKind, string> = {
  read: 'Read',
  look: 'Look',
  review: 'Review',
  create: 'Create',
  edit: 'Edit',
  resize: 'Resize',
  delete: 'Delete',
  loading: 'Loading',
};

/** Expand only a visual box; never write a node or LocalScene override. */
function resized(quad: CanvasQuad): CanvasQuad {
  const [origin, right, , bottom] = quad;
  const x = { x: (right.x - origin.x) * 1.2, y: (right.y - origin.y) * 1.2 };
  const y = { x: (bottom.x - origin.x) * 1.1, y: (bottom.y - origin.y) * 1.1 };
  return [
    origin,
    { x: origin.x + x.x, y: origin.y + x.y },
    { x: origin.x + x.x + y.x, y: origin.y + x.y + y.y },
    { x: origin.x + y.x, y: origin.y + y.y },
  ];
}

/** Synthetic input enters the same document store as agent/MCP; all chrome is production-owned. */
export function createAnimationPreviewPlayer(
  onStatus: (label: string | null) => void,
  service: AgentSessionService | null,
) {
  let release: (() => void) | null = null;
  const stop = () => release?.();
  return {
    stop,
    dispose: stop,
    play(kind: AnimationPreviewKind, target: AnimationPreviewTarget) {
      stop();
      if (!service) throw new Error('Agent activity service is unavailable.');
      const { session, frameId, pageId } = target;
      const original = readAgentCanvasGeometry(session, frameId);
      if (session.signal.aborted || !original)
        throw new Error('The selected frame is unavailable.');
      const lease = service.canvas.acquire(session.document);
      const store = lease.store;
      const sessionId = 'devtools-' + crypto.randomUUID();
      const turnId = 'preview';
      const activityId = 'preview-call';
      let seq = 0;
      let disposed = false;
      let cleanupTimer: number | undefined;
      let offTarget = () => {};
      const emit = (payload: AgentSessionEventPayload) =>
        store.receive(
          sessionId,
          {
            seq: ++seq,
            turnId,
            payload,
            sessionPath: [],
            createdAt: new Date().toISOString(),
          },
          'live',
        );
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        window.clearTimeout(cleanupTimer);
        offTarget();
        session.signal.removeEventListener('abort', dispose);
        emit({ kind: 'turn.completed' });
        store.disconnected(sessionId);
        lease.release();
        if (release === dispose) release = null;
        onStatus(null);
      };
      release = dispose;
      session.signal.addEventListener('abort', dispose, { once: true });
      const targetKey = animationPreviewTargetKey();
      offTarget = subscribeAnimationPreviewTarget(() => {
        const current = readAgentCanvasGeometry(session, frameId);
        if (
          animationPreviewTargetKey() !== targetKey ||
          JSON.stringify(current) !== JSON.stringify(original)
        )
          dispose();
      });
      if (disposed) {
        offTarget();
        return;
      }
      onStatus(ANIMATION_PREVIEW_LABELS[kind] + ' · ' + target.name);
      store.notePending(sessionId, turnId, [frameId], pageId, {
        frameWork: kind === 'loading',
      });
      store.ready(sessionId);
      emit({ kind: 'turn.started', ordinal: 1 });
      // Read-only lookup: associate the local run with the first visible task,
      // without adding messages, turns or fake status to server/query state.
      void service
        .listSessions(session.document.id)
        .then((sessions) => {
          if (!disposed && sessions[0])
            store.notePending(sessionId, turnId, [frameId], pageId, {
              taskSessionId: sessions[0].sessionId,
            });
        })
        .catch(() => {});
      if (kind === 'read' || kind === 'look' || kind === 'review') {
        emit({
          kind: 'canvas.activity',
          activityId,
          operation: kind,
          phase: 'started',
          pageId,
          nodeIds: [frameId],
        });
        emit({
          kind: 'canvas.activity',
          activityId,
          operation: kind,
          phase: 'completed',
          pageId,
          nodeIds: [frameId],
        });
      } else if (kind !== 'loading') {
        store.previewCommit({
          sessionId,
          turnId,
          activityId,
          pageId,
          nodeId: frameId,
          before: kind === 'create' ? null : original,
          after:
            kind === 'delete'
              ? null
              : kind === 'resize'
                ? resized(original)
                : original,
        });
      }
      if (kind !== 'loading') {
        // Keep the simulated turn alive while the presenter's fixed visual tail
        // settles; Loading is a running turn until Stop. No configurable duration.
        cleanupTimer = window.setTimeout(dispose, 1600);
      }
    },
  };
}
