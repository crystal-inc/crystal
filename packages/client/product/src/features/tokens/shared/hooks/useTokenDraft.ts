import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { CreateTokenFailure } from '@repo/workspace';
import {
  validateTokenValue,
  validateName,
  type Token,
  type TokenId,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';
import {
  useTokenActions,
  useTokenAtPath,
  useTokenById,
} from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspacePresence } from '@/features/editor/core/workspace/collaboration/useWorkspacePresence';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { TokenLiveEditSession } from '@/features/editor/core/workspace/projections/TokenLiveEditProjection';
import {
  initialTokenValue,
  firstEmptyValueLabel,
} from '../domain/initialTokenValue';
import { DEFAULT_CREATE_TOKEN_TYPE } from '../domain/tokenTypeGroups';
import { useUsageCount } from './useUsageCount';

/** Engine validators for the typed name + value, in display order. */
function computeValidation(
  isEmpty: boolean,
  name: string,
  type: TokenType,
  value: TokenValue,
): { field: 'name' | 'value'; message: string } | null {
  if (isEmpty) return null;
  const nameCheck = validateName(name);
  if (!nameCheck.ok) return { field: 'name', message: nameCheck.reason };
  // Structural validation allows empty sources; required fields must still
  // be filled, including fields the author clears after receiving defaults.
  const emptySlot = firstEmptyValueLabel(type, value);
  if (emptySlot !== null)
    return { field: 'value', message: `${emptySlot} cannot be empty` };
  const tokenCheck = validateTokenValue(type, value);
  if (!tokenCheck.ok) return { field: 'value', message: tokenCheck.reason };
  return null;
}

interface DraftInit {
  editSetId: string | null;
  editTokenId: TokenId | null;
  editPath: string | null;
  defaultType: TokenType | null;
  /** Group the new Token joins — its path prefix, without a trailing dot. */
  namePrefix?: string | null;
  /** CREATE only: what the value field opens holding instead of the type’s initial value. */
  defaultValue?: TokenValue | null;
}

