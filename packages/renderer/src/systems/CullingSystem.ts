// packages/renderer/src/systems/CullingSystem.ts
import { screenToWorld, type Bounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';
import type { NodeSyncRenderer } from '../rendering/NodeSyncRenderer';
import { CULL_INTEREST_MARGIN } from '../config';

/**
 * The set diff between two off-screen sets, frame to frame.
 * `turnOff` = newly off-screen (in `nextOff`, not in `prevOff`).
 * `turnOn`  = newly on-screen  (in `prevOff`, not in `nextOff`).
 *
 * Pure + Pixi-free so it can be unit-tested without a WebGL context. The
 * system only touches containers whose visibility actually flipped — never
 * all N — which is what keeps the cull pass O(changed) instead of O(N).
 */
export function computeRenderableChanges(
  prevOff: ReadonlySet<string>,
  nextOff: ReadonlySet<string>,
): { turnOff: string[]; turnOn: string[] } {
  const turnOff: string[] = [];
  const turnOn: string[] = [];
  for (const id of nextOff) {
    if (!prevOff.has(id)) turnOff.push(id);
  }
  for (const id of prevOff) {
    if (!nextOff.has(id)) turnOn.push(id);
  }
  return { turnOff, turnOn };
}

/**
 * Viewport culling via the spatial index. Each frame (when something relevant
 * changed) it:
 *
 *   1. Builds the viewport world rect (+ interest margin) from screen size +
 *      viewport pan/zoom.
 *   2. Queries `spatialIndex.search(rect)` → the visible ids.
 *   3. Expands that to `keepOn` = visible ids ∪ all their ancestors. Ancestors
 *      MUST stay renderable: Pixi's `renderable=false` on a parent hides the
 *      whole subtree, so a visible child inside an off-screen frame would
 *      vanish if its parent were culled.
 *   4. Diffs `keepOn` against the previous frame's `keepOn` and toggles
 *      `renderable` on ONLY the containers that flipped.
 *
 * Per-frame cost is one R-tree query + an ancestor walk over the visible ids +
 * a set diff that touches only flipped containers — O(log n + visible), never
 * O(N). It uses `renderable` (not `visible`) so world transforms stay valid for
 * the selection / label overlays that read off-screen node bounds.
 *
 * Off-screen nodes get `renderable=false`; everything in `keepOn` is restored
 * to `renderable=true`. Newly-created nodes default to `renderable=true` and
 * get culled on the next pass if off-screen — acceptable.
 */
export class CullingSystem implements EngineSystem {
  readonly name = 'culling';
  private context!: EngineContext;
  private nodeSync: NodeSyncRenderer | null = null;
  /** Ids that were kept renderable on the previous pass (visible ∪ ancestors). */
  private prevKeepOn = new Set<string>();

  init(context: EngineContext): void {
    this.context = context;
  }

  update(dirty?: DirtyFlags): void {
    // Cheap gate: only recompute when the viewport moved, nodes changed, or the
    // selection changed. Plain idle frames (no dirty flags) do zero work.
    if (!dirty) return;
    if (!dirty.viewport && dirty.nodes.size === 0 && !dirty.selection) return;

    const renderer = this.resolveNodeSync();
    if (!renderer) return;

    const rect = this.viewportWorldRect();
    if (!rect) return;

    const spatialIndex = this.context.spatialIndex;
    const graph = this.context.state.getGraph();

    // visible ids ∪ all ancestors of each visible id.
    const keepOn = new Set<string>(spatialIndex.search(rect));
    for (const id of [...keepOn]) {
      for (const ancestor of graph.getAncestors(id)) {
        keepOn.add(ancestor.id);
      }
    }

    // Diff frame-to-frame, touching only the containers whose keep-on state
    // flipped. The helper computes turnOff = (2nd arg) − (1st arg) and
    // turnOn = (1st arg) − (2nd arg). Passing (keepOn, prevKeepOn) gives:
    //   turnOff = prevKeepOn − keepOn  → left keepOn this frame → cull
    //   turnOn  = keepOn − prevKeepOn  → entered keepOn this frame → restore
    const { turnOff, turnOn } = computeRenderableChanges(keepOn, this.prevKeepOn);

    for (const id of turnOff) {
      const container = renderer.getContainerForNode(id);
      if (container) container.renderable = false;
    }
    for (const id of turnOn) {
      const container = renderer.getContainerForNode(id);
      if (container) container.renderable = true;
    }

    this.prevKeepOn = keepOn;
  }

  destroy(): void {
    this.nodeSync = null;
    this.prevKeepOn.clear();
  }

  /** Lazily resolve the NodeSyncRenderer — it inits after systems, so it isn't
   *  available during this system's `init()`. Cached once found. */
  private resolveNodeSync(): NodeSyncRenderer | null {
    if (!this.nodeSync) {
      this.nodeSync = this.context.getPlugin<NodeSyncRenderer>('nodeSync') ?? null;
    }
    return this.nodeSync;
  }

  /**
   * The viewport's world-space rect, inflated by `CULL_INTEREST_MARGIN` on each
   * axis. Built from the canvas screen size (CSS px, from `app.screen`) and the
   * pan/zoom viewport via `screenToWorld`. Returns null if the canvas has no
   * size yet (pre-layout).
   */
  private viewportWorldRect(): Bounds | null {
    const screenW = this.context.app.screen.width;
    const screenH = this.context.app.screen.height;
    if (screenW <= 0 || screenH <= 0) return null;

    const viewport = this.context.state.getViewport();
    const tl = screenToWorld(0, 0, viewport);
    const br = screenToWorld(screenW, screenH, viewport);
    const width = br.x - tl.x;
    const height = br.y - tl.y;

    const m = CULL_INTEREST_MARGIN;
    return {
      x: tl.x - width * m,
      y: tl.y - height * m,
      width: width * (1 + 2 * m),
      height: height * (1 + 2 * m),
    };
  }
}
