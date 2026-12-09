import { canvasReceiptKey } from '../../application/agentCanvasActivity';
import { devTrace, getDevTraceStore, measureDevWork } from '@repo/shared';
import type { SceneReveal } from '@repo/renderer';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import type { ReadAgentCanvasGeometry } from '../agentCanvasGeometry';
import type { ScenePresentationReader } from './captureScenePresentation';
import { createAgentSceneAnimation } from './AgentSceneAnimation';

export interface AgentScenePresentationSource {
  captureChanges?(
    isGrowing: (id: string) => boolean,
    oldGeometry: ReadAgentCanvasGeometry,
  ): ScenePresentationReader;
  setReveals?(reveals: readonly SceneReveal[]): void;
  supportsFrameGrowth?(): boolean;
  getPageId(): string;
  getAncestorIds?(id: string): readonly string[];
}

/** Owns the canonical-row → resolved-layout → paint lifecycle for artificial scene presentation. */
export function createAgentScenePresentation(
  source: AgentScenePresentationSource,
) {
  const animation = createAgentSceneAnimation();
  let pending: {
    key: string;
    serverSequence: number;
    read: ScenePresentationReader;
    ids: readonly string[] | null;
  } | null = null;
  let expiry: ReturnType<typeof setTimeout> | null = null;
  let wasActive = false;
  let nextSample = Infinity;
  const clearPending = () => {
    pending = null;
    if (expiry !== null) clearTimeout(expiry);
    expiry = null;
  };
  const clear = () => {
    clearPending();
    animation.clear();
    nextSample = Infinity;
    const released = wasActive;
    wasActive = false;
    if (released) source.setReveals?.([]);
    return released;
  };
  const resolve = (now: number) => {
    if (!pending?.ids) return;
    const { ids, read, serverSequence } = pending;
    const started = getDevTraceStore() ? performance.now() : undefined;
    const batch = measureDevWork(
      'agent.scene-reveal.resolve',
      () => read(ids),
      () => ({ targets: ids.length }),
    );
    if (batch.frames.length || batch.inserted.length || batch.cancelled?.length)
      nextSample = -Infinity;
    measureDevWork(
      'agent.scene-reveal.accept',
      () => animation.accept(batch, now),
      () => ({
        frames: batch.frames.length,
        inserted: batch.inserted.length,
        cancelled: batch.cancelled?.length ?? 0,
      }),
    );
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
    canonical(
      event: WorkspaceCanonicalActivity,
      now: number,
      oldGeometry?: ReadAgentCanvasGeometry,
    ) {
      if (event.phase === 'abandoned') {
        if (pending?.key === canvasReceiptKey(event)) clearPending();
        return;
      }
      if (event.phase === 'before') {
        if (!oldGeometry) {
          clear();
          return;
        }
        clearPending();
        const read = source.captureChanges?.(
          animation.isPresenting,
          oldGeometry,
        );
        if (read)
          pending = {
            key: canvasReceiptKey(event),
            serverSequence: event.serverSequence,
            read,
            ids: null,
          };
      } else if (pending?.key === canvasReceiptKey(event)) {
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
    paint(now: number, replay = false) {
      // Other effects may still be moving while every inserted subtree is held.
      // Their ticks cannot change the scene before its own next sample deadline.
      if (!replay && now < nextSample) return nextSample;
      const started = getDevTraceStore() ? performance.now() : undefined;
      const timedGrowth = source.supportsFrameGrowth?.() === true;
      const paint = measureDevWork('agent.scene-reveal.sample', () =>
        animation.sample(now, timedGrowth),
      );
      if (paint.length || wasActive)
        measureDevWork(
          'agent.scene-reveal.publish',
          () => source.setReveals?.(paint),
          () => ({
            roots: paint.length,
            held: paint.filter((item) => item.opacity === 0).length,
          }),
        );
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
      nextSample = wasActive
        ? animation.nextSampleAt(now, timedGrowth)
        : Infinity;
      return nextSample;
    },
    fraction: animation.fraction,
    fractionCurve: animation.fractionCurve,
    hasFrame: animation.hasFrame,
    rendererGrows(id: string) {
      return animation.hasFrame(id) && source.supportsFrameGrowth?.() === true;
    },
    frameIds: animation.frameIds,
    readyAt(
      id: string,
      created: boolean,
      now: number,
      operation: 'edit' | 'read' | 'look' | 'review',
    ) {
      if (operation === 'edit' && !created) return now;
      const ids = [id, ...(source.getAncestorIds?.(id) ?? [])];
      if (operation !== 'edit') return animation.scanReadyAt(ids, now);
      return animation.hasFrame(id)
        ? animation.insertionReadyAt(ids, now)
        : animation.contentReadyAt(ids, now);
    },
    clear,
  };
}
