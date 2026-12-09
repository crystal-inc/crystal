/**
 * Token store reactive hooks against `@repo/workspace`.
 *
 * Reads go through `useSyncExternalStore` subscribing to the store's own
 * listener. Writes receive an expiring token capability from the shared
 * workspace action boundary, so each named action lands as one undo entry.
 *
 * Composite operations (bulk rename, group rename, etc.) are implemented
 * here as hook-level wrappers: one labeled transaction + multiple store
 * calls + a single propagation pass.
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { deepFreeze } from '@repo/shared';
import {
  type Token,
  type TokenSet,
  type MaterializedToken,
  type MaterializedTokenSet,
  type TokenTheme,
  type TokenThemeGroup,
  type TokenSetStatus,
  type RemapReport,
  type TokenStore,
  type TokenId,
  type TokenPathResult,
  type TokenLocationResult,
  type TokenMoveResult,
  type TokenRemoveResult,
  type TokenSetCreateResult,
  type TokenSetReorderResult,
  type TokenSetUpdateResult,
  type TokenWriteResult,
  type TokenThemeRecordCreateResult,
  type TokenThemeRecordUpdateResult,
  type TokenThemeGroupRecordCreateResult,
  type TokenThemeGroupRecordUpdateResult,
  allocateDuplicateGroupPrefix,
  createTokenId,
  TokenBatchDuplicateError,
  TokenBatchRemoveError,
  TokenBatchRenameError,
} from '@repo/engine/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  type WorkspaceDoc,
  type WorkspaceMutationContext,
  propagateValueSources,
  captureValueSourceResolutions,
  propagateChangedValueSources,
  createToken as createWorkspaceToken,
  createTokenTheme as createWorkspaceTokenTheme,
  createTokenThemeGroup as createWorkspaceTokenThemeGroup,
  deleteTokenTheme as deleteWorkspaceTokenTheme,
  deleteTokenThemeGroup as deleteWorkspaceTokenThemeGroup,
  editTokenTheme as editWorkspaceTokenTheme,
  renameTokenThemeGroup as renameWorkspaceTokenThemeGroup,
  deleteTokenSet,
  duplicateTokenSet,
  selectTokenTheme as selectWorkspaceTokenTheme,
  setManualTokenSetStatus,
  unselectTokenTheme as unselectWorkspaceTokenTheme,
  renameTokenWithConsumers,
  renameTokensWithConsumersBatch,
} from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { TOKEN_GEOMETRY_PROPAGATION } from './tokenGeometryPropagation';

function freezePublicResult<T extends object>(result: T): T {
  return deepFreeze(result);
}

export type SetStatus = TokenSetStatus;

export class TokenEditPreconditionError extends Error {
  readonly code = 'TokenEditPreconditionFailed' as const;

  constructor() {
    super('The selected token changed before the edit could be saved');
    this.name = 'TokenEditPreconditionError';
  }
}

/**
 * Subscribe to the token store's version counter. Returns a stable
 * primitive that bumps on every mutation, driving memoized selectors.
 */
export function useTokenVersion(): number {
  const doc = useWorkspaceDoc();
  return useSyncExternalStore(
    useCallback((cb) => doc.tokenStore.subscribe(cb), [doc]),
    useCallback(() => doc.tokenStore.getVersion(), [doc]),
  );
}

