/**
 * The product implementation of the engine SVG serializer's `TextGeometryProvider`
 * (X1). The pure `@repo/engine/svg-export` module owns geometry-free serialization;
 * text wrap/line-break geometry is NOT stored on the node, so the serializer takes
 * an injected provider for positioned lines. This is that provider.
 *
 * It resolves each text node's positioned lines/runs from the shared text layout
 * (`@repo/renderer/shapes/text/layout`) — the SAME layout the canvas paints from —
 * so each `<tspan>` origin matches the on-canvas glyphs. The layout runs already
 * carry fully-resolved style (font family/size/weight/style + color + decoration),
 * so no separate PM-doc mark walk is needed; the aligned per-line inline origin
 * comes from the exported `mapPMPosToLayout` helper (the same alignment math the
 * caret overlay uses), so center/right alignment lines up.
 *
 * (A render-core `getLayoutSnapshot` read-back — glyph-accurate, matching the GPU
 * bake pixel-for-pixel — is a documented follow-up; that snapshot carries no style,
 * so it would still fuse with the in-thread run style here. For SVG tspan
 * positioning the in-thread layout is faithful, and works under both backends.)
 *
 * **This is POSITIONS, not intrinsic geometry** (CRY-165). Despite the name, it
 * sizes nothing: the node's box is already whatever the canonical measurement
 * made it, and this only asks where each line and run sits INSIDE that box so a
 * `<tspan>` can be placed. It therefore legitimately stays on the in-thread
 * layout — the seam CRY-165 removed from the sizing path is
 * `activeTextLayoutMetricsProvider`, and nothing here reads or writes a
 * transform.
 */
import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import type {
  TextGeometryProvider,
  TextGeometryOccurrence,
  PositionedTextLine,
} from '@repo/engine/svg-export';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import { mapPMPosToLayout } from '@repo/renderer/shapes/text/caretPosition';

export function createTextGeometryProvider(
  graph: SceneGraphLike,
): TextGeometryProvider {
  return {
    getPositionedText(
      nodeId: string,
      occurrence?: TextGeometryOccurrence,
    ): PositionedTextLine[] | null {
      const node = occurrence?.node ?? graph.getNode(nodeId);
      if (!node || !hasComponent(node, 'text')) return null;

      const text = node.components.text;
      const { width } = node.components.transform;
      const { height } = node.components.transform;

      const layout = layoutTextDoc(text.doc, {
        boxWidth: width,
        boxHeight: height,
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      });

      return layout.lines.map((line) => {
        // Aligned inline origin of the line (center/right alignment folded in),
        // via the same helper the caret overlay uses.
        const origin = mapPMPosToLayout({
          pmPos: line.pmStart,
          layout,
          containerInlineSize: width,
          storedMarks: null,
        });

        let xOffset = 0;
        const runs = line.runs.map((run) => {
          const positioned = {
            xOffset,
            text: run.text,
            fontFamily: run.fontFamily,
            fontSize: run.fontSize,
            fontWeight: run.fontWeight,
            fontStyle: run.fontStyle,
            fill: run.color,
            textDecoration: run.textDecoration,
          };
          xOffset += run.inlineSize;
          return positioned;
        });

        return {
          x: origin.inlineStart,
          blockStart: line.blockStart,
          baseline: line.blockStart + line.baseline,
          height: line.blockSize,
          runs,
        };
      });
    },
  };
}
