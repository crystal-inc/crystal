import { getAutoLayoutConfig, hasComponent, type BaseNode, type NodeComponents } from '@repo/engine/nodes';
import { resolveAutoLayout, type LayoutChildInput } from '@repo/engine/layout';
import type { LayoutConfig } from '@repo/engine/layout';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import type { EngineSystem } from './SystemLayer';
import { layoutTextDoc } from '../shapes/text/layout';
import { firstLineBaselineOffset } from '../shapes/text/baseline';
import { getActiveTextLayoutSource } from '../render-core/activeTextLayoutSource';
import type { LayoutResult } from '../shapes/text/types';

const ALL_SENTINEL = '__all__';

/**
 * Applies auto-layout computation to frames with a LayoutConfig.
 * Runs bottom-up: deepest auto-layout frames are computed first so that
 * nested layouts are resolved before their parents.
 *
 * SAME-FRAME CONVERGENCE (§14.9): this system runs in `systems.update(dirty)`,
 * which happens AFTER `DirtyTracker.flush()` but BEFORE `rendering.render(dirty)`
 * in a frame. The flushed `DirtyFlags` is forwarded here, so any transform write
 * we make this frame is RE-FED into the same `dirty` set (`nodes` + `nodeTouches`)
 * — rendering then repaints the reflowed ids THIS frame instead of next, killing
 * the one-frame visual lag a layout change used to produce while dragging.
 *
 * The idempotent guards below (the `t.x !== result.x …` checks + the
 * `didWrite` / `lastVersion` version gate) ensure writes happen only once, so
 * the re-feed quiesces: next frame's poll surfaces the bumped version, the
 * version gate returns early, no new writes land, and the render-on-demand loop
 * settles back to sleep.
 *
 * Must be registered BEFORE ComponentSetResizer in setupEngine so that
 * auto-layout positions are settled before ComponentSetResizer measures them.
 */
