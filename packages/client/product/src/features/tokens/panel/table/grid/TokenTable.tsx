import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { cn } from '@repo/ui-kit/utils/cn';
import { useTokenSets, useTokenVersion } from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  hasRefOrExpression,
  tokenValueToSourceText,
} from '@/features/editor/core/values/resolve/format';
import type { EffectiveTokenEntry } from '../../domain/effectiveTokens';
import { inactiveReasonText } from '../../domain/pillTooltip';
import type { TokenEditorController } from '../../editor/useTokenEditor';
import {
  adjacentCell,
  VALUE_MODE_COLUMNS,
  type CellDirection,
  type CellPosition,
  type ValueModeColumn,
} from '../domain/tableNavigation';
import {
  buildTokenTableSections,
  tokenRowKeys,
} from '../domain/tokenTableRows';
import { useSetTableEntries } from '../hooks/useSetTableEntries';
import {
  BODY_CELL,
  CELL_BUTTON,
  HEADER_CELL,
  PATH_HEADING,
  SECTION_ROW,
  TABLE_CLASS,
} from './cellStyles';
import { NewTokenRow } from './NewTokenRow';
import { ResolvedFaceView, resolvedFace } from './resolvedFace';
import { editsValueInline, TokenCellEditor } from './TokenCellEditor';

export interface NewRowRequest {
  readonly key: number;
  readonly type: TokenType | null;
}

const COLUMN_LABEL: Record<ValueModeColumn, string> = {
  name: 'Name',
  value: 'Value',
  description: 'Description',
};

/** Where editing is: an explicit cell, or "one step from here" (resolved on render). */
type EditState = {
  readonly at: CellPosition<ValueModeColumn>;
  readonly move: CellDirection | null;
} | null;

interface TokenRowViewProps {
  readonly entry: EffectiveTokenEntry;
  readonly editing: ValueModeColumn | null;
  readonly onOpen: (column: ValueModeColumn, anchor: DOMRect) => void;
  readonly onDone: (
    column: ValueModeColumn,
  ) => (move: CellDirection | null) => void;
  /** Whether this cell's button takes focus as it mounts (once, then released). */
  readonly claimFocus: (column: ValueModeColumn) => boolean;
}

function TokenRowView({
  entry,
  editing,
  onOpen,
  onDone,
  claimFocus,
}: TokenRowViewProps) {
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  const face = useMemo(
    () => resolvedFace(entry.token, doc.tokenStore.getFlatResolutionContext()),
    // `version` stands in for the flat context, which is read, not subscribed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entry, doc, version],
  );
  const path = entry.token.path;
  const source = tokenValueToSourceText(entry.token.value);
  const reason = inactiveReasonText(entry.inactiveReason, entry.setName);

  const cell = (
    column: ValueModeColumn,
    display: ReactNode,
    title?: string,
  ) => (
    <td className={BODY_CELL}>
      {editing === column ? (
        <TokenCellEditor
          token={entry.token}
          setId={entry.setId}
          column={column}
          label={`${COLUMN_LABEL[column]} of ${path}`}
          onDone={onDone(column)}
        />
      ) : (
        <button
          type='button'
          aria-label={`${COLUMN_LABEL[column]} of ${path}`}
          title={title}
          className={CELL_BUTTON}
          ref={(button) => {
            if (button !== null && claimFocus(column)) button.focus();
          }}
          onClick={(event) =>
            onOpen(column, event.currentTarget.getBoundingClientRect())
          }
        >
          {display}
        </button>
      )}
    </td>
  );

  return (
    <tr
      className={cn(!entry.applicable && 'opacity-60')}
      title={reason ?? undefined}
    >
      {cell('name', <span className='truncate'>{path}</span>)}
      {cell(
        'value',
        <span
          className={cn(
            'truncate',
            hasRefOrExpression(source) && 'text-[var(--primary)]',
          )}
        >
          {source}
        </span>,
        `Resolved: ${face.text}`,
      )}
      <td className={BODY_CELL}>
        <ResolvedFaceView face={face} />
      </td>
      {cell(
        'description',
        entry.token.description ? (
          <span className='truncate text-app-label-muted'>
            {entry.token.description}
          </span>
        ) : (
          <span className='text-app-label-muted'>—</span>
        ),
      )}
    </tr>
  );
}

interface TokenTableProps {
  readonly setId: string | null;
  readonly query: string;
  readonly editor: TokenEditorController;
  readonly newRow: NewRowRequest | null;
  readonly onAddRow: (type: TokenType | null, anchor: DOMRect | null) => void;
  readonly onRowDone: (createdSetId: string | null) => void;
}

/**
 * The Table for one Set (spec §6, option A): Name · Value · Resolved ·
 * Description, grouped by type then path, edited like a spreadsheet.
 */
