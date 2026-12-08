import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { strokeScalarWidth } from '@repo/paint';
import { escapeXmlAttr } from './escapeXml';
import { fillToAttrs, strokeToAttrs } from './emitPaint';
import type { SerializeContext } from './context';

/**
 * Emit a text node as the outlines of everything it paints — glyphs, list
 * markers, decorations — one `<path>` per outline and Fill layer, so the SVG
 * shows the design without the reader having its fonts. Text the provider
 * cannot lay out is left out and reported `text-outlines-deferred`.
 *
 * Requires the node to carry a `text` component (the caller guards this).
 */
export function emitTextBody(node: BaseNode, ctx: SerializeContext): string {
  const outlines =
    ctx.provider?.getTextOutlines(node.id, ctx.textOccurrence) ?? null;
  if (outlines === null) {
    ctx.addDegradation(
      'text-outlines-deferred',
      `text node "${node.id}" could not be laid out`,
    );
    return '';
  }
  const strokeAttrs = textStrokeAttrs(node, ctx);
  const paths: string[] = [];
  for (const outline of outlines) {
    const d = `d="${escapeXmlAttr(outline.d)}"`;
    const layers = outline.fills
      .map((fill) => fillToAttrs(fill, ctx))
      .filter((paint) => paint !== null);
    if (layers.length === 0) layers.push('fill="none"');
    layers.forEach((paint, index) => {
      // One outline per shape, on top of its last Fill layer.
      const stroke =
        strokeAttrs !== null && index === layers.length - 1
          ? ` ${strokeAttrs}`
          : '';
      paths.push(`<path ${d} ${paint}${stroke}/>`);
    });
  }
  return paths.join('');
}

function textStrokeAttrs(node: BaseNode, ctx: SerializeContext): string | null {
  if (!hasComponent(node, 'strokes')) return null;
  // Match the canvas text model: one effective stroke, selected from the fully
  // materialized occurrence. SVG paint resolution then preserves supported
  // vector paint and records existing alignment/blend degradations truthfully.
  const stroke = node.components.strokes.strokes.find(
    (candidate) => candidate.visible && strokeScalarWidth(candidate.weight) > 0,
  );
  return stroke === undefined ? null : strokeToAttrs(stroke, ctx);
}