/** Token-store actions. Stable function refs — no re-renders. */
export function useTokenActions() {
  const doc = useWorkspaceDoc();

  // Store the doc + tokenStore on memoized refs. The whole actions
  // object is stable per-doc.
  return useMemo(() => {
    const transact = <T>(
      label: string,
      fn: (
        tokens: TokenStore,
        mutation: WorkspaceMutationContext,
      ) => T | Promise<T>,
    ) =>
      runWorkspaceAction(doc, label, (mutation) =>
        fn(mutation.tokens(), mutation),
      );
    const selectTokenTheme = (groupId: string, themeId: string) =>
      transact('Switch theme', (_store, mutation) =>
        assertTokenThemeMutationSucceeded(
          selectWorkspaceTokenTheme(
            doc,
            mutation,
            groupId,
            themeId,
            TOKEN_GEOMETRY_PROPAGATION,
          ),
        ),
      );
    const unselectTokenTheme = (groupId: string) =>
      transact('Clear theme', (_store, mutation) =>
        assertTokenThemeMutationSucceeded(
          unselectWorkspaceTokenTheme(
            doc,
            mutation,
            groupId,
            TOKEN_GEOMETRY_PROPAGATION,
          ),
        ),
      );

    return {
      addTokenSet: (tokenSet: TokenSet) =>
        transact('Add token set', (store) =>
          assertMutationSucceeded(store.addSet(tokenSet)),
        ),

      updateTokenSet: (id: string, partial: Partial<Omit<TokenSet, 'id'>>) =>
        transact('Rename token set', (store) =>
          assertMutationSucceeded(store.updateSet(id, partial)),
        ),

      removeTokenSet: (id: string) =>
        transact('Delete token set', (_store, mutation) =>
          assertTokenThemeMutationSucceeded(
            deleteTokenSet(doc, mutation, id, TOKEN_GEOMETRY_PROPAGATION),
          ),
        ),

      /** The ONE duplicate-Set command, shared by both surfaces.
       *  Answers with the new Set's id so the caller can select it. */
      duplicateTokenSet: (id: string): Promise<string> =>
        transact(
          'Duplicate Token Set',
          (_store, mutation) =>
            assertTokenThemeMutationSucceeded(
              duplicateTokenSet(doc, mutation, id, TOKEN_GEOMETRY_PROPAGATION),
            ).setId,
        ),

      reorderTokenSets: (newOrder: string[]) =>
        transact('Reorder token sets', (store, mutation) => {
          const before = captureValueSourceResolutions(
            doc,
            TOKEN_GEOMETRY_PROPAGATION,
          );
          assertMutationSucceeded(store.reorderSets(newOrder));
          propagateChangedValueSources(
            doc,
            mutation,
            before,
            TOKEN_GEOMETRY_PROPAGATION,
          );
        }),

      setTokenSetStatus: (id: string, status: SetStatus) =>
        transact('Change set status', (_store, mutation) =>
          assertTokenThemeMutationSucceeded(
            setManualTokenSetStatus(
              doc,
              mutation,
              id,
              status,
              TOKEN_GEOMETRY_PROPAGATION,
            ),
          ),
        ),

      setToken: (setId: string | null, path: string, token: Token) =>
        transact('Edit token', (_store, mutation) => {
          const tokenId = token.id ?? createTokenId();
          const created = createWorkspaceToken(mutation, {
            selectedSetId: setId,
            tokenId: tokenId,
            path,
            token: token,
          });
          if (created.ok) {
            propagateValueSources(
              doc,
              mutation,
              new Set([path]),
              TOKEN_GEOMETRY_PROPAGATION,
            );
          }
          return created;
        }),

      removeToken: (setId: string, path: string) =>
        transact('Delete token', (store, mutation) => {
          const tokenId = findTokenId(store, setId, path);
          if (!tokenId) return;
          assertTokenRemovalSucceeded(store.removeToken(tokenId));
          propagateValueSources(
            doc,
            mutation,
            new Set([path]),
            TOKEN_GEOMETRY_PROPAGATION,
          );
        }),

      renameToken: (
        setId: string,
        oldPath: string,
        newPath: string,
        opts: { updateConsumers: boolean },
      ): Promise<RemapReport> =>
        transact('Rename token', (store, mutation) => {
          const tokenId = requireTokenId(store, setId, oldPath);
          const report = renameTokenWithConsumers(
            doc,
            mutation,
            tokenId,
            oldPath,
            newPath,
            opts,
          );
          if (!report.conflict) {
            propagateValueSources(
              doc,
              mutation,
              new Set([oldPath, newPath]),
              TOKEN_GEOMETRY_PROPAGATION,
            );
          }
          return report;
        }),

      updateTokenAtomic: (input: {
        tokenId: TokenId;
        setId: string;
        expectedPath: string;
        newPath: string;
        token: Token;
        opts?: { updateConsumers: boolean };
      }) =>
        transact('Edit token', (store, mutation) => {
          const located = store.getTokenLocation(input.tokenId);
          const pathOwner = store.getTokenAtPath(
            input.setId,
            input.expectedPath,
          );
          const updateConsumers = input.opts?.updateConsumers ?? true;
          const selectedByPath =
            (pathOwner.kind === 'Found' &&
              pathOwner.tokenId === input.tokenId) ||
            (pathOwner.kind === 'TokenNameConflict' &&
              pathOwner.conflictingIds.includes(input.tokenId));
          if (
            located.kind !== 'Found' ||
            located.location.setId !== input.setId ||
            located.location.path !== input.expectedPath ||
            !selectedByPath
          ) {
            throw new TokenEditPreconditionError();
          }
          if (updateConsumers && pathOwner.kind === 'TokenNameConflict') {
            return renameTokenWithConsumers(
              doc,
              mutation,
              input.tokenId,
              input.expectedPath,
              input.newPath,
              { updateConsumers: true },
            );
          }
          if (input.expectedPath !== input.newPath) {
            const report = renameTokenWithConsumers(
              doc,
              mutation,
              input.tokenId,
              input.expectedPath,
              input.newPath,
              { updateConsumers },
            );
            if (report.conflict) {
              return report;
            }
          }
          assertMutationSucceeded(
            store.setToken(input.setId, input.tokenId, {
              ...input.token,
              id: input.tokenId,
              setId: input.setId,
              path: input.newPath,
            }),
          );
          propagateValueSources(
            doc,
            mutation,
            new Set([input.expectedPath, input.newPath]),
            TOKEN_GEOMETRY_PROPAGATION,
          );
          return freezePublicResult({ conflict: false });
        }),

      bulkRenameTokens: (
        setId: string,
        pairs: Array<{ oldPath: string; newPath: string }>,
      ) =>
        transact(`Bulk rename ${pairs.length} tokens`, (store, mutation) => {
          const moves = [] as Array<{
            tokenId: TokenId;
            expectedPath: string;
            newPath: string;
          }>;
          for (const { oldPath, newPath } of pairs) {
            if (oldPath === newPath) continue;
            const lookup = store.getTokenAtPath(setId, oldPath);
            if (lookup.kind === 'Missing')
              return freezePublicResult({
                ok: false as const,
                reason: 'Missing' as const,
              });
            if (lookup.kind === 'TokenNameConflict') {
              return freezePublicResult({
                ok: false as const,
                reason: 'TokenNameConflict' as const,
                conflictingIds: lookup.conflictingIds,
              });
            }
            moves.push({
              tokenId: lookup.tokenId,
              expectedPath: oldPath,
              newPath,
            });
          }
          const renamed = renameTokensWithConsumersBatch(doc, mutation, {
            setId,
            moves,
            updateConsumers: true,
          });
          if (!renamed.ok) return renamed;
          const touched = new Set(
            pairs.flatMap(({ oldPath, newPath }) => [oldPath, newPath]),
          );
          propagateValueSources(
            doc,
            mutation,
            touched,
            TOKEN_GEOMETRY_PROPAGATION,
          );
          return freezePublicResult({
            ok: true as const,
            tokensUpdated: renamed.tokensUpdated,
            nodesUpdated: [...renamed.nodesUpdated],
          });
        }),

      renameTokenGroup: (
        setId: string,
        oldPrefix: string,
        newPrefix: string,
      ): Promise<{ tokensUpdated: string[]; nodesUpdated: string[] }> =>
        transact(`Rename group ${oldPrefix}`, (store, mutation) => {
          const out = {
            tokensUpdated: [] as string[],
            nodesUpdated: [] as string[],
          };
          const tokenSet = store.getSet(setId);
          if (!tokenSet) return freezePublicResult(out);
          const matching = [...tokenSet.tokens.values()].flatMap((token) => {
            const path = token.path;
            return path === oldPrefix || path.startsWith(oldPrefix + '.')
              ? [{ tokenId: token.id, path }]
              : [];
          });
          const moves = matching.map(({ tokenId, path }) => ({
            tokenId,
            expectedPath: path,
            newPath: newPrefix + path.slice(oldPrefix.length),
          }));
          const renamed = renameTokensWithConsumersBatch(doc, mutation, {
            setId,
            moves,
            updateConsumers: true,
          });
          if (!renamed.ok) throw new TokenBatchRenameError(renamed);
          out.tokensUpdated.push(...renamed.tokensUpdated);
          out.nodesUpdated.push(...renamed.nodesUpdated);
          const touched = new Set<string>();
          for (const { path: oldPath } of matching) {
            const newPath = newPrefix + oldPath.slice(oldPrefix.length);
            touched.add(oldPath);
            touched.add(newPath);
          }
          propagateValueSources(
            doc,
            mutation,
            touched,
            TOKEN_GEOMETRY_PROPAGATION,
          );
          return freezePublicResult(out);
        }),

      /**
       * Copy ONE Token beside itself, using the same `-copy` path allocation
       * as the group duplicate so both read identically in the tree.
       */
      duplicateToken: (setId: string, path: string) =>
        transact(`Duplicate ${path}`, (store) => {
          const tokenSet = store.getSet(setId);
          if (!tokenSet) return;
          const tokenId = requireTokenId(store, setId, path);
          const { prefix } = allocateDuplicateGroupPrefix(
            [...tokenSet.tokens.values()].map(
              (token) => token.path ?? token.name,
            ),
            path,
          );
          const duplicated = store.duplicateTokensBatch([
            { tokenId, destination: { setId, path: prefix } },
          ]);
          if (!duplicated.ok) throw new TokenBatchDuplicateError(duplicated);
          return duplicated;
        }),

      /**
       * Move a Token to another Set at the SAME path. References are by path,
       * so nothing is rewritten — but the cascade owner may change, so every
       * consumer of the path is re-evaluated in the same atomic action.
       */
      moveTokenToSet: (fromSetId: string, path: string, toSetId: string) => {
        // Moving a Token to the Set it is already in is nothing at all, so the
        // labeled action is never opened rather than opened and left empty.
        if (fromSetId === toSetId) {
          return Promise.resolve(freezePublicResult({ ok: true as const }));
        }
        return transact(`Move ${path}`, (store, mutation) => {
          const tokenId = requireTokenId(store, fromSetId, path);
          const moved = store.moveToken({
            tokenId,
            expectedSource: { setId: fromSetId, path },
            destination: { setId: toSetId, path },
          });
          if (!moved.ok) throw new TokenMoveError(moved);
          propagateValueSources(
            doc,
            mutation,
            new Set([path]),
            TOKEN_GEOMETRY_PROPAGATION,
          );
          return freezePublicResult({ ok: true as const });
        });
      },

      duplicateTokenGroup: (setId: string, prefix: string) =>
        transact(`Duplicate group ${prefix}`, (store) => {
          const tokenSet = store.getSet(setId);
          if (!tokenSet) return;
          const paths: string[] = [];
          const matching = [...tokenSet.tokens.values()].flatMap((token) => {
            const path = token.path ?? token.name;
            paths.push(path);
            return path === prefix || path.startsWith(prefix + '.')
              ? [{ token, path }]
              : [];
          });
          const { prefix: newPrefix } = allocateDuplicateGroupPrefix(
            paths,
            prefix,
          );
          const inputs = matching.map(({ token, path: oldPath }) => {
            return {
              tokenId: token.id,
              destination: {
                setId,
                path: newPrefix + oldPath.slice(prefix.length),
              },
            };
          });
          const duplicated = store.duplicateTokensBatch(inputs);
          if (!duplicated.ok) throw new TokenBatchDuplicateError(duplicated);
          return duplicated;
        }),

      deleteTokenGroup: (setId: string, prefix: string) =>
        transact(`Delete group ${prefix}`, (store, mutation) => {
          const tokenSet = store.getSet(setId);
          if (!tokenSet) return;
          const matching = [...tokenSet.tokens.values()].flatMap((token) => {
            const path = token.path ?? token.name;
            return path === prefix || path.startsWith(prefix + '.')
              ? [{ token, path }]
              : [];
          });
          const removed = store.removeTokensBatch(
            matching.map(({ token, path }) => {
              return {
                tokenId: token.id,
                expectedLocation: { setId, path },
              };
            }),
          );
          if (!removed.ok) throw new TokenBatchRemoveError(removed);
          propagateValueSources(
            doc,
            mutation,
            new Set(matching.map(({ path }) => path)),
            TOKEN_GEOMETRY_PROPAGATION,
          );
        }),

      createTokenThemeGroup: (group: Omit<TokenThemeGroup, 'themeIds'>) =>
        transact('Create theme group', (_store, mutation) =>
          assertTokenThemeMutationSucceeded(
            createWorkspaceTokenThemeGroup(mutation, group),
          ),
        ),
      renameTokenThemeGroup: (groupId: string, name: string) =>
        transact('Rename theme group', (_store, mutation) =>
          assertTokenThemeMutationSucceeded(
            renameWorkspaceTokenThemeGroup(mutation, groupId, name),
          ),
        ),
      createTokenTheme: (
        tokenTheme: TokenTheme,
        newGroup?: Omit<TokenThemeGroup, 'themeIds'>,
      ) =>
        transact('Create theme', (store, mutation) => {
          if (newGroup && !store.getTokenThemeGroups().has(newGroup.id)) {
            assertTokenThemeMutationSucceeded(
              createWorkspaceTokenThemeGroup(mutation, newGroup),
            );
          }
          return assertTokenThemeMutationSucceeded(
            createWorkspaceTokenTheme(mutation, tokenTheme),
          );
        }),
      editTokenTheme: (
        themeId: string,
        partial: Partial<Pick<TokenTheme, 'name' | 'sets'>>,
      ) =>
        transact('Edit theme', (_store, mutation) =>
          assertTokenThemeMutationSucceeded(
            editWorkspaceTokenTheme(
              doc,
              mutation,
              themeId,
              partial,
              TOKEN_GEOMETRY_PROPAGATION,
            ),
          ),
        ),
      deleteTokenTheme: (themeId: string) =>
        transact('Delete theme', (_store, mutation) =>
          assertTokenThemeMutationSucceeded(
            deleteWorkspaceTokenTheme(
              doc,
              mutation,
              themeId,
              TOKEN_GEOMETRY_PROPAGATION,
            ),
          ),
        ),
      deleteTokenThemeGroup: (groupId: string) =>
        transact('Delete theme group', (_store, mutation) =>
          assertTokenThemeMutationSucceeded(
            deleteWorkspaceTokenThemeGroup(
              doc,
              mutation,
              groupId,
              TOKEN_GEOMETRY_PROPAGATION,
            ),
          ),
        ),

      selectTokenTheme,
      unselectTokenTheme,

      setBaseFontSize: (value: number) =>
        transact('Change base font size', (store, mutation) => {
          const before = captureValueSourceResolutions(
            doc,
            TOKEN_GEOMETRY_PROPAGATION,
          );
          store.setBaseFontSize(value);
          propagateChangedValueSources(
            doc,
            mutation,
            before,
            TOKEN_GEOMETRY_PROPAGATION,
          );
        }),
    };
  }, [doc]);
}

