import type {
  Theme,
  ThemeGroup,
  ThemeGroupId,
  ThemeId,
  ThemeMutationResult,
  ThemeStoreFailure,
  TokenSetStatus,
} from '@repo/engine/variables';
import type { SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../../mutations';
import { propagateAllValueSources } from '../values/propagateValueSources';

export interface NodeThemeOverrideInput {
  readonly pageId: string;
  readonly sceneTarget: SceneTarget;
  readonly groupId: ThemeGroupId;
  readonly themeId: ThemeId | null;
}

export type NodeThemeOverrideFailure = ThemeStoreFailure | {
  readonly ok: false;
  readonly reason: 'MissingPage' | 'MissingNode' | 'Locked' | 'DanglingThemeOverride';
  readonly ids?: readonly string[];
};

export type NodeThemeOverrideResult =
  | { readonly ok: true }
  | NodeThemeOverrideFailure;

export function createThemeGroup(
  mutation: WorkspaceMutationContext,
  group: Omit<ThemeGroup, 'themeIds'>,
) {
  return mutation.themes().createGroup(group);
}

export function renameThemeGroup(
  mutation: WorkspaceMutationContext,
  groupId: ThemeGroupId,
  name: string,
): ThemeMutationResult {
  return mutation.themes().renameGroup(groupId, name);
}

export function createTheme(
  mutation: WorkspaceMutationContext,
  theme: Theme,
) {
  return mutation.themes().createTheme(theme);
}

export function editTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  themeId: ThemeId,
  partial: Partial<Pick<Theme, 'name' | 'sets'>>,
): ThemeMutationResult {
  const result = mutation.themes().editTheme(themeId, partial);
  if (result.ok && partial.sets !== undefined) {
    propagateAllValueSources(doc, mutation);
  }
  return result;
}

export function selectTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  groupId: ThemeGroupId,
  themeId: ThemeId,
): ThemeMutationResult {
  const result = mutation.themes().selectTheme(groupId, themeId);
  if (result.ok) propagateAllValueSources(doc, mutation);
  return result;
}

export function unselectTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  groupId: ThemeGroupId,
): ThemeMutationResult {
  const result = mutation.themes().unselectTheme(groupId);
  if (result.ok) propagateAllValueSources(doc, mutation);
  return result;
}

export function setNodeThemeOverride(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: NodeThemeOverrideInput,
): NodeThemeOverrideResult {
  if (!doc.getPage(input.pageId)) return nodeFailure('MissingPage', [input.pageId]);
  const graph = mutation.scene(input.pageId);
  const nodeId =
    input.sceneTarget.kind === 'node'
      ? input.sceneTarget.nodeId
      : input.sceneTarget.instanceId;
  const node = graph.getNode(nodeId);
  if (!node) return nodeFailure('MissingNode', [nodeId]);
  if (node.components.appearance.locked) return nodeFailure('Locked', [nodeId]);

  const themes = mutation.themes();
  const group = themes.getGroup(input.groupId);
  if (!group) return themeFailure('MissingThemeGroup', [input.groupId]);
  if (input.themeId !== null) {
    const theme = themes.getTheme(input.themeId);
    if (!theme) return themeFailure('MissingTheme', [input.themeId]);
    if (theme.groupId !== input.groupId) {
      return themeFailure('ThemeGroupMismatch', [input.groupId, input.themeId]);
    }
  }

  const current = node.components.variableModeOverrides?.overrides ?? {};
  for (const [groupId, themeId] of Object.entries(current)) {
    const theme = themes.getTheme(themeId);
    if (!themes.getGroup(groupId) || !theme || theme.groupId !== groupId) {
      return nodeFailure('DanglingThemeOverride', [groupId, themeId]);
    }
  }

  const next = { ...current };
  if (input.themeId === null) delete next[input.groupId];
  else next[input.groupId] = input.themeId;
  if (Object.keys(next).length === 0) {
    graph.removeComponent(nodeId, 'variableModeOverrides');
  } else {
    graph.updateComponent(nodeId, 'variableModeOverrides', { overrides: next });
  }
  propagateAllValueSources(doc, mutation);
  return { ok: true };
}

export function deleteTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  themeId: ThemeId,
): ThemeMutationResult {
  if (!mutation.themes().getTheme(themeId)) {
    return themeFailure('MissingTheme', [themeId]);
  }
  const result = mutation.themes().deleteTheme(themeId);
  if (result.ok) {
    removeNodeOverrides(doc, mutation, (_groupId, candidate) => candidate === themeId);
    propagateAllValueSources(doc, mutation);
  }
  return result;
}

export function deleteThemeGroup(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  groupId: ThemeGroupId,
): ThemeMutationResult {
  if (!mutation.themes().getGroup(groupId)) {
    return themeFailure('MissingThemeGroup', [groupId]);
  }
  const result = mutation.themes().deleteGroup(groupId);
  if (result.ok) {
    removeNodeOverrides(doc, mutation, (candidate) => candidate === groupId);
    propagateAllValueSources(doc, mutation);
  }
  return result;
}

export function deleteTokenSet(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  setId: string,
): ThemeMutationResult {
  if (!mutation.variables().getSet(setId)) {
    return { ok: false, reason: 'MissingSet', ids: [setId] };
  }
  mutation.variables().removeSet(setId);
  propagateAllValueSources(doc, mutation);
  return { ok: true };
}

export function setManualTokenSetStatus(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  setId: string,
  status: TokenSetStatus,
): ThemeMutationResult {
  if (!mutation.variables().getSet(setId)) {
    return { ok: false, reason: 'MissingSet', ids: [setId] };
  }
  mutation.variables().setTokenSetStatus(setId, status);
  propagateAllValueSources(doc, mutation);
  return { ok: true };
}

function removeNodeOverrides(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  remove: (groupId: string, themeId: string) => boolean,
): void {
  for (const page of doc.getPages()) {
    const graph = mutation.scene(page.id);
    graph.batchUpdate(() => {
      for (const node of graph.getAllNodes().values()) {
        const current = node.components.variableModeOverrides?.overrides;
        if (!current) continue;
        const next = Object.fromEntries(
          Object.entries(current).filter(([groupId, themeId]) => !remove(groupId, themeId)),
        );
        if (Object.keys(next).length === Object.keys(current).length) continue;
        if (Object.keys(next).length === 0) {
          graph.removeComponent(node.id, 'variableModeOverrides');
        } else {
          graph.updateComponent(node.id, 'variableModeOverrides', { overrides: next });
        }
      }
    });
  }
}

function themeFailure(
  reason: ThemeStoreFailure['reason'],
  ids: readonly string[],
): ThemeStoreFailure {
  return { ok: false, reason, ids };
}

function nodeFailure(
  reason: NodeThemeOverrideFailure['reason'],
  ids: readonly string[],
): NodeThemeOverrideFailure {
  return { ok: false, reason, ids };
}
