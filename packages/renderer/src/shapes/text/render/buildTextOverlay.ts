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
import type { LayoutResult, LayoutRun } from '../types';
import { hasMsdfFont } from '../msdf';
import { forEachRunPlacement, lineToPhysicalRect } from './runPlacement';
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
    const lineRect = lineToPhysicalRect(line, layout, boxWidth);
    const lineY = lineRect.y;

    // List prefix sits at the listIndent edge (x=0, left of any
    // paragraphIndent / justify offset). It hangs from the left margin
    // regardless of the line's textAlign.
    if (line.listPrefix) {
      const firstRun = line.runs[0];
      const italic = firstRun ? firstRun.fontStyle === 'italic' : false;
      // Gate on the line's font being baked (same rule as decorations below) so
      // a bullet/number never paints before its line's text does. Color follows
      // the painted glyphs — node fill wins, else the run's color mark — instead
      // of a hardcoded black. Family best-efforts to the run's (PIXI.Text falls
      // back to the browser default when that family isn't a system font).
      if (!firstRun || hasMsdfFont(firstRun.fontFamily, firstRun.fontWeight, italic)) {
        const { tint, alpha } = fillOverride
          ?? (firstRun ? parseColorToTint(firstRun.color) : { tint: 0x000000, alpha: 1 });
        const prefixText = new PIXI.Text({
          text: line.listPrefix.glyph,
          style: {
            fontFamily: firstRun?.fontFamily ?? 'sans-serif',
            fontSize: line.blockSize * 0.7,
            fill: tint,
          },
        });
        prefixText.alpha = alpha;
        prefixText.x = 0;
        prefixText.y = lineY;
        container.addChild(prefixText);
      }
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
  // Only a CSS string is parseable; a stray non-string (the textDecorationColor
  // mark has been an RGBA object via .fig import) would make parseColorToTint
  // fall through to black, so guard the type and fall back to the fill/color.
  const { tint, alpha } = typeof run.textDecorationColor === 'string'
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