/** Narrows to the success arm, so a command that answers with data is usable. */
function assertTokenThemeMutationSucceeded<T extends { readonly ok: boolean }>(
  result: T,
): Extract<T, { readonly ok: true }> {
  if (!result.ok)
    throw new Error(`Theme mutation failed: ${JSON.stringify(result)}`);
  return result as Extract<T, { readonly ok: true }>;
}

function findTokenId(
  store: TokenStore,
  setId: string,
  path: string,
): TokenId | null {
  const result = store.getTokenAtPath(setId, path);
  if (result.kind === 'Missing') return null;
  if (result.kind === 'TokenNameConflict') {
    throw new TokenPathLookupError(result);
  }
  return result.tokenId;
}

function requireTokenId(
  store: TokenStore,
  setId: string,
  path: string,
): TokenId {
  const result = store.getTokenAtPath(setId, path);
  if (result.kind !== 'Found') throw new TokenPathLookupError(result);
  return result.tokenId;
}

function assertMutationSucceeded(result: TokenMutationResult): void {
  if (result.ok) return;
  throw new TokenMutationError(result);
}

function assertTokenRemovalSucceeded(result: TokenRemoveResult): void {
  switch (result.kind) {
    case 'Found':
      return;
    case 'Missing':
    case 'TokenLocationConflict':
      throw new TokenRemovalError(result);
    default:
      assertNever(result);
  }
}