export class AutoLayoutSystem implements EngineSystem {
  readonly name = 'autoLayout';
  private context!: SharedEngineContext;
  private lastVersion = -1;
  /**
   * True when a `baseline` frame had a text child whose baseline wasn't measured
   * yet this pass (the FOUT window — the render-core text-layout read-back missed
   * before render laid the node out). It forces the NEXT `update` to re-run even
   * without a graph-version bump, so once the font/layout lands the row re-aligns
   * off the real baseline. Self-clearing (set to whether any child is still
   * pending each pass), so it settles the moment every baseline resolves.
   */
  private pendingBaseline = false;

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  update(dirty?: DirtyFlags): void {
    const graph = this.context.state.getGraph();
    const version = graph.getVersion();
    // The version gate is bypassed while a baseline is pending so the FOUT
    // re-align can run on a plain re-poll (font load fires a dirty wake, but no
    // graph mutation → version is unchanged).
    if (version === this.lastVersion && !this.pendingBaseline) return;
    this.lastVersion = version;
    let anyBaselinePending = false;

    // Collect all auto-layout frame IDs
    const autoLayoutFrames: string[] = [];
    for (const [id, node] of graph.getAllNodes()) {
      if (hasComponent(node, 'children') && node.components.children.layout) {
        autoLayoutFrames.push(id);
      }
    }

    if (autoLayoutFrames.length === 0) return;

    // Sort bottom-up by depth (deepest first) so nested layouts resolve
    // children before their parents measure them.
    const depthMap = new Map<string, number>();
    for (const id of autoLayoutFrames) {
      let depth = 0;
      let current = graph.getNode(id);
      while (current?.parentId) {
        depth++;
        current = graph.getNode(current.parentId);
      }
      depthMap.set(id, depth);
    }
    autoLayoutFrames.sort((a, b) => (depthMap.get(b) ?? 0) - (depthMap.get(a) ?? 0));

    const state = this.context.state;
    let didWrite = false;

    for (const frameId of autoLayoutFrames) {
      const frame = graph.getNode(frameId);
      if (!frame || !hasComponent(frame, 'children')) continue;

      const layout = frame.components.children.layout as LayoutConfig;
      const childrenIds = graph.getChildIds(frameId);
      if (childrenIds.length === 0) continue;

      // `baseline` cross-align only applies to a horizontal row (host gating).
      // Only then do we pay the text-layout cost of measuring child baselines.
      const wantsBaseline =
        layout.mode === 'horizontal' && layout.crossAxisAlign === 'baseline';

      // Build children input
      const childInputs: LayoutChildInput[] = [];
      for (const childId of childrenIds) {
        const child = graph.getNode(childId);
        if (!child) continue;
        if (!getAutoLayoutConfig(child).participates) continue;
        const input: LayoutChildInput = {
          id: childId,
          transform: child.components.transform,
          layoutChild: child.components.layoutChild,
        };
        if (wantsBaseline) {
          const b = this.resolveBaselineOffset(child);
          if (b === null) {
            // FOUT — text layout not measured yet; bottom-align this pass and
            // re-run next poll so the row re-aligns once the baseline lands.
            anyBaselinePending = true;
          } else if (b !== undefined) {
            input.baselineOffset = b;
          }
        }
        childInputs.push(input);
      }

      const ft = frame.components.transform;
      const { frameSize, children: results } = resolveAutoLayout(ft, layout, childInputs);

      if (ft.width !== frameSize.width || ft.height !== frameSize.height) {
        state.updateComponent(frameId, 'transform', {
          width: frameSize.width,
          height: frameSize.height,
        });
        this.refeed(dirty, frameId);
        didWrite = true;
      }

      // Apply child positions — idempotent guard prevents version churn
      for (const [childId, result] of results) {
        const child = graph.getNode(childId);
        if (!child) continue;
        const t = child.components.transform;

        if (t.x !== result.x || t.y !== result.y || t.width !== result.width || t.height !== result.height) {
          state.updateComponent(childId, 'transform', {
            x: result.x,
            y: result.y,
            width: result.width,
            height: result.height,
          });
          this.refeed(dirty, childId);
          didWrite = true;
        }
      }
    }

    // If we wrote positions, snapshot the NEW version so idempotent
    // guards prevent re-computation next frame (positions are settled).
    if (didWrite) {
      this.lastVersion = graph.getVersion();
    }

    // Carry the baseline-pending flag so the next poll re-runs (bypassing the
    // version gate) until every baseline resolves — then it stays false and the
    // system settles back to the pure version gate.
    this.pendingBaseline = anyBaselinePending;
  }

  /**
   * Resolve a child's first-line text baseline offset for `baseline` cross-align:
   * - `undefined` — NOT a text node (settled → the child bottom-aligns permanently).
   * - `null`      — a text node whose layout isn't measured yet (the render-core
   *                 read-back missed this frame — FOUT; retry next pass).
   * - `number`    — the measured offset from the child's box top to its baseline.
   *
   * Read-back-first: under render-core the source snapshot is authoritative (a
   * miss is the FOUT window). Under PixiJS no source is registered, so we measure
   * in-thread via `layoutTextDoc` (always resolves — never pending).
   */
  private resolveBaselineOffset(node: BaseNode): number | null | undefined {
    if (!hasComponent(node, 'text')) return undefined;
    const source = getActiveTextLayoutSource();
    let layout: LayoutResult | null;
    if (source) {
      layout = source.getLayoutSnapshot(node.id);
    } else {
      const text = node.components.text;
      layout = layoutTextDoc(text.doc, {
        boxWidth: node.components.transform.width,
        boxHeight: node.components.transform.height,
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      });
    }
    if (!layout) return null;
    return firstLineBaselineOffset(layout) ?? null;
  }

  /**
   * Re-feed a node whose transform we just wrote into THIS frame's dirty set so
   * `rendering.render(dirty)` repaints it without a one-frame lag. Adds the id to
   * `dirty.nodes` and merges `'transform'` into `dirty.nodeTouches` (so the
   * transform-vs-geometry split in BaseShape runs the right phases — a width/height
   * change re-tessellates, a pure move does not).
   *
   * No-op when `dirty` is absent (defensive) or already carrying the `'__all__'`
   * sentinel: a full resync already covers every node, and the DirtyTracker
   * contract forbids populating `nodeTouches` alongside `'__all__'`.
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
