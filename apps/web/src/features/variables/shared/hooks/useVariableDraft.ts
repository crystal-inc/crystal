import { useCallback, useState } from 'react';
import {
  getDefaultVariableValue,
  validateVariableValue,
  validateName,
  GENERAL_TYPE_OPTIONS,
  toggleVariableScopeSelection,
  type Variable,
  type VariableId,
  type VariableScope,
  type VariableType,
  type AnyVariableValue,
  type GeneralTypeOption,
} from '@repo/engine/variables';
import {
  useVariableActions,
  useVariableAtPath,
  useVariableById,
} from '@/features/editor/core/variables';
import { useUsageCount } from './useUsageCount';

/**
 * Find the create-funnel general bucket whose defaultType OR child set covers
 * `type` — so a legacy `defaultType` from the category plus-button seeds the
 * right general selection. Returns undefined for null / unmatched types.
 */
export function findOptionForType(type: VariableType | null): GeneralTypeOption | undefined {
  if (type === null) return undefined;
  return GENERAL_TYPE_OPTIONS.find(
    (o) => o.defaultType === type || o.children.some((c) => c.type === type),
  );
}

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

/** Everything the create/edit form needs — funnel, fields, derived flags, handlers. */
export interface VariableDraft {
  // funnel
  generalKey: string;
  childType: VariableType | null;
  generalOption: GeneralTypeOption;
  resolvedType: VariableType | null;
  type: VariableType;
  // fields
  name: string;
  value: AnyVariableValue;
  description: string;
  scopes: VariableScope[];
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
  selectGeneral: (option: GeneralTypeOption) => void;
  selectChild: (next: VariableType | null) => void;
  setName: (name: string) => void;
  setValue: (value: AnyVariableValue) => void;
  setDescription: (description: string) => void;
  toggleScope: (scope: VariableScope) => void;
  setUpdateConsumers: (updateConsumers: boolean) => void;
  save: () => Promise<{ conflict?: boolean; error?: string }>;
}

/**
 * Create/edit form logic for a variable, decoupled from any specific surface.
 *
 * EDIT mode: the type is FIXED to the existing variable's type — no chooser.
 * CREATE mode: the designer picks a GENERAL bucket (Color / Number / …) and
 * then optionally / mandatorily SPECIALIZES it to a concrete stored type.
 *   - leaf      → stored type = option.defaultType, no specialize step
 *   - umbrella  → stored type = chosen child OR option.defaultType (general)
 *   - grouping  → stored type = chosen child (REQUIRED — Save gated until set)
 *
 * `defaultType` (from the legacy category plus-button, if any) seeds the
 * initial general selection so existing call sites keep their behavior.
 *
 * Re-targeting at a different variable/type is a REMOUNT: `EditVariableModal`'s
 * call sites key it on its target, so this hook re-seeds from `init` naturally
 * (reset-with-key) — there is no imperative reset path.
 */
