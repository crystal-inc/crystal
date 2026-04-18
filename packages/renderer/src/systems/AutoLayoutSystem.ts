import { hasComponent } from '@repo/engine/nodes';
import { computeLayout, computeHugSize, type LayoutChildInput } from '@repo/engine/layout';
import type { LayoutConfig } from '@repo/engine/layout';
import type { EngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';

/**
 * Applies auto-layout computation to frames with a LayoutConfig.
 * Runs bottom-up: deepest auto-layout frames are computed first so that
 * nested layouts are resolved before their parents.
 *
 * NOTE: This system follows the same pattern as ComponentSetResizer — it runs
 * in the systems.update() phase which happens AFTER DirtyTracker.flush().
 * Changes made here appear in the NEXT frame's dirty check, creating a
 * one-frame visual lag on layout changes. This is an accepted trade-off
 * in the current architecture. The idempotent guards below ensure that
 * writes only happen once (preventing version oscillation with other systems).
 *
 * Must be registered BEFORE ComponentSetResizer in setupEngine so that
 * auto-layout positions are settled before ComponentSetResizer measures them.
 */
export class AutoLayoutSystem implements EngineSystem {
  readonly name = 'autoLayout';
  private context!: EngineContext;
  private lastVersion = -1;

  init(context: EngineContext): void {
    this.context = context;
  }

  update(): void {
    const graph = this.context.state.getGraph();
    const version = graph.getVersion();
    if (version === this.lastVersion) return;
    this.lastVersion = version;

    // Collect all auto-layout frame IDs
    const autoLayoutFrames: string[] = [];
    for (const [id, node] of graph.getAllNodes()) {
      if (
        hasComponent(node, 'children') &&
        node.components.children.layout &&
        node.components.children.layout !== null
      ) {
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
      const childrenIds = frame.components.children.childrenIds;
      if (childrenIds.length === 0) continue;

      // Build children input
      const childInputs: LayoutChildInput[] = [];
      for (const childId of childrenIds) {
        const child = graph.getNode(childId);
        if (!child) continue;
        childInputs.push({
          id: childId,
          transform: child.components.transform,
          layoutChild: child.components.layoutChild,
        });
      }

      // Hug frame to fit children first, so subsequent computeLayout uses
      // the settled frame size. An axis hugs only when its sizing mode is
      // 'hug' AND no flow child is FILL on that axis (FILL children need
      // free space in the parent to expand into).
      const isHorizontal = layout.mode === 'horizontal';
      const hasFillPrimary = childInputs.some(
        (c) => !c.layoutChild?.isAbsolute && c.layoutChild?.sizingAlongPrimary === 'fill',
      );
      const hasFillCross = childInputs.some(
        (c) => !c.layoutChild?.isAbsolute && c.layoutChild?.sizingAlongCross === 'fill',
      );
      const widthSizing = layout.widthSizing ?? 'hug';
      const heightSizing = layout.heightSizing ?? 'hug';
      const widthIsPrimary = isHorizontal;
      const hugWidth = widthSizing === 'hug' && !(widthIsPrimary ? hasFillPrimary : hasFillCross);
      const hugHeight = heightSizing === 'hug' && !(widthIsPrimary ? hasFillCross : hasFillPrimary);
      const hug = computeHugSize(layout, childInputs);
      const ft = frame.components.transform;
      const newWidth = hugWidth ? hug.width : ft.width;
      const newHeight = hugHeight ? hug.height : ft.height;
      if (ft.width !== newWidth || ft.height !== newHeight) {
        state.updateComponent(frameId, 'transform', {
          width: newWidth,
          height: newHeight,
        });
        didWrite = true;
      }

      // Re-read the frame transform after the possible resize.
      const updatedFrame = graph.getNode(frameId)!;
      const results = computeLayout(updatedFrame.components.transform, layout, childInputs);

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
          didWrite = true;
        }
      }
    }

    // If we wrote positions, snapshot the NEW version so idempotent
    // guards prevent re-computation next frame (positions are settled).
    if (didWrite) {
      this.lastVersion = graph.getVersion();
    }
  }

  destroy(): void {}
}
