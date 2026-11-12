import { useRef, useState } from 'react';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import type { TokenType } from '@repo/engine/tokens';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { ChevronLeft } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import {
  useActiveTokenSet,
  useTokenSets,
  useTokenThemes,
  useTokenThemeGroups,
  useTokensPanelView,
} from '@/features/editor/core/tokens';
import { AddTokenButton } from '../header/AddTokenButton';
import { TokenSearchRow } from '../header/TokenSearchRow';
import type { TokenEditorController } from '../editor/useTokenEditor';
import { TokenTable, type NewRowRequest } from '../table/grid/TokenTable';
import { editsValueInline } from '../table/grid/TokenCellEditor';
import { TableSidebar } from '../table/sidebar/TableSidebar';
import { ThemeMembershipPane } from '../table/themes/ThemeMembershipPane';
import { membershipOf } from '../../shared/domain/themeMembership';
import { ThemeCreationPane } from './ThemeCreationPane';

type Selection =
  | { readonly kind: 'set'; readonly id: string }
  | { readonly kind: 'theme'; readonly id: string }
  | { readonly kind: 'create-theme'; readonly id: string }
  | null;

/** Inspecting storage and theme membership is separate from using tokens. */
export function TokensManagementView({
  editor,
  initialThemeId,
  initialCreateGroupId,
  onClose,
}: {
  readonly editor: TokenEditorController;
  readonly initialThemeId: string | null;
  readonly initialCreateGroupId: string | null;
  readonly onClose: () => void;
}) {
  const sets = useTokenSets();
  const themes = useTokenThemes();
  const groups = useTokenThemeGroups();
  const { selectSet } = useActiveTokenSet();
  const { consumeThemesRequest } = useTokensPanelView();
  const [selection, setSelection] = useState<Selection>(() =>
    initialThemeId
      ? { kind: 'theme', id: initialThemeId }
      : initialCreateGroupId
        ? { kind: 'create-theme', id: initialCreateGroupId }
        : null,
  );
  const [query, setQuery] = useState('');
  const [newRow, setNewRow] = useState<NewRowRequest | null>(null);
  const rowKey = useRef(0);
  // Remote deletion returns to the overview without rewriting a user choice.
  const selected =
    selection?.kind === 'set'
      ? sets.has(selection.id)
        ? selection
        : null
      : selection?.kind === 'theme'
        ? themes.has(selection.id)
          ? selection
          : null
        : selection?.kind === 'create-theme' &&
            (selection.id === UNGROUPED_TOKEN_THEME_GROUP_ID ||
              groups.has(selection.id))
          ? selection
          : null;
  const set = selected?.kind === 'set' ? sets.get(selected.id) : undefined;
  const theme =
    selected?.kind === 'theme' ? themes.get(selected.id) : undefined;
  const title =
    set?.name ??
    theme?.name ??
    (selected?.kind === 'create-theme' ? 'Add theme' : 'Manage');
  const setUsers = set
    ? [...themes.values()].filter(
        (candidate) => membershipOf(candidate, set.id) !== 'disabled',
      )
    : [];

  const back = async () => {
    if (!(await editor.close())) return;
    if (selected) {
      setSelection(null);
      setNewRow(null);
      setQuery('');
    } else onClose();
  };
  const show = async (next: Selection) => {
    if (!(await editor.close())) return;
    consumeThemesRequest();
    setSelection(next);
    setNewRow(null);
    setQuery('');
  };
  const addRow = async (
    type: TokenType | null,
    anchor: DOMRect | null,
    trigger: HTMLElement,
  ) => {
    if (!set) return;
    if (type !== null && !editsValueInline({ type })) {
      void editor.openCreate({
        type,
        prefix: null,
        anchor,
        trigger,
        setId: set.id,
      });
    } else {
      if (!(await editor.close())) return;
      rowKey.current += 1;
      setNewRow({ key: rowKey.current, type });
    }
  };

  return (
    <section
      aria-label='Manage'
      className='flex min-h-0 flex-1 flex-col overflow-y-auto pb-3'
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          void back();
        }
      }}
    >
      <div className='flex shrink-0 items-center gap-1 px-[18px] pt-1 pb-4'>
        {/* Pulled left by its own padding so the chevron's ink, not its
            hit area, sits on the panel's 18px column. */}
        <Tooltip label={selected ? 'Back to Manage' : 'Back to tokens'}>
          <ToolIconButton
            icon={
              <ChevronLeft aria-hidden='true' size={16} strokeWidth={1.75} />
            }
            showIndicator={false}
            className='-ml-1.5 h-6 w-6 shrink-0 rounded-[7px]'
            aria-label={selected ? 'Back to Manage' : 'Back to tokens'}
            onClick={() => void back()}
          />
        </Tooltip>
        <h2 className='min-w-0 truncate text-title font-medium text-foreground'>
          {title}
        </h2>
      </div>
      {selected?.kind === 'create-theme' ? (
        <ThemeCreationPane
          key={selected.id}
          groupId={selected.id}
          onCreated={(id) => void show({ kind: 'theme', id })}
          onCancel={() => void back()}
        />
      ) : theme ? (
        <ThemeMembershipPane
          key={theme.id}
          themeId={theme.id}
          registerFlush={editor.registerFlush}
        />
      ) : set ? (
        <>
          <p className='px-[18px] pb-2 text-caption text-app-label-muted'>
            Used by:{' '}
            {setUsers.length > 0
              ? setUsers.map((candidate) => candidate.name).join(', ')
              : 'No themes'}
          </p>
          <div className='px-[18px] pb-2'>
            <TokenSearchRow
              query={query}
              onQueryChange={setQuery}
              action={
                <AddTokenButton
                  onCreate={(anchor, trigger) => addRow(null, anchor, trigger)}
                />
              }
            />
          </div>
          <div className='min-h-0 overflow-auto px-[18px]'>
            <TokenTable
              key={set.id}
              setId={set.id}
              query={query}
              editor={editor}
              newRow={newRow}
              onAddRow={addRow}
              onRowDone={(createdSetId) => {
                setNewRow(null);
                if (createdSetId !== null) selectSet(createdSetId);
              }}
            />
          </div>
        </>
      ) : (
        <TableSidebar
          registerFlush={editor.registerFlush}
          beforeEdit={editor.close}
          onCreateTheme={(groupId) =>
            void show({
              kind: 'create-theme',
              id: groupId ?? UNGROUPED_TOKEN_THEME_GROUP_ID,
            })
          }
          shownThemeId={null}
          onShowTheme={(id) => void show({ kind: 'theme', id })}
          onShowSet={(id) => void show({ kind: 'set', id })}
        />
      )}
    </section>
  );
}
