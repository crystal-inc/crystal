import { useMemo } from 'react';
import { X } from 'lucide-react';
import { FloatingFocusManager, FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { GENERAL_TYPE_OPTIONS, type VariableType } from '@repo/engine/variables';
import { useVariableDraft } from '../hooks';
import { SCOPES_BY_TYPE } from '../constants';
import { ValueInputSwitch } from './ValueInputSwitch';

/** Surface chrome — a plain solid sheet (the modal hosts nested popovers like
 *  the colour picker, so no glass). Matches the old `Dialog glass={false}`. */
const SURFACE_STYLE = {
  background: 'var(--panel-bg, #1e1e1e)',
  border: '0.5px solid var(--panel-border)',
  boxShadow: 'var(--panel-shadow)',
} as const;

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
  // All create/edit form logic lives in the shared `useVariableDraft` hook so
  // the future glass popover can drive the SAME funnel/value/scope/validation/
  // save behavior with a different presentation. The modal owns only chrome:
  // overlay positioning, the rendered JSX, and the close-on-save decision.
  const {
    generalKey,
    childType,
    generalOption,
    type,
    name,
    value,
    description,
    scopes,
    updateConsumers,
    isEditMode,
    isDuplicate,
    validationError,
    canSave,
    showConsentRow,
    usageTotal,
    isEmpty,
    selectGeneral,
    selectChild,
    setName,
    setValue,
    setDescription,
    toggleScope,
    setUpdateConsumers,
    save,
  } = useVariableDraft(setId, { editPath, defaultType });

  async function handleSave() {
    const result = await save();
    if (!result.conflict) onClose();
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
