import type {
  TokenTheme,
  TokenThemeGroup,
  TokenThemeGroupId,
  TokenThemeId,
  TokenThemeDeleteResult,
  TokenThemeMutationResult,
  TokenThemeStoreFailure,
} from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../../mutations';
import {
  captureValueSourceResolutions,
  consumersForChangedContext,
  consumersInTokenThemeScope,
  propagateChangedValueSources,
  propagateConsumerValueSources,
  type ValueSourcePropagationOptions,
} from '../values/propagateValueSources';

export interface NodeTokenThemeOverrideInput {
  readonly pageId: string;
  readonly sceneTarget: SceneTarget;
  readonly groupId: TokenThemeGroupId;
  readonly themeId: TokenThemeId | null;
}

export type NodeTokenThemeOverrideFailure =
  | TokenThemeStoreFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'MissingPage'
        | 'MissingNode'
        | 'Locked'
        | 'DanglingThemeOverride';
      readonly ids?: readonly string[];
    };

export type NodeTokenThemeOverrideResult =
  | { readonly ok: true }
  | NodeTokenThemeOverrideFailure;

export function createTokenThemeGroup(
  mutation: WorkspaceMutationContext,
  group: Omit<TokenThemeGroup, 'themeIds'>,
) {
  return mutation.themes().createGroup(group);
}

export function renameTokenThemeGroup(
  mutation: WorkspaceMutationContext,
  groupId: TokenThemeGroupId,
  name: string,
): TokenThemeMutationResult {
  return mutation.themes().renameGroup(groupId, name);
}

export function createTokenTheme(
  mutation: WorkspaceMutationContext,
  tokenTheme: TokenTheme,
) {
  return mutation.themes().createTokenTheme(tokenTheme);
}

export function editTokenTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  themeId: TokenThemeId,
  partial: Partial<Pick<TokenTheme, 'name' | 'sets'>>,
  options: ValueSourcePropagationOptions = {},
): TokenThemeMutationResult {
  const before =
    partial.sets === undefined
      ? null
      : captureValueSourceResolutions(doc, options);
  const result = mutation.themes().editTokenTheme(themeId, partial);
  if (result.ok && before) {
    propagateChangedValueSources(doc, mutation, before, options);
  }
  return result;
}

export function selectTokenTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  groupId: TokenThemeGroupId,
  themeId: TokenThemeId,
  options: ValueSourcePropagationOptions = {},
): TokenThemeMutationResult {
  const before = captureValueSourceResolutions(doc, options);
  const result = mutation.themes().selectTokenTheme(groupId, themeId);
  if (result.ok) propagateChangedValueSources(doc, mutation, before, options);
  return result;
}

export function unselectTokenTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  groupId: TokenThemeGroupId,
  options: ValueSourcePropagationOptions = {},
): TokenThemeMutationResult {
  const before = captureValueSourceResolutions(doc, options);
  const result = mutation.themes().unselectTokenTheme(groupId);
  if (result.ok) propagateChangedValueSources(doc, mutation, before, options);
  return result;
}

export function setNodeTokenThemeOverride(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: NodeTokenThemeOverrideInput,
  options: ValueSourcePropagationOptions = {},
): NodeTokenThemeOverrideResult {
  if (!doc.getPage(input.pageId))
    return nodeFailure('MissingPage', [input.pageId]);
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
  if (!group) return tokenThemeFailure('MissingThemeGroup', [input.groupId]);
  if (input.themeId !== null) {
    const tokenTheme = themes.getTokenTheme(input.themeId);
    if (!tokenTheme) return tokenThemeFailure('MissingTheme', [input.themeId]);
    if (tokenTheme.groupId !== input.groupId) {
      return tokenThemeFailure('ThemeGroupMismatch', [
        input.groupId,
        input.themeId,
      ]);
    }
  }

  const current = node.components.themeOverrides?.overrides ?? {};
  for (const [groupId, themeId] of Object.entries(current)) {
    const tokenTheme = themes.getTokenTheme(themeId);
    if (
      !themes.getGroup(groupId) ||
      !tokenTheme ||
      tokenTheme.groupId !== groupId
    ) {
      return nodeFailure('DanglingThemeOverride', [groupId, themeId]);
    }
  }

  const next = { ...current };
  if (input.themeId === null) delete next[input.groupId];
  else next[input.groupId] = input.themeId;
  if (Object.keys(next).length === 0) {
    graph.removeComponent(nodeId, 'themeOverrides');
  } else {
    graph.updateComponent(nodeId, 'themeOverrides', { overrides: next });
  }
  propagateConsumerValueSources(
    doc,
    mutation,
    consumersInTokenThemeScope(doc, [{ pageId: input.pageId, nodeId }]),
    options,
  );
  return { ok: true };
}

