import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  Plus,
} from '@repo/ui-kit/icons';
import { ContextMenu, Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { useTokensPanelView } from '@/features/editor/core/tokens';
import { FolderRenameInput } from '../../../shared/components/FolderRenameInput';
import { useTokenThemeManagement } from '../../../themes/hooks/useTokenThemeManagement';
import {
  SIDEBAR_HEADING,
  SIDEBAR_ICON_BUTTON,
  SIDEBAR_QUIET_ROW,
  SIDEBAR_ROW,
} from './sidebarStyles';

type NameEdit =
  | { readonly kind: 'new-group' }
  | { readonly kind: 'rename-group'; readonly groupId: string }
  | { readonly kind: 'rename-theme'; readonly themeId: string };

interface ThemesAreaProps {
  readonly registerFlush?: (flush: () => Promise<boolean>) => () => void;
  readonly beforeEdit?: () => Promise<boolean>;
  readonly onCreateTheme?: (groupId?: string) => void;
  readonly shownThemeId: string | null;
  readonly onShowTheme: (themeId: string) => void;
}

function parsed(error: string | null, value: string) {
  return error === null
    ? { ok: true as const, value: value.trim() }
    : { ok: false as const, error };
}

/**
 * Theme groups and their themes in management: groups are created inline,
 * themes are configured in their own view, and names can be renamed inline — a group's menu
 * opens from its `⋯` button as well as a right click, and a Theme's Rename /
 * Delete are also in the membership pane's header. Clicking a Theme shows its
 * Set membership in the right pane; which Theme is ACTIVE is chosen in the
 * header rows.
 *
 * A theme-management request focuses Add theme. Creating a group remains a
 * separate optional action, and ungrouped themes appear as ordinary rows.
 */
export function ThemesArea({
  shownThemeId,
  onShowTheme,
  registerFlush,
  beforeEdit,
  onCreateTheme,
}: ThemesAreaProps) {
  const manage = useTokenThemeManagement();
  const { themesRequested, consumeThemesRequest, openThemeCreation } =
    useTokensPanelView();
  const [edit, setEdit] = useState<NameEdit | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const createTheme = onCreateTheme ?? openThemeCreation;
  const beginEdit = async (next: NameEdit) => {
    if (beforeEdit && !(await beforeEdit())) return;
    setEdit(next);
  };
  const naming = edit;
  const endEdit = () => setEdit(null);
  const setOpen = (groupId: string, open: boolean) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (open) next.delete(groupId);
      else next.add(groupId);
      return next;
    });

  return (
    <section aria-label='Token themes' className='flex flex-col gap-3'>
      <div className='flex h-[30px] items-center justify-between gap-3'>
        <h3 className={SIDEBAR_HEADING}>Themes</h3>
        <button
          type='button'
          aria-label='Add theme'
          className={SIDEBAR_QUIET_ROW}
          ref={(node) => {
            if (!node || !themesRequested) return;
            consumeThemesRequest();
            node.focus();
          }}
          onClick={() => createTheme()}
        >
          <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
          Add theme
        </button>
      </div>
      {manage.groups.map((group) => {
        const ungrouped = group.id === UNGROUPED_TOKEN_THEME_GROUP_ID;
        const isCollapsed = !ungrouped && collapsed.has(group.id);
        const activeThemeId = manage.activeThemes.get(group.id);
        return (
          <div key={group.id} className='flex flex-col gap-3'>
            {!ungrouped &&
              (naming?.kind === 'rename-group' &&
              naming.groupId === group.id ? (
                <FolderRenameInput
                  registerFlush={registerFlush}
                  appearance='tile'
                  label='Theme group name'
                  currentPath={group.name}
                  failureMessage='Could not rename the theme group'
                  parse={(value) =>
                    parsed(manage.groupNameError(value, group.id), value)
                  }
                  onCommit={async (name) => {
                    const ok = await manage.renameGroup(group.id, name);
                    if (ok) endEdit();
                    return ok;
                  }}
                  onCancel={endEdit}
                />
              ) : (
                <div className='flex items-center gap-3'>
                  <ContextMenu>
                    <ContextMenu.Trigger className='flex min-w-0 flex-1'>
                      <button
                        type='button'
                        aria-expanded={!isCollapsed}
                        onClick={async () => {
                          if (beforeEdit && !(await beforeEdit())) return;
                          setOpen(group.id, isCollapsed);
                        }}
                        className={cn(
                          SIDEBAR_ROW,
                          'font-medium text-foreground hover:bg-app-control-hover',
                        )}
                      >
                        {isCollapsed ? (
                          <ChevronRight
                            aria-hidden='true'
                            size={12}
                            strokeWidth={1.5}
                          />
                        ) : (
                          <ChevronDown
                            aria-hidden='true'
                            size={12}
                            strokeWidth={1.5}
                          />
                        )}
                        <span className='truncate'>{group.name}</span>
                      </button>
                    </ContextMenu.Trigger>
                    <Tooltip label={`Add theme to ${group.name}`}>
                      <button
                        type='button'
                        aria-label={`Add theme to ${group.name}`}
                        className={SIDEBAR_ICON_BUTTON}
                        onClick={() => {
                          setOpen(group.id, true);
                          createTheme(group.id);
                        }}
                      >
                        <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
                      </button>
                    </Tooltip>
                    <ContextMenu.ButtonTrigger
                      label={`More actions for ${group.name}`}
                      className={SIDEBAR_ICON_BUTTON}
                    >
                      <MoreHorizontal
                        aria-hidden='true'
                        size={12}
                        strokeWidth={1.5}
                      />
                    </ContextMenu.ButtonTrigger>
                    <ContextMenu.Content>
                      <ContextMenu.Item
                        onSelect={() =>
                          void beginEdit({
                            kind: 'rename-group',
                            groupId: group.id,
                          })
                        }
                      >
                        Rename
                      </ContextMenu.Item>
                      <ContextMenu.Separator />
                      <ContextMenu.Item
                        destructive
                        onSelect={() => void manage.deleteGroup(group.id)}
                      >
                        Delete
                      </ContextMenu.Item>
                    </ContextMenu.Content>
                  </ContextMenu>
                </div>
              ))}
            {isCollapsed
              ? null
              : group.themeIds.map((themeId) => {
                  const theme = manage.themes.get(themeId);
                  if (!theme) return null;
                  if (
                    naming?.kind === 'rename-theme' &&
                    naming.themeId === themeId
                  ) {
                    return (
                      <div
                        key={themeId}
                        className={ungrouped ? undefined : 'pl-4'}
                      >
                        <FolderRenameInput
                          registerFlush={registerFlush}
                          appearance='tile'
                          label='Theme name'
                          currentPath={theme.name}
                          failureMessage='Could not rename the theme'
                          parse={(value) =>
                            parsed(
                              manage.themeNameError(group.id, value, themeId),
                              value,
                            )
                          }
                          onCommit={async (name) => {
                            const ok = await manage.renameTheme(themeId, name);
                            if (ok) endEdit();
                            return ok;
                          }}
                          onCancel={endEdit}
                        />
                      </div>
                    );
                  }
                  const shown = shownThemeId === themeId;
                  return (
                    <ContextMenu key={themeId}>
                      <ContextMenu.Trigger className='flex min-w-0'>
                        <button
                          type='button'
                          aria-pressed={shown}
                          onClick={() => onShowTheme(themeId)}
                          className={cn(
                            SIDEBAR_ROW,
                            !ungrouped && 'pl-6',
                            'bg-app-tile',
                            shown
                              ? 'text-foreground'
                              : 'text-foreground-secondary hover:bg-app-control-hover hover:text-foreground',
                          )}
                        >
                          <span className='truncate'>{theme.name}</span>
                          {activeThemeId === themeId ? (
                            <>
                              {' '}
                              <span className='sr-only'>(active)</span>
                              <Tooltip text='Active'>
                                <span
                                  aria-hidden='true'
                                  className='ml-auto size-1.5 shrink-0 rounded-full bg-foreground'
                                />
                              </Tooltip>
                            </>
                          ) : null}
                        </button>
                      </ContextMenu.Trigger>
                      <ContextMenu.Content>
                        <ContextMenu.Item
                          onSelect={() =>
                            void beginEdit({ kind: 'rename-theme', themeId })
                          }
                        >
                          Rename
                        </ContextMenu.Item>
                        <ContextMenu.Separator />
                        <ContextMenu.Item
                          destructive
                          onSelect={() => void manage.deleteTheme(themeId)}
                        >
                          Delete
                        </ContextMenu.Item>
                      </ContextMenu.Content>
                    </ContextMenu>
                  );
                })}
          </div>
        );
      })}
      {naming?.kind === 'new-group' ? (
        <FolderRenameInput
          registerFlush={registerFlush}
          appearance='tile'
          label='New theme group name'
          currentPath=''
          failureMessage='Could not create the theme group'
          cancelWhenBlurredEmpty
          parse={(value) => parsed(manage.groupNameError(value), value)}
          onCommit={async (name) => {
            const id = await manage.createGroup(name);
            if (id !== null) endEdit();
            return id !== null;
          }}
          onCancel={endEdit}
        />
      ) : null}
      <button
        type='button'
        aria-label='Add theme group'
        className={SIDEBAR_QUIET_ROW}
        onClick={() => void beginEdit({ kind: 'new-group' })}
      >
        <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
        Add group
      </button>
      {manage.confirmDialog}
    </section>
  );
}
