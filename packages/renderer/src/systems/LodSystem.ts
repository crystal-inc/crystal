// packages/renderer/src/systems/LodSystem.ts
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import type { DirtyFlags } from '../types';
import { lodFlagsFor, nextLodFlags, type LodFlags } from '../core/lod';

/**
 * Computes the renderer's level-of-detail flags from the viewport zoom and
 * publishes them on `ctx.lodFlags` for shapes + renderers to read at redraw
 * time.
 *
 * Registered early in the system layer so the flags are current before scene
 * serialization and rendering in the same frame.
 *
 * Cheap on pan: it only does work when `dirty.viewport` is set, and only calls
 * `dirtyTracker.markAll()` when a flag actually CHANGES. Each flag has its own
 * hysteresis dead-band (`nextLodFlags`), so a scale jittering at a threshold
 * holds the prior flag — a pan (same scale) or an in-band zoom is a no-op. Only
 * a real threshold crossing flips a flag and triggers a full `markAll()` resync
 * (O(N)); the hysteresis is what keeps those crossings rare, and LOD flags only
 * change at far zoom-out, so the full resync is infrequent in practice.
 *
 * NOTE: a debounced gesture-freeze (skip recompute mid-zoom-gesture, apply once
 * on settle) could be layered on later for huge pages — see core/lod.ts header.
 */
export class LodSystem implements EngineSystem {
  readonly name = 'lod';
  private context!: SharedEngineContext;
  /** The flags currently published on the context (the hysteresis "prev"). */
  private current: LodFlags | null = null;

  init(context: SharedEngineContext): void {
    this.context = context;
    // Seed flags from the initial viewport (no hysteresis on the first read) so
    // the first frame's shapes redraw against the correct LOD — e.g. a
    // persisted far-zoom-out viewport restored from localStorage.
    const scale = context.state.getViewport().scale;
    this.current = lodFlagsFor(scale);
    writeFlags(context.lodFlags, this.current);
  }

  update(dirty?: DirtyFlags): void {
    // O(1) on pan: only react to viewport changes. A pure pan keeps the scale,
    // so even when this runs the flags come out identical → early return below.
    if (!dirty?.viewport) return;

    const scale = this.context.state.getViewport().scale;
    const next = nextLodFlags(this.current, scale);
    if (this.current && sameFlags(this.current, next)) return; // no flag changed

    this.current = next;
    writeFlags(this.context.lodFlags, next);
    // A flag changed → shapes/renderers must re-run their redraw to pick it up.
    // Named, so a profiler can tell an LOD step from the other whole-scene
    // resyncs: this one fires from INSIDE the systems pass, on a zoom step.
    this.context.dirtyTracker.markAll('lod-flags');
  }

  destroy(): void {}
}

function sameFlags(a: LodFlags, b: LodFlags): boolean {
  return (
    a.showText === b.showText &&
    a.showShadows === b.showShadows &&
    a.solidFills === b.solidFills &&
    a.showContainerLabels === b.showContainerLabels
  );
}

/** Copy `next` into the live (mutated-in-place) flags object on the context. */
function writeFlags(target: LodFlags, next: LodFlags): void {
  const mut = target as { -readonly [K in keyof LodFlags]: LodFlags[K] };
  mut.showText = next.showText;
  mut.showShadows = next.showShadows;
  mut.solidFills = next.solidFills;
  mut.showContainerLabels = next.showContainerLabels;
}
