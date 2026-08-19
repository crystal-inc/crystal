/**
 * Token authoring surface ops — the seven canonical mutations over the
 * `TokenStore` (sets, tokens, collections, modes, active modes). Every
 * write receives the expiring token capability from one labeled workspace
 * action; no operation opens an ambient/nested atomic boundary.
 */
import type {
  CreateTokenSetInput,
  SetTokenInput,
  RemoveTokenInput,
  RenameTokenInput,
  CreateTokenThemeGroupInput,
  AddTokenThemeInput,
  SetActiveTokenThemeInput,
} from '@repo/workspace/operations';
import type {
  TokenStore,
  TokenThemeGroupRecordCreateResult,
  TokenThemeRecordCreateResult,
  TokenRemoveResult,
  TokenRenameResult,
  TokenSetCreateResult,
  TokenWriteResult,
} from '@repo/engine/tokens';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

// ── createTokenSet ──────────────────────────────────────────────────────

async function _createTokenSet(
  store: TokenStore,
  input: CreateTokenSetInput,
): Promise<TokenAuthoringResult> {
  try {
    const result = store.addSet(input.set);
    if (!result.ok) return mutationFailure('create-set-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'create-set-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Adds a token set to the store. */
export async function createTokenSet(input: CreateTokenSetInput): Promise<TokenAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Create token set', (mutation) =>
    _createTokenSet(mutation.tokens(), input),
  );
}

// ── setToken ────────────────────────────────────────────────────────────

async function _setToken(
  store: TokenStore,
  input: SetTokenInput,
): Promise<TokenAuthoringResult> {
  try {
    const result = store.setToken(input.setId, input.tokenId, {
      ...input.token,
      id: input.tokenId,
      setId: input.setId,
      path: input.path,
    });
    if (!result.ok) return mutationFailure('set-token-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'set-token-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Writes a token at `path` inside `setId` (creates or replaces). */
export async function setToken(input: SetTokenInput): Promise<TokenAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Set token', (mutation) =>
    _setToken(mutation.tokens(), input),
  );
}

// ── removeToken ─────────────────────────────────────────────────────────

async function _removeToken(
  store: TokenStore,
  input: RemoveTokenInput,
): Promise<TokenAuthoringResult> {
  try {
    const result = store.removeToken(input.tokenId);
    if (result.kind !== 'Found') {
      return {
        ok: false,
        error: {
          code: 'remove-token-failed',
          message: formatTokenLookupFailure(result),
          cause: result,
        },
      };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'remove-token-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Removes the token at `path` inside `setId`. */
export async function removeToken(input: RemoveTokenInput): Promise<TokenAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Remove token', (mutation) =>
    _removeToken(mutation.tokens(), input),
  );
}

// ── renameToken ─────────────────────────────────────────────────────────

async function _renameToken(
  store: TokenStore,
  input: RenameTokenInput,
): Promise<TokenAuthoringResult> {
  try {
    const result = store.renameToken(
      input.tokenId,
      input.oldPath,
      input.newPath,
    );
    if (!result.ok) {
      return mutationFailure(
        result.reason === 'TokenNameConflict' ? 'rename-conflict' : 'rename-token-failed',
        result,
      );
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'rename-token-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Moves a token from `oldPath` to `newPath` inside `setId`. Surfaces the
 * store's `{ conflict }` result as a `rename-conflict` failure (the store
 * leaves both paths untouched in that case). Consumer rewriting (other
 * tokens' refs + node bindings) is NOT performed here — that's the separate
 * `renameTokenWithConsumers` operation.
 */
export async function renameToken(input: RenameTokenInput): Promise<TokenAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Rename token', (mutation) =>
    _renameToken(mutation.tokens(), input),
  );
}

function mutationFailure(
  code: TokenMutationErrorCode,
  result: TokenMutationFailure,
): TokenAuthoringResult {
  return {
    ok: false,
    error: { code, message: formatTokenMutationFailure(result), cause: result },
  };
}

type TokenMutationErrorCode =
  | 'create-set-failed'
  | 'set-token-failed'
  | 'rename-conflict'
  | 'rename-token-failed'
  | 'create-collection-failed'
  | 'add-mode-failed';

type TokenAuthoringErrorCode =
  | TokenMutationErrorCode
  | 'remove-token-failed'
  | 'set-active-mode-failed'
  | 'no-doc';

type TokenMutationResult =
  | TokenSetCreateResult
  | TokenWriteResult
  | TokenRenameResult
  | TokenThemeGroupRecordCreateResult
  | TokenThemeRecordCreateResult;

type TokenMutationFailure = Extract<TokenMutationResult, { readonly ok: false }>;
type TokenLookupFailure = Exclude<TokenRemoveResult, { readonly kind: 'Found' }>;

export type TokenAuthoringResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: TokenAuthoringErrorCode;
        readonly message: string;
        readonly cause?: TokenMutationFailure | TokenLookupFailure;
      };
    };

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
    default:
      return assertNever(failure);
  }
}

function formatTokenLookupFailure(failure: TokenLookupFailure): string {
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

// ── createTokenThemeGroup ───────────────────────────────────────────────

async function _createThemeGroup(
  store: TokenStore,
  input: CreateTokenThemeGroupInput,
): Promise<TokenAuthoringResult> {
  try {
    const result = store.addTokenThemeGroup(input.themeGroup);
    if (!result.ok) return mutationFailure('create-collection-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'create-collection-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Adds a token collection to the store. */
export async function createTokenThemeGroup(input: CreateTokenThemeGroupInput): Promise<TokenAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Create collection', (mutation) =>
    _createThemeGroup(mutation.tokens(), input),
  );
}

// ── addTokenTheme ────────────────────────────────────────────────────────

async function _addTheme(
  store: TokenStore,
  input: AddTokenThemeInput,
): Promise<TokenAuthoringResult> {
  try {
    const result = store.addTokenTheme(input.theme);
    if (!result.ok) return mutationFailure('add-mode-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'add-mode-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Adds a token mode to the store. */
export async function addTokenTheme(input: AddTokenThemeInput): Promise<TokenAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Add mode', (mutation) =>
    _addTheme(mutation.tokens(), input),
  );
}

// ── setActiveTokenTheme ──────────────────────────────────────────────────

async function _setActiveTheme(
  store: TokenStore,
  input: SetActiveTokenThemeInput,
): Promise<TokenAuthoringResult> {
  try {
    store.setActiveTokenTheme(input.themeGroupId, input.themeId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'set-active-mode-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Sets the active mode for a collection (shared theme context). */
export async function setActiveTokenTheme(input: SetActiveTokenThemeInput): Promise<TokenAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Set active mode', (mutation) =>
    _setActiveTheme(mutation.tokens(), input),
  );
}