type TokenMutationResult =
  | TokenSetCreateResult
  | TokenSetReorderResult
  | TokenSetUpdateResult
  | TokenWriteResult
  | TokenThemeRecordCreateResult
  | TokenThemeRecordUpdateResult
  | TokenThemeGroupRecordCreateResult
  | TokenThemeGroupRecordUpdateResult;

type TokenMutationFailure = Extract<
  TokenMutationResult,
  { readonly ok: false }
>;
type TokenRemovalFailure = Exclude<
  TokenRemoveResult,
  { readonly kind: 'Found' }
>;

class TokenMutationError extends Error {
  readonly code = 'TokenMutationFailed' as const;
  readonly failure: TokenMutationFailure;

  constructor(failure: TokenMutationFailure) {
    super(formatTokenMutationFailure(failure), { cause: failure });
    this.name = 'TokenMutationError';
    this.failure = failure;
  }
}

class TokenRemovalError extends Error {
  readonly code = 'TokenRemovalFailed' as const;
  readonly failure: TokenRemovalFailure;

  constructor(failure: TokenRemovalFailure) {
    super(formatTokenRemovalFailure(failure), { cause: failure });
    this.name = 'TokenRemovalError';
    this.failure = failure;
  }
}

class TokenMoveError extends Error {
  readonly code = 'TokenMoveFailed' as const;
  readonly failure: Extract<TokenMoveResult, { readonly ok: false }>;

