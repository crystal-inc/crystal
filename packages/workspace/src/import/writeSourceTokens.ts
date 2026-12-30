import type { SourceImportTokens } from '@repo/engine/import';
import {
  createTokenId,
  type MaterializedToken,
  type Token,
  type TokenId,
  type TokenStore,
} from '@repo/engine/tokens';
import { generateId } from '@repo/shared';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../mutations';
import { setPropertySource } from '../operations/values/setPropertySource';

type SourceToken = SourceImportTokens['tokens'][number];

export interface WrittenSourceTokens {
  /** The document's path for each imported one. */
  readonly paths: ReadonlyMap<string, string>;
  /** Takes back what was added, except the paths `isUsed` answers for. */
  remove(isUsed: (path: string) => boolean): void;
}

/**
 * Brings an import's tokens into the document, in the set named after their source. A token the
 * document already has, with the same value, is used as it is; one whose name stands for another
 * value there comes in beside it (`ink-2`), since a layer names a token by its path alone.
 */
export function writeSourceTokens(
  store: TokenStore,
  { set, tokens }: SourceImportTokens,
): WrittenSourceTokens {
  const sets = [...store.getSets().values()];
  const enabled = store.getEnabledPaths();
  const held = new Map<string, MaterializedToken[]>();
  for (const { tokens: existing } of sets)
    for (const token of existing.values()) {
      const same = held.get(token.path);
      if (same) same.push(token);
      else held.set(token.path, [token]);
    }
  const wanted = new Set(tokens.map(({ path }) => path));

  const paths = new Map<string, string>();
  const missing: SourceToken[] = [];
  for (const token of tokens) {
    for (let copy = 1; ; copy += 1) {
      const path = copy === 1 ? token.path : `${token.path}-${copy}`;
      if (copy > 1 && wanted.has(path)) continue;
      const there = held.get(path);
      if (!there) missing.push({ ...token, path });
      else if (!enabled.has(path) || !there.every((one) => isSame(one, token)))
        continue;
      paths.set(token.path, path);
      break;
    }
  }
  if (missing.length === 0) return { paths, remove: () => {} };

  const removeUnused = (
    tokens: readonly (readonly [TokenId, Token])[],
    isUsed: (path: string) => boolean,
  ) => {
    for (const [id, { name }] of tokens)
      if (!isUsed(name)) store.removeToken(id);
  };
  const own = sets.find(
    ({ id, name }) => name === set && store.getTokenSetStatus(id) === 'enabled',
  );
  const setId = own?.id ?? generateId();
  const added = missing.map(({ path, type, source }): [TokenId, Token] => {
    const id = createTokenId();
    return [
      id,
      { id, setId, path, name: path, type, value: { type, source } } as Token,
    ];
  });
  if (own) {
    const written = added.filter(
      ([id, token]) =>
        store.setToken(setId, id, { ...token, path: token.name }).ok,
    );
    return {
      paths,
      remove: (isUsed) => removeUnused(written, isUsed),
    };
  }
  const taken = new Set(sets.map(({ name }) => name));
  let name = set;
  for (let copy = 2; taken.has(name); copy += 1) name = `${set} ${copy}`;
  const created = store.addSet({
    id: setId,
    name,
    tokens: Object.fromEntries(added),
  });
  if (!created.ok)
    throw new Error(`The imported tokens were refused: ${created.reason}`);
  return {
    paths,
    remove: (isUsed) => {
      // It may hold what another import, or the user, put in it meanwhile.
      const own = new Set(added.map(([id]) => id));
      const held = [...(store.getSets().get(setId)?.tokens.values() ?? [])];
      if (held.every(({ id, path }) => own.has(id) && !isUsed(path)))
        store.removeSet(setId);
      else removeUnused(added, isUsed);
    },
  };
}

function isSame(
  token: MaterializedToken,
  { type, source }: SourceToken,
): boolean {
  const { value } = token;
  return (
    token.type === type &&
    typeof value === 'object' &&
    'source' in value &&
    value.source === source
  );
}

/**
 * Binds the nodes already written to those tokens, one property a step, through the same
 * operation as the editor's own binding. One it refuses stays a plain value.
 */
export function* bindSourceTokens(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  { bindings }: SourceImportTokens,
  { paths }: WrittenSourceTokens,
  pageOf: ReadonlyMap<string, string>,
): Generator<void, void, void> {
  for (const { nodeId, target, path, modifier } of bindings) {
    const pageId = pageOf.get(nodeId);
    if (pageId === undefined) continue;
    const node = mutation.scene(pageId).getNode(nodeId);
    // Taken away while the import was being written.
    if (!node) continue;
    const isText = node.components.text !== undefined;
    setPropertySource(doc, mutation, {
      pageId,
      sceneTarget: { kind: 'node', nodeId },
      bindingTarget: target,
      authoredSource: `{${paths.get(path) ?? path}}`,
      ...(modifier ? { modifier } : {}),
      ...(isText && target.kind === 'fill' ? { textFillScope: true } : {}),
    });
    yield;
  }
}
