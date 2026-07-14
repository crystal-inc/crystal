/**
 * Variable authoring surface ops — the seven canonical mutations over the
 * `VariableStore` (sets, variables, collections, modes, active modes). Unlike
 * the scene-mutation ops these reach into `doc.variableStore` rather than the
 * active page's SceneGraph; the `_op`/`op` split is otherwise identical to
 * `updateComponent.ts`. Each `op` opens its own labeled `doc.atomic(...)` so a
 * single authoring action is one undo entry.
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
import type { WorkspaceDoc } from '@repo/workspace';
import type {
  VariableCollectionCreateResult,
  VariableModeCreateResult,
  VariableRemoveResult,
  VariableRenameResult,
  VariableSetCreateResult,
  VariableWriteResult,
} from '@repo/engine/variables';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

// ── createVariableSet ──────────────────────────────────────────────────────

async function _createVariableSet(doc: WorkspaceDoc, input: CreateVariableSetInput): Promise<VariableAuthoringResult> {
  try {
    const result = doc.variableStore.addSet(input.set);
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
  return doc.atomic('Create variable set', () => _createVariableSet(doc, input));
}

// ── setVariable ────────────────────────────────────────────────────────────

async function _setVariable(doc: WorkspaceDoc, input: SetVariableInput): Promise<VariableAuthoringResult> {
  try {
    const result = doc.variableStore.setVariable(input.setId, input.variableId, {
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
  return doc.atomic('Set variable', () => _setVariable(doc, input));
}

// ── removeVariable ─────────────────────────────────────────────────────────

async function _removeVariable(doc: WorkspaceDoc, input: RemoveVariableInput): Promise<VariableAuthoringResult> {
  try {
    const result = doc.variableStore.removeVariable(input.variableId);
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
  return doc.atomic('Remove variable', () => _removeVariable(doc, input));
}

// ── renameVariable ─────────────────────────────────────────────────────────

async function _renameVariable(doc: WorkspaceDoc, input: RenameVariableInput): Promise<VariableAuthoringResult> {
  try {
    const result = doc.variableStore.renameVariable(input.variableId, input.oldPath, input.newPath);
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
  return doc.atomic('Rename variable', () => _renameVariable(doc, input));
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

async function _createVariableCollection(doc: WorkspaceDoc, input: CreateVariableCollectionInput): Promise<VariableAuthoringResult> {
  try {
    const result = doc.variableStore.addVariableCollection(input.collection);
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
  return doc.atomic('Create collection', () => _createVariableCollection(doc, input));
}

// ── addVariableMode ────────────────────────────────────────────────────────

async function _addVariableMode(doc: WorkspaceDoc, input: AddVariableModeInput): Promise<VariableAuthoringResult> {
  try {
    const result = doc.variableStore.addVariableMode(input.mode);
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
  return doc.atomic('Add mode', () => _addVariableMode(doc, input));
}

// ── setActiveVariableMode ──────────────────────────────────────────────────

async function _setActiveVariableMode(doc: WorkspaceDoc, input: SetActiveVariableModeInput): Promise<VariableAuthoringResult> {
  try {
    doc.variableStore.setActiveVariableMode(input.collectionId, input.modeId);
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
  return doc.atomic('Set active mode', () => _setActiveVariableMode(doc, input));
}
