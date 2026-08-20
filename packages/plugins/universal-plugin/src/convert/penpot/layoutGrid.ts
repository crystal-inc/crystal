import type { Guide, GuideColumnParams } from '@penpot/plugin-types';
import type { LayoutGrid as NeutralLayoutGrid, LayoutGridAlignment } from '../../layoutGrid';
import { Unavailable } from '../../errors';
import { neutralHexToPenpot, penpotColorToNeutralHex } from './color';

/**
 * Penpot ⇄ neutral layout-grid maps. Penpot's board "guides" are
 * `GuideColumn | GuideRow | GuideSquare` (its layout-grid overlay). The neutral
 * `columns`/`rows`/`grid` patterns map 1:1 to `column`/`row`/`square`.
 *
 * Field map (per Penpot's data model): the neutral `count` (number of
 * columns/rows) ↔ penpot `params.size`; the neutral `size` (band width) ↔ penpot
 * `params.itemLength`; `gutter`/`margin` straight; `alignment` case-map
 * (`min↔left`, `max↔right`, `center↔center`, `stretch↔stretch`); `color` neutral
 * hex ↔ penpot `{ color, opacity }`. The `square` (grid) guide carries only
 * `color` + `size` (the cell edge).
 */

const NEUTRAL_TO_PENPOT_ALIGN: Record<LayoutGridAlignment, NonNullable<GuideColumnParams['type']>> = {
  min: 'left',
  max: 'right',
  center: 'center',
  stretch: 'stretch',
};

// A `Map`, because the `?? 'stretch'` fallback at the read site NEVER FIRES on
// a function: a guide `type` of `constructor` would be returned as the
// alignment. Nothing but the shape of a real Penpot guide stops it.
const PENPOT_TO_NEUTRAL_ALIGN: ReadonlyMap<string, LayoutGridAlignment> = new Map(Object.entries({
  left: 'min',
  right: 'max',
  center: 'center',
  stretch: 'stretch',
}));

/** neutral hex → the penpot guide color `{ color, opacity }`. */
function hexToPenpotGuideColor(hex: string): { color: string; opacity: number } {
  const { fillColor, fillOpacity } = neutralHexToPenpot(hex);
  return { color: fillColor, opacity: fillOpacity };
}

function neutralLayoutGridToPenpot(g: NeutralLayoutGrid): Guide {
  const color = hexToPenpotGuideColor(g.color);
  if (g.pattern === 'grid') {
    return { type: 'square', display: g.visible, params: { color, size: g.size } };
  }
  const params: GuideColumnParams = {
    color,
    type: NEUTRAL_TO_PENPOT_ALIGN[g.alignment],
    size: g.count,
    itemLength: g.size,
    gutter: g.gutter,
    margin: g.margin,
  };
  return g.pattern === 'columns'
    ? { type: 'column', display: g.visible, params }
    : { type: 'row', display: g.visible, params };
}

function penpotGuideToNeutral(guide: Guide): NeutralLayoutGrid {
  if (guide.type === 'square') {
    const c = guide.params.color;
    return {
      pattern: 'grid',
      visible: guide.display,
      color: penpotColorToNeutralHex(c.color, c.opacity),
      count: 0,
      size: guide.params.size ?? 0,
      gutter: 0,
      margin: 0,
      alignment: 'stretch',
    };
  }
  if (guide.type !== 'column' && guide.type !== 'row') {
    throw new Unavailable('node.autoLayoutGrid', 'penpot', `unknown penpot guide type: ${JSON.stringify((guide as { type: string }).type)}`);
  }
  const p = guide.params;
  const c = p.color;
  return {
    pattern: guide.type === 'column' ? 'columns' : 'rows',
    visible: guide.display,
    color: penpotColorToNeutralHex(c.color, c.opacity),
    count: p.size ?? 0,
    size: p.itemLength ?? 0,
    gutter: p.gutter ?? 0,
    margin: p.margin ?? 0,
    // Penpot's alignment is optional (undefined ⇒ its default, `stretch`); an
    // unrecognised enum also falls back to the neutral default rather than `undefined`.
    alignment: p.type ? (PENPOT_TO_NEUTRAL_ALIGN.get(p.type) ?? 'stretch') : 'stretch',
  };
}

export function neutralLayoutGridsToPenpotGuides(grids: readonly NeutralLayoutGrid[]): Guide[] {
  return grids.map(neutralLayoutGridToPenpot);
}

export function penpotGuidesToNeutralLayoutGrids(guides: readonly Guide[]): NeutralLayoutGrid[] {
  return guides.map(penpotGuideToNeutral);
}