export function TokenTable({
  setId,
  query,
  editor,
  newRow,
  onAddRow,
  onRowDone,
}: TokenTableProps) {
  const sets = useTokenSets();
  const set = setId === null ? undefined : sets.get(setId);
  const entries = useSetTableEntries(setId);
  const sections = useMemo(
    () => buildTokenTableSections(entries, query),
    [entries, query],
  );
  const rowKeys = tokenRowKeys(sections);
  const byKey = new Map<string, EffectiveTokenEntry>(
    entries.map((entry) => [entry.token.id, entry]),
  );
  const [edit, setEdit] = useState<EditState>(null);

  const editable = (cell: CellPosition<ValueModeColumn>) => {
    const entry = byKey.get(cell.rowKey);
    return (
      entry !== undefined &&
      (cell.column !== 'value' || editsValueInline(entry.token))
    );
  };
  // Derived on every render from the CURRENT rows: a rename re-sorts them, and
  // "the next cell" must be read after the rename, not before it.
  const current =
    edit === null
      ? null
      : edit.move === null
        ? editable(edit.at)
          ? edit.at
          : null
        : adjacentCell(
            edit.at,
            rowKeys,
            VALUE_MODE_COLUMNS,
            edit.move,
            editable,
          );

  const open =
    (rowKey: string) => (column: ValueModeColumn, anchor: DOMRect) => {
      const entry = byKey.get(rowKey);
      if (!entry) return;
      if (column === 'value' && !editsValueInline(entry.token)) {
        void editor.openEdit({
          setId: entry.setId,
          tokenId: entry.token.id,
          path: entry.token.path,
          anchor,
        });
        return;
      }
      setEdit({ at: { rowKey, column }, move: null });
    };
  // A cell editor that closes by Enter or Escape leaves focus on nothing (Enter
  // blurs its field first); hand it back to the cell it edited so the keyboard
  // stays in the grid. A cell left by moving focus elsewhere keeps it there.
  const keyedClose = useRef(false);
  const refocus = useRef<CellPosition<ValueModeColumn> | null>(null);
  const done =
    (rowKey: string) =>
    (column: ValueModeColumn) =>
    (move: CellDirection | null) => {
      refocus.current =
        move === null && keyedClose.current ? { rowKey, column } : null;
      keyedClose.current = false;
      setEdit(move === null ? null : { at: { rowKey, column }, move });
    };
  const claimFocus = (rowKey: string) => (column: ValueModeColumn) => {
    const target = refocus.current;
    if (target === null || target.rowKey !== rowKey || target.column !== column)
      return false;
    refocus.current = null;
    return true;
  };

  const newRowElement = (key: string) =>
    newRow === null ? null : (
      <NewTokenRow
        key={`${key}:${newRow.key}`}
        setId={setId}
        type={newRow.type}
        editor={editor}
        onDone={onRowDone}
      />
    );
  const newRowInSection =
    newRow?.type != null &&
    sections.some((section) => section.type === newRow.type);

  return (
    <div
      className='min-w-0'
      onKeyDownCapture={(event) => {
        if (event.key === 'Enter' || event.key === 'Escape')
          keyedClose.current = true;
      }}
      onPointerDownCapture={() => {
        keyedClose.current = false;
      }}
      onBlurCapture={(event) => {
        // Focus went somewhere real: whatever closes next was not a key.
        if (event.relatedTarget !== null) keyedClose.current = false;
      }}
    >
      <table
        aria-label={`Tokens in ${set?.name ?? 'Global'}`}
        className={TABLE_CLASS}
      >
        <colgroup>
          <col className='w-[150px]' />
          <col className='w-[150px]' />
          <col className='w-[120px]' />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th scope='col' className={HEADER_CELL}>
              Name
            </th>
            <th scope='col' className={HEADER_CELL}>
              Value
            </th>
            <th scope='col' className={HEADER_CELL}>
              Resolved
            </th>
            <th scope='col' className={HEADER_CELL}>
              Description
            </th>
          </tr>
        </thead>
        {sections.map((section) => (
          <tbody key={section.type}>
            <tr>
              <th scope='rowgroup' colSpan={4} className={SECTION_ROW}>
                <div className='flex items-center justify-between'>
                  <span>
                    {section.label}{' '}
                    <span className='font-normal text-app-label-muted'>
                      {section.count}
                    </span>
                  </span>
                  <SectionAddButton
                    label={`Add ${section.label} token`}
                    onClick={() => onAddRow(section.type, null)}
                  />
                </div>
              </th>
            </tr>
            {section.rows.map((row) =>
              row.kind === 'heading' ? (
                <tr key={row.key}>
                  <th scope='rowgroup' colSpan={4} className={PATH_HEADING}>
                    {row.prefix}
                  </th>
                </tr>
              ) : (
                <TokenRowView
                  key={row.key}
                  entry={row.entry}
                  editing={current?.rowKey === row.key ? current.column : null}
                  onOpen={open(row.key)}
                  onDone={done(row.key)}
                  claimFocus={claimFocus(row.key)}
                />
              ),
            )}
            {newRow?.type === section.type ? newRowElement(section.type) : null}
          </tbody>
        ))}
        {newRow !== null && !newRowInSection ? (
          <tbody>{newRowElement('end')}</tbody>
        ) : null}
      </table>
      {sections.length === 0 && newRow === null ? (
        <p className='px-3 py-4 text-caption text-app-label-muted'>
          {query.trim() !== ''
            ? `No tokens match “${query.trim()}”`
            : set
              ? 'This set is empty'
              : 'No sets yet — add a token to create one'}
        </p>
      ) : null}
    </div>
  );
}
