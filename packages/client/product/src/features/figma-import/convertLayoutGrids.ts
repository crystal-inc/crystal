import type { RGBA } from '@repo/paint';
import type { LayoutGrid, LayoutGridAlignment, LayoutGridComponent } from '@repo/engine/nodes';
import {
  readFigmaLayoutGridAlignment,
  readFigmaLayoutGridPattern,
} from '@crystal/universal-plugin/vocabulary/figma';
import type { FigmaColor, FigmaLayoutGrid, FigmaNodeChange } from './parseFigFile';
import type { PushWarning } from './importWarnings';

/*
 * The grid pattern and alignment enums come from
 * `@crystal/universal-plugin/vocabulary/figma`, shared with the sync SDK's figma
 * converter, which carried a byte-identical copy of both until CRY-168. Their
 * words collide with the CONSTRAINT table's on purpose — figma reuses
 * `MIN`/`MAX`/`CENTER`/`STRETCH` for a different question — so they are their own
 * rows there rather than a shared one.
 */

/** Figma's default layout-grid color: red at 10% (used when a grid omits its color). */
const DEFAULT_GRID_COLOR: RGBA = { r: 1, g: 0, b: 0, a: 0.1 };

/** Both Figma's `FigmaColor` and the engine `RGBA` are `{r,g,b,a}` normalized 0–1 — a straight passthrough. */
function convertColor(c: FigmaColor): RGBA {
  return { r: c.r, g: c.g, b: c.b, a: c.a };
}

/**
 * Map ONE `.fig` layout grid to the neutral {@link LayoutGrid}, or `null` when
 * its pattern is unrecognised (reported as a loss, never silent). An unknown
 * `alignment` falls back to `stretch` (Figma's columns/rows default) and reports.
 */
function convertGrid(g: FigmaLayoutGrid, push?: PushWarning): LayoutGrid | null {
  const pattern = g.pattern === undefined ? undefined : readFigmaLayoutGridPattern(g.pattern);
  if (pattern === undefined) {
    push?.('Layout grid', `unsupported grid pattern "${g.pattern ?? 'unknown'}" — the grid was dropped`);
    return null;
  }

  let alignment: LayoutGridAlignment = 'stretch';
  if (g.alignment !== undefined) {
    const mapped = readFigmaLayoutGridAlignment(g.alignment);
    if (mapped === undefined) {
      push?.('Layout grid', `unsupported grid alignment "${g.alignment}" — fell back to stretch`);
    } else {
      alignment = mapped;
    }
  }

  return {
    pattern,
    // Figma defaults a grid to visible; only an explicit `false` hides it.
    visible: g.visible !== false,
    color: g.color ? convertColor(g.color) : DEFAULT_GRID_COLOR,
    count: g.count ?? 0,
    // Figma's `sectionSize` (band width / cell edge) → our `size`; `offset` → `margin`.
    size: g.sectionSize ?? 0,
    gutter: g.gutterSize ?? 0,
    margin: g.offset ?? 0,
    alignment,
  };
}

/**
 * Map a `.fig` frame's `layoutGrids` to the neutral {@link LayoutGridComponent},
 * or `null` when the frame carries no (mappable) grids — keeping the imported doc
 * lean. Grids whose pattern we can't model are dropped with a lossy-report entry;
 * never a silent loss.
 */
export function convertLayoutGrids(nc: FigmaNodeChange, push?: PushWarning): LayoutGridComponent | null {
  const raw = nc.layoutGrids;
  if (!raw || raw.length === 0) return null;

  const grids: LayoutGrid[] = [];
  for (const g of raw) {
    const converted = convertGrid(g, push);
    if (converted) grids.push(converted);
  }

  return grids.length > 0 ? { grids } : null;
}
