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
 * Empty content lands at `0 × lineHeight` (layout produces lineHeight for
 * empty paragraphs via `defaultEmptyLineHeight`). No min-size floor is
 * applied — `maybeCleanupNode` removes empty text on exitEditing, and
 * `SelectionRenderer` hides the outline + handles on zero-dim, so we don't
 * need to inflate measurements to keep degenerate nodes interactive.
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

      // Single-line height for auto-width mode. Layout already produces
      // lineHeight for empty paragraphs (defaultEmptyLineHeight), so empty
      // content naturally lands at `0 × lineHeight` — no min-size floor
      // needed. Cleanup-on-exit (engine maybeCleanupNode) removes empty text
      // nodes; SelectionRenderer hides outline on zero-dim. So we don't
      // inflate measurements to keep degenerate nodes "grabbable" — they
      // shouldn't persist past exit-editing anyway.
      const lineHeight = layout.lines.length > 0 ? layout.lines[0]!.height : 16 * 1.2;

      let newWidth = transform.width;
      let newHeight = transform.height;

      if (mode === 'auto-both') {
        newWidth = layout.width;
        newHeight = layout.height;
      } else if (mode === 'auto-height') {
        newWidth = transform.width;
        newHeight = layout.height;
      } else if (mode === 'auto-width') {
        newWidth = layout.width;
        newHeight = lineHeight;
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
