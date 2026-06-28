import { ChevronRight } from 'lucide-react';
import type { VariableDraft } from '../../../shared/hooks';
import { SCOPES_BY_TYPE } from '../../../shared/constants';
import { ValueInputSwitch } from '../../../shared/components/ValueInputSwitch';

interface EditViewProps {
  /** The lifted create/edit form — survives push/pop (host owns it). */
  draft: VariableDraft;
  /** Path of the variable being edited (null in create mode). */
  editPath: string | null;
  /** Save the draft; the host pops the view when there's no conflict. */
  onSave: () => void;
  /** Cancel — the host pops back to the list. */
  onCancel: () => void;
  /** Push the type-picker view (create mode only). */
  onOpenTypePicker: () => void;
}

/**
 * The variable create/edit form, presented as a drill-down view inside the
 * popover. Reuses `EditVariableModal`'s field markup (name + duplicate hint,
 * value via `ValueInputSwitch`, description, scoping, consent row, validation)
 * driven by the SHARED `useVariableDraft` — the ONE difference vs the modal is
 * that the create-mode type CHIPS are replaced by a single **Type row** that
 * pushes the type-picker view. In edit mode the type is fixed (no row).
 */
export function EditView({ draft, editPath, onSave, onCancel, onOpenTypePicker }: EditViewProps) {
  const {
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
    setName,
    setValue,
    setDescription,
    toggleScope,
    setUpdateConsumers,
  } = draft;

  // The Type-row label: the specialized child's label when one is chosen,
  // else the general bucket's label.
  const typeLabel =
    generalOption.children.find((c) => c.type === childType)?.label ?? generalOption.label;

  return (
    <div className="flex flex-col">
      {/* Body */}
      <div className="flex flex-col gap-3 px-4 py-3">
        {/* Type row — create flow only. Edit mode keeps the type fixed → no row.
         *  Pushes the type-picker view rather than inlining the chips. */}
        {!isEditMode && (
          <fieldset className="flex flex-col gap-1">
            <label className="text-[11px] text-[var(--foreground-muted)]">Type</label>
            <button
              type="button"
              aria-label={`Type: ${typeLabel}`}
              onClick={onOpenTypePicker}
              className="flex items-center justify-between h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
            >
              <span className="truncate">{typeLabel}</span>
              <ChevronRight size={12} className="text-[var(--foreground-muted)] shrink-0" />
            </button>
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

        {/* Rename-consumer consent — only on a real rename with consumers. */}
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
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors"
          onClick={onSave}
          disabled={!canSave}
        >
          Save
        </button>
      </div>
      {validationError && !isDuplicate && !isEmpty && (
        <div className="px-4 pb-3 text-[10px] text-red-400/80">{validationError}</div>
      )}
    </div>
  );
}
