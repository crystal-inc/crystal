import { hasComponent } from '@repo/engine/nodes';
import type { TextComponent, TransformComponent } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import { layoutTextDoc } from '../shapes/text/layout';
import { logicalToPhysical } from '../shapes/text/logicalToPhysical';
import type { LayoutOptions, LayoutResult } from '../shapes/text/types';
import { resolveExtentsFromSource } from '../render-core/activeTextLayoutSource';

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

      // READ-BACK-FIRST measurement (9d.2). Under the forked render-core engine
      // the content extents come from render-core's `textExtents` read-back (C.2)
      // via the active text-layout source. On a cache MISS (the node hasn't been
      // laid out by render-core's render pre-pass yet — the first edit frame /
      // a just-invalidated node) the source returns `null` and we fall back to
      // an in-thread `layoutTextDoc` measurement THAT frame, so an auto-resizing
      // box never collapses to zero on the first frame. Under the PixiJS engine
      // no source is registered, so this is always the in-thread path.
      const measured = this.measureContent(node.id, text, transform, mode);

      // Map logical-axis sizes to the node transform's physical width/height
      // through `logicalToPhysical`. For horizontal-tb + ltr this is the
      // identity (inlineSize → width, blockSize → height); future vertical /
      // RTL writing modes branch inside the translator without touching this
      // call site.
      let newWidth = transform.width;
      let newHeight = transform.height;

      if (mode === 'auto-both') {
        newWidth = measured.width;
        newHeight = measured.height;
      } else if (mode === 'auto-height') {
        // 'auto-height' keeps the transform's existing inline-axis (width)
        // and only adopts the layout's block-axis (height).
        newWidth = transform.width;
        newHeight = measured.height;
      } else if (mode === 'auto-width') {
        newWidth = measured.width;
        newHeight = measured.singleLineHeight;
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

  /**
   * Measure a text node's content extents, read-back-first.
   *
   * Returns physical-axis `width` / `height` (the box-fit for the node's mode)
   * plus `singleLineHeight` (the height auto-width adopts — it never wraps, so a
   * single line). Tries the active text-layout source (render-core's
   * `textExtents`) first; on a `null` MISS — or with no source registered (the
   * PixiJS backend) — falls back to an in-thread `layoutTextDoc` measurement
   * THAT frame so the box never collapses to zero. The two paths agree at steady
   * state (the read-back is the same layout render-core paints from).
   */
  private measureContent(
    nodeId: string,
    text: TextComponent,
    transform: TransformComponent,
    mode: 'auto-height' | 'auto-width' | 'auto-both',
  ): { width: number; height: number; singleLineHeight: number } {
    // The node under ACTIVE text editing measures IN-THREAD: the read-back
    // extents come from the PREVIOUS render()'s layout (systems run before the
    // core render), so during typing they are one keystroke stale and the box
    // would trail the caret by a frame. In-thread layout of the ONE edited
    // node is cheap (the PixiJS backend measures every node this way) and
    // tracks the keystroke same-frame.
    const isEditing = this.context.state.getEditingState().nodeId === nodeId;
    const fromSource = isEditing ? null : resolveExtentsFromSource(nodeId);
    if (fromSource) {
      // Extents are already physical (render-core paints in screen space). For
      // auto-width the content never wraps, so the single-line height IS the
      // measured height.
      return {
        width: fromSource.width,
        height: fromSource.height,
        singleLineHeight: fromSource.height,
      };
    }

    // In-thread fallback (PixiJS backend, or the render-before-read race).
    const options: LayoutOptions = {
      boxWidth: transform.width,
      boxHeight: transform.height,
      autoResize: mode,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      maxLines: text.maxLines,
    };
    const layout = layoutTextDoc(text.doc, options);

    // Single-line block size for auto-width mode. Layout already produces a
    // block size for empty paragraphs (defaultEmptyLineHeight), so empty content
    // naturally lands at `0 × lineHeight` — no min-size floor needed.
    const lineBlockSize = layout.lines.length > 0 ? layout.lines[0]!.blockSize : 16 * 1.2;

    const physicalBoth = logicalSizeToPhysicalSize(
      layout.inlineSize,
      layout.blockSize,
      layout.writingMode,
    );
    const physicalSingleLine = logicalSizeToPhysicalSize(
      layout.inlineSize,
      lineBlockSize,
      layout.writingMode,
    );
    return {
      width: physicalBoth.width,
      height: physicalBoth.height,
      singleLineHeight: physicalSingleLine.height,
    };
  }

  destroy(): void {}
}
