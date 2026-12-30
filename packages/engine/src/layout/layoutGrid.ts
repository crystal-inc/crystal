import type { RGBA } from '@repo/paint';
import type { BaseNode, LayoutGrid } from '../nodes/types';

/** The tint of a grid that names no colour: red at 10%, the design-tool convention. */
export const DEFAULT_LAYOUT_GRID_COLOR: Readonly<RGBA> = {
  r: 1,
  g: 0,
  b: 0,
  a: 0.1,
};

/**
 * The most bands one axis is split into, more than any page can show. The
 * numbers of a grid come from files, agents and plugins and can be anything: an
 * imported column grid that takes "as many as fit" carries a count in the billions.
 */
const MAX_AXIS_BANDS = 0xffff;

/** One band (a column, a row, or a grid cell) along an axis, in frame-local coordinates. */
export interface GridBand {
  /** Offset from the frame's origin on the band's axis. */
  start: number;
  /** Band extent along the axis. */
  length: number;
}

/**
 * The pure geometry of ONE {@link LayoutGrid} projected onto a frame of the given
 * size: the single source of truth shared by the overlay renderer (L2b) and any
 * future snap-target integration.
 *
 * - `columns` → vertical bands on the **x** axis (`axis: 'x'`).
 * - `rows`    → horizontal bands on the **y** axis (`axis: 'y'`).
 * - `grid`    → a repeating square cell grid on **both** axes (`axis: 'both'`):
 *   `bands` holds the x-axis cells, `crossBands` the y-axis cells.
 */
export interface GridLines {
  axis: 'x' | 'y' | 'both';
  /** Bands on the primary axis (x for columns/grid, y for rows). */
  bands: GridBand[];
  /** Only for the `grid` pattern: the y-axis cells (the x-axis cells are in `bands`). */
  crossBands?: GridBand[];
}

/**
 * Fixed-size (`min`/`max`/`center`) band placement along one axis. `count` bands
 * of `size`, separated by `gutter`, as one block placed against the start / end /
 * middle of the frame's `extent`. `min`/`max` respect `margin`; `center` ignores
 * it (matching the mainstream tool, whose `offset` is ignored when `alignment === CENTER`).
 */
function fixedBands(
  count: number,
  size: number,
  gutter: number,
  margin: number,
  extent: number,
  alignment: 'min' | 'max' | 'center',
): GridBand[] {
  const blockLength = count * size + (count - 1) * gutter;
  let blockStart: number;
  switch (alignment) {
    case 'min':
      blockStart = margin;
      break;
    case 'max':
      blockStart = extent - margin - blockLength;
      break;
    case 'center':
      blockStart = (extent - blockLength) / 2;
      break;
  }
  const pitch = size + gutter;
  let first = 0;
  let end = count;
  if (count > MAX_AXIS_BANDS) {
    // Of an endless count only the bands that reach into the frame.
    first = Math.max(0, Math.ceil((-blockStart - size) / pitch));
    end = Math.min(
      count,
      first + MAX_AXIS_BANDS,
      Math.floor((extent - blockStart) / pitch) + 1,
    );
  }
  const bands: GridBand[] = [];
  for (let i = first; i < end; i++) {
    bands.push({ start: blockStart + i * pitch, length: size });
  }
  return bands;
}

/**
 * `stretch` band placement: distribute `count` equal bands across the available
 * extent (`extent - 2*margin`), separated by `gutter`. The band size is COMPUTED
 * (the grid's `size` is ignored, per the mainstream tool's STRETCH). The last band ends exactly
 * at `extent - margin`. A degenerate case (gutters/margins exceed the extent)
 * clamps each band length to `>= 0`.
 */
function stretchBands(
  count: number,
  gutter: number,
  margin: number,
  extent: number,
): GridBand[] {
  const available = extent - 2 * margin;
  if (count > MAX_AXIS_BANDS) {
    // Gutters leave an endless count no room; without them it fills the area.
    return gutter > 0 || available <= 0
      ? []
      : [{ start: margin, length: available }];
  }
  const totalGutter = gutter * (count - 1);
  const bandLength = Math.max(0, (available - totalGutter) / count);
  const bands: GridBand[] = [];
  for (let i = 0; i < count; i++) {
    bands.push({
      start: margin + i * (bandLength + gutter),
      length: bandLength,
    });
  }
  return bands;
}

