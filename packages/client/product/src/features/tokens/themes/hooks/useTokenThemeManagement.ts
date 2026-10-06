import { useMemo, type ReactNode } from 'react';
import { generateId } from '@repo/shared';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import type {
  TokenSetStatus,
  TokenTheme,
  TokenThemeGroup,
  TokenThemeSetConfig,
} from '@repo/engine/tokens';
import {
  useActiveTokenThemes,
  useSetOrder,
  useTokenActions,
  useTokenThemeGroups,
  useTokenThemes,
} from '@/features/editor/core/tokens';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { countNoun } from '@/shared/utils/countNoun';
import {
  themeEntityNameError,
  withMembership,
} from '../../shared/domain/themeMembership';

export interface TokenThemeManagement {
  readonly groups: readonly TokenThemeGroup[];
  readonly themes: ReadonlyMap<string, TokenTheme>;
  readonly activeThemes: ReadonlyMap<string, string>;
  readonly groupNameError: (
    name: string,
    exceptGroupId?: string,
  ) => string | null;
  readonly themeNameError: (
    groupId: string,
    name: string,
    exceptThemeId?: string,
  ) => string | null;
  readonly createGroup: (name: string) => Promise<string | null>;
  readonly renameGroup: (groupId: string, name: string) => Promise<boolean>;
  readonly deleteGroup: (groupId: string) => Promise<boolean>;
  readonly createTheme: (
    groupId: string,
    name: string,
    sets?: readonly TokenThemeSetConfig[],
  ) => Promise<string | null>;
  readonly renameTheme: (themeId: string, name: string) => Promise<boolean>;
  readonly deleteTheme: (themeId: string) => Promise<boolean>;
  readonly setMembership: (
    themeId: string,
    setId: string,
    status: TokenSetStatus,
  ) => Promise<boolean>;
  readonly confirmDialog: ReactNode;
}

/**
 * Every Theme and Theme group command the Tokens Table offers (spec §6), each
 * one labelled undo step reported through one failure path. Names are checked
 * BEFORE anything is written so a field can say why it refuses a name; deleting
 * asks first and says what goes.
 */
export function useTokenThemeManagement(): TokenThemeManagement {
  const groupsById = useTokenThemeGroups();
  const themes = useTokenThemes();
  const activeThemes = useActiveTokenThemes();
  const setOrder = useSetOrder();
  const actions = useTokenActions();
  const { confirm, element } = useConfirmDialog();
  const groups = useMemo(() => [...groupsById.values()], [groupsById]);

  const groupNameError = (name: string, exceptGroupId?: string) =>
    themeEntityNameError(
      name,
      groups
        .filter(
          (group) =>
            group.id !== UNGROUPED_TOKEN_THEME_GROUP_ID &&
            group.id !== exceptGroupId,
        )
        .map((group) => group.name),
    );

  const themeNameError = (
    groupId: string,
    name: string,
    exceptThemeId?: string,
  ) =>
    themeEntityNameError(
      name,
      (groupsById.get(groupId)?.themeIds ?? [])
        .filter((id) => id !== exceptThemeId)
        .flatMap((id) => {
          const theme = themes.get(id);
          return theme ? [theme.name] : [];
        }),
    );

  const createGroup = async (name: string) => {
    if (groupNameError(name) !== null) return null;
    const id = generateId();
    const created = await runNotifiedAction('create the Theme group', () =>
      actions.createTokenThemeGroup({ id, name: name.trim() }),
    );
    return created ? id : null;
  };

  const renameGroup = (groupId: string, name: string) => {
    if (groupNameError(name, groupId) !== null) return Promise.resolve(false);
    // Keeping the name is a finished rename, not an (empty) undo step.
    if (groupsById.get(groupId)?.name === name.trim())
      return Promise.resolve(true);
    return runNotifiedAction('rename the Theme group', () =>
      actions.renameTokenThemeGroup(groupId, name.trim()),
    );
  };

  const deleteGroup = async (groupId: string) => {
    const group = groupsById.get(groupId);
    if (!group) return false;
    const ok = await confirm({
      title: 'Delete theme group',
      message: `Delete theme group “${group.name}” and its ${countNoun(group.themeIds.length, 'theme')}?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true,
    });
    if (!ok) return false;
    return runNotifiedAction('delete the Theme group', () =>
      actions.deleteTokenThemeGroup(groupId),
    );
  };

  const createTheme = async (
    groupId: string,
    name: string,
    sets?: readonly TokenThemeSetConfig[],
  ) => {
    if (themeNameError(groupId, name) !== null) return null;
    const id = generateId();
    let newGroup: Omit<TokenThemeGroup, 'themeIds'> | undefined;
    if (
      groupId === UNGROUPED_TOKEN_THEME_GROUP_ID &&
      !groupsById.has(groupId)
    ) {
      newGroup = { id: groupId, name: 'Themes' };
    }
    const created = await runNotifiedAction('create the Theme', () =>
      actions.createTokenTheme(
        {
          id,
          name: name.trim(),
          groupId,
          // Creation preserves the active selection; membership is saved with the name.
          sets: sets
            ? [...sets]
            : setOrder.map((setId) => ({ setId, status: 'disabled' as const })),
        },
        newGroup,
      ),
    );
    return created ? id : null;
  };

  const renameTheme = (themeId: string, name: string) => {
    const theme = themes.get(themeId);
    if (!theme || themeNameError(theme.groupId, name, themeId) !== null) {
      return Promise.resolve(false);
    }
    if (theme.name === name.trim()) return Promise.resolve(true);
    return runNotifiedAction('rename the Theme', () =>
      actions.editTokenTheme(themeId, { name: name.trim() }),
    );
  };

  const deleteTheme = async (themeId: string) => {
    const theme = themes.get(themeId);
    if (!theme) return false;
    const ok = await confirm({
      title: 'Delete theme',
      message: `Delete theme “${theme.name}”?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true,
    });
    if (!ok) return false;
    return runNotifiedAction('delete the Theme', () =>
      actions.deleteTokenTheme(themeId),
    );
  };

  const setMembership = (
    themeId: string,
    setId: string,
    status: TokenSetStatus,
  ) => {
    const theme = themes.get(themeId);
    if (!theme) return Promise.resolve(false);
    return runNotifiedAction('change the Theme’s sets', () =>
      actions.editTokenTheme(themeId, {
        sets: [...withMembership(theme, setOrder, setId, status)],
      }),
    );
  };

  return {
    groups,
    themes,
    activeThemes,
    groupNameError,
    themeNameError,
    createGroup,
    renameGroup,
    deleteGroup,
    createTheme,
    renameTheme,
    deleteTheme,
    setMembership,
    confirmDialog: element,
  };
}
