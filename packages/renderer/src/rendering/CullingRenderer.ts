// packages/renderer/src/rendering/CullingRenderer.ts
import { screenToWorld, type Bounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { NodeSyncRenderer } from './NodeSyncRenderer';
import { CULL_INTEREST_MARGIN } from '../config';

const ALL_SENTINEL = '__all__';

/**
 * Set difference. `entered` = ids in `next` but not `prev`; `exited` = ids in
 * `prev` but not `next`.
 *
 * Pure + Pixi-free so it can be unit-tested without a WebGL context. Callers
 * pass `(prevKeepOn, keepOn)`, so `entered` = "joined keepOn this frame →
 * restore renderable" and `exited` = "left keepOn this frame → cull". Touching
 * only the flipped ids is what keeps the pan-frame cull O(changed) instead of
 * O(N).
 */
export function diffSets(
  prev: ReadonlySet<string>,
  next: ReadonlySet<string>,
): { entered: string[]; exited: string[] } {
  const entered: string[] = [];
  const exited: string[] = [];
  for (const id of next) {
    if (!prev.has(id)) entered.push(id);
  }
  for (const id of prev) {
    if (!next.has(id)) exited.push(id);
  }
  return { entered, exited };
}

/**
 * Viewport culling via the spatial index. Runs as a RENDERING-layer plugin
 * registered immediately AFTER `NodeSyncRenderer`, so by the time it runs the
 * shape containers for this frame's nodes already exist (a System running in
 * `systems.update` would see `getContainerForNode(id) === undefined` for any
 * node created this frame, because NodeSync hasn't built them yet). It draws
 * nothing — it only post-processes the `renderable` flag on shape containers.
 * `SpatialIndexSystem` still runs earlier (in `systems.update`), so the index
 * is already current when this renderer queries it.
 *
 * Each relevant frame it:
 *
 *   1. Builds the viewport world rect (+ interest margin) from screen size +
 *      viewport pan/zoom.
 *   2. Queries `spatialIndex.search(rect)` → the visible ids.
 *   3. Expands that to `keepOn` = visible ids ∪ all their ancestors. Ancestors
 *      MUST stay renderable: Pixi's `renderable=false` on a parent hides the
 *      whole subtree, so a visible child inside an off-screen frame would
 *      vanish if its parent were culled.
 *   4. Reconciles `renderable` against `keepOn` for exactly the containers that
 *      could have changed this frame (see `update`).
 *
 * It uses `renderable` (not `visible`) so world transforms stay valid for the
 * selection / label overlays that read off-screen node bounds.
 *
 * Cost: O(N) only on a full resync (`'__all__'` — mirroring SpatialIndexSystem's
 * own bulk path); otherwise O(changed + dirty) — one R-tree query + an ancestor
 * walk over the visible ids + a set diff that touches only flipped containers.
 */
export class CullingRenderer extends BaseRenderer {
  readonly name = 'culling';
  private nodeSync: NodeSyncRenderer | null = null;
  /** Ids that were kept renderable on the previous pass (visible ∪ ancestors). */
  private prevKeepOn = new Set<string>();

  init(context: EngineContext): void {
    super.init(context);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    // Run on pan (viewport), on any node change (create / move / delete), and
    // on selection change. Selection is included because the selection/label
    // overlays read off-screen bounds and a selected node should never be
    // culled out from under them.
    return dirty.viewport || dirty.nodes.size > 0 || dirty.selection;
  }

  update(dirty: DirtyFlags): void {
    const renderer = this.resolveNodeSync();
    if (!renderer) return;

    const rect = this.viewportWorldRect();
    if (!rect) return;

    const spatialIndex = this.context.spatialIndex;
    const graph = this.context.state.getGraph();

    // keepOn = visible ids ∪ all ancestors of each visible id.
    const keepOn = new Set<string>(spatialIndex.search(rect));
    for (const id of [...keepOn]) {
      for (const ancestor of graph.getAncestors(id)) {
        keepOn.add(ancestor.id);
      }
    }

    const setRenderable = (id: string, on: boolean): void => {
      const container = renderer.getContainerForNode(id);
      // Defensive: a container may not exist yet (or already destroyed) — skip.
      if (container) container.renderable = on;
    };

    if (dirty.nodes.has(ALL_SENTINEL)) {
      // Full resync: one O(N) pass over every node, mirroring the
      // SpatialIndexSystem '__all__' bulk path. Without this the thousands of
      // off-screen nodes on a fresh heavy-doc load would never enter a
      // transition diff (prevKeepOn is empty) and would stay renderable=true
      // forever — the transition diff alone only flips ids that CHANGE state.
      for (const id of graph.getAllNodes().keys()) {
        setRenderable(id, keepOn.has(id));
      }
      this.prevKeepOn = keepOn;
      return;
    }

    // Incremental frame: combine the pan transition-diff with a per-dirty-id
    // reconcile.
    //   - pan transition-diff (cheap): only ids whose keep-on state flipped.
    //   - per-dirty-id reconcile: a node created/moved off-screen this frame
    //     defaults to renderable=true (BaseShape `new Container()`) and was
    //     never in prevKeepOn, so the transition diff won't touch it. Setting
    //     each dirty id explicitly against keepOn culls off-screen-from-creation
    //     nodes on the very frame they appear.
    const { entered, exited } = diffSets(this.prevKeepOn, keepOn);
    for (const id of exited) setRenderable(id, false);
    for (const id of entered) setRenderable(id, true);
    for (const id of dirty.nodes) {
      setRenderable(id, keepOn.has(id));
    }

    this.prevKeepOn = keepOn;
  }

  destroy(): void {
    this.nodeSync = null;
    this.prevKeepOn.clear();
  }

  /** Lazily resolve the NodeSyncRenderer by name. Cached once found. */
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