/** Repeating square cells of `size` tiling `extent` from 0; the last cell is clipped to the frame. */
function gridCells(size: number, extent: number): GridBand[] {
  if (size <= 0) return [];
  // Cells lie edge to edge, so too many of them come as the area they fill.
  if (extent / size > MAX_AXIS_BANDS) return [{ start: 0, length: extent }];
  const cells: GridBand[] = [];
  for (let start = 0; start < extent; start += size) {
    cells.push({ start, length: Math.min(size, extent - start) });
  }
  return cells;
}

/** Column/row band placement dispatched on `alignment`. */
function axisBands(grid: LayoutGrid, extent: number): GridBand[] {
  // count guard is shared; a non-positive count yields no bands on any alignment.
  if (grid.count <= 0) return [];
  if (grid.alignment === 'stretch')
    return stretchBands(grid.count, grid.gutter, grid.margin, extent);
  // Fixed-size alignments need a positive size.
  if (grid.size <= 0) return [];
  return fixedBands(
    grid.count,
    grid.size,
    grid.gutter,
    grid.margin,
    extent,
    grid.alignment,
  );
}

/**
 * Compute a grid's band geometry for a frame of `frameSize`. Pure. Guards:
 * `count === 0` (columns/rows) and `size === 0` (fixed-size columns/rows and the
 * grid pattern) both yield empty bands.
 */
export function computeGridLines(
  grid: LayoutGrid,
  frameSize: { width: number; height: number },
): GridLines {
  return computeGridLinesImpl(grid, frameSize);
}

/** Call-local accumulator: a definition can emit bands after geometry changes. */
export interface GridGeometrySourceSummary {
  hasGeometrySensitiveSources: boolean;
}

/**
 * Collect the same geometry while accumulating its source capability. Captures
 * the existing metadata reads; it does not re-read grid fields or change the
 * public computeGridLines return shape. The caller owns and resets the summary.
 */
export function computeGridLinesWithSourceSummary(
  grid: LayoutGrid,
  frameSize: { width: number; height: number },
  summary: GridGeometrySourceSummary,
): GridLines {
  return computeGridLinesImpl(grid, frameSize, summary);
}

function computeGridLinesImpl(
  grid: LayoutGrid,
  frameSize: { width: number; height: number },
  summary?: GridGeometrySourceSummary,
): GridLines {
  switch (grid.pattern) {
    case 'columns': {
      const bands = axisBands(grid, frameSize.width);
      // Whether there are bands depends only on metadata, never on the frame's
      // extent, except for an endless count: that one can always gain some.
      if (summary && (bands.length > 0 || grid.count > MAX_AXIS_BANDS))
        summary.hasGeometrySensitiveSources = true;
      return { axis: 'x', bands };
    }
    case 'rows': {
      const bands = axisBands(grid, frameSize.height);
      if (summary && (bands.length > 0 || grid.count > MAX_AXIS_BANDS))
        summary.hasGeometrySensitiveSources = true;
      return { axis: 'y', bands };
    }
    case 'grid': {
      // Preserve both existing size reads and their order, including custom
      // getter/error behavior. Positive sizes can emit cells at a later extent.
      const xSize = grid.size;
      const bands = gridCells(xSize, frameSize.width);
      const ySize = grid.size;
      const crossBands = gridCells(ySize, frameSize.height);
      // Match the existing <= 0 guard; unexpected NaN stays conservative.
      if (summary && !(xSize <= 0) && !(ySize <= 0)) {
        summary.hasGeometrySensitiveSources = true;
      }
      return { axis: 'both', bands, crossBands };
    }
  }
}

/**
 * The layout grids on a node, or `[]` when the component is absent. Returns an
 * INDEPENDENT copy each call (fresh array + per-grid clone, incl. the nested
 * `color`) so a caller mutating a returned grid can't leak into the stored
 * reference, matching `getNodeConstraints`' fresh-object precedent.
 */
export function getNodeLayoutGrids(node: BaseNode): LayoutGrid[] {
  const c = node.components.layoutGrids;
  return c ? c.grids.map((g) => ({ ...g, color: { ...g.color } })) : [];
}
