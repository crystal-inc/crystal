import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { CreateTokenFailure } from '@repo/workspace';
import {
  getDefaultVariableValue,
  validateVariableValue,
  validateName,
  type Variable,
  type VariableId,
  type VariableType,
  type AnyVariableValue,
} from '@repo/engine/variables';
import {
  useVariableActions,
  useVariableAtPath,
  useVariableById,
} from '@/features/editor/core/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { VariableLiveEditSession } from '@/features/editor/core/workspace/projections/VariableLiveEditProjection';
import { DEFAULT_CREATE_TOKEN_TYPE } from '../domain/tokenTypeGroups';
import { useUsageCount } from './useUsageCount';

/** Engine validators for the typed name + value, in display order. */
export function computeValidationError(
  isEmpty: boolean,
  name: string,
  type: VariableType,
  value: AnyVariableValue,
): string | null {
  if (isEmpty) return null;
  const nameCheck = validateName(name);
  if (!nameCheck.ok) return nameCheck.reason;
  const tokenCheck = validateVariableValue(type, value);
  if (!tokenCheck.ok) return tokenCheck.reason;
  return null;
}

interface DraftInit {
  editSetId: string | null;
  editVariableId: VariableId | null;
  editPath: string | null;
  defaultType: VariableType | null;
}

/** Everything the create/edit form needs — type, fields, derived flags, handlers. */
export interface VariableDraft {
  /** The CONCRETE registry Token type. Fixed in edit mode. */
  type: VariableType;
  // fields
  name: string;
  value: AnyVariableValue;
  description: string;
  updateConsumers: boolean;
  // derived flags
  isEditMode: boolean;
  isEmpty: boolean;
  isDuplicate: boolean;
  validationError: string | null;
  saveError: string | null;
  resolutionError: string | null;
  canSave: boolean;
  showConsentRow: boolean;
  usageTotal: number;
  // handlers
  setType: (next: VariableType) => void;
  setName: (name: string) => void;
  setValue: (value: AnyVariableValue) => void;
  setDescription: (description: string) => void;
  setUpdateConsumers: (updateConsumers: boolean) => void;
  save: () => Promise<{
    conflict?: boolean;
    error?: string;
    setId?: string;
    createFailure?: CreateTokenFailure['error'];
  }>;
}

/**
 * Create/edit form logic for a Token, decoupled from any specific surface.
 *
 * EDIT mode: the type is FIXED to the existing Token's type — no chooser.
 * CREATE mode: the designer picks one CONCRETE type from the engine registry.
 * There is no general/amateur funnel and no scope selection: the registry is
 * the only type vocabulary, and a Token's applicability comes from its type's
 * Property contract, never from a stored scope.
 *
 * `defaultType` seeds the initial selection, so a type group's `+` opens the
 * form already on that type.
 *
 * Re-targeting at a different variable/type is a REMOUNT: `EditVariableModal`'s
 * call sites key it on its target, so this hook re-seeds from `init` naturally
 * (reset-with-key) — there is no imperative reset path.
 */
