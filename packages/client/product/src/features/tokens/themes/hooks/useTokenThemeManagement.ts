import { useMemo, type ReactNode } from 'react';
import { generateId } from '@repo/shared';
import type {
  TokenSetStatus,
  TokenTheme,
  TokenThemeGroup,
  TokenThemeSetConfig,
} from '@repo/engine/tokens';
import {
  createTokenTheme as createTokenThemeCommand,
  createTokenThemeGroup as createTokenThemeGroupCommand,
  deleteTokenTheme as deleteTokenThemeCommand,
  editTokenTheme as editTokenThemeCommand,
} from '@repo/workspace';
import {
  useActiveTokenThemes,
  useSetOrder,
  useTokenActions,
  useTokenThemeGroups,
  useTokenThemes,
} from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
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
  readonly groupNameError: (name: string, exceptGroupId?: string) => string | null;
  readonly themeNameError: (groupId: string, name: string, exceptThemeId?: string) => string | null;
  readonly createGroup: (name: string) => Promise<string | null>;
  readonly renameGroup: (groupId: string, name: string) => Promise<boolean>;
  readonly deleteGroup: (groupId: string) => Promise<boolean>;
  readonly createTheme: (groupId: string, name: string) => Promise<string | null>;
  readonly renameTheme: (themeId: string, name: string) => Promise<boolean>;
  readonly deleteTheme: (themeId: string) => Promise<boolean>;
  readonly setMembership: (themeId: string, setId: string, status: TokenSetStatus) => Promise<boolean>;
  readonly confirmDialog: ReactNode;
  /** @deprecated Removed with ManageTokenThemesModal in Task 15. */
  readonly existingGroupNames: string[];
  /** @deprecated Removed with ManageTokenThemesModal in Task 15. */
  readonly saveTokenTheme: (
    themeId: string | null,
    name: string,
    groupName: string,
    selectedSets: TokenThemeSetConfig[],
  ) => void;
}

/**
 * Every Theme and Theme group command the Tokens Table offers (spec §6), each
 * one labelled undo step reported through one failure path. Names are checked
 * BEFORE anything is written so a field can say why it refuses a name; deleting
 * asks first and says what goes.
 */
export function useTokenThemeManagement(): TokenThemeManagement {
  const doc = useWorkspaceDoc();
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
      groups.filter((group) => group.id !== exceptGroupId).map((group) => group.name),
    );

  const themeNameError = (groupId: string, name: string, exceptThemeId?: string) =>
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

  const renameGroup = (groupId: string, name: string) =>
    groupNameError(name, groupId) !== null
      ? Promise.resolve(false)
      : runNotifiedAction('rename the Theme group', () =>
          actions.renameTokenThemeGroup(groupId, name.trim()),
        );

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

  const createTheme = async (groupId: string, name: string) => {
    if (themeNameError(groupId, name) !== null) return null;
    const id = generateId();
    const created = await runNotifiedAction('create the Theme', () =>
      actions.createTokenTheme({
        id,
        name: name.trim(),
        groupId,
        // A new Theme switches nothing on until the user says so.
        sets: setOrder.map((setId) => ({ setId, status: 'disabled' as const })),
      }),
    );
    return created ? id : null;
  };

  const renameTheme = (themeId: string, name: string) => {
    const theme = themes.get(themeId);
    if (!theme || themeNameError(theme.groupId, name, themeId) !== null) {
      return Promise.resolve(false);
    }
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

  const setMembership = (themeId: string, setId: string, status: TokenSetStatus) => {
    const theme = themes.get(themeId);
    if (!theme) return Promise.resolve(false);
    return runNotifiedAction('change the Theme’s sets', () =>
      actions.editTokenTheme(themeId, {
        sets: [...withMembership(theme, setOrder, setId, status)],
      }),
    );
  };

  // ── Kept for ManageTokenThemesModal until Task 15 deletes it ──────────────
  const existingGroupNames = groups.map((group) => group.name);
  function saveTokenTheme(
    themeId: string | null,
    name: string,
    groupName: string,
    selectedSets: TokenThemeSetConfig[],
  ): void {
    void runWorkspaceAction(doc, themeId ? 'Edit theme' : 'Create theme', (mutation) => {
      const tokenThemeStore = mutation.themes();
      let group = [...tokenThemeStore.getGroups().values()].find(
        (candidate) => candidate.name === groupName,
      );
      if (!group) {
        const groupId = generateId();
        requireTokenThemeSuccess(
          createTokenThemeGroupCommand(mutation, { id: groupId, name: groupName }),
        );
        group = tokenThemeStore.getGroup(groupId)!;
      }
      if (!themeId) {
        requireTokenThemeSuccess(
          createTokenThemeCommand(mutation, { id: generateId(), name, groupId: group.id, sets: selectedSets }),
        );
        return;
      }
      const current = tokenThemeStore.getTokenTheme(themeId);
      if (!current) throw new Error(`Theme not found: ${themeId}`);
      if (current.groupId === group.id) {
        requireTokenThemeSuccess(
          editTokenThemeCommand(doc, mutation, themeId, { name, sets: selectedSets }),
        );
        return;
      }
      requireTokenThemeSuccess(deleteTokenThemeCommand(doc, mutation, themeId));
      requireTokenThemeSuccess(
        createTokenThemeCommand(mutation, { id: themeId, name, groupId: group.id, sets: selectedSets }),
      );
    });
  }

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
    existingGroupNames,
    saveTokenTheme,
  };
}

function requireTokenThemeSuccess<T extends { readonly ok: boolean }>(result: T): T {
  if (!result.ok) throw new Error(`Theme mutation failed: ${JSON.stringify(result)}`);
  return result;
}
