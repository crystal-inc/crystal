/**
 * Variable authoring surface ops — the seven canonical mutations over the
 * `VariableStore` (sets, variables, collections, modes, active modes). Every
 * write receives the expiring variable capability from one labeled workspace
 * action; no operation opens an ambient/nested atomic boundary.
 */
import type {
  CreateVariableSetInput,
  SetVariableInput,
  RemoveVariableInput,
  RenameVariableInput,
  CreateVariableCollectionInput,
  AddVariableModeInput,
  SetActiveVariableModeInput,
} from '@repo/workspace/operations';
import type {
  VariableStore,
  VariableCollectionCreateResult,
  VariableModeCreateResult,
  VariableRemoveResult,
  VariableRenameResult,
  VariableSetCreateResult,
  VariableWriteResult,
} from '@repo/engine/variables';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

// ── createVariableSet ──────────────────────────────────────────────────────

async function _createVariableSet(
  store: VariableStore,
  input: CreateVariableSetInput,
): Promise<VariableAuthoringResult> {
  try {
    const result = store.addSet(input.set);
    if (!result.ok) return mutationFailure('create-set-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'create-set-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Adds a variable set to the store. */
export async function createVariableSet(input: CreateVariableSetInput): Promise<VariableAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Create variable set', (mutation) =>
    _createVariableSet(mutation.variables(), input),
  );
}

// ── setVariable ────────────────────────────────────────────────────────────

async function _setVariable(
  store: VariableStore,
  input: SetVariableInput,
): Promise<VariableAuthoringResult> {
  try {
    const result = store.setVariable(input.setId, input.variableId, {
      ...input.variable,
      id: input.variableId,
      setId: input.setId,
      path: input.path,
    });
    if (!result.ok) return mutationFailure('set-variable-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'set-variable-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Writes a variable at `path` inside `setId` (creates or replaces). */
export async function setVariable(input: SetVariableInput): Promise<VariableAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Set variable', (mutation) =>
    _setVariable(mutation.variables(), input),
  );
}

// ── removeVariable ─────────────────────────────────────────────────────────

async function _removeVariable(
  store: VariableStore,
  input: RemoveVariableInput,
): Promise<VariableAuthoringResult> {
  try {
    const result = store.removeVariable(input.variableId);
    if (result.kind !== 'Found') {
      return {
        ok: false,
        error: {
          code: 'remove-variable-failed',
          message: formatVariableLookupFailure(result),
          cause: result,
        },
      };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'remove-variable-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Removes the variable at `path` inside `setId`. */
export async function removeVariable(input: RemoveVariableInput): Promise<VariableAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Remove variable', (mutation) =>
    _removeVariable(mutation.variables(), input),
  );
}

// ── renameVariable ─────────────────────────────────────────────────────────

async function _renameVariable(
  store: VariableStore,
  input: RenameVariableInput,
): Promise<VariableAuthoringResult> {
  try {
    const result = store.renameVariable(
      input.variableId,
      input.oldPath,
      input.newPath,
    );
    if (!result.ok) {
      return mutationFailure(
        result.reason === 'VariableNameConflict' ? 'rename-conflict' : 'rename-variable-failed',
        result,
      );
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'rename-variable-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Moves a variable from `oldPath` to `newPath` inside `setId`. Surfaces the
 * store's `{ conflict }` result as a `rename-conflict` failure (the store
 * leaves both paths untouched in that case). Consumer rewriting (other
 * variables' refs + node bindings) is NOT performed here — that's the separate
 * `renameVariableWithConsumers` operation.
 */
export async function renameVariable(input: RenameVariableInput): Promise<VariableAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Rename variable', (mutation) =>
    _renameVariable(mutation.variables(), input),
  );
}

function mutationFailure(
  code: VariableMutationErrorCode,
  result: VariableMutationFailure,
): VariableAuthoringResult {
  return {
    ok: false,
    error: { code, message: formatVariableMutationFailure(result), cause: result },
  };
}

type VariableMutationErrorCode =
  | 'create-set-failed'
  | 'set-variable-failed'
  | 'rename-conflict'
  | 'rename-variable-failed'
  | 'create-collection-failed'
  | 'add-mode-failed';

type VariableAuthoringErrorCode =
  | VariableMutationErrorCode
  | 'remove-variable-failed'
  | 'set-active-mode-failed'
  | 'no-doc';

type VariableMutationResult =
  | VariableSetCreateResult
  | VariableWriteResult
  | VariableRenameResult
  | VariableCollectionCreateResult
  | VariableModeCreateResult;

type VariableMutationFailure = Extract<VariableMutationResult, { readonly ok: false }>;
type VariableLookupFailure = Exclude<VariableRemoveResult, { readonly kind: 'Found' }>;

export type VariableAuthoringResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: VariableAuthoringErrorCode;
        readonly message: string;
        readonly cause?: VariableMutationFailure | VariableLookupFailure;
      };
    };

function formatVariableMutationFailure(failure: VariableMutationFailure): string {
  switch (failure.reason) {
    case 'VariableNameConflict':
    case 'VariableSetNameConflict':
    case 'VariableCollectionNameConflict':
    case 'VariableModeNameConflict':
      return `${failure.reason}: ${failure.conflictingIds.join(', ')}`;
    case 'InvalidName':
      return `${failure.reason}: ${failure.validationError}`;
    case 'Missing':
    case 'VariableLocationConflict':
    case 'StaleSource':
    case 'DestinationMissing':
      return failure.reason;
    default:
      return assertNever(failure);
  }
}

function formatVariableLookupFailure(failure: VariableLookupFailure): string {
  switch (failure.kind) {
    case 'Missing':
      return `${failure.kind}: ${failure.variableId}`;
    case 'VariableLocationConflict':
      return `${failure.kind}: ${failure.variableId}`;
    default:
      return assertNever(failure);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled variable failure: ${JSON.stringify(value)}`);
}

// ── createVariableCollection ───────────────────────────────────────────────

async function _createVariableCollection(
  store: VariableStore,
  input: CreateVariableCollectionInput,
): Promise<VariableAuthoringResult> {
  try {
    const result = store.addVariableCollection(input.collection);
    if (!result.ok) return mutationFailure('create-collection-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'create-collection-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Adds a variable collection to the store. */
export async function createVariableCollection(input: CreateVariableCollectionInput): Promise<VariableAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Create collection', (mutation) =>
    _createVariableCollection(mutation.variables(), input),
  );
}

// ── addVariableMode ────────────────────────────────────────────────────────

async function _addVariableMode(
  store: VariableStore,
  input: AddVariableModeInput,
): Promise<VariableAuthoringResult> {
  try {
    const result = store.addVariableMode(input.mode);
    if (!result.ok) return mutationFailure('add-mode-failed', result);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'add-mode-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Adds a variable mode to the store. */
export async function addVariableMode(input: AddVariableModeInput): Promise<VariableAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Add mode', (mutation) =>
    _addVariableMode(mutation.variables(), input),
  );
}

// ── setActiveVariableMode ──────────────────────────────────────────────────

async function _setActiveVariableMode(
  store: VariableStore,
  input: SetActiveVariableModeInput,
): Promise<VariableAuthoringResult> {
  try {
    store.setActiveVariableMode(input.collectionId, input.modeId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { code: 'set-active-mode-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Sets the active mode for a collection (shared theme context). */
export async function setActiveVariableMode(input: SetActiveVariableModeInput): Promise<VariableAuthoringResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Set active mode', (mutation) =>
    _setActiveVariableMode(mutation.variables(), input),
  );
}
