import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  Plus,
} from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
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
  | { readonly kind: 'new-theme'; readonly groupId: string }
  | { readonly kind: 'rename-group'; readonly groupId: string }
  | { readonly kind: 'rename-theme'; readonly themeId: string };

interface ThemesAreaProps {
  readonly shownThemeId: string | null;
  readonly onShowTheme: (themeId: string) => void;
}

function parsed(error: string | null, value: string) {
  return error === null
    ? { ok: true as const, value: value.trim() }
    : { ok: false as const, error };
}

/**
 * The Table's Themes (spec §6): Theme groups, each holding its Themes, named
 * and renamed inline, deleted from their menus (confirmed) — a group's menu
 * opens from its `⋯` button as well as a right click, and a Theme's Rename /
 * Delete are also in the membership pane's header. Clicking a Theme shows its
 * Set membership in the right pane; which Theme is ACTIVE is chosen in the
 * header rows.
 *
 * "Set up themes" / "Edit themes" arrive as a one-shot request, consumed the
 * moment this area mounts or sees it: in a file with no groups it opens the
 * first group's name field; otherwise it brings "Add theme group" into view
 * with focus.
 */
export function ThemesArea({ shownThemeId, onShowTheme }: ThemesAreaProps) {
  const manage = useTokenThemeManagement();
  const { themesRequested, consumeThemesRequest } = useTokensPanelView();
  const [edit, setEdit] = useState<NameEdit | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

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
    <section aria-label='Token themes' className='flex flex-col gap-0.5'>
      <h3 className={SIDEBAR_HEADING}>Themes</h3>
      {manage.groups.map((group) => {
        const isCollapsed = collapsed.has(group.id);
        const activeThemeId = manage.activeThemes.get(group.id);
        return (
          <div key={group.id} className='flex flex-col gap-0.5'>
            {naming?.kind === 'rename-group' && naming.groupId === group.id ? (
              <FolderRenameInput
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
              <div className='flex items-center'>
                <ContextMenu>
                  <ContextMenu.Trigger className='flex min-w-0 flex-1'>
                    <button
                      type='button'
                      aria-expanded={!isCollapsed}
                      onClick={() => setOpen(group.id, isCollapsed)}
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
                  <button
                    type='button'
                    aria-label={`Add theme to ${group.name}`}
                    title={`Add theme to ${group.name}`}
                    className={SIDEBAR_ICON_BUTTON}
                    onClick={() => {
                      setOpen(group.id, true);
                      setEdit({ kind: 'new-theme', groupId: group.id });
                    }}
                  >
                    <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
                  </button>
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
                        setEdit({ kind: 'rename-group', groupId: group.id })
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
            )}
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
                      <div key={themeId} className='pl-4'>
                        <FolderRenameInput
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
                            'pl-6',
                            // Viewing a Theme is a selection, like the Set
                            // row above it — not "applied", which the dot says.
                            shown
                              ? 'bg-app-menu-selected text-foreground'
                              : 'text-app-menu hover:bg-app-control-hover hover:text-foreground',
                          )}
                        >
                          <span className='truncate'>{theme.name}</span>
                          {activeThemeId === themeId ? (
                            <>
                              {' '}
                              <span className='sr-only'>(active)</span>
                              <span
                                aria-hidden='true'
                                title='Active'
                                className='ml-auto size-1.5 shrink-0 rounded-full bg-foreground'
                              />
                            </>
                          ) : null}
                        </button>
                      </ContextMenu.Trigger>
                      <ContextMenu.Content>
                        <ContextMenu.Item
                          onSelect={() =>
                            setEdit({ kind: 'rename-theme', themeId })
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
            {naming?.kind === 'new-theme' && naming.groupId === group.id ? (
              <div className='pl-4'>
                <FolderRenameInput
                  label='New theme name'
                  currentPath=''
                  failureMessage='Could not create the theme'
                  cancelWhenBlurredEmpty
                  parse={(value) =>
                    parsed(manage.themeNameError(group.id, value), value)
                  }
                  onCommit={async (name) => {
                    const id = await manage.createTheme(group.id, name);
                    if (id !== null) endEdit();
                    return id !== null;
                  }}
                  onCancel={endEdit}
                />
              </div>
            ) : null}
          </div>
        );
      })}
      {naming?.kind === 'new-group' ? (
        <FolderRenameInput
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
        ref={(node) => {
          if (!node || !themesRequested) return;
          consumeThemesRequest();
          if (manage.groups.length === 0) {
            setEdit({ kind: 'new-group' });
            return;
          }
          node.scrollIntoView?.({ block: 'nearest' });
          node.focus();
        }}
        onClick={() => setEdit({ kind: 'new-group' })}
      >
        <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
        Group
      </button>
      {manage.confirmDialog}
    </section>
  );
}
