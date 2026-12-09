import { MAX_FRAME_GROWTH_TRACKS, type SceneReveal } from '@repo/renderer';

export interface GrowingFrame {
  readonly nodeId: string;
  readonly ancestorIds: readonly string[];
  readonly fromHeight: number;
  readonly toHeight: number;
}
export const FRAME_GROWTH_MS = 300;
const ease = (progress: number) =>
  1 - (1 - Math.max(0, Math.min(1, progress))) ** 3;
/** Fraction of the final height shown: `Σ coefficients[k]·(t − start)^k` until `end`, then 1. */
export interface GrowthFractionCurve {
  readonly start: number;
  readonly end: number;
  readonly coefficients: readonly [number, number, number, number];
}
interface Growth extends GrowingFrame {
  readonly start: number;
  readonly generation: number;
  readonly previousGeneration?: number;
}

// The renderer can coalesce a presenter's teardown with its replacement.
// Reusing a live segment ID would attach the new view to the old native clock.
let lastGeneration = 0;
function nextGeneration() {
  lastGeneration = lastGeneration === 0xffffffff ? 1 : lastGeneration + 1;
  return lastGeneration;
}

/** View-owned background height tracks. No opacity, document writes or RPC waits. */
export function createFrameGrowthAnimation() {
  const frames = new Map<string, Growth>();
  const height = (frame: Growth, now: number) =>
    frame.fromHeight +
    (frame.toHeight - frame.fromHeight) *
      ease((now - frame.start) / FRAME_GROWTH_MS);
  const sample = (now: number, timed = false): SceneReveal[] => {
    const result: SceneReveal[] = [];
    for (const [id, frame] of frames) {
      if (now >= frame.start + FRAME_GROWTH_MS) {
        frames.delete(id);
        continue;
      }
      result.push({
        nodeId: id,
        clip: timed ? 1 : Math.min(1, height(frame, now) / frame.toHeight),
        opacity: 1,
        ...(timed && {
          heightTransition: {
            generation: frame.generation,
            ...(frame.previousGeneration !== undefined && {
              previousGeneration: frame.previousGeneration,
            }),
            fromHeight: frame.fromHeight,
            toHeight: frame.toHeight,
            elapsedMs: Math.max(0, now - frame.start),
            durationMs: FRAME_GROWTH_MS,
          },
        }),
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
        if (!previous && frames.size >= MAX_FRAME_GROWTH_TRACKS) continue;
        frames.set(change.nodeId, {
          ...change,
          fromHeight: previous ? height(previous, now) : change.fromHeight,
          start: now,
          generation: nextGeneration(),
          ...(previous && { previousGeneration: previous.generation }),
        });
      }
    },
    sample,
    nextSampleAt(now: number, timed: boolean) {
      let next = Infinity;
      for (const frame of frames.values())
        next = Math.min(next, timed ? frame.start + FRAME_GROWTH_MS : now);
      return next;
    },
    fraction(id: string, now: number) {
      const frame = frames.get(id);
      return frame ? Math.min(1, height(frame, now) / frame.toHeight) : 1;
    },
    /** The exact curve behind `fraction`; null when the frame does not grow. */
    fractionCurve(id: string): GrowthFractionCurve | null {
      const frame = frames.get(id);
      if (!frame || frame.toHeight <= frame.fromHeight) return null;
      // ease(τ/T) = 3τ/T − 3τ²/T² + τ³/T³
      const scale = (frame.toHeight - frame.fromHeight) / frame.toHeight;
      const T = FRAME_GROWTH_MS;
      return {
        start: frame.start,
        end: frame.start + T,
        coefficients: [
          frame.fromHeight / frame.toHeight,
          (3 * scale) / T,
          (-3 * scale) / T ** 2,
          scale / T ** 3,
        ],
      };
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
