/// <reference types="@figma/plugin-typings" />
import type {
  LayoutGrid as NeutralLayoutGrid,
  LayoutGridAlignment,
} from '../../layoutGrid';
import { Unavailable } from '../../errors';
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
 */

const NEUTRAL_TO_FIGMA_ALIGN: Record<
  LayoutGridAlignment,
  'MIN' | 'MAX' | 'STRETCH' | 'CENTER'
> = {
  min: 'MIN',
  max: 'MAX',
  center: 'CENTER',
  stretch: 'STRETCH',
};

const FIGMA_TO_NEUTRAL_ALIGN: Record<string, LayoutGridAlignment> = {
  MIN: 'min',
  MAX: 'max',
  CENTER: 'center',
  STRETCH: 'stretch',
};

/** neutral hex → the figma `RGBA` a layout grid's `color` carries (alpha folded onto `a`). */
function hexToFigmaRGBA(hex: string): RGBA {
  const { color, opacity } = hexToFigmaRGB(hex);
  return { r: color.r, g: color.g, b: color.b, a: opacity };
}

function neutralLayoutGridToFigma(g: NeutralLayoutGrid): LayoutGrid {
  const color = hexToFigmaRGBA(g.color);
  if (g.pattern === 'grid') {
    return { pattern: 'GRID', sectionSize: g.size, visible: g.visible, color };
  }
  return {
    pattern: g.pattern === 'columns' ? 'COLUMNS' : 'ROWS',
    alignment: NEUTRAL_TO_FIGMA_ALIGN[g.alignment],
    gutterSize: g.gutter,
    count: g.count,
    sectionSize: g.size,
    offset: g.margin,
    visible: g.visible,
    color,
  };
}

function figmaLayoutGridToNeutral(g: LayoutGrid): NeutralLayoutGrid {
  const color = g.color
    ? figmaRGBToHex({ r: g.color.r, g: g.color.g, b: g.color.b }, g.color.a)
    : '#ff0000';
  const visible = g.visible ?? true;
  if (g.pattern === 'GRID') {
    return {
      pattern: 'grid',
      visible,
      color,
      count: 0,
      size: g.sectionSize,
      gutter: 0,
      margin: 0,
      alignment: 'stretch',
    };
  }
  const alignment = FIGMA_TO_NEUTRAL_ALIGN[g.alignment];
  if (alignment === undefined) {
    throw new Unavailable(
      'node.layoutGrids',
      'figma',
      `unknown figma grid alignment: ${JSON.stringify(g.alignment)}`,
    );
  }
  return {
    pattern: g.pattern === 'COLUMNS' ? 'columns' : 'rows',
    visible,
    color,
    count: g.count,
    size: g.sectionSize ?? 0,
    gutter: g.gutterSize,
    margin: g.offset ?? 0,
    alignment,
  };
}

export function neutralLayoutGridsToFigma(
  grids: readonly NeutralLayoutGrid[],
): LayoutGrid[] {
  return grids.map(neutralLayoutGridToFigma);
}

export function figmaLayoutGridsToNeutral(
  grids: readonly LayoutGrid[],
): NeutralLayoutGrid[] {
  return grids.map(figmaLayoutGridToNeutral);
}