export function useVariableDraft(
  setId: string | null,
  init: DraftInit,
): VariableDraft {
  const doc = useWorkspaceDoc();
  const { setVariable } = useVariableActions();

  // All state is seeded from `init` at mount; re-targeting is a remount
  // (reset-with-key at the call site), so there's no imperative re-seed.
  const [editPath] = useState<string | null>(init.editPath);
  const [editSetId] = useState<string | null>(init.editSetId);
  const [editVariableId] = useState<VariableId | null>(init.editVariableId);

  const existingLookup = useVariableById(editVariableId);
  const hasExpectedLocation =
    existingLookup.kind === 'Found' &&
    editSetId !== null &&
    existingLookup.location.setId === editSetId &&
    existingLookup.location.path === editPath;
  const existing = hasExpectedLocation ? existingLookup.variable : undefined;
  const isEditMode = editSetId !== null || editVariableId !== null || editPath !== null;
  const resolutionError = !isEditMode
    ? null
    : existingLookup.kind === 'VariableLocationConflict'
      ? 'The selected variable has conflicting locations. Resolve the conflict before editing.'
      : existingLookup.kind === 'Missing'
        ? 'The selected variable was removed or replaced.'
        : !hasExpectedLocation
          ? 'The selected variable moved while this editor was open.'
          : null;

  const [createType, setCreateType] = useState<VariableType>(
    init.defaultType ?? DEFAULT_CREATE_TOKEN_TYPE,
  );

  // `type` is what every downstream field (value input, validation) reads. It
  // is always a concrete registry type: fixed by the record in edit mode, and
  // chosen from the registry catalog in create mode.
  const type: VariableType = isEditMode
    ? (existing?.type ?? createType)
    : createType;

  const initialName = existing?.name ?? editPath ?? '';
  const [name, setName] = useState(initialName);
  const targetSetId = isEditMode && editSetId !== null ? editSetId : (setId ?? '');
  const destinationLookup = useVariableAtPath(targetSetId, name);
  const [value, setValue] = useState<AnyVariableValue>(
    existing?.value ?? getDefaultVariableValue(type),
  );
  const [description, setDescription] = useState(existing?.description ?? '');
  const [updateConsumers, setUpdateConsumers] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const liveEditRef = useRef<VariableLiveEditSession | null>(null);
  const draftRef = useRef({
    name: initialName,
    value: existing?.value ?? getDefaultVariableValue(type),
    description: existing?.description ?? '',
    updateConsumers: true,
    dirty: new Set<'path' | 'name' | 'value' | 'description'>(),
  });

  const cancelLiveEdit = useCallback(() => {
    liveEditRef.current?.cancel();
    liveEditRef.current = null;
  }, []);

  useMountEffect(() => {
    const unsubscribePage = useActivePageStore.subscribe(() =>
      cancelLiveEdit(),
    );
    const unsubscribeScene = subscribeCurrentLocalScene(cancelLiveEdit);
    return () => {
      unsubscribePage();
      unsubscribeScene();
      cancelLiveEdit();
    };
  });

  const previewDraft = useCallback(() => {
    if (
      resolutionError ||
      !isEditMode ||
      editSetId === null ||
      editPath === null ||
      editVariableId === null
    )
      return;
    let session = liveEditRef.current;
    if (!session) {
      const localScene = getCurrentLocalScene();
      const pageId = useActivePageStore.getState().activePageId;
      session = new VariableLiveEditSession({
        doc,
        ...(localScene && pageId ? { localScene, pageId } : {}),
      });
      session.begin();
      liveEditRef.current = session;
    }
    const draft = draftRef.current;
    const changes: Record<string, unknown> = {};
    if (draft.dirty.has('path')) changes.path = draft.name;
    if (draft.dirty.has('name')) changes.name = draft.name;
    if (draft.dirty.has('value')) changes.value = draft.value;
    if (draft.dirty.has('description')) {
      changes.description = draft.description.trim() || undefined;
    }
    session.preview({
      variableId: editVariableId,
      expectedLocation: { setId: editSetId, path: editPath },
      changes,
      updateConsumers: draft.updateConsumers,
    });
  }, [doc, editPath, editSetId, editVariableId, isEditMode, resolutionError]);

  const setDraftName = useCallback(
    (nextName: string) => {
      draftRef.current.name = nextName;
      draftRef.current.dirty.add('path');
      draftRef.current.dirty.add('name');
      setName(nextName);
      previewDraft();
    },
    [previewDraft],
  );

  const setDraftValue = useCallback(
    (nextValue: AnyVariableValue) => {
      draftRef.current.value = nextValue;
      draftRef.current.dirty.add('value');
      setValue(nextValue);
      previewDraft();
    },
    [previewDraft],
  );

  const setDraftDescription = useCallback(
    (nextDescription: string) => {
      draftRef.current.description = nextDescription;
      draftRef.current.dirty.add('description');
      setDescription(nextDescription);
      previewDraft();
    },
    [previewDraft],
  );

  const setDraftUpdateConsumers = useCallback(
    (nextUpdateConsumers: boolean) => {
      draftRef.current.updateConsumers = nextUpdateConsumers;
      setUpdateConsumers(nextUpdateConsumers);
      if (draftRef.current.dirty.has('path')) previewDraft();
    },
    [previewDraft],
  );

  // Choose a concrete registry type. The value ALWAYS resets to that type's
  // registry default, so the value input never renders a stale, mismatched
  // shape — e.g. a typography composite (no `source`) leaking into the color
  // input. No useEffect: the reset rides the change handler.
  const setType = useCallback((next: VariableType) => {
    setCreateType(next);
    setValue(getDefaultVariableValue(next));
  }, []);

  // Surface "Update X usages" only when this is a real rename (path changed
  // on an existing variable) AND there are consumers to migrate.
  const usage = useUsageCount(editPath ?? '');
  const hasNameChanged = isEditMode && name !== initialName;
  const usageTotal = usage?.total ?? 0;
  const showConsentRow = hasNameChanged && usageTotal > 0;

  const isEmpty = name.trim() === '';
  const isDuplicate = !isEmpty && name !== editPath && destinationLookup.kind !== 'Missing';

  // Run engine validators on the typed value + name. Only raw values get
  // range-checked — references and expressions resolve at display time
  // and surface errors via the broken-ref badge. Plain const — the React
  // Compiler memoizes it (a manual useMemo on the derived `type` tripped
  // preserve-manual-memoization).
  const validationError: string | null = computeValidationError(isEmpty, name, type, value);

  // The type is always concrete, so nothing gates Save on a pending choice.
  const canSave =
    !resolutionError && !isEmpty && !isDuplicate && !validationError;

  const save = useCallback(async (): Promise<{
    conflict?: boolean;
    error?: string;
    setId?: string;
    createFailure?: CreateTokenFailure['error'];
  }> => {
    if (!canSave) return {};
    setSaveError(null);

    const nextVariable: Variable = {
      name,
      type,
      value,
      description: description.trim() || undefined,
    };

    try {
      if (
        isEditMode &&
        editSetId !== null &&
        editPath !== null &&
        editVariableId !== null
      ) {
        if (draftRef.current.dirty.size === 0) return {};
        previewDraft();
        const session = liveEditRef.current;
        liveEditRef.current = null;
        await session?.commit('Edit variable');
      } else {
        const created = await setVariable(setId, name, nextVariable);
        if (!created.ok) {
          const error = describeCreateTokenFailure(created);
          setSaveError(error);
          return {
            conflict:
              created.error.code === 'create-token-failed' &&
              created.error.cause.reason === 'VariableNameConflict',
            error,
            createFailure: created.error,
          };
        }
        return { setId: created.setId };
      }
      return {};
    } catch {
      const error = 'Could not save Token';
      setSaveError(error);
      return { error };
    }
  }, [
    canSave,
    name,
    type,
    value,
    description,
    isEditMode,
    editSetId,
    editPath,
    editVariableId,
    setId,
    setVariable,
    previewDraft,
  ]);

  return {
    type,
    name: resolutionError ? (editPath ?? '') : name,
    value: resolutionError ? getDefaultVariableValue(type) : value,
    description: resolutionError ? '' : description,
    updateConsumers,
    isEditMode,
    isEmpty,
    isDuplicate,
    validationError,
    saveError,
    resolutionError,
    canSave,
    showConsentRow,
    usageTotal,
    setType,
    setName: setDraftName,
    setValue: setDraftValue,
    setDescription: setDraftDescription,
    setUpdateConsumers: setDraftUpdateConsumers,
    save,
  };
}

function describeCreateTokenFailure(failure: CreateTokenFailure): string {
  switch (failure.error.code) {
    case 'missing-set':
      return 'The selected Set no longer exists';
    case 'global-set-conflict':
      return 'More than one Global Set exists';
    case 'create-set-failed':
      return 'Could not create the Global Set';
    case 'create-token-failed':
      return failure.error.cause.reason === 'VariableNameConflict'
        ? 'A Token with this path already exists in the selected Set'
        : 'Could not create Token';
  }
}