  constructor(failure: Extract<TokenMoveResult, { readonly ok: false }>) {
    super(`Move failed: ${failure.reason}`, { cause: failure });
    this.name = 'TokenMoveError';
    this.failure = failure;
  }
}

class TokenPathLookupError extends Error {
  readonly code = 'TokenPathLookupFailed' as const;
  readonly failure: Exclude<TokenPathResult, { readonly kind: 'Found' }>;

  constructor(failure: Exclude<TokenPathResult, { readonly kind: 'Found' }>) {
    super(
      failure.kind === 'TokenNameConflict'
        ? `${failure.kind}: ${failure.conflictingIds.join(', ')}`
        : `${failure.kind}: ${failure.setId}/${failure.path}`,
      { cause: failure },
    );
    this.name = 'TokenPathLookupError';
    this.failure = failure;
  }
}

function formatTokenMutationFailure(failure: TokenMutationFailure): string {
  switch (failure.reason) {
    case 'TokenNameConflict':
    case 'TokenSetNameConflict':
    case 'ThemeGroupNameConflict':
    case 'ThemeNameConflict':
      return `${failure.reason}: ${failure.conflictingIds.join(', ')}`;
    case 'InvalidName':
      return `${failure.reason}: ${failure.validationError}`;
    case 'Missing':
    case 'TokenLocationConflict':
    case 'StaleSource':
    case 'DestinationMissing':
      return failure.reason;
    case 'DuplicateSet':
    case 'MissingSet':
    case 'UnknownSet':
      return `${failure.reason}: ${failure.setIds.join(', ')}`;
    default:
      return assertNever(failure);
  }
}

