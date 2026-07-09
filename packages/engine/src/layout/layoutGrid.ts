import type { BaseNode, LayoutGrid } from '../nodes/types';

/** One band (a column, a row, or a grid cell) along an axis, in frame-local coordinates. */
export interface GridBand {
  /** Offset from the frame's origin on the band's axis. */
  start: number;
  /** Band extent along the axis. */
  length: number;
}

/**
 * The pure geometry of ONE {@link LayoutGrid} projected onto a frame of the given
 * size — the single source of truth shared by the overlay renderer (L2b) and any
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
  /** Only for the `grid` pattern — the y-axis cells (the x-axis cells are in `bands`). */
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
  const bands: GridBand[] = [];
  for (let i = 0; i < count; i++) {
    bands.push({ start: blockStart + i * (size + gutter), length: size });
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
function stretchBands(count: number, gutter: number, margin: number, extent: number): GridBand[] {
  const available = extent - 2 * margin;
  const totalGutter = gutter * (count - 1);
  const bandLength = Math.max(0, (available - totalGutter) / count);
  const bands: GridBand[] = [];
  for (let i = 0; i < count; i++) {
    bands.push({ start: margin + i * (bandLength + gutter), length: bandLength });
  }
  return bands;
}

/** Repeating square cells of `size` tiling `extent` from 0; the last cell is clipped to the frame. */
function gridCells(size: number, extent: number): GridBand[] {
  if (size <= 0) return [];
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
  if (grid.alignment === 'stretch') return stretchBands(grid.count, grid.gutter, grid.margin, extent);
  // Fixed-size alignments need a positive size.
  if (grid.size <= 0) return [];
  return fixedBands(grid.count, grid.size, grid.gutter, grid.margin, extent, grid.alignment);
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
  switch (grid.pattern) {
    case 'columns':
      return { axis: 'x', bands: axisBands(grid, frameSize.width) };
    case 'rows':
      return { axis: 'y', bands: axisBands(grid, frameSize.height) };
    case 'grid':
      return {
        axis: 'both',
        bands: gridCells(grid.size, frameSize.width),
        crossBands: gridCells(grid.size, frameSize.height),
      };
  }
}

/**
 * The layout grids on a node, or `[]` when the component is absent. Returns an
 * INDEPENDENT copy each call (fresh array + per-grid clone, incl. the nested
 * `color`) so a caller mutating a returned grid can't leak into the stored
 * reference — matching `getNodeConstraints`' fresh-object precedent.
 */
export function getNodeLayoutGrids(node: BaseNode): LayoutGrid[] {
  const c = node.components.layoutGrids;
  return c ? c.grids.map((g) => ({ ...g, color: { ...g.color } })) : [];
}
