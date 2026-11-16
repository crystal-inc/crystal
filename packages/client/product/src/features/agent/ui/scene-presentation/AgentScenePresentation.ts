import { devTrace, getDevTraceStore } from '@repo/shared';
import type { SceneReveal } from '@repo/renderer';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import type { ScenePresentationReader } from './captureScenePresentation';
import { createAgentSceneAnimation } from './AgentSceneAnimation';

const rowKey = (event: WorkspaceCanonicalActivity) =>
  `${event.generation}:${event.serverSequence}:${event.stateHash}`;
interface Source {
  captureChanges?(isGrowing: (id: string) => boolean): ScenePresentationReader;
  setReveals?(reveals: readonly SceneReveal[]): void;
  getPageId(): string;
  getAncestorIds?(id: string): readonly string[];
}

/** Owns the canonical-row → resolved-layout → paint lifecycle for artificial scene presentation. */
export function createAgentScenePresentation(source: Source) {
  const animation = createAgentSceneAnimation();
  let pending: {
    key: string;
    serverSequence: number;
    read: ScenePresentationReader;
    ids: readonly string[] | null;
  } | null = null;
  let expiry: ReturnType<typeof setTimeout> | null = null;
  let wasActive = false;
  const clearPending = () => {
    pending = null;
    if (expiry !== null) clearTimeout(expiry);
    expiry = null;
  };
  const resolve = (now: number) => {
    if (!pending?.ids) return;
    const { ids, read, serverSequence } = pending;
    const started = getDevTraceStore() ? performance.now() : undefined;
    const batch = read(ids);
    animation.accept(batch, now);
    if (started !== undefined) {
      const durationMs = performance.now() - started;
      devTrace('design-agent.scene-resolve', () => ({
        serverSequence,
        targetCount: ids.length,
        growingFrames: batch.frames.length,
        insertedRoots: batch.inserted.length,
        cancelledFrames: batch.cancelled?.length ?? 0,
        durationMs,
      }));
    }
    if (batch.frames.length)
      devTrace('design-agent.frame-growth', () => ({
        pageId: source.getPageId(),
        frames: batch.frames,
        insertedRoots: batch.inserted.map((item) => item.nodeId),
      }));
  };
  return {
    canonical(event: WorkspaceCanonicalActivity, now: number) {
      if (event.phase === 'before') {
        clearPending();
        if (event.delivery === 'backfill' || event.author?.kind !== 'agent') {
          animation.clear();
          source.setReveals?.([]);
          return;
        }
        const read = source.captureChanges?.(animation.isPresenting);
        if (read)
          pending = {
            key: rowKey(event),
            serverSequence: event.serverSequence,
            read,
            ids: null,
          };
      } else if (pending?.key === rowKey(event)) {
        pending.ids = event.targets
          ? event.targets
              .filter((target) => target.pageId === source.getPageId())
              .map((target) => target.nodeId)
          : event.nodeIds;
        resolve(now);
        expiry = setTimeout(clearPending, 1500);
      }
    },
    geometryChanged(now: number) {
      // A layout correction can arrive after the canonical apply. Animation
      // ticks only advance the presentation of the last resolved geometry.
      resolve(now);
    },
    refresh(now: number) {
      const started = getDevTraceStore() ? performance.now() : undefined;
      const paint = animation.sample(now);
      source.setReveals?.(paint);
      if (started !== undefined && (wasActive || paint.length > 0)) {
        const durationMs = performance.now() - started;
        devTrace('design-agent.scene-reveal', () => ({
          pendingSequence: pending?.serverSequence ?? null,
          revealCount: paint.length,
          durationMs,
        }));
      }
      if (wasActive && paint.length === 0)
        devTrace('design-agent.frame-growth-finished', () => ({
          pageId: source.getPageId(),
        }));
      wasActive = paint.length > 0;
      return wasActive;
    },
    fraction: animation.fraction,
    hasFrame: animation.hasFrame,
    frameIds: animation.frameIds,
    readyAt(
      id: string,
      created: boolean,
      now: number,
      operation: 'edit' | 'read' | 'look' | 'review',
    ) {
      const ids = [id, ...(source.getAncestorIds?.(id) ?? [])];
      return operation === 'edit'
        ? created
          ? animation.hasFrame(id)
            ? animation.insertionReadyAt(ids, now)
            : animation.contentReadyAt(ids, now)
          : now
        : animation.scanReadyAt(ids, now);
    },
    clear() {
      clearPending();
      animation.clear();
      wasActive = false;
      source.setReveals?.([]);
    },
  };
}
