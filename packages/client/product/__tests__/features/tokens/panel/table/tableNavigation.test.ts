import { describe, expect, it } from 'vitest';
import {
  VALUE_MODE_COLUMNS,
  adjacentCell,
} from '@/features/tokens/panel/table/domain/tableNavigation';

const rows = ['a', 'b'];

describe('adjacentCell', () => {
  it('moves right along a row and wraps to the next row', () => {
    expect(
      adjacentCell(
        { rowKey: 'a', column: 'name' },
        rows,
        VALUE_MODE_COLUMNS,
        'forward',
      ),
    ).toEqual({ rowKey: 'a', column: 'value' });
    expect(
      adjacentCell(
        { rowKey: 'a', column: 'description' },
        rows,
        VALUE_MODE_COLUMNS,
        'forward',
      ),
    ).toEqual({ rowKey: 'b', column: 'name' });
  });

  it('moves left and wraps to the previous row', () => {
    expect(
      adjacentCell(
        { rowKey: 'b', column: 'name' },
        rows,
        VALUE_MODE_COLUMNS,
        'backward',
      ),
    ).toEqual({ rowKey: 'a', column: 'description' });
  });

  it('ends at the edges of the table', () => {
    expect(
      adjacentCell(
        { rowKey: 'b', column: 'description' },
        rows,
        VALUE_MODE_COLUMNS,
        'forward',
      ),
    ).toBeNull();
    expect(
      adjacentCell(
        { rowKey: 'a', column: 'name' },
        rows,
        VALUE_MODE_COLUMNS,
        'backward',
      ),
    ).toBeNull();
  });

  it('ends when the row is gone', () => {
    expect(
      adjacentCell(
        { rowKey: 'deleted', column: 'name' },
        rows,
        VALUE_MODE_COLUMNS,
        'forward',
      ),
    ).toBeNull();
  });

  it('skips cells that cannot be edited', () => {
    const columns = ['light', 'dark'] as const;
    const editable = (cell: { rowKey: string; column: string }) =>
      !(cell.rowKey === 'a' && cell.column === 'dark');
    expect(
      adjacentCell(
        { rowKey: 'a', column: 'light' },
        rows,
        columns,
        'forward',
        editable,
      ),
    ).toEqual({ rowKey: 'b', column: 'light' });
  });
});
