import { useRef, useState, type FocusEvent } from 'react';
import {
  adjacentCell,
  type CellDirection,
  type CellPosition,
} from '../domain/tableNavigation';

/** Where editing is: an explicit cell, or "one step from here" (resolved on render). */
type EditState<Column extends string> = {
  readonly at: CellPosition<Column>;
  readonly move: CellDirection | null;
} | null;

export interface CellEditingInput<Column extends string> {
  readonly rowKeys: readonly string[];
  readonly columns: readonly Column[];
  readonly editable: (cell: CellPosition<Column>) => boolean;
}

export interface CellEditing<Column extends string> {
  /** The cell being edited now, or `null`. */
  readonly current: CellPosition<Column> | null;
  /** Start editing a cell. */
  readonly open: (cell: CellPosition<Column>) => void;
  /** The `onDone` for a cell's `TokenCellEditor`. */
  readonly done: (
    cell: CellPosition<Column>,
  ) => (move: CellDirection | null) => void;
  /** Whether this cell's button takes focus as it mounts (once, then released). */
  readonly claimFocus: (cell: CellPosition<Column>) => boolean;
  /** Spread on the element wrapping the table: tracks how an edit closed. */
  readonly containerProps: {
    readonly onKeyDownCapture: (event: { readonly key: string }) => void;
    readonly onPointerDownCapture: () => void;
    readonly onBlurCapture: (event: FocusEvent) => void;
  };
}

/**
 * The spreadsheet editing state every Table grid shares: which cell is being
 * edited, where Tab / Shift+Tab take it next, and handing focus back to the
 * cell an edit closed on by key.
 */
export function useCellEditing<Column extends string>({
  rowKeys,
  columns,
  editable,
}: CellEditingInput<Column>): CellEditing<Column> {
  const [edit, setEdit] = useState<EditState<Column>>(null);
  // Derived on every render from the CURRENT rows: a rename re-sorts them, and
  // "the next cell" must be read after the rename, not before it.
  const current =
    edit === null
      ? null
      : edit.move === null
        ? editable(edit.at)
          ? edit.at
          : null
        : adjacentCell(edit.at, rowKeys, columns, edit.move, editable);

  // A cell editor that closes by Enter or Escape leaves focus on nothing (Enter
  // blurs its field first); hand it back to the cell it edited so the keyboard
  // stays in the grid. A cell left by moving focus elsewhere keeps it there.
  const keyedClose = useRef(false);
  const refocus = useRef<CellPosition<Column> | null>(null);

  return {
    current,
    open: (cell) => setEdit({ at: cell, move: null }),
    done: (cell) => (move) => {
      refocus.current = move === null && keyedClose.current ? cell : null;
      keyedClose.current = false;
      setEdit(move === null ? null : { at: cell, move });
    },
    claimFocus: (cell) => {
      const target = refocus.current;
      if (
        target === null ||
        target.rowKey !== cell.rowKey ||
        target.column !== cell.column
      )
        return false;
      refocus.current = null;
      return true;
    },
    containerProps: {
      onKeyDownCapture: (event) => {
        if (event.key === 'Enter' || event.key === 'Escape')
          keyedClose.current = true;
      },
      onPointerDownCapture: () => {
        keyedClose.current = false;
      },
      onBlurCapture: (event) => {
        // Focus went somewhere real: whatever closes next was not a key.
        if (event.relatedTarget !== null) keyedClose.current = false;
      },
    },
  };
}
