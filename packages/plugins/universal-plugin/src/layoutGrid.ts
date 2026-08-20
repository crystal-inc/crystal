import type { Hex } from './paint';

/**
 * The neutral layout-grid model — the SUPERSET both Figma
 * (`RowsColsLayoutGrid`/`GridLayoutGrid`) and Penpot
 * (`GuideColumn`/`GuideRow`/`GuideSquare`) map to losslessly. A layout grid is a
 * frame-level design overlay: repeating columns / rows / uniform cells.
 *
 * - `columns` → vertical bands; `rows` → horizontal bands; `grid` → a repeating
 *   square cell grid (uses only `size`; ignores count/gutter/margin/alignment).
 * - `alignment` places fixed-size bands (`stretch` distributes `count` bands).
 * - `color` is the shared neutral {@link Hex} (converted per host: figma RGBA,
 *   penpot `{ color, opacity }`, crystal `RGBA`).
 */
export type LayoutGridPattern = 'columns' | 'rows' | 'grid';
export type LayoutGridAlignment = 'min' | 'max' | 'center' | 'stretch';

export interface LayoutGrid {
  pattern: LayoutGridPattern;
  visible: boolean;
  color: Hex;
  /** Number of columns/rows; ignored for `grid`. */
  count: number;
  /** Band width (columns) / height (rows) / cell edge (grid); ignored when `alignment === 'stretch'`. */
  size: number;
  /** Gap between bands; ignored for `grid`. */
  gutter: number;
  /** Outer margin from the frame edges; ignored for `grid`. */
  margin: number;
  /** Placement of fixed-size bands; ignored for `grid`. */
  alignment: LayoutGridAlignment;
}
