import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { FloatingFocusManager, FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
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
import { useUsageCount } from '../hooks';
import { SCOPES_BY_TYPE } from '../constants';
import { ValueInputSwitch } from './ValueInputSwitch';

/** Surface chrome — a plain solid sheet (the modal hosts nested popovers like
 *  the colour picker, so no glass). Matches the old `Dialog glass={false}`. */
const SURFACE_STYLE = {
  background: 'var(--panel-bg, #1e1e1e)',
  border: '0.5px solid var(--panel-border)',
  boxShadow: 'var(--panel-shadow)',
} as const;

/**
 * Find the create-funnel general bucket whose defaultType OR child set covers
 * `type` — so a legacy `defaultType` from the category plus-button seeds the
 * right general selection. Returns undefined for null / unmatched types.
 */
function findOptionForType(type: VariableType | null): GeneralTypeOption | undefined {
  if (type === null) return undefined;
  return GENERAL_TYPE_OPTIONS.find(
    (o) => o.defaultType === type || o.children.some((c) => c.type === type),
  );
}

/** Engine validators for the typed name + value, in display order. */
function computeValidationError(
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

interface EditVariableModalProps {
  setId: string;
  editPath: string | null;
  defaultType: VariableType | null;
  onClose: () => void;
  /** Trigger-relative point to open beside (Floating UI flips/shifts/sizes it
   *  fully on-screen). Omit → a near-top fallback point. */
  anchor?: { x: number; y: number };
}

export function EditVariableModal({ setId, editPath, defaultType, onClose, anchor }: EditVariableModalProps) {
  const variableSet = useVariableSet(setId);
  const { setVariable, updateVariableAtomic } = useVariableActions();

  const existing = editPath ? variableSet?.variables[editPath] : undefined;
  const isEditMode = editPath !== null && existing !== undefined;

  // --- Create-flow type funnel ---
  //
  // EDIT mode: the type is FIXED to the existing variable's type — no chooser.
  // CREATE mode: the designer picks a GENERAL bucket (Color / Number / …) and
  // then optionally / mandatorily SPECIALIZES it to a concrete stored type.
  //   - leaf      → stored type = option.defaultType, no specialize step
  //   - umbrella  → stored type = chosen child OR option.defaultType (general)
  //   - grouping  → stored type = chosen child (REQUIRED — Save gated until set)
  //
  // `defaultType` (from the legacy category plus-button, if any) seeds the
  // initial general selection so existing call sites keep their behavior.
  const initialGeneral: GeneralTypeOption = isEditMode
    ? GENERAL_TYPE_OPTIONS[0]! // unused in edit mode (chooser hidden)
    : (findOptionForType(defaultType) ?? GENERAL_TYPE_OPTIONS[0]!);
  const initialChild: VariableType | null =
    !isEditMode && defaultType !== null && initialGeneral.defaultType !== defaultType
      ? defaultType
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
  function selectGeneral(option: GeneralTypeOption) {
    if (option.general === generalKey) return;
    setGeneralKey(option.general);
    setChildType(null);
    setScopes([]);
    setValue(getDefaultVariableValue(option.defaultType ?? 'color'));
  }

  // Pick (or clear) a specialization. Same reset discipline as selectGeneral.
  function selectChild(next: VariableType | null) {
    setChildType(next);
    setScopes([]);
    setValue(getDefaultVariableValue((next ?? generalOption.defaultType) ?? 'color'));
  }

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

  function toggleScope(scope: string) {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function handleSave() {
    if (!canSave) return;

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
      const result = await updateVariableAtomic(setId, editPath, name, nextVariable, { updateConsumers });
      if (result.conflict) return;
    } else {
      setVariable(setId, name, nextVariable);
    }
    onClose();
  }

  // Position + size like the colour picker: Floating UI offset/flip/shift/size
  // keeps the WHOLE sheet on-screen and caps its height (it scrolls inside) so
  // it can never overflow the viewport. The anchor point comes from the trigger
  // (beside the panel); a near-top fallback covers triggers with no rect.
  const overlayAnchor = useMemo(
    () => anchor ?? { x: Math.max(8, window.innerWidth / 2 - 180), y: 72 },
    [anchor],
  );
  const { setFloating, floatingStyles, context, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    anchor: overlayAnchor,
    placement: 'bottom-start',
    role: 'dialog',
    // Only Escape / Cancel / Save / ✕ close it — outside-press is OFF so a click
    // on a nested popover (colour picker, autocomplete) can't tear it down.
    dismiss: { outsidePress: false, escapeKey: true },
  });

  return (
    <FloatingPortal>
      <FloatingFocusManager context={context} modal={false}>
        <div
          ref={setFloating}
          style={{ ...floatingStyles, zIndex: 50, ...SURFACE_STYLE }}
          {...getFloatingProps()}
          className="w-[360px] rounded-xl"
        >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--panel-separator)]">
        <span className="text-sm font-medium text-[var(--foreground)]">
          {isEditMode ? 'Edit Variable' : 'New Variable'}
        </span>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      {/* Body */}
      <div className="flex flex-col gap-3 px-4 py-3">
        {/* Type chooser — create flow only. Edit mode keeps the type fixed. */}
        {!isEditMode && (
          <fieldset className="flex flex-col gap-1">
            <label className="text-[11px] text-[var(--foreground-muted)]">Type</label>
            <div className="flex flex-wrap gap-1">
              {GENERAL_TYPE_OPTIONS.map((option) => {
                const active = option.general === generalKey;
                return (
                  <button
                    key={option.general}
                    type="button"
                    className={`h-6 px-2 rounded-md text-[10px] transition-colors ${
                      active
                        ? 'bg-[var(--foreground)] text-[var(--panel-bg)]'
                        : 'bg-[var(--panel-input-bg)] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
                    }`}
                    onClick={() => selectGeneral(option)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            {/* Specialize — shown for umbrellas (optional) + groupings (required) */}
            {generalOption.children.length > 0 && (
              <div className="mt-1 flex flex-col gap-1">
                <span className="text-[10px] text-[var(--foreground-muted)]">
                  {generalOption.kind === 'grouping' ? 'Variant' : 'Specialize (optional)'}
                </span>
                <div className="flex flex-wrap gap-1">
                  {generalOption.children.map((child) => {
                    const active = childType === child.type;
                    return (
                      <button
                        key={child.type}
                        type="button"
                        className={`h-6 px-2 rounded-md text-[10px] transition-colors ${
                          active
                            ? 'bg-[var(--foreground)] text-[var(--panel-bg)]'
                            : 'bg-[var(--panel-input-bg)] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
                        }`}
                        onClick={() => selectChild(active ? null : child.type)}
                      >
                        {child.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </fieldset>
        )}

        {/* Name */}
        <fieldset className="flex flex-col gap-1">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--foreground-muted)]">Name</span>
            <input
              className={`h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none ${isDuplicate ? 'ring-1 ring-red-400/50' : ''}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. color.primary"
              autoFocus
            />
          </label>
          {isDuplicate ? (
            <span className="text-[10px] text-red-400/80">A variable with this name already exists</span>
          ) : (
            <span className="text-[10px] text-[var(--foreground-muted)]">
              Use <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">.</code> to group variables — e.g.{' '}
              <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">color.primary</code> and{' '}
              <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">color.secondary</code> share a{' '}
              <code className="px-1 rounded bg-[var(--panel-input-bg)] text-[var(--foreground)]">color</code> group.
            </span>
          )}
        </fieldset>

        {/* Rename-consumer consent — only shown when this is a rename
            (existing variable, name changed) AND there are consumers to
            migrate. Default-checked: refs follow the renamed variable. */}
        {showConsentRow && (
          <label className="flex items-center gap-2 text-[11px] text-[var(--foreground-muted)]">
            <input
              type="checkbox"
              checked={updateConsumers}
              onChange={(e) => setUpdateConsumers(e.target.checked)}
            />
            <span>Update {usageTotal} usages across the workspace</span>
          </label>
        )}

        {/* Value */}
        <fieldset className="flex flex-col gap-1">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--foreground-muted)]">Value</span>
            <ValueInputSwitch type={type} value={value} onChange={setValue} editingPath={editPath ?? undefined} />
          </label>
        </fieldset>

        {/* Description */}
        <fieldset className="flex flex-col gap-1">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--foreground-muted)]">Description</span>
            <input
              className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional"
            />
          </label>
        </fieldset>

        {/* Scoping */}
        {SCOPES_BY_TYPE[type] && (
          <fieldset className="flex flex-col gap-1">
            <label className="text-[11px] text-[var(--foreground-muted)]">Scoping</label>
            <div className="flex flex-wrap gap-1">
              {SCOPES_BY_TYPE[type]?.map((scope) => {
                const active = scopes.includes(scope.value);
                return (
                  <button
                    key={scope.value}
                    type="button"
                    className={`h-6 px-2 rounded-md text-[10px] transition-colors ${
                      active
                        ? 'bg-[var(--foreground)] text-[var(--panel-bg)]'
                        : 'bg-[var(--panel-input-bg)] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
                    }`}
                    onClick={() => toggleScope(scope.value)}
                  >
                    {scope.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors"
          onClick={handleSave}
          disabled={!canSave}
        >
          Save
        </button>
      </div>
      {validationError && !isDuplicate && !isEmpty && (
        <div className="px-4 pb-3 text-[10px] text-red-400/80">{validationError}</div>
      )}
        </div>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}
