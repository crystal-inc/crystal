import type {
  ThemeMutationResult,
  ThemeStoreFailure,
  TokenSetStatus,
  Variable,
  VariableSetCreateResult,
} from '@repo/engine/variables';
import { generateId } from '@repo/shared';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../../mutations';
import { propagateAllValueSources } from '../values/propagateValueSources';

/**
 * The canonical Token SET commands — delete, duplicate, and the manual status
 * override.
 *
 * They live beside the Theme operations rather than inside them: a Set's status
 * and a Theme's selection are two ways of answering the same question (which
 * Sets does the document read?), so both re-propagate bindings, but a Set is
 * not a Theme and three Set-scoped commands in a file named for Themes had
 * stopped reading as a coincidence.
 */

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
 * Token CRUD — duplicate included — runs on ONE set of Store commands shared by
 * both Tokens surfaces, so this is the only place the copy is assembled.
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
  // The Store's contract is exactly `count` identities or a thrown
  // `VariableIdentityAllocationError` — it never returns a short list. That
  // throw is the right shape for what it reports (identity space exhausted is
  // an exceptional condition, not a refusal the caller can act on), so it is
  // left to propagate, and this command's OWN failures stay structured like
  // every other command's here.
  const identities = store.allocateVariableIdentities(tokens.length);
  const copyId = generateId();
  const variables: Record<string, Variable> = {};
  tokens.forEach((token, index) => {
    const id = identities[index]!;
    const path = token.path ?? token.name;
    variables[id] = { ...token, id, setId: copyId, path, name: path };
  });

  // The status is SEEDED as part of creating the copy, not asserted afterwards.
  // `setTokenSetStatus` clears every active Theme — correct for a manual status
  // change, which is precisely the act of saying the document no longer derives
  // statuses from a Theme, and wrong for a duplicate, which is neither that nor
  // a Theme selection. Duplicating a Set used to wipe the user's whole Theme
  // context on the way past.
  //
  // The MANUAL status is what carries, not the effective one: an active Theme
  // grants status per Set, and the copy is in no Theme, so under one it reads
  // as `disabled` until somebody adds it — its own fallback only decides what
  // happens once no Theme is active.
  const created = store.addSet(
    {
      id: copyId,
      name: unusedSetName(store, source.name),
      variables,
    },
    { status: store.getManualTokenSetStatus(setId) },
  );
  if (!created.ok) return { ok: false, reason: 'CopyRefused', cause: created };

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
