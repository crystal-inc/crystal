import { hasComponent } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import { layoutTextDoc } from '../shapes/text/layout';
import type { LayoutOptions } from '../shapes/text/types';

/**
 * Writes measured text content dimensions back to the node's transform
 * for text nodes with autoResize !== 'fixed'.
 *
 * The layout pipeline in Stage 2 correctly measures content, but nothing
 * writes the measured size back to the transform. Without this system:
 * - Text node created with transform { width: 1, height: 19 } + autoResize: 'auto-both'
 * - User types → fragment changes → layout produces measuredWidth = 35px
 * - node.components.transform.width stays at 1 — box stays tiny
 *
 * This system mirrors AutoLayoutSystem:
 * - Per-frame update, gated on graph version change
 * - Iterates text nodes with autoResize !== 'fixed'
 * - Computes layout via layoutTextDoc, compares to current transform
 * - Writes back only the relevant dimensions via commitEphemeral (non-undoable)
 *
 * Per-mode behavior:
 *   fixed       — skip
 *   auto-height — write { height } if differs
 *   auto-width  — write { width, height = single-line } if differ
 *   auto-both   — write { width, height } if differ
 *
 * Minimum size floor keeps empty nodes visible and grabbable:
 *   minWidth  = lineHeight * 0.5
 *   minHeight = lineHeight
 * where lineHeight is derived from the first line of the layout result, or
 * falls back to fontSize * 1.2 (defaultEmptyLineHeight in the layout module).
 *
 * Must be registered BEFORE NodeSyncRenderer so the transform update lands
 * before the shape renders.
 */
export class TextAutoResizeSystem implements EngineSystem {
  readonly name = 'textAutoResize';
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

    let didWrite = false;

    for (const [, node] of graph.getAllNodes()) {
      if (!hasComponent(node, 'text')) continue;

      const text = node.components.text;
      const mode = text.autoResize;

      // Fixed mode: nothing to derive from content.
      if (mode === 'fixed') continue;

      const transform = node.components.transform;

      const options: LayoutOptions = {
        boxWidth: transform.width,
        boxHeight: transform.height,
        autoResize: mode,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      };

      const layout = layoutTextDoc(text.doc, options);

      // Determine the default line height for min-size enforcement.
      // Use the first line's height from layout if available, otherwise
      // fall back to the preset's fontSize * 1.2 (matching defaultEmptyLineHeight).
      const lineHeight = layout.lines.length > 0 ? layout.lines[0]!.height : 16 * 1.2;
      const minWidth = lineHeight * 0.5;
      const minHeight = lineHeight;

      let newWidth = transform.width;
      let newHeight = transform.height;

      if (mode === 'auto-both') {
        // Width and height both grow with measured content.
        newWidth = Math.max(layout.width, minWidth);
        newHeight = Math.max(layout.height, minHeight);
      } else if (mode === 'auto-height') {
        // Width is user-controlled; only height auto-sizes.
        newWidth = transform.width; // unchanged
        newHeight = Math.max(layout.height, minHeight);
      } else if (mode === 'auto-width') {
        // Single-line label: width grows, height is fixed to one line's height.
        newWidth = Math.max(layout.width, minWidth);
        newHeight = Math.max(lineHeight, minHeight);
      }

      const widthChanged = Math.abs(newWidth - transform.width) > 0.001;
      const heightChanged = Math.abs(newHeight - transform.height) > 0.001;

      if (!widthChanged && !heightChanged) continue;

      // Determine which dimensions to write based on mode.
      const patch: { width?: number; height?: number } = {};
      if (mode === 'auto-both') {
        if (widthChanged) patch.width = newWidth;
        if (heightChanged) patch.height = newHeight;
      } else if (mode === 'auto-height') {
        if (heightChanged) patch.height = newHeight;
      } else if (mode === 'auto-width') {
        if (widthChanged) patch.width = newWidth;
        if (heightChanged) patch.height = newHeight;
      }

      if (Object.keys(patch).length === 0) continue;

      const nodeId = node.id;
      console.log('[text-autoresize] writeBack', {
        nodeId,
        mode,
        oldTransform: { w: transform.width, h: transform.height },
        newTransform: { w: newWidth, h: newHeight },
        patch,
        reason: 'measured content differed',
      });
      this.context.state.commitEphemeral(() => {
        this.context.state.updateComponent(nodeId, 'transform', patch);
      });
      didWrite = true;
    }

    // Snapshot the new version after writes so idempotent guard prevents
    // re-computation next frame when positions are settled.
    if (didWrite) {
      this.lastVersion = graph.getVersion();
    }
  }

  destroy(): void {}
}
