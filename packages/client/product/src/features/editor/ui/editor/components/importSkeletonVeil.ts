import type {
  CanvasAnimationInstance,
  CanvasAnimationPlacement,
} from '@repo/renderer';
import type { CanvasQuad } from '@/features/agent/ui/agentCanvasGeometry';
import { agentCanvasWorldPlacement } from '@/features/agent/ui/agentCanvasAnimations';
import {
  IMPORT_SKELETON_FADE_OUT_MS,
  importSkeletonClipId,
} from './importSkeletonClip';

type Quad = Extract<CanvasAnimationPlacement, { kind: 'world' }>['quad'];

/** How long a frame's look takes to follow a change of the frame's box. */
const RESHAPE_MS = 320;

export interface ImportSkeletonVeilSource {
  /** The frames holding an import's place now. */
  placeholderIds(): readonly string[];
  /** A frame's world quad, or `null` when it is not on this canvas. */
  readQuad(id: string): CanvasQuad | null;
  /** What this canvas shows (its page); a change leaves nothing to fade. */
  showing?(): unknown;
  /** Whether the renderer plays placement and tint transitions itself. */
  transitions(): boolean;
  reducedMotion(): boolean;
  publish(instances: readonly CanvasAnimationInstance[]): void;
  now(): number;
  /** Run `refresh` once, `delayMs` from now; answers a cancel. */
  later(delayMs: number, refresh: () => void): () => void;
}

/**
 * The veil instances for every frame holding an import's place. A new frame's
 * look fades in; a frame that changes its box (the page frame taking the
 * page's size) eases to it; once the frame goes (the content shown in its
 * place, or the import given up) its look fades out over what took its place.
 */
export function createImportSkeletonVeil(
  source: ImportSkeletonVeilSource,
  tints: readonly number[],
) {
  const started = new Map<string, number>();
  const placed = new Map<
    string,
    { quad: Quad; move?: { from: Quad; startMs: number } }
  >();
  /** The last look of each frame, to fade out once the frame is gone. */
  const shown = new Map<string, CanvasAnimationInstance>();
  const leaving = new Map<
    string,
    { instance: CanvasAnimationInstance; untilMs: number }
  >();
  let cancelWake: (() => void) | undefined;

  let showing: unknown = source.showing?.();
  const refresh = () => {
    // Another page on this canvas: its frames leave no look here to fade out.
    const nowShowing = source.showing?.();
    if (nowShowing !== showing) {
      showing = nowShowing;
      shown.clear();
      placed.clear();
      leaving.clear();
    }
    const now = source.now();
    const ids = source.placeholderIds();
    const eases = source.transitions();
    const reduced = source.reducedMotion();
    for (const [id, since] of started) {
      if (ids.includes(id)) continue;
      const last = shown.get(id);
      if (last && eases && !reduced) {
        const elapsedMs = now - since;
        leaving.set(id, {
          untilMs: now + IMPORT_SKELETON_FADE_OUT_MS,
          instance: {
            ...last,
            elapsedMs,
            tintFade: {
              startMs: elapsedMs,
              durationMs: IMPORT_SKELETON_FADE_OUT_MS,
              opacity: 1,
              easing: 'ease-out-cubic',
            },
          },
        });
      }
      started.delete(id);
      placed.delete(id);
      shown.delete(id);
    }
    for (const [id, { untilMs }] of leaving)
      if (untilMs <= now || ids.includes(id)) leaving.delete(id);

    const instances: CanvasAnimationInstance[] = [];
    for (const id of ids) {
      const quad = source.readQuad(id);
      if (!quad) {
        // Its node already went (a reveal, a cancel) while the import still
        // lists it: keep the look until the fade-out takes over.
        const last = shown.get(id);
        if (last) instances.push(last);
        continue;
      }
      const since = started.get(id) ?? now;
      started.set(id, since);
      const placement = agentCanvasWorldPlacement(quad);
      const elapsedMs = now - since;
      // A frame that grows, shrinks or moves takes its look along gently.
      const last = placed.get(id);
      const moved =
        last !== undefined &&
        last.quad.some((value, index) => value !== placement.quad[index]);
      const move = moved ? { from: last.quad, startMs: elapsedMs } : last?.move;
      placed.set(id, { quad: placement.quad, ...(move && { move }) });
      const instance: CanvasAnimationInstance = {
        id: `import-skeleton:${id}`,
        generation: 1,
        clipId: importSkeletonClipId(
          Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y),
          Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y),
        ),
        elapsedMs,
        placement,
        // A drag or resize of the frame carries its veil before the drop.
        followNodeId: id,
        ...(eases &&
          move && {
            placementTransition: {
              from: move.from,
              startMs: move.startMs,
              durationMs: RESHAPE_MS,
            },
          }),
        tints,
        reducedMotion: reduced,
      };
      shown.set(id, instance);
      instances.push(instance);
    }
    for (const { instance } of leaving.values()) instances.push(instance);
    source.publish(instances);
    cancelWake?.();
    cancelWake = undefined;
    // A finished fade leaves the renderer: one more refresh drops it.
    if (leaving.size > 0) {
      const next = Math.min(...[...leaving.values()].map((l) => l.untilMs));
      cancelWake = source.later(Math.max(0, next - now), refresh);
    }
  };

  return {
    refresh,
    dispose() {
      cancelWake?.();
      cancelWake = undefined;
    },
  };
}
