import {
  isDistributedAlign,
  type PrimaryAxisAlign,
  type CrossAxisAlign,
  type LayoutMode,
} from '@repo/engine/layout';

type Pos = 'min' | 'center' | 'max';
const POSITIONS: Pos[] = ['min', 'center', 'max'];

/**
 * 9-point alignment grid. Each cell maps to a `(primary, cross)`
 * alignment pair; clicking a cell sets both at once.
 *
 * For horizontal layout, columns map to primary, rows to cross.
 * For vertical layout, columns map to cross, rows to primary.
 *
 * When `primary` is a distribution mode (`space-between`/`space-around`/
 * `space-evenly`) the items are distributed along the primary axis — the grid
 * still lets the user adjust the cross alignment without leaving that mode.
 */
export function AlignmentGrid({
  primary,
  cross,
  mode,
  onChange,
}: {
  primary: PrimaryAxisAlign;
  cross: CrossAxisAlign;
  mode: LayoutMode;
  onChange: (primary: PrimaryAxisAlign, cross: CrossAxisAlign) => void;
}) {
  const isHorizontal = mode === 'horizontal';
  const distributing = isDistributedAlign(primary);

  return (
    <div
      className='grid grid-cols-3 grid-rows-3 rounded-md gap-px shrink-0'
      style={{
        background: 'var(--panel-input-bg)',
        width: 96,
        height: 88,
        padding: 3,
      }}
    >
      {POSITIONS.map((rowVal) =>
        POSITIONS.map((colVal) => {
          const cellPrimary: Pos = isHorizontal ? colVal : rowVal;
          const cellCross: Pos = isHorizontal ? rowVal : colVal;

          // While distributing, all cells in the row (horizontal) or column
          // (vertical) matching the current cross alignment are active —
          // the column-cell highlight visualizes "items spread across this row".
          const isActive = distributing
            ? isHorizontal
              ? rowVal === cross
              : colVal === cross
            : primary === cellPrimary && cross === cellCross;

          return (
            <button
              key={`${rowVal}-${colVal}`}
              type='button'
              // Preserve the active distribution mode — clicking only re-targets
              // the cross axis instead of dropping the user back to a single
              // positional alignment.
              onClick={() =>
                distributing
                  ? onChange(primary, cellCross)
                  : onChange(cellPrimary, cellCross)
              }
              className='group flex items-center justify-center rounded-sm transition-colors cursor-pointer hover:bg-foreground/8'
            >
              <span
                className={`block rounded-full transition-all ${
                  isActive
                    ? 'w-[7px] h-[7px] bg-primary'
                    : 'w-[5px] h-[5px] bg-foreground-muted/35 group-hover:bg-foreground-muted'
                }`}
              />
            </button>
          );
        }),
      )}
    </div>
  );
}
