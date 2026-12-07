import type { SceneReveal } from '@repo/renderer';
import type { PlannedInsertion } from './insertedContentPolicy';

export interface InsertedContent extends PlannedInsertion {
  readonly ancestorIds: readonly string[];
}
export const INSERTED_CONTENT_FADE_MS = 150;
export const INSERTED_CONTENT_INTERVAL_MS = 2000;
export const MAX_INSERTED_CONTENT_WAIT_MS = 10 * INSERTED_CONTENT_INTERVAL_MS;
const MAX_INSERTED_ROOTS = 128;
type GrowthBarrier = (ids: readonly string[]) => number;
interface Reveal extends InsertedContent {
  showAt: number;
  barrier: number;
}
const scopeOf = (item: InsertedContent) =>
  item.ancestorIds.at(-1) ?? item.nodeId;
const ease = (progress: number) =>
  1 - (1 - Math.max(0, Math.min(1, progress))) ** 3;

/** View-owned, bounded presentation queue. Only opacity changes; document layout is untouched.
 * Each addressed subtree is one block. Page/interaction/disposal cancellation clears the queue.
 */
export function createInsertedContentReveal() {
  const tracks = new Map<string, Reveal>();
  const sample = (now: number, growthBarrier: GrowthBarrier): SceneReveal[] => {
    const result: SceneReveal[] = [];
    for (const [id, item] of tracks) {
      // A later resize may hold a still-hidden block; never hide a block already being shown.
      if (now <= item.showAt) {
        const barrier = growthBarrier(item.ancestorIds);
        // A new growth contributes its remaining time, measured from now
        // or from the end of growth already accounted for.
        item.showAt += Math.max(0, barrier - Math.max(now, item.barrier));
        item.barrier = Math.max(item.barrier, barrier);
      }
      if (now >= item.showAt + INSERTED_CONTENT_FADE_MS) {
        tracks.delete(id);
        continue;
      }
      result.push({
        nodeId: id,
        clip: 1,
        opacity: ease((now - item.showAt) / INSERTED_CONTENT_FADE_MS),
      });
    }
    return result;
  };
  return {
    sample,
    nextSampleAt(now: number) {
      let next = Infinity;
      for (const item of tracks.values()) {
        if (item.showAt <= now) return now;
        next = Math.min(next, item.showAt);
      }
      return next;
    },
    accept(
      items: readonly InsertedContent[],
      now: number,
      growthBarrier: GrowthBarrier,
    ) {
      sample(now, growthBarrier);
      const incoming = [
        ...new Map(
          items
            .filter((item) => !tracks.has(item.nodeId))
            .map((item) => [item.nodeId, item]),
        ).values(),
      ];
      if (incoming.length === 0) return;
      // At capacity, settle presentation instead of leaving a partially hidden scene.
      if (tracks.size + incoming.length > MAX_INSERTED_ROOTS) {
        tracks.clear();
        return;
      }
      const steps = [...new Set(incoming.map((item) => item.revealStep))].sort(
        (a, b) => a - b,
      );
      const stepIndices = new Map(steps.map((step, index) => [step, index]));
      const stagger = steps.length > 1;
      const scopes = new Set(incoming.map(scopeOf));
      let tail = -Infinity;
      for (const item of tracks.values())
        if (scopes.has(scopeOf(item))) tail = Math.max(tail, item.showAt);
      const start = Math.max(
        now,
        ...incoming.map((item) => growthBarrier(item.ancestorIds)),
        tail + INSERTED_CONTENT_INTERVAL_MS,
      );
      if (!stagger && start <= now) return;
      const interval = stagger
        ? Math.min(
            INSERTED_CONTENT_INTERVAL_MS,
            Math.max(0, now + MAX_INSERTED_CONTENT_WAIT_MS - start) /
              (steps.length - 1),
          )
        : 0;
      incoming.forEach((item) =>
        tracks.set(item.nodeId, {
          ...item,
          showAt: Math.min(
            now + MAX_INSERTED_CONTENT_WAIT_MS,
            start + stepIndices.get(item.revealStep)! * interval,
          ),
          barrier: growthBarrier(item.ancestorIds),
        }),
      );
    },
    hasScope(id: string) {
      for (const item of tracks.values())
        if (item.nodeId === id || item.ancestorIds.includes(id)) return true;
      return false;
    },
    readyAt(ids: readonly string[], now: number) {
      return Math.max(now, ...ids.map((id) => tracks.get(id)?.showAt ?? now));
    },
    scanReadyAt(ids: readonly string[], now: number) {
      const targets = new Set(ids);
      let end = now;
      for (const item of tracks.values())
        if (
          targets.has(item.nodeId) ||
          item.ancestorIds.some((id) => targets.has(id))
        )
          end = Math.max(end, item.showAt + INSERTED_CONTENT_FADE_MS);
      return end;
    },
    cancel(ids: readonly string[]) {
      const cancelled = new Set(ids);
      for (const [id, item] of tracks)
        if (
          cancelled.has(id) ||
          item.ancestorIds.some((ancestor) => cancelled.has(ancestor))
        )
          tracks.delete(id);
    },
    clear() {
      tracks.clear();
    },
  };
}
