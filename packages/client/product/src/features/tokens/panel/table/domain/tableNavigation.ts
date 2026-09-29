/**
 * Where Tab and Shift+Tab take an editing cell: along the row, wrapping to the
 * next / previous row, skipping what cannot be edited, ending at the edges.
 * Generic over the columns so the Theme-columns table uses the same rule.
 */
export const VALUE_MODE_COLUMNS = ['name', 'value', 'description'] as const;
export type ValueModeColumn = (typeof VALUE_MODE_COLUMNS)[number];

export type CellDirection = 'forward' | 'backward';

export interface CellPosition<Column extends string> {
  readonly rowKey: string;
  readonly column: Column;
}

export function adjacentCell<Column extends string>(
  position: CellPosition<Column>,
  rowKeys: readonly string[],
  columns: readonly Column[],
  direction: CellDirection,
  isEditable: (cell: CellPosition<Column>) => boolean = () => true,
): CellPosition<Column> | null {
  const row = rowKeys.indexOf(position.rowKey);
  const column = columns.indexOf(position.column);
  if (row === -1 || column === -1 || columns.length === 0) return null;
  const step = direction === 'forward' ? 1 : -1;
  const total = rowKeys.length * columns.length;
  for (
    let flat = row * columns.length + column + step;
    flat >= 0 && flat < total;
    flat += step
  ) {
    const cell = {
      rowKey: rowKeys[Math.floor(flat / columns.length)]!,
      column: columns[flat % columns.length]!,
    };
    if (isEditable(cell)) return cell;
  }
  return null;
}
