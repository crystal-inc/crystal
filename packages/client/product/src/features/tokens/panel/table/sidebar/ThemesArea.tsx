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
import {
  FILE_PANEL_ICON_CLASS,
  FILE_PANEL_LIST_CLASS,
  FILE_PANEL_ROW_CLASS,
  FILE_PANEL_TEXT_CLASS,
} from '@/shared/app-shell/filePanelRows';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { SidebarPlusButton } from '@/shared/app-shell/sidebar/SidebarPlusButton';
import { FolderRenameInput } from '../../../shared/components/FolderRenameInput';
import { useTokenThemeManagement } from '../../../themes/hooks/useTokenThemeManagement';
import { AreaHeading } from './AreaHeading';

const ROW = cn(FILE_PANEL_ROW_CLASS, FILE_PANEL_TEXT_CLASS, 'flex-1');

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
 * themes are configured in their own view, and names can be renamed inline; a group's menu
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
    <section aria-label='Token themes'>
      <AreaHeading
        action={
          <SidebarPlusButton
            label='Add theme'
            ref={(node) => {
              if (!node || !themesRequested) return;
              consumeThemesRequest();
              node.focus();
            }}
            onClick={() => createTheme()}
          />
        }
      >
        Themes
      </AreaHeading>
      <div className='flex min-w-0 flex-col gap-2'>
        {manage.groups.map((group) => {
          const ungrouped = group.id === UNGROUPED_TOKEN_THEME_GROUP_ID;
          const isCollapsed = !ungrouped && collapsed.has(group.id);
          const activeThemeId = manage.activeThemes.get(group.id);
          return (
            <div key={group.id} className={FILE_PANEL_LIST_CLASS}>
              {!ungrouped &&
                (naming?.kind === 'rename-group' &&
                naming.groupId === group.id ? (
                  <FolderRenameInput
                    registerFlush={registerFlush}
                    appearance='panel'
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
                  <div className='flex items-center gap-0.5 rounded-[8px] pr-1 transition-colors hover:bg-[var(--editor-list-hover)]'>
                    <ContextMenu>
                      <ContextMenu.Trigger className='flex min-w-0 flex-1'>
                        <button
                          type='button'
                          aria-expanded={!isCollapsed}
                          onClick={async () => {
                            if (beforeEdit && !(await beforeEdit())) return;
                            setOpen(group.id, isCollapsed);
                          }}
                          className={ROW}
                        >
                          <span className={FILE_PANEL_ICON_CLASS}>
                            {isCollapsed ? (
                              <ChevronRight
                                aria-hidden='true'
                                size={14}
                                strokeWidth={1.5}
                              />
                            ) : (
                              <ChevronDown
                                aria-hidden='true'
                                size={14}
                                strokeWidth={1.5}
                              />
                            )}
                          </span>
                          <span className='truncate'>{group.name}</span>
                        </button>
                      </ContextMenu.Trigger>
                      <SidebarPlusButton
                        label={`Add theme to ${group.name}`}
                        onClick={() => {
                          setOpen(group.id, true);
                          createTheme(group.id);
                        }}
                      />
                      <ContextMenu.ButtonTrigger
                        label={`More actions for ${group.name}`}
                        className={HEADER_ICON_BUTTON_CLASS_NAME}
                      >
                        <MoreHorizontal
                          aria-hidden='true'
                          size={16}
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
                          className={ungrouped ? undefined : 'pl-6'}
                        >
                          <FolderRenameInput
                            registerFlush={registerFlush}
                            appearance='panel'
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
                              const ok = await manage.renameTheme(
                                themeId,
                                name,
                              );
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
                              ROW,
                              !ungrouped && 'pl-8',
                              shown &&
                                'bg-[var(--editor-list-control)] text-[var(--editor-list-emphasis)]',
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
            appearance='panel'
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
          className={cn(ROW, 'text-app-label-muted')}
          onClick={() => void beginEdit({ kind: 'new-group' })}
        >
          <span className={FILE_PANEL_ICON_CLASS}>
            <Plus aria-hidden='true' size={14} strokeWidth={1.5} />
          </span>
          Add group
        </button>
      </div>
      {manage.confirmDialog}
    </section>
  );
}