/** Everything the create/edit form needs — type, fields, derived flags, handlers. */
export interface TokenDraft {
  /** The CONCRETE registry Token type. Fixed in edit mode. */
  type: TokenType;
  // fields
  name: string;
  value: TokenValue;
  description: string;
  updateConsumers: boolean;
  // derived flags
  isEditMode: boolean;
  isEmpty: boolean;
  /** The group the Token is being created into, or null. */
  namePrefix: string | null;
  isDuplicate: boolean;
  validationError: string | null;
  validationField: 'name' | 'value' | null;
  saveError: string | null;
  resolutionError: string | null;
  canSave: boolean;
  showConsentRow: boolean;
  usageTotal: number;
  // handlers
  setName: (name: string) => void;
  setValue: (value: TokenValue) => void;
  /** Validation owned by a field whose visible draft has not been committed yet. */
  setInputError: (fieldId: string, error: string | null) => void;
  setDescription: (description: string) => void;
  /** CREATE mode only (a no-op in edit mode, or for the current type); resets the value to the new type's initial value. */
  setType: (type: TokenType) => void;
  setUpdateConsumers: (updateConsumers: boolean) => void;
  /**
   * Validates against the LATEST value (one committed earlier in the same
   * event included) and writes. `invalid` means nothing was written because the
   * draft cannot be saved as it stands.
   */
  save: () => Promise<{
    invalid?: boolean;
    conflict?: boolean;
    error?: string;
    setId?: string;
    /** CREATE: the path the new Token was written at. */
    path?: string;
    createFailure?: CreateTokenFailure['error'];
  }>;
  /**
   * Settles an EDIT that is still only a preview, because the editor is about
   * to go without an explicit close (re-targeted, or unmounted with its
   * panel): a valid pending change is committed, an invalid one is discarded.
   * Resolves `false` only when the commit failed (the error is shown). Stable
   * across renders — it reads the latest draft from refs. Create mode has
   * nothing previewed and resolves `true`.
   */
  flush: () => Promise<boolean>;
  /**
   * Abandons the draft: the live preview is dropped and every pending change
   * forgotten, so neither an unmount flush nor a later `save()` writes. The
   * spreadsheet's Escape.
   */
  discard: () => void;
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
 * CREATE: the type is seeded by `defaultType` and may be changed with
 * `setType`, which resets the value. A type group's `+` therefore opens the
 * form already on that type.
 *
 * Re-targeting at a different token/type is a REMOUNT: `TokenEditorPopover`'s
 * call sites key it on its target, so this hook re-seeds from `init` naturally
 * (reset-with-key) — there is no imperative reset path.
 */
export function useTokenDraft(
  setId: string | null,
  init: DraftInit,
): TokenDraft {
  const doc = useWorkspaceDoc();
  const presence = useWorkspacePresence();
  const { setToken } = useTokenActions();

  // All state is seeded from `init` at mount; re-targeting is a remount
  // (reset-with-key at the call site), so there's no imperative re-seed.
  const [editPath] = useState<string | null>(init.editPath);
  const [editSetId] = useState<string | null>(init.editSetId);
  const [editTokenId] = useState<TokenId | null>(init.editTokenId);

  const existingLookup = useTokenById(editTokenId);
  const hasExpectedLocation =
    existingLookup.kind === 'Found' &&
    editSetId !== null &&
    existingLookup.location.setId === editSetId &&
    existingLookup.location.path === editPath;
  const existing = hasExpectedLocation ? existingLookup.token : undefined;
  const isEditMode =
    editSetId !== null || editTokenId !== null || editPath !== null;
  const resolutionError = !isEditMode
    ? null
    : existingLookup.kind === 'TokenLocationConflict'
      ? 'The selected Token has conflicting locations. Resolve the conflict before editing.'
      : existingLookup.kind === 'Missing'
        ? 'The selected Token was removed or replaced.'
        : !hasExpectedLocation
          ? 'The selected Token moved while this editor was open.'
          : null;

  // The type a new Token is created AS. Seeded by the trigger (a type's `+`)
  // and changeable in CREATE mode only, where the editor shows a type grid.
  // Edit mode never changes a Token's type: that would replace the Token.
  const [createType, setCreateType] = useState<TokenType>(
    init.defaultType ?? DEFAULT_CREATE_TOKEN_TYPE,
  );

  // `type` is what every downstream field (value input, validation) reads. It
  // is always a concrete registry type: fixed by the record in edit mode, and
  // chosen through `setType` (seeded by `defaultType`) in create mode.
  const type: TokenType = isEditMode
    ? (existing?.type ?? createType)
    : createType;

  /**
   * The group this Token is being created INTO, or null for a Token named from
   * the root.
   *
   * It SEEDS the field rather than sitting beside it: the `+` the user pressed
   * already answers "which group", and typing continues from there the way a
   * path is read. Keeping it out of the field made the group unerasable, which
   * is the wrong trade — someone who pressed the wrong `+`, or who wants this
   * Token one level up, can now just edit the text.
   *
   * So the field holds the WHOLE path, and nothing is joined on at save: a
   * Token's path IS its identity, and there is no second field on the record
   * holding a folder.
   */
  const namePrefix = isEditMode ? null : (init.namePrefix ?? null);

  const initialName =
    existing?.name ?? editPath ?? (namePrefix === null ? '' : `${namePrefix}.`);
  const [name, setName] = useState(initialName);
  const path = name.trim();

  const targetSetId =
    isEditMode && editSetId !== null ? editSetId : (setId ?? '');
  const destinationLookup = useTokenAtPath(targetSetId, path);
  // Existing values and explicit create prefills take precedence over defaults.
  const initialValue =
    existing?.value ?? init.defaultValue ?? initialTokenValue(type);
  const [value, setValue] = useState<TokenValue>(initialValue);
  const [description, setDescription] = useState(existing?.description ?? '');
  const [updateConsumers, setUpdateConsumers] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [inputErrors, setInputErrors] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const inputErrorsRef = useRef(inputErrors);
  const setInputError = useCallback((fieldId: string, error: string | null) => {
    const current = inputErrorsRef.current;
    if ((current.get(fieldId) ?? null) === error) return;
    const next = new Map(current);
    if (error === null) next.delete(fieldId);
    else next.set(fieldId, error);
    inputErrorsRef.current = next;
    setInputErrors(next);
  }, []);
  const liveEditRef = useRef<TokenLiveEditSession | null>(null);
  const pendingCommit = useRef<Promise<boolean> | null>(null);
  const draftRef = useRef({
    name: initialName,
    value: initialValue,
    description: existing?.description ?? '',
    updateConsumers: true,
    dirty: new Set<'path' | 'name' | 'value' | 'description'>(),
  });

  const cancelLiveEdit = useCallback(() => {
    liveEditRef.current?.cancel();
    liveEditRef.current = null;
  }, []);

  /**
   * Whether the LATEST draft (refs, not this render) may be committed. Read at
   * flush time from the store, so it never depends on a stale render.
   */
  const isPendingEditCommittable = useCallback((): boolean => {
    if (inputErrorsRef.current.size > 0) return false;
    if (editSetId === null || editPath === null || editTokenId === null)
      return false;
    const located = doc.tokenStore.getTokenLocation(editTokenId);
    if (
      located.kind !== 'Found' ||
      located.location.setId !== editSetId ||
      located.location.path !== editPath
    )
      return false;
    const stored = doc.tokenStore.getToken(editTokenId);
    if (!stored) return false;
    const draft = draftRef.current;
    const nextPath = draft.name.trim();
    const empty = nextPath === '';
    if (empty) return false;
    if (
      nextPath !== editPath &&
      doc.tokenStore.getTokenAtPath(editSetId, nextPath).kind !== 'Missing'
    )
      return false;
    return (
      computeValidation(empty, draft.name, stored.type, draft.value) === null
    );
  }, [doc, editPath, editSetId, editTokenId]);

  const commitLiveEdit = useCallback(async (): Promise<boolean> => {
    if (pendingCommit.current) return pendingCommit.current;
    const session = liveEditRef.current;
    if (!session) return true;
    liveEditRef.current = null;
    const committing = (async () => {
      try {
        await session.commit('Edit token');
        return true;
      } catch {
        session.cancel();
        setSaveError('Could not save Token');
        return false;
      }
    })();
    pendingCommit.current = committing;
    try {
      return await committing;
    } finally {
      if (pendingCommit.current === committing) pendingCommit.current = null;
    }
  }, []);

  const flush = useCallback(async (): Promise<boolean> => {
    if (pendingCommit.current) return pendingCommit.current;
    if (draftRef.current.dirty.size === 0 || !isPendingEditCommittable()) {
      cancelLiveEdit();
      return true;
    }
    return commitLiveEdit();
  }, [cancelLiveEdit, isPendingEditCommittable, commitLiveEdit]);

  const discard = useCallback(() => {
    draftRef.current.dirty.clear();
    cancelLiveEdit();
  }, [cancelLiveEdit]);

  useMountEffect(() => {
    const unsubscribePage = useActivePageStore.subscribe(() =>
      cancelLiveEdit(),
    );
    const unsubscribeScene = subscribeCurrentLocalScene(
      cancelLiveEdit,
      presence,
    );
    return () => {
      unsubscribePage();
      unsubscribeScene();
      // Unmounting is not "discard": a panel closed or switched with an edit
      // still previewing keeps that edit when it is valid.
      void flush();
    };
  });

  const previewDraft = useCallback(() => {
    if (
      resolutionError ||
      !isEditMode ||
      editSetId === null ||
      editPath === null ||
      editTokenId === null
    )
      return;
    let session = liveEditRef.current;
    if (!session) {
      const localScene = getCurrentLocalScene(presence);
      const pageId = doc
        .getPages()
        .find((page) => localScene?.isBasedOn(page.sceneGraph))?.id;
      session = new TokenLiveEditSession({
        doc,
        presence,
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
      tokenId: editTokenId,
      expectedLocation: { setId: editSetId, path: editPath },
      changes,
      updateConsumers: draft.updateConsumers,
    });
  }, [
    doc,
    presence,
    editPath,
    editSetId,
    editTokenId,
    isEditMode,
    resolutionError,
  ]);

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
    (nextValue: TokenValue) => {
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

  const setDraftType = useCallback(
    (nextType: TokenType) => {
      // Re-choosing the selected type is not a switch: keep what was typed.
      if (isEditMode || nextType === createType) return;
      const initial = initialTokenValue(nextType);
      draftRef.current.value = initial;
      setCreateType(nextType);
      setValue(initial);
      // A failure reported for the previous type no longer describes the draft.
      setSaveError(null);
    },
    [isEditMode, createType],
  );

  const setDraftUpdateConsumers = useCallback(
    (nextUpdateConsumers: boolean) => {
      draftRef.current.updateConsumers = nextUpdateConsumers;
      setUpdateConsumers(nextUpdateConsumers);
      if (draftRef.current.dirty.has('path')) previewDraft();
    },
    [previewDraft],
  );

  // Surface "Update X usages" only when this is a real rename (path changed
  // on an existing token) AND there are consumers to migrate.
  const usage = useUsageCount(editPath ?? '');
  const hasNameChanged = isEditMode && name !== initialName;
  const usageTotal = usage?.total ?? 0;
  const showConsentRow = hasNameChanged && usageTotal > 0;

  const isEmpty = name.trim() === '';
  const isDuplicate =
    !isEmpty && path !== editPath && destinationLookup.kind !== 'Missing';

  // Run engine validators on the typed value + name. Only raw values get
  // range-checked — references and expressions resolve at display time
  // and surface errors via the broken-ref badge. Plain const — the React
  // Compiler memoizes it (a manual useMemo on the derived `type` tripped
  // preserve-manual-memoization).
  const inputError = inputErrors.values().next().value;
  const validation =
    computeValidation(isEmpty, name, type, value) ??
    (inputError === undefined
      ? null
      : { field: 'value' as const, message: inputError });

  const validationError = validation?.message ?? null;
  const validationField = validation?.field ?? null;

  // The type is always concrete, so nothing gates Save on a pending choice.
  const canSave =
    !resolutionError && !isEmpty && !isDuplicate && !validationError;

  const save = useCallback(async (): Promise<{
    /** The draft cannot be saved as it stands; nothing was written. */
    invalid?: boolean;
    conflict?: boolean;
    error?: string;
    setId?: string;
    /** CREATE: the path the new Token was written at. */
    path?: string;
    createFailure?: CreateTokenFailure['error'];
  }> => {
    // The value is read from the draft ref, not this render: a field that
    // commits on Enter (a draft editor) writes the value in the very event
    // that submits, before React has re-rendered. Name and description are
    // pushed on every keystroke, so this render already holds them.
    const latestValue = draftRef.current.value;
    if (inputErrorsRef.current.size > 0) return { invalid: true };
    // An untouched edit has nothing to write, whatever its stored state.
    if (isEditMode && draftRef.current.dirty.size === 0) return {};
    if (
      resolutionError ||
      isEmpty ||
      isDuplicate ||
      computeValidation(isEmpty, name, type, latestValue) !== null
    )
      return { invalid: true };
    setSaveError(null);

    const nextToken: Token = {
      name,
      type,
      value: latestValue,
      description: description.trim() || undefined,
    };

    try {
      if (
        isEditMode &&
        editSetId !== null &&
        editPath !== null &&
        editTokenId !== null
      ) {
        previewDraft();
        if (!(await commitLiveEdit())) return { error: 'Could not save Token' };
      } else {
        const created = await setToken(setId, path, nextToken);
        if (!created.ok) {
          const error = describeCreateTokenFailure(created);
          setSaveError(error);
          return {
            conflict:
              created.error.code === 'create-token-failed' &&
              created.error.cause.reason === 'TokenNameConflict',
            error,
            createFailure: created.error,
          };
        }
        return { setId: created.setId, path };
      }
      return {};
    } catch {
      const error = 'Could not save Token';
      setSaveError(error);
      return { error };
    }
  }, [
    resolutionError,
    isEmpty,
    isDuplicate,
    name,
    // Derived from `name`, so it never goes stale — but it is what the body
    // actually reads, and listing only its source leaves the compiler unable
    // to prove that and unwilling to keep the memo at all.
    path,
    type,
    description,
    isEditMode,
    editSetId,
    editPath,
    editTokenId,
    setId,
    setToken,
    previewDraft,
    commitLiveEdit,
  ]);

  return {
    type,
    name: resolutionError ? (editPath ?? '') : name,
    value: resolutionError ? initialTokenValue(type) : value,
    description: resolutionError ? '' : description,
    updateConsumers,
    isEditMode,
    isEmpty,
    namePrefix,
    isDuplicate,
    validationError,
    validationField,
    saveError,
    resolutionError,
    canSave,
    showConsentRow,
    usageTotal,
    setName: setDraftName,
    setValue: setDraftValue,
    setInputError,
    setDescription: setDraftDescription,
    setType: setDraftType,
    setUpdateConsumers: setDraftUpdateConsumers,
    save,
    flush,
    discard,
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
      return failure.error.cause.reason === 'TokenNameConflict'
        ? 'A Token with this path already exists in the selected Set'
        : 'Could not create Token';
  }
}
