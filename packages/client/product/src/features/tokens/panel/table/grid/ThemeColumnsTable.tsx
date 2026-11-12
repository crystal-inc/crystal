import { useTokenSets } from '@/features/editor/core/tokens';
import { Tooltip } from '@repo/ui-kit/overlays';
import { groupTokensByRegistryType } from '../../../shared/domain/tokenTypeGroups';
import type { TokenEditorController } from '../../editor/useTokenEditor';
import type { CellPosition } from '../domain/tableNavigation';
import { useCellEditing } from '../hooks/useCellEditing';
import { useThemeColumns } from '../hooks/useThemeColumns';
import {
  BODY_CELL,
  CELL_BUTTON,
  HEADER_CELL,
  SECTION_ROW,
  TABLE_CLASS,
} from './cellStyles';
import { ResolvedFaceView } from './resolvedFace';
import { editsValueInline, TokenCellEditor } from './TokenCellEditor';

const NAME_WIDTH = 150;
const THEME_WIDTH = 130;
const SETS_WIDTH = 120;

interface ThemeColumnsTableProps {
  readonly groupId: string | null;
  readonly query: string;
  readonly editor: TokenEditorController;
}

/**
 * The comparison Table shows the resolved value in each Theme column. An
 * edit writes to the Set that supplies that path under that Theme; a cell no
 * Set supplies is read-only.
 */
export function ThemeColumnsTable({
  groupId,
  query,
  editor,
}: ThemeColumnsTableProps) {
  const model = useThemeColumns(groupId);
  const sets = useTokenSets();

  // The Value mode's search (`matchesTokenQuery`): a literal, case-insensitive
  // substring of the path or the value. A row here has one value per Theme, so
  // it matches when ANY column's resolved text does — what the user reads.
  const needle = query.trim().toLowerCase();
  const allRows = model?.rows ?? [];
  const rows =
    needle === ''
      ? allRows
      : allRows.filter(
          (row) =>
            row.path.toLowerCase().includes(needle) ||
            row.cells.some(
              (cell) => cell.face?.text.toLowerCase().includes(needle) ?? false,
            ),
        );
  const columns = model?.columns ?? [];
  const columnIds = columns.map((column) => column.themeId);

  const tokenAt = (cell: CellPosition<string>) => {
    const supplier = rows.find((row) => row.path === cell.rowKey)?.cells[
      columnIds.indexOf(cell.column)
    ]?.supplier;
    const token = supplier
      ? sets.get(supplier.setId)?.tokens.get(supplier.tokenId)
      : undefined;
    return supplier && token ? { supplier, token } : null;
  };
  const { current, open, done, claimFocus, containerProps } = useCellEditing({
    rowKeys: rows.map((row) => row.path),
    columns: columnIds,
    editable: (cell) => {
      const found = tokenAt(cell);
      return found !== null && editsValueInline(found.token);
    },
  });

  if (model === null) return null;
  const sections = groupTokensByRegistryType(rows).filter(
    (section) => section.tokens.length > 0,
  );
  const columnCount = columns.length + 2;

  return (
    <div className='min-w-0' {...containerProps}>
      <table
        aria-label={`Tokens by ${model.groupName}`}
        className={TABLE_CLASS}
        style={{
          minWidth: NAME_WIDTH + THEME_WIDTH * columns.length + SETS_WIDTH,
        }}
      >
        <colgroup>
          <col style={{ width: NAME_WIDTH }} />
          {columns.map((column) => (
            <col key={column.themeId} />
          ))}
          <col style={{ width: SETS_WIDTH }} />
        </colgroup>
        <thead>
          <tr>
            <th scope='col' className={HEADER_CELL}>
              Name
            </th>
            {columns.map((column) => (
              <th key={column.themeId} scope='col' className={HEADER_CELL}>
                {column.name}
              </th>
            ))}
            <th scope='col' className={HEADER_CELL}>
              Source sets
            </th>
          </tr>
        </thead>
        {sections.map((section) => (
          <tbody key={section.type}>
            <tr>
              <th
                scope='rowgroup'
                colSpan={columnCount}
                className={SECTION_ROW}
              >
                {section.label}{' '}
                <span className='font-normal text-app-label-muted'>
                  {section.tokens.length}
                </span>
              </th>
            </tr>
            {section.tokens.map((row) => (
              <tr key={row.path}>
                <td className={BODY_CELL}>
                  <span className='block truncate px-1'>{row.path}</span>
                </td>
                {row.cells.map((cell, index) => {
                  const column = columns[index]!;
                  const position = { rowKey: row.path, column: column.themeId };
                  const label = `${column.name} value of ${row.path}`;
                  const editing =
                    current?.rowKey === row.path &&
                    current.column === column.themeId
                      ? tokenAt(position)
                      : null;
                  if (editing) {
                    return (
                      <td key={column.themeId} className={BODY_CELL}>
                        <TokenCellEditor
                          token={editing.token}
                          setId={editing.supplier.setId}
                          column='value'
                          label={label}
                          onDone={done(position)}
                          registerFlush={editor.registerFlush}
                        />
                      </td>
                    );
                  }
                  if (!cell.supplier || !cell.face) {
                    return (
                      <td key={column.themeId} className={BODY_CELL}>
                        <Tooltip
                          description={`Not defined under ${column.name}`}
                        >
                          <span className='px-1 text-app-label-muted'>—</span>
                        </Tooltip>
                      </td>
                    );
                  }
                  const face = cell.face;
                  return (
                    <td key={column.themeId} className={BODY_CELL}>
                      <Tooltip
                        description={`${face.text}\nSet: ${cell.supplier.setName}`}
                      >
                        <button
                          type='button'
                          aria-label={label}
                          className={CELL_BUTTON}
                          ref={(button) => {
                            if (button !== null && claimFocus(position))
                              button.focus();
                          }}
                          onClick={async (event) => {
                            const anchor =
                              event.currentTarget.getBoundingClientRect();
                            const found = tokenAt(position);
                            if (!found) return;
                            if (!editsValueInline(found.token)) {
                              void editor.openEdit({
                                setId: found.supplier.setId,
                                tokenId: found.token.id,
                                path: found.token.path,
                                anchor,
                                trigger: event.currentTarget,
                              });
                              return;
                            }
                            if (!(await editor.close())) return;
                            open(position);
                          }}
                        >
                          <ResolvedFaceView face={face} />
                        </button>
                      </Tooltip>
                    </td>
                  );
                })}
                <td className={BODY_CELL}>
                  <span className='block truncate px-1 text-caption text-app-label-muted'>
                    {row.supplierNames}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      {sections.length === 0 ? (
        <p className='px-3 py-4 text-caption text-app-label-muted'>
          {needle !== ''
            ? `No tokens match “${query.trim()}”`
            : `No tokens under ${model.groupName}`}
        </p>
      ) : null}
    </div>
  );
}