export function deleteTokenTheme(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  themeId: TokenThemeId,
  options: ValueSourcePropagationOptions = {},
): TokenThemeDeleteResult {
  if (!mutation.themes().getTokenTheme(themeId)) {
    return tokenThemeFailure('MissingTheme', [themeId]);
  }
  const before = captureValueSourceResolutions(doc, options);
  const result = mutation.themes().deleteTokenTheme(themeId);
  if (result.ok) {
    // Deleting the last Token Theme takes its Group too, and a node's override is
    // keyed by GROUP — so an override naming that Group has to go in the same
    // action, or it survives pointing at nothing.
    const removedGroupId = result.removedGroupId;
    const scopes = removeNodeOverrides(
      doc,
      mutation,
      (groupId, candidate) =>
        candidate === themeId || groupId === removedGroupId,
    );
    propagateThemeRemoval(doc, mutation, before, scopes, options);
  }
  return result;
}

export function deleteTokenThemeGroup(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  groupId: TokenThemeGroupId,
  options: ValueSourcePropagationOptions = {},
): TokenThemeMutationResult {
  if (!mutation.themes().getGroup(groupId)) {
    return tokenThemeFailure('MissingThemeGroup', [groupId]);
  }
  const before = captureValueSourceResolutions(doc, options);
  const result = mutation.themes().deleteGroup(groupId);
  if (result.ok) {
    const scopes = removeNodeOverrides(
      doc,
      mutation,
      (candidate) => candidate === groupId,
    );
    propagateThemeRemoval(doc, mutation, before, scopes, options);
  }
  return result;
}

/** The store change and every override scope it took away, resolved once. */
function propagateThemeRemoval(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  before: ReturnType<typeof captureValueSourceResolutions>,
  scopes: readonly { readonly pageId: string; readonly nodeId: string }[],
  options: ValueSourcePropagationOptions,
): void {
  propagateConsumerValueSources(
    doc,
    mutation,
    [
      ...consumersForChangedContext(doc, before, options),
      ...consumersInTokenThemeScope(doc, scopes),
    ],
    options,
  );
}

function removeNodeOverrides(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  remove: (groupId: string, themeId: string) => boolean,
): { pageId: string; nodeId: string }[] {
  const scopes: { pageId: string; nodeId: string }[] = [];
  for (const page of doc.getPages()) {
    const graph = mutation.scene(page.id);
    graph.batchUpdate(() => {
      for (const node of graph.getAllNodes().values()) {
        const current = node.components.themeOverrides?.overrides;
        if (!current) continue;
        const next = Object.fromEntries(
          Object.entries(current).filter(
            ([groupId, themeId]) => !remove(groupId, themeId),
          ),
        );
        if (Object.keys(next).length === Object.keys(current).length) continue;
        scopes.push({ pageId: page.id, nodeId: node.id });
        if (Object.keys(next).length === 0) {
          graph.removeComponent(node.id, 'themeOverrides');
        } else {
          graph.updateComponent(node.id, 'themeOverrides', { overrides: next });
        }
      }
    });
  }
  return scopes;
}

function tokenThemeFailure(
  reason: TokenThemeStoreFailure['reason'],
  ids: readonly string[],
): TokenThemeStoreFailure {
  return { ok: false, reason, ids };
}

function nodeFailure(
  reason: NodeTokenThemeOverrideFailure['reason'],
  ids: readonly string[],
): NodeTokenThemeOverrideFailure {
  return { ok: false, reason, ids };
}
