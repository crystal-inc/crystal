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
  const isBaseline = cross === 'baseline';

  return (
    <div className='flex flex-col gap-0.5 shrink-0'>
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
              className='group flex items-center justify-center rounded-sm transition-colors cursor-pointer hover:bg-foreground/10'
            >
              <span
                className={`block rounded-full transition-all ${
                  isActive
                    ? 'w-[7px] h-[7px] bg-primary'
                    : 'w-[5px] h-[5px] bg-foreground-muted/25 group-hover:bg-foreground-muted'
                }`}
              />
            </button>
          );
        }),
      )}
    </div>
      {/* Baseline cross-align — HORIZONTAL rows only (the host baseline gating).
          Baseline doesn't fit the positional 3×3, so it's a separate toggle;
          clicking any grid cell above switches the cross axis back to min/center/max. */}
      {isHorizontal && (
        <button
          type='button'
          aria-label='Baseline'
          aria-pressed={isBaseline}
          title='Align on text baseline'
          onClick={() => onChange(primary, 'baseline')}
          className={`flex items-center justify-center rounded-md text-caption leading-none transition-colors cursor-pointer ${
            isBaseline
              ? 'bg-primary text-primary-foreground'
              : 'text-foreground-muted hover:text-foreground hover:bg-foreground/10'
          }`}
          style={{ width: 96, height: 18, background: isBaseline ? undefined : 'var(--panel-input-bg)' }}
        >
          Baseline
        </button>
      )}
    </div>
  );
}
