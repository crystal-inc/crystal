/**
 * Non-glyph text overlays — decorations (underline / strike) and list-prefix
 * glyphs. These render via legacy PIXI primitives (Graphics + Text) because
 * they're fixed glyph counts per line and don't justify atlas/sprite
 * complexity. They draw on TOP of the BitmapText glyphs in the same container
 * so z-order and effects stay consistent.
 *
 * Pure given the layout + box width: no TextShape instance state. The line /
 * run geometry mirrors the main glyph pipeline exactly — same
 * `logicalToPhysical` line rect, same `forEachRunPlacement` walk — so
 * decorations land precisely under their painted glyphs.
 */
import * as PIXI from 'pixi.js';
import { lineStartX } from '../layout';
import { logicalToPhysical } from '../logicalToPhysical';
import type { LayoutResult, LayoutRun } from '../types';
import { hasMsdfFont } from '../msdf';
import { forEachRunPlacement } from './runPlacement';
import { parseColorToTint } from './textShapeHelpers';

/**
 * Build a container with non-glyph overlays — text decorations (underline,
 * strike, underline-strike) and list-prefix glyphs (bullets, numbers).
 *
 * `fillOverride` (the node-level fill the glyphs paint with, when present)
 * takes precedence over each run's color mark for decoration color, so an
 * underline matches the painted text rather than the run's inherited mark.
 */
export function buildTextOverlay(
  layout: LayoutResult,
  boxWidth: number,
  fillOverride?: { tint: number; alpha: number } | null,
): PIXI.Container {
  const container = new PIXI.Container();

  for (const line of layout.lines) {
    const lineRect = logicalToPhysical({
      inlineStart: lineStartX(line, boxWidth),
      blockStart: line.blockStart,
      inlineSize: line.inlineSize,
      blockSize: line.blockSize,
      writingMode: layout.writingMode,
      containerInlineSize: boxWidth,
    });
    const lineY = lineRect.y;

    // List prefix sits at the listIndent edge (x=0, left of any
    // paragraphIndent / justify offset). It hangs from the left margin
    // regardless of the line's textAlign.
    if (line.listPrefix) {
      const prefixText = new PIXI.Text({
        text: line.listPrefix.glyph,
        style: { fontSize: line.blockSize * 0.7, fill: 0x000000 },
      });
      prefixText.x = 0;
      prefixText.y = lineY;
      container.addChild(prefixText);
    }

    forEachRunPlacement(line, lineRect.x, (run, runX) => {
      const italic = run.fontStyle === 'italic';
      if (!hasMsdfFont(run.fontFamily, run.fontWeight, italic)) {
        // MSDF not registered yet — glyphs are skipped in `buildSprites`.
        // Skip decoration too to avoid floating underlines with no text above
        // them.
        return;
      }
      if (run.textDecoration === 'underline' || run.textDecoration === 'underline-strike') {
        drawDecoration(container, run, runX, lineY, 'underline', fillOverride);
      }
      if (run.textDecoration === 'strike' || run.textDecoration === 'underline-strike') {
        drawDecoration(container, run, runX, lineY, 'strike', fillOverride);
      }
    });
  }

  return container;
}

/**
 * Render a single decoration line (underline or strike-through). Sub-marks
 * (offset/thickness/color/style) fall back to sensible defaults when null —
 * v1 doesn't implement dashed / wavy / dotted patterns, just solid lines.
 *
 * Color precedence matches the painted glyphs: an explicit
 * `textDecorationColor` mark wins; otherwise the node-level fill (when the
 * node carries one) wins over the run's inherited color mark. The chosen
 * color is resolved to a numeric tint via `parseColorToTint` — passing a raw
 * CSS string (e.g. an unresolved `'currentColor'`) straight to PIXI
 * `.stroke()` would throw and abort the whole node's repaint for that frame.
 */
function drawDecoration(
  parent: PIXI.Container,
  run: LayoutRun,
  x: number,
  y: number,
  kind: 'underline' | 'strike',
  fillOverride?: { tint: number; alpha: number } | null,
): void {
  const thickness = run.textDecorationThickness ?? 1;
  const { tint, alpha } = run.textDecorationColor
    ? parseColorToTint(run.textDecorationColor)
    : (fillOverride ?? parseColorToTint(run.color));
  const offset = run.textDecorationOffset ?? run.fontSize * 0.1;
  const lineY = kind === 'underline' ? y + run.blockSize - offset : y + run.blockSize * 0.5;
  const g = new PIXI.Graphics();
  g.moveTo(x, lineY)
    .lineTo(x + run.inlineSize, lineY)
    .stroke({ color: tint, alpha, width: thickness });
  parent.addChild(g);
}
