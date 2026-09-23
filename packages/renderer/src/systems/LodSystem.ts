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
 * Camera-derived flags are published before chrome is collected in this frame.
 * A viewport change already updates native/web render-core and label layout;
 * it does not change document nodes, geometry, tokens, or editing state.
 * Keep the hysteresis, but do not turn a flag transition into a scene resync.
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