function formatTokenRemovalFailure(failure: TokenRemovalFailure): string {
  switch (failure.kind) {
    case 'Missing':
      return `${failure.kind}: ${failure.tokenId}`;
    case 'TokenLocationConflict':
      return `${failure.kind}: ${failure.tokenId}`;
    default:
      return assertNever(failure);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled token failure: ${JSON.stringify(value)}`);
}

// ---------------------------------------------------------------------------
// Snapshot helper — re-read the store each time the version bumps.
// ---------------------------------------------------------------------------

function useTokenSnapshot<T>(
  selector: (store: TokenStore, doc: WorkspaceDoc) => T,
): T {
  const doc = useWorkspaceDoc();
  const v = useTokenVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => selector(doc.tokenStore, doc), [doc, v, selector]);
}

// ---------------------------------------------------------------------------
// Read hooks
// ---------------------------------------------------------------------------

const selectBaseFontSize = (store: TokenStore) => store.getBaseFontSize();
export function useBaseFontSize(): [number, (v: number) => void] {
  const value = useTokenSnapshot(selectBaseFontSize);
  const { setBaseFontSize } = useTokenActions();
  return [value, setBaseFontSize];
}

const selectSets = (store: TokenStore) => store.getSets();
export function useTokenSets(): ReadonlyMap<string, MaterializedTokenSet> {
  return useTokenSnapshot(selectSets);
}

export function useOrderedSets(): readonly MaterializedTokenSet[] {
  const setOrder = useSetOrder();
  const sets = useTokenSets();
  return useMemo(
    () =>
      setOrder
        .map((id) => sets.get(id))
        .filter((s): s is MaterializedTokenSet => !!s),
    [setOrder, sets],
  );
}

export function useTokenSet(setId: string): MaterializedTokenSet | undefined {
  const selector = useCallback(
    (store: TokenStore) => store.getSet(setId),
    [setId],
  );
  return useTokenSnapshot(selector);
}

export type TokenAtPathLookup =
  | Extract<TokenPathResult, { readonly kind: 'Missing' | 'TokenNameConflict' }>
  | (Extract<TokenPathResult, { readonly kind: 'Found' }> & {
      readonly token: Token;
    });

/** Canonical reactive visible-path lookup; never selects by object iteration order. */
export function useTokenAtPath(
  setId: string,
  path: string | null,
): TokenAtPathLookup {
  const selector = useCallback(
    (store: TokenStore): TokenAtPathLookup => {
      if (path === null)
        return freezePublicResult({ kind: 'Missing', setId, path: '' });
      const located = store.getTokenAtPath(setId, path);
      if (located.kind !== 'Found') return located;
      const token = store.getToken(located.tokenId);
      return token
        ? freezePublicResult({ ...located, token })
        : freezePublicResult({ kind: 'Missing', setId, path });
    },
    [path, setId],
  );
  return useTokenSnapshot(selector);
}

export type TokenByIdLookup =
  | { readonly kind: 'Missing'; readonly tokenId: TokenId | null }
  | (Extract<TokenLocationResult, { readonly kind: 'Found' }> & {
      readonly token: Token;
    })
  | Extract<TokenLocationResult, { readonly kind: 'TokenLocationConflict' }>;

/** Canonical reactive identity lookup; never falls back to a visible path. */
export function useTokenById(tokenId: TokenId | null): TokenByIdLookup {
  const selector = useCallback(
    (store: TokenStore): TokenByIdLookup => {
      if (tokenId === null)
        return freezePublicResult({ kind: 'Missing', tokenId });
      const located = store.getTokenLocation(tokenId);
      if (located.kind !== 'Found') return located;
      const token = store.getToken(tokenId);
      return token
        ? freezePublicResult({ ...located, token })
        : freezePublicResult({
            kind: 'TokenLocationConflict',
            tokenId,
            locations: [located.location],
          });
    },
    [tokenId],
  );
  return useTokenSnapshot(selector);
}

/**
 * Canonical Token Theme reads.
 *
 * The Token Theme model is owned by the workspace document's `TokenThemeStore`;
 * these hooks are the only way product components reach it, so no component
 * imports a store. They ride the token-store version counter because every
 * Token Theme write lands in those same Yjs records.
 */
const selectTokenThemes = (_store: TokenStore, doc: WorkspaceDoc) =>
  doc.tokenThemeStore.getTokenThemes();
export function useTokenThemes(): ReadonlyMap<string, TokenTheme> {
  return useTokenSnapshot(selectTokenThemes);
}

const selectTokenThemeGroups = (_store: TokenStore, doc: WorkspaceDoc) =>
  doc.tokenThemeStore.getGroups();
export function useTokenThemeGroups(): ReadonlyMap<string, TokenThemeGroup> {
  return useTokenSnapshot(selectTokenThemeGroups);
}

const selectActiveTokenThemes = (_store: TokenStore, doc: WorkspaceDoc) =>
  doc.tokenThemeStore.getActiveTokenThemes();
/** One active Token Theme per Token Theme Group; groups with no selection are absent. */
export function useActiveTokenThemes(): ReadonlyMap<string, string> {
  return useTokenSnapshot(selectActiveTokenThemes);
}

const selectSetOrder = (store: TokenStore) => [...store.getSetOrder()];
export function useSetOrder(): readonly string[] {
  return useTokenSnapshot(selectSetOrder);
}

const selectSetStatuses = (store: TokenStore) => {
  const statuses = new Map<string, SetStatus>();
  for (const setId of store.getSetOrder()) {
    statuses.set(setId, store.getTokenSetStatus(setId));
  }
  return statuses;
};
export function useSetStatuses(): ReadonlyMap<string, SetStatus> {
  return useTokenSnapshot(selectSetStatuses);
}

/**
 * Effective Token definitions available to aliases/autocomplete. Each path
 * appears exactly once, owned by the winning enabled or Reference-only Set in
 * the supplied cascade (global when no context is provided).
 */
export function useParticipatingTokenSets(
  context?: ReadonlyMap<string, Token>,
): ReadonlyMap<string, MaterializedTokenSet> {
  const selector = useCallback(
    (store: TokenStore) => selectParticipatingTokenSets(store, context),
    [context],
  );
  return useTokenSnapshot(selector);
}

function selectParticipatingTokenSets(
  store: TokenStore,
  context = store.getFlatContext(),
): ReadonlyMap<string, MaterializedTokenSet> {
  const groups = new Map<
    string,
    { readonly name: string; readonly tokens: Map<TokenId, MaterializedToken> }
  >();
  const sets = store.getSets();
  for (const setId of store.getSetOrder()) {
    const set = sets.get(setId);
    if (set) groups.set(setId, { name: set.name, tokens: new Map() });
  }
  for (const token of context.values()) {
    if (
      token.id === undefined ||
      token.setId === undefined ||
      token.path === undefined
    ) {
      continue;
    }
    groups.get(token.setId)?.tokens.set(token.id, {
      ...token,
      id: token.id,
      setId: token.setId,
      path: token.path,
    });
  }
  return new Map(
    [...groups]
      .filter(([, group]) => group.tokens.size > 0)
      .map(([setId, group]) => [
        setId,
        { id: setId, name: group.name, tokens: group.tokens },
      ]),
  );
}

/** Effective paths exposed by enabled Sets to direct Property pickers. */
export function useEnabledTokenPaths(): ReadonlySet<string> {
  return useTokenSnapshot((store) => store.getEnabledPaths());
}

export function useNodeHasUnresolvedBinding(path: string | undefined): boolean {
  const selector = useCallback(
    (store: TokenStore) => (path ? !store.getEnabledPaths().has(path) : false),
    [path],
  );
  return useTokenSnapshot(selector);
}
