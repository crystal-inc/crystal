import { generateId } from '@repo/shared';
import type {
  Theme,
  ThemeGroup,
  ThemeGroupId,
  ThemeId,
  ThemeMutationResult,
  ThemeStoreFailure,
  TokenSetStatus,
  Variable,
  VariableSetCreateResult,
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

/**
 * A refusal the shared Theme vocabulary cannot express.
 *
 * Every other command in this module answers with `ThemeStoreFailure`, and this
 * one does too for "there is nothing to copy". But the copy itself can be
 * refused for a reason the Theme reasons do not cover — the SOURCE Set is in a
 * conflicted state, two Tokens merged onto one path, which the Store will not
 * accept as a fresh Set. Carrying the Store's own answer beats restating it as
 * a Theme reason it is not.
 */
export interface DuplicateTokenSetCopyRefused {
  readonly ok: false;
  readonly reason: 'CopyRefused';
  readonly cause: Exclude<VariableSetCreateResult, { readonly ok: true }>;
}

export type DuplicateTokenSetResult =
  | { readonly ok: true; readonly setId: string }
  | ThemeStoreFailure
  | DuplicateTokenSetCopyRefused;

/**
 * Copy a Token Set, its Tokens and its manual status into a new Set.
 *
 * §10.4 puts Token CRUD — duplicate included — on one set of Store commands
 * shared by both surfaces, so this is the only place the copy is assembled.
 * Every copied Token gets a FRESH identity in the new Set: a Token id is live
 * document state, and `addSet` rejects a record that claims one already in use,
 * which is what made the surfaces' inline `structuredClone` duplicate fail on
 * any non-empty Set.
 *
 * The copy carries the source's manual status so duplicating a Set the document
 * is not reading cannot quietly re-enable its Tokens under a second name, and
 * bindings are re-propagated because a new participating Set changes which Set
 * wins a path in the cascade.
 */
export function duplicateTokenSet(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  setId: string,
): DuplicateTokenSetResult {
  const store = mutation.variables();
  const source = store.getSet(setId);
  if (!source) return { ok: false, reason: 'MissingSet', ids: [setId] };

  const tokens = [...source.variables.values()];
  const identities = store.allocateVariableIdentities(tokens.length);
  if (identities.length !== tokens.length) {
    // The Store allocates exactly what it is asked for, so this is impossible
    // rather than a case. Stated anyway: the alternative is silently copying a
    // Set minus some of its Tokens, which reads as a successful duplicate.
    throw new Error(
      `Token Set duplicate expected ${tokens.length} identities, got ${identities.length}`,
    );
  }
  const copyId = generateId();
  const variables: Record<string, Variable> = {};
  tokens.forEach((token, index) => {
    const id = identities[index]!;
    const path = token.path ?? token.name;
    variables[id] = { ...token, id, setId: copyId, path, name: path };
  });

  const created = store.addSet({
    id: copyId,
    name: unusedSetName(store, source.name),
    variables,
  });
  if (!created.ok) return { ok: false, reason: 'CopyRefused', cause: created };

  // The MANUAL status, not the effective one: an active Theme grants status
  // per Set, and the copy is in no Theme, so its own fallback is what carries.
  store.setSetStatus(copyId, store.getManualSetStatus(setId));
  propagateAllValueSources(doc, mutation);
  return { ok: true, setId: copyId };
}

/**
 * `"<name> copy"`, then `"<name> copy 2"`, … — the first spelling no other Set
 * already owns. Set names are unique, so a duplicate has to be given one rather
 * than be refused for taking its source's obvious copy name twice.
 */
function unusedSetName(
  store: ReturnType<WorkspaceMutationContext['variables']>,
  sourceName: string,
): string {
  const taken = new Set(
    [...store.getSets().values()].map((candidate) => candidate.name),
  );
  const base = `${sourceName} copy`;
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base} ${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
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
