/// <reference types="@figma/plugin-typings" />
import type { LayoutGrid as NeutralLayoutGrid } from '../../layoutGrid';
import { Unavailable } from '../../errors';
import {
  FIGMA_LAYOUT_GRID_ALIGNMENTS,
  FIGMA_LAYOUT_GRID_PATTERNS,
  readFigmaLayoutGridAlignment,
  readFigmaLayoutGridPattern,
} from '../../vocabulary/figma';
import { figmaRGBToHex, hexToFigmaRGB } from './color';

/**
 * Figma ⇄ neutral layout-grid maps. Figma's `LayoutGrid` is
 * `RowsColsLayoutGrid | GridLayoutGrid`: columns/rows carry
 * alignment/count/sectionSize/gutterSize/offset; the `GRID` pattern carries only
 * `sectionSize`. The neutral superset is a total 1:1 rename (no degrade). An
 * unrecognised enum throws {@link Unavailable}, never silent.
 *
 * Field map: `sectionSize ↔ size`, `gutterSize ↔ gutter`, `offset ↔ margin`,
 * `alignment` case-map, `color` hex ↔ RGBA (alpha carried on `a`).
 *
 * The pattern and alignment enums come from `vocabulary/figma`, shared with
 * Crystal's `.fig` importer, which carried a byte-identical copy of both until
 * CRY-168. Their words collide with the CONSTRAINT table's on purpose — figma
 * reuses `MIN`/`MAX`/`CENTER`/`STRETCH` for a different question — so they are
 * their own rows rather than a shared one.
 */

/** neutral hex → the figma `RGBA` a layout grid's `color` carries (alpha folded onto `a`). */
function hexToFigmaRGBA(hex: string): RGBA {
  const { color, opacity } = hexToFigmaRGB(hex);
  return { r: color.r, g: color.g, b: color.b, a: opacity };
}

function neutralLayoutGridToFigma(g: NeutralLayoutGrid): LayoutGrid {
  const color = hexToFigmaRGBA(g.color);
  if (g.pattern === 'grid') {
    return { pattern: FIGMA_LAYOUT_GRID_PATTERNS.grid.figma, sectionSize: g.size, visible: g.visible, color };
  }
  return {
    pattern: FIGMA_LAYOUT_GRID_PATTERNS[g.pattern].figma,
    alignment: FIGMA_LAYOUT_GRID_ALIGNMENTS[g.alignment].figma,
    gutterSize: g.gutter,
    count: g.count,
    sectionSize: g.size,
    offset: g.margin,
    visible: g.visible,
    color,
  };
}

function figmaLayoutGridToNeutral(g: LayoutGrid): NeutralLayoutGrid {
  const color = g.color ? figmaRGBToHex({ r: g.color.r, g: g.color.g, b: g.color.b }, g.color.a) : '#ff0000';
  const visible = g.visible ?? true;
  // Narrowed on figma's OWN spelling, taken from the table: figma's `LayoutGrid`
  // is a discriminated union and only the literal discriminates it, so reading the
  // neutral word first would lose the narrowing and the fields with it.
  if (g.pattern === FIGMA_LAYOUT_GRID_PATTERNS.grid.figma) {
    return { pattern: 'grid', visible, color, count: 0, size: g.sectionSize, gutter: 0, margin: 0, alignment: 'stretch' };
  }
  const pattern = readFigmaLayoutGridPattern(g.pattern);
  if (pattern === undefined) {
    throw new Unavailable('node.autoLayoutGrid', 'figma', `unknown figma grid pattern: ${JSON.stringify(g.pattern)}`);
  }
  const alignment = readFigmaLayoutGridAlignment(g.alignment);
  if (alignment === undefined) {
    throw new Unavailable('node.autoLayoutGrid', 'figma', `unknown figma grid alignment: ${JSON.stringify(g.alignment)}`);
  }
  return {
    pattern,
    visible,
    color,
    count: g.count,
    size: g.sectionSize ?? 0,
    gutter: g.gutterSize,
    margin: g.offset ?? 0,
    alignment,
  };
}

export function neutralLayoutGridsToFigma(grids: readonly NeutralLayoutGrid[]): LayoutGrid[] {
  return grids.map(neutralLayoutGridToFigma);
}

export function figmaLayoutGridsToNeutral(grids: readonly LayoutGrid[]): NeutralLayoutGrid[] {
  return grids.map(figmaLayoutGridToNeutral);
}
