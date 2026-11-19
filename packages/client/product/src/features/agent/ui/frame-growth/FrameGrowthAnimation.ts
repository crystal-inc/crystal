import type { SceneReveal } from '@repo/renderer';

export interface GrowingFrame {
  readonly nodeId: string;
  readonly ancestorIds: readonly string[];
  readonly fromHeight: number;
  readonly toHeight: number;
}
export const FRAME_GROWTH_MS = 300;
const MAX_FRAMES = 32;
const ease = (progress: number) =>
  1 - (1 - Math.max(0, Math.min(1, progress))) ** 3;
interface Growth extends GrowingFrame {
  readonly start: number;
}

/** View-owned background height tracks. No opacity, document writes or RPC waits. */
export function createFrameGrowthAnimation() {
  const frames = new Map<string, Growth>();
  const height = (frame: Growth, now: number) =>
    frame.fromHeight +
    (frame.toHeight - frame.fromHeight) *
      ease((now - frame.start) / FRAME_GROWTH_MS);
  const sample = (now: number): SceneReveal[] => {
    const result: SceneReveal[] = [];
    for (const [id, frame] of frames) {
      if (now >= frame.start + FRAME_GROWTH_MS) {
        frames.delete(id);
        continue;
      }
      result.push({
        nodeId: id,
        clip: Math.min(1, height(frame, now) / frame.toHeight),
        opacity: 1,
      });
    }
    return result;
  };
  return {
    accept(
      changes: readonly GrowingFrame[],
      cancelled: readonly string[],
      now: number,
    ) {
      sample(now);
      for (const id of cancelled) frames.delete(id);
      for (const change of [...changes].sort(
        (a, b) => a.ancestorIds.length - b.ancestorIds.length,
      )) {
        const previous = frames.get(change.nodeId);
        if (previous?.toHeight === change.toHeight) continue;
        if (!previous && frames.size >= MAX_FRAMES) continue;
        frames.set(change.nodeId, {
          ...change,
          fromHeight: previous ? height(previous, now) : change.fromHeight,
          start: now,
        });
      }
    },
    sample,
    get active() {
      return frames.size > 0;
    },
    fraction(id: string, now: number) {
      const frame = frames.get(id);
      return frame ? Math.min(1, height(frame, now) / frame.toHeight) : 1;
    },
    hasFrame(id: string) {
      return frames.has(id);
    },
    frameIds() {
      return [...frames.keys()];
    },
    contentReadyAt(ids: readonly string[], now: number) {
      return Math.max(
        now,
        ...ids.map((id) => {
          const frame = frames.get(id);
          return frame ? frame.start + FRAME_GROWTH_MS : now;
        }),
      );
    },
    scanReadyAt(ids: readonly string[], now: number) {
      const targets = new Set(ids);
      let end = now;
      for (const frame of frames.values())
        if (
          targets.has(frame.nodeId) ||
          frame.ancestorIds.some((id) => targets.has(id))
        )
          end = Math.max(end, frame.start + FRAME_GROWTH_MS);
      return end;
    },
    clear() {
      frames.clear();
    },
  };
}
