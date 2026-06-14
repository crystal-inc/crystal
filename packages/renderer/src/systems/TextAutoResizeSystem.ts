import { hasComponent } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import { layoutTextDoc } from '../shapes/text/layout';
import { logicalToPhysical } from '../shapes/text/logicalToPhysical';
import type { LayoutOptions, LayoutResult } from '../shapes/text/types';

/**
 * Resolve a logical (inline-size, block-size) pair to a physical (width, height)
 * pair through `logicalToPhysical`. For horizontal-tb + ltr this is the identity
 * map; the indirection exists so vertical / RTL writing modes land here when we
 * implement them — auto-resize never branches on `writingMode` directly.
 */
function logicalSizeToPhysicalSize(
  inlineSize: number,
  blockSize: number,
  writingMode: LayoutResult['writingMode'],
): { width: number; height: number } {
  const rect = logicalToPhysical({
    inlineStart: 0,
    blockStart: 0,
    inlineSize,
    blockSize,
    writingMode,
    containerInlineSize: inlineSize,
  });
  return { width: rect.width, height: rect.height };
}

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
  private context!: SharedEngineContext;
  private lastVersion = -1;

  init(context: SharedEngineContext): void {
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

      // Single-line block size for auto-width mode. Layout already produces
      // a block size for empty paragraphs (defaultEmptyLineHeight), so empty
      // content naturally lands at `0 × lineHeight` — no min-size floor
      // needed. Cleanup-on-exit (engine maybeCleanupNode) removes empty text
      // nodes; SelectionRenderer hides outline on zero-dim. So we don't
      // inflate measurements to keep degenerate nodes "grabbable" — they
      // shouldn't persist past exit-editing anyway.
      const lineBlockSize = layout.lines.length > 0 ? layout.lines[0]!.blockSize : 16 * 1.2;

      // Map logical-axis sizes to the node transform's physical width/height
      // through `logicalToPhysical`. For horizontal-tb + ltr this is the
      // identity (inlineSize → width, blockSize → height); future vertical /
      // RTL writing modes branch inside the translator without touching this
      // call site.
      let newWidth = transform.width;
      let newHeight = transform.height;

      if (mode === 'auto-both') {
        const physical = logicalSizeToPhysicalSize(
          layout.inlineSize,
          layout.blockSize,
          layout.writingMode,
        );
        newWidth = physical.width;
        newHeight = physical.height;
      } else if (mode === 'auto-height') {
        // 'auto-height' keeps the transform's existing inline-axis (width)
        // and only adopts the layout's block-axis (height).
        const physical = logicalSizeToPhysicalSize(
          transform.width,
          layout.blockSize,
          layout.writingMode,
        );
        newWidth = transform.width;
        newHeight = physical.height;
      } else if (mode === 'auto-width') {
        const physical = logicalSizeToPhysicalSize(
          layout.inlineSize,
          lineBlockSize,
          layout.writingMode,
        );
        newWidth = physical.width;
        newHeight = physical.height;
      }

      // Pixel-round before writing so text auto-resize matches the gesture
      // path (TransformInteraction also rounds x/y/w/h). The visual cost is
      // a sub-pixel mismatch where the frame may be slightly smaller than
      // the laid-out glyph extents — an acceptable trade for committed
      // transforms that always look integer-snapped, same as every other
      // shape. Without rounding, the persisted width drifts fractional on
      // every keystroke; with it, the value snaps and stays put.
      newWidth = Math.round(newWidth);
      newHeight = Math.round(newHeight);

      // Compare the post-round values against the current transform so the
      // system is idempotent — once written, the next pass sees no diff
      // (otherwise a fractional layout would re-write the same rounded
      // value every frame and pin `lastVersion` at the latest).
      const widthChanged = newWidth !== transform.width;
      const heightChanged = newHeight !== transform.height;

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