export function useVariableDraft(setId: string, init: DraftInit): VariableDraft {
  const { setVariable, updateVariableAtomic } = useVariableActions();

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

  const initialGeneral: GeneralTypeOption = isEditMode
    ? GENERAL_TYPE_OPTIONS[0]! // unused in edit mode (chooser hidden)
    : (findOptionForType(init.defaultType) ?? GENERAL_TYPE_OPTIONS[0]!);
  const initialChild: VariableType | null =
    !isEditMode && init.defaultType !== null && initialGeneral.defaultType !== init.defaultType
      ? init.defaultType
      : null;

  const [generalKey, setGeneralKey] = useState(initialGeneral.general);
  const [childType, setChildType] = useState<VariableType | null>(initialChild);

  const generalOption =
    GENERAL_TYPE_OPTIONS.find((o) => o.general === generalKey) ?? initialGeneral;

  // The concrete stored type, resolved from the funnel in create mode. A
  // grouping with no child chosen has no resolved type yet (Save is gated).
  const resolvedType: VariableType | null = isEditMode
    ? (existing?.type ?? null)
    : (childType ?? generalOption.defaultType);

  // `type` is what every downstream field (value input, scoping, validation)
  // reads. It always has a concrete value — falls back to 'color' only while a
  // grouping awaits its child choice (Save is disabled in that window anyway).
  const type: VariableType = resolvedType ?? 'color';

  const initialName = existing?.name ?? editPath ?? '';
  const [name, setName] = useState(initialName);
  const targetSetId = isEditMode && editSetId !== null ? editSetId : setId;
  const destinationLookup = useVariableAtPath(targetSetId, name);
  const [value, setValue] = useState<AnyVariableValue>(
    existing?.value ?? getDefaultVariableValue(type),
  );
  const [description, setDescription] = useState(existing?.description ?? '');
  const [scopes, setScopes] = useState<VariableScope[]>([...(existing?.scopes ?? [])]);
  const [updateConsumers, setUpdateConsumers] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Switch the funnel's general bucket: reset specialization, scopes, AND the
  // value. No useEffect — the reset rides the click handler.
  //   - value: ALWAYS reset to the resolved type's default, falling back to
  //     'color' for a grouping with no child yet (matching the `type` fallback)
  //     so the value input never renders a stale, mismatched shape — e.g. a
  //     typography composite (no `source`) leaking into the color input → crash.
  //   - scopes: cleared because they're type-specific — a stale scope from the
  //     previous type would otherwise persist (and be uneditable) under the new.
  const selectGeneral = useCallback(
    (option: GeneralTypeOption) => {
      if (option.general === generalKey) return;
      setGeneralKey(option.general);
      setChildType(null);
      setScopes([]);
      setValue(getDefaultVariableValue(option.defaultType ?? 'color'));
    },
    [generalKey],
  );

  // Pick (or clear) a specialization. Same reset discipline as selectGeneral.
  const selectChild = useCallback(
    (next: VariableType | null) => {
      setChildType(next);
      setScopes([]);
      setValue(getDefaultVariableValue(next ?? generalOption.defaultType ?? 'color'));
    },
    [generalOption],
  );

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
  // Compiler memoizes it (a manual useMemo on the funnel-derived `type`
  // tripped preserve-manual-memoization).
  const validationError: string | null = computeValidationError(isEmpty, name, type, value);

  // Groupings (Combination / Option) have no generic value — Save stays
  // disabled until a child specialization is chosen (resolvedType becomes
  // non-null). Leaves / umbrellas always have a concrete resolvedType.
  const canSave =
    !resolutionError && !isEmpty && !isDuplicate && !validationError && resolvedType !== null;

  const toggleScope = useCallback((scope: VariableScope) => {
    setScopes((prev) => toggleVariableScopeSelection(prev, scope));
  }, []);

  const save = useCallback(async (): Promise<{
    conflict?: boolean;
    error?: string;
  }> => {
    if (!canSave) return {};
    setSaveError(null);

    const nextVariable: Variable = {
      name,
      type,
      value,
      description: description.trim() || undefined,
      scopes: scopes.length > 0 ? scopes : undefined,
    };

    try {
      if (isEditMode && editSetId !== null && editPath !== null && editVariableId !== null) {
        // Rename (if path changed) + field update in ONE history entry. The
        // consent flag controls whether other variables' refs and node
        // bindings get rewritten to the new path.
        const result = await updateVariableAtomic({
          variableId: editVariableId,
          setId: editSetId,
          expectedPath: editPath,
          newPath: name,
          variable: nextVariable,
          opts: { updateConsumers },
        });
        if (result.conflict) {
          const error = 'A variable already uses that path';
          setSaveError(error);
          return { conflict: true, error };
        }
      } else {
        await setVariable(setId, name, nextVariable);
      }
      return {};
    } catch {
      const error = 'Could not save variable';
      setSaveError(error);
      return { error };
    }
  }, [
    canSave,
    name,
    type,
    value,
    description,
    scopes,
    isEditMode,
    editSetId,
    editPath,
    editVariableId,
    updateConsumers,
    setId,
    setVariable,
    updateVariableAtomic,
  ]);

  return {
    generalKey,
    childType,
    generalOption,
    resolvedType,
    type,
    name: resolutionError ? (editPath ?? '') : name,
    value: resolutionError ? getDefaultVariableValue(type) : value,
    description: resolutionError ? '' : description,
    scopes: resolutionError ? [] : scopes,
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
    selectGeneral,
    selectChild,
    setName,
    setValue,
    setDescription,
    toggleScope,
    setUpdateConsumers,
    save,
  };
}
