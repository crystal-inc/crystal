import { getParentingConfig, type NodeComponents } from '@repo/engine/nodes';
import {
  hasAutoLayout,
  getNodeConstraints,
  resolveConstraints,
  type ConstraintChildInput,
} from '@repo/engine/layout';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';
import { committedConstraintSizeToken } from '../interactions/constraintCommitCoordinator';

const ALL_SENTINEL = '__all__';

/**
 * Applies constraint (pin/scale) resolution to the children of NON-auto-layout
 * frames when the frame's size changes.
 *
 * MUTUAL EXCLUSIVITY: a frame is auto-layout XOR constraints-driven. Auto-layout
 * owns its children's transforms (handled by `AutoLayoutSystem`), so this system
 * SKIPS any frame with an active `layout` — constraints only govern children of
 * a plain resizable frame/section.
 *
 * STATEFUL: unlike `AutoLayoutSystem`'s pure version-gate, constraints fire on a
 * parent RESIZE, so the per-frame `lastSize` cache is the source of the resize
 * delta. First sight of a frame SEEDS its size WITHOUT resolving — a freshly
 * loaded document must not reflow.
 *
 * SAME-FRAME CONVERGENCE (§14.9): like `AutoLayoutSystem`, any child transform we
 * write this frame is re-fed into THIS frame's `dirty` set so `rendering.render`
 * repaints the moved child without a one-frame lag. The version gate + the size
 * cache make the re-feed quiesce (next poll's bumped version early-returns).
 *
 * Registered AFTER `AutoLayoutSystem` in `setupEngine`: an auto-layout frame
 * nested in a constraints frame gets its box shifted by constraints first, then
 * auto-layout reflows off the new box; a constraints frame nested in an
 * auto-layout frame is moved/sized by auto-layout first, then this system sees
 * the size delta and cascades to grandchildren. Both converge via the re-feed.
 */
export class ConstraintsSystem implements EngineSystem {
  readonly name = 'constraints';
  private context!: SharedEngineContext;
  private lastVersion = -1;
  private lastSize = new Map<string, { width: number; height: number }>();
  private lastCommitToken = new Map<string, number>();

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  update(dirty?: DirtyFlags): void {
    const graph = this.context.state.getGraph();
    const version = graph.getVersion();
    if (version === this.lastVersion) return;
    this.lastVersion = version;

    const state = this.context.state;
    const seen = new Set<string>();
    let didWrite = false;

    for (const [frameId, node] of graph.getAllNodes()) {
      // Only plain resizable containers — auto-layout owns its own children.
      if (!getParentingConfig(node).acceptsChildren) continue;
      if (hasAutoLayout(node)) continue;
      // A constraint-less container (group) scales its children rigidly with
      // its box — there are no per-child constraints to resolve, so skip it.
      // Data-driven: reads the flag, no `node.type ===` check.
      if (!getParentingConfig(node).constrainsChildren) continue;

      seen.add(frameId);
      const cur = { width: node.components.transform.width, height: node.components.transform.height };
      const prev = this.lastSize.get(frameId);

      const commitToken = committedConstraintSizeToken(graph, frameId, cur);
      if (commitToken !== undefined && this.lastCommitToken.get(frameId) !== commitToken) {
        this.lastCommitToken.set(frameId, commitToken);
        this.lastSize.set(frameId, cur);
        continue;
      }

      // First sight → SEED only. Never reflow a freshly loaded frame.
      if (prev === undefined) {
        this.lastSize.set(frameId, cur);
        continue;
      }
      if (prev.width === cur.width && prev.height === cur.height) continue;

      const childInputs: ConstraintChildInput[] = [];
      for (const childId of graph.getChildIds(frameId)) {
        const child = graph.getNode(childId);
        if (!child) continue;
        const t = child.components.transform;
        childInputs.push({
          id: childId,
          transform: { x: t.x, y: t.y, width: t.width, height: t.height },
          constraints: getNodeConstraints(child),
        });
      }

      const patches = resolveConstraints(prev, cur, childInputs);
      // A parent-size edit can originate outside the canvas transform gesture
      // (property input, undo, remote normalization). Constraint reflow is
      // derived state, not a second undo item, so use the untracked ephemeral
      // origin. Canvas resize gestures commit these patches atomically and hit
      // the coordination marker above instead.
      const commitDerived = state.commitEphemeral ?? ((fn: () => void) => fn());
      commitDerived(() => {
        for (const [childId, patch] of patches) {
          if (!graph.getNode(childId)) continue;
          state.updateComponent(childId, 'transform', patch);
          this.refeed(dirty, childId);
          didWrite = true;
        }
      });

      this.lastSize.set(frameId, cur);
    }

    // Prune cache entries for frames that vanished from the graph this pass.
    if (this.lastSize.size > seen.size) {
      for (const id of this.lastSize.keys()) {
        if (!seen.has(id)) this.lastSize.delete(id);
        if (!seen.has(id)) this.lastCommitToken.delete(id);
      }
    }

    // Snapshot the NEW version so idempotent guards early-return next frame.
    if (didWrite) this.lastVersion = graph.getVersion();
  }

  /**
   * Re-feed a child whose transform we wrote into THIS frame's dirty set (adds
   * the id + merges `'transform'` into `nodeTouches`) so rendering repaints it
   * this frame. No-op when `dirty` is absent or carrying `'__all__'` (a full
   * resync already covers it; the tracker forbids `nodeTouches` alongside it).
   */
  private refeed(dirty: DirtyFlags | undefined, id: string): void {
    if (!dirty || dirty.nodes.has(ALL_SENTINEL)) return;
    dirty.nodes.add(id);
    let touched = dirty.nodeTouches.get(id);
    if (!touched) {
      touched = new Set<keyof NodeComponents>();
      dirty.nodeTouches.set(id, touched);
    }
    touched.add('transform');
  }

  destroy(): void {}
}
