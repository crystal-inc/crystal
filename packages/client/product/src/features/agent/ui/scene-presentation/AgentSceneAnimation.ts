import type { SceneReveal } from '@repo/renderer';
import {
  createFrameGrowthAnimation,
  type GrowingFrame,
} from '../frame-growth/FrameGrowthAnimation';
import {
  createInsertedContentReveal,
  type InsertedContent,
} from '../insert-reveal/InsertedContentReveal';

export interface ScenePresentationBatch {
  readonly frames: readonly GrowingFrame[];
  readonly inserted: readonly InsertedContent[];
  readonly cancelled?: readonly string[];
}
/** Composes independent artificial effects over the final scene. New effects belong
 * in their own modules; only their presentation channels and barriers meet here.
 */
export function createAgentSceneAnimation() {
  const growth = createFrameGrowthAnimation();
  const inserted = createInsertedContentReveal();
  const growthBarrier = (ids: readonly string[]) =>
    growth.contentReadyAt(ids, 0);
  const sample = (now: number, timedGrowth = false): SceneReveal[] => {
    const combined = new Map(
      growth.sample(now, timedGrowth).map((item) => [item.nodeId, item]),
    );
    for (const item of inserted.sample(now, growthBarrier)) {
      const background = combined.get(item.nodeId);
      combined.set(
        item.nodeId,
        background ? { ...background, opacity: item.opacity } : item,
      );
    }
    return [...combined.values()];
  };
  return {
    accept(batch: ScenePresentationBatch, now: number) {
      sample(now);
      growth.accept(batch.frames, batch.cancelled ?? [], now);
      inserted.cancel(batch.cancelled ?? []);
      inserted.accept(batch.inserted, now, growthBarrier);
    },
    sample,
    nextSampleAt(now: number, timedGrowth = false) {
      return Math.min(
        growth.nextSampleAt(now, timedGrowth),
        inserted.nextSampleAt(now),
      );
    },
    fraction: growth.fraction,
    fractionCurve: growth.fractionCurve,
    hasFrame: growth.hasFrame,
    frameIds: growth.frameIds,
    isPresenting(id: string) {
      return growth.hasFrame(id) || inserted.hasScope(id);
    },
    insertionReadyAt: inserted.readyAt,
    contentReadyAt(ids: readonly string[], now: number) {
      return Math.max(
        growth.contentReadyAt(ids, now),
        inserted.readyAt(ids, now),
      );
    },
    scanReadyAt(ids: readonly string[], now: number) {
      return Math.max(
        growth.scanReadyAt(ids, now),
        inserted.scanReadyAt(ids, now),
      );
    },
    clear() {
      growth.clear();
      inserted.clear();
    },
  };
}
