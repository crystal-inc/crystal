import { useCallback, useState } from 'react';
import {
  getDefaultVariableValue,
  validateVariableValue,
  validateName,
  GENERAL_TYPE_OPTIONS,
  type Variable,
  type VariableType,
  type AnyVariableValue,
  type GeneralTypeOption,
} from '@repo/engine/variables';
import { useVariableSet, useVariableActions } from '@/features/editor/core/variables';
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
  scopes: string[];
  updateConsumers: boolean;
  // derived flags
  isEditMode: boolean;
  isEmpty: boolean;
  isDuplicate: boolean;
  validationError: string | null;
  canSave: boolean;
  showConsentRow: boolean;
  usageTotal: number;
  // handlers
  selectGeneral: (option: GeneralTypeOption) => void;
  selectChild: (next: VariableType | null) => void;
  setName: (name: string) => void;
  setValue: (value: AnyVariableValue) => void;
  setDescription: (description: string) => void;
  toggleScope: (scope: string) => void;
  setUpdateConsumers: (updateConsumers: boolean) => void;
  save: () => Promise<{ conflict?: boolean }>;
  reset: (editPath: string | null, defaultType: VariableType | null) => void;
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
 * A host that re-points the form at a different target WITHOUT remounting
 * (`EditVariableModal`, when its `editPath` / `defaultType` props change) calls
 * `reset(editPath, defaultType)` to re-initialize the whole draft.
 */
export function useVariableDraft(setId: string, init: DraftInit): VariableDraft {
  const variableSet = useVariableSet(setId);
  const { setVariable, updateVariableAtomic } = useVariableActions();

  // Mount-time initialization is derived from `init`; `reset` re-runs the same
  // computation imperatively to re-target the form (no useEffect).
  const [editPath, setEditPath] = useState<string | null>(init.editPath);

  const existing = editPath ? variableSet?.variables[editPath] : undefined;
  const isEditMode = editPath !== null && existing !== undefined;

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
    ? existing!.type
    : (childType ?? generalOption.defaultType);

  // `type` is what every downstream field (value input, scoping, validation)
  // reads. It always has a concrete value — falls back to 'color' only while a
  // grouping awaits its child choice (Save is disabled in that window anyway).
  const type: VariableType = resolvedType ?? 'color';

  const initialName = existing?.name ?? editPath ?? '';
  const [name, setName] = useState(initialName);
  const [value, setValue] = useState<AnyVariableValue>(
    existing?.value ?? getDefaultVariableValue(type),
  );
  const [description, setDescription] = useState(existing?.description ?? '');
  const [scopes, setScopes] = useState<string[]>(existing?.scopes ?? []);
  const [updateConsumers, setUpdateConsumers] = useState(true);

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
      setValue(getDefaultVariableValue((next ?? generalOption.defaultType) ?? 'color'));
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
  const isDuplicate = !isEmpty && name !== editPath && name in (variableSet?.variables ?? {});

  // Run engine validators on the typed value + name. Only raw values get
  // range-checked — references and expressions resolve at display time
  // and surface errors via the broken-ref badge. Plain const — the React
  // Compiler memoizes it (a manual useMemo on the funnel-derived `type`
  // tripped preserve-manual-memoization).
  const validationError: string | null = computeValidationError(isEmpty, name, type, value);

  // Groupings (Combination / Option) have no generic value — Save stays
  // disabled until a child specialization is chosen (resolvedType becomes
  // non-null). Leaves / umbrellas always have a concrete resolvedType.
  const canSave = !isEmpty && !isDuplicate && !validationError && resolvedType !== null;

  const toggleScope = useCallback((scope: string) => {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }, []);

  const save = useCallback(async (): Promise<{ conflict?: boolean }> => {
    if (!canSave) return {};

    const nextVariable: Variable = {
      name,
      type,
      value,
      description: description.trim() || undefined,
      scopes: scopes.length > 0 ? scopes : undefined,
    };

    if (isEditMode && editPath !== null) {
      // Rename (if path changed) + field update in ONE history entry. The
      // consent flag controls whether other variables' refs and node
      // bindings get rewritten to the new path.
      const result = await updateVariableAtomic(setId, editPath, name, nextVariable, {
        updateConsumers,
      });
      if (result.conflict) return { conflict: true };
    } else {
      setVariable(setId, name, nextVariable);
    }
    return {};
  }, [
    canSave,
    name,
    type,
    value,
    description,
    scopes,
    isEditMode,
    editPath,
    updateConsumers,
    setId,
    setVariable,
    updateVariableAtomic,
  ]);

  // Re-initialize ALL draft state for a fresh target (the modal re-points at a
  // different variable/type without remounting). An imperative setter bundle —
  // mirrors the mount-time derivation, no useEffect inside the hook.
  const reset = useCallback(
    (nextEditPath: string | null, nextDefaultType: VariableType | null) => {
      const nextExisting = nextEditPath ? variableSet?.variables[nextEditPath] : undefined;
      const nextIsEditMode = nextEditPath !== null && nextExisting !== undefined;

      const nextInitialGeneral: GeneralTypeOption = nextIsEditMode
        ? GENERAL_TYPE_OPTIONS[0]!
        : (findOptionForType(nextDefaultType) ?? GENERAL_TYPE_OPTIONS[0]!);
      const nextInitialChild: VariableType | null =
        !nextIsEditMode &&
        nextDefaultType !== null &&
        nextInitialGeneral.defaultType !== nextDefaultType
          ? nextDefaultType
          : null;

      const nextResolvedType: VariableType | null = nextIsEditMode
        ? nextExisting!.type
        : (nextInitialChild ?? nextInitialGeneral.defaultType);
      const nextType: VariableType = nextResolvedType ?? 'color';

      setEditPath(nextEditPath);
      setGeneralKey(nextInitialGeneral.general);
      setChildType(nextInitialChild);
      setName(nextExisting?.name ?? nextEditPath ?? '');
      setValue(nextExisting?.value ?? getDefaultVariableValue(nextType));
      setDescription(nextExisting?.description ?? '');
      setScopes(nextExisting?.scopes ?? []);
      setUpdateConsumers(true);
    },
    [variableSet],
  );

  return {
    generalKey,
    childType,
    generalOption,
    resolvedType,
    type,
    name,
    value,
    description,
    scopes,
    updateConsumers,
    isEditMode,
    isEmpty,
    isDuplicate,
    validationError,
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
    reset,
  };
}
