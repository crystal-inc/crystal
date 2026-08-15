import { useId, useMemo, useRef, type ReactNode } from 'react';
import { X } from '@repo/ui-kit/icons';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { FloatingFocusManager, FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { GENERAL_TYPE_OPTIONS, type VariableId, type VariableType } from '@repo/engine/variables';
import { cn } from '@repo/ui-kit/utils/cn';
import { useVariableDraft } from '../hooks';
import { SCOPES_BY_TYPE } from '../constants';
import { ValueInputSwitch } from './ValueInputSwitch';

// Inputs use the app-standard subtle gray surface (`var(--panel-input-bg)`) —
// the same as every other panel/dialog input — not white.
const INPUT_GRAY =
  'bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none';

/** Sheet width (px). The no-anchor fallback centers the modal by half this. */
const MODAL_W = 300;

/** Track holding a group of toggle chips — the segmented-control look from
 *  `@repo/ui-kit`'s `SegmentedControl` (subtle inset track behind the chips).
 *  That component is single-row / single-select, so it doesn't fit these
 *  wrapping, many-option / multi-select groups directly; its style is reused
 *  here with text labels and `flex-wrap`. */
function ChipTrack({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex flex-wrap gap-0.5 rounded-lg p-1"
      style={{ background: 'var(--panel-input-bg)' }}
    >
      {children}
    </div>
  );
}

/** A toggle chip inside a `ChipTrack`. Selected → a white pill with a soft
 *  shadow (the active segment); otherwise muted text on the track. */
function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'cursor-pointer rounded-md px-2 py-1 text-caption transition-all duration-200',
        active
          ? 'bg-white text-[var(--foreground)] font-medium shadow-sm'
          : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]',
      )}
    >
      {children}
    </button>
  );
}

interface EditVariableModalProps {
  setId: string | null;
  editSetId: string | null;
  editVariableId: VariableId | null;
  editPath: string | null;
  defaultType: VariableType | null;
  onClose: () => void;
  onCreatedInSet?: (setId: string) => void;
  /** Trigger-relative point to open beside (Floating UI flips/shifts/sizes it
   *  fully on-screen). Omit → a near-top fallback point. */
  anchor?: { x: number; y: number };
}

export function EditVariableModal({ setId, editSetId, editVariableId, editPath, defaultType, onClose, onCreatedInSet, anchor }: EditVariableModalProps) {
  // All create/edit form logic lives in the shared `useVariableDraft` hook so
  // the panel + the manager drive the SAME funnel/value/scope/validation/save
  // behavior. The modal owns only chrome: overlay positioning, the rendered
  // JSX, and the close-on-save decision.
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
    saveError,
    resolutionError,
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
  } = useVariableDraft(setId, { editSetId, editVariableId, editPath, defaultType });

  // Accessible name (header) + initial-focus target (the Name input) for the
  // dialog's focus manager — without an explicit initialFocus, the manager
  // focuses the first tabbable (the ✕) instead of the Name field.
  const titleId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Re-targeting at a different variable/type (edit A → edit B, edit → create)
  // is a REMOUNT, not an in-place mutation: the call site keys this modal on its
  // target, so `useVariableDraft` re-seeds from `init` on its own (React's
  // reset-with-key pattern — no effect choreography). See VariablesView /
  // VariableManager.

  async function handleSave() {
    const result = await save();
    if (result.setId) onCreatedInSet?.(result.setId);
    if (!result.conflict && !result.error) onClose();
  }

  // Position + size like the colour picker: Floating UI offset/flip/shift/size
  // keeps the WHOLE sheet on-screen and caps its height (it scrolls inside) so
  // it can never overflow the viewport. The anchor point comes from the trigger
  // (beside the panel); a near-top fallback covers triggers with no rect.
  const overlayAnchor = useMemo(
    () => anchor ?? { x: Math.max(8, window.innerWidth / 2 - MODAL_W / 2), y: 72 },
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
      <FloatingFocusManager context={context} modal={false} initialFocus={nameInputRef}>
        {/* Frosted glass sheet — same motif as the side panel (Glass clones the
         *  glass surface/blur/border/shadow onto the floating div). Narrow +
         *  tall. */}
        <Glass>
          <div
            ref={setFloating}
            style={{ ...floatingStyles, zIndex: 50, width: MODAL_W }}
            {...getFloatingProps()}
            aria-labelledby={titleId}
            className="rounded-xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-[var(--panel-separator)]">
              <span id={titleId} className="text-title font-medium text-[var(--foreground)]">
                {isEditMode ? 'Edit Variable' : 'New Variable'}
              </span>
              <button
                type="button"
                aria-label="Close"
                className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
                onClick={onClose}
              >
                <X size={14} />
              </button>
            </div>

            {/* Body — the editable / addable values sit on a white card inset
                on the glass sheet; only the header + footer stay on bare glass.
                Gray inputs on white = the app-standard look. */}
            <div
              className="flex flex-col gap-4 mx-3 my-3 rounded-xl p-3"
              style={{ background: 'var(--white)' }}
            >
              {resolutionError && (
                <div role="alert" className="text-caption text-red-400/80">
                  {resolutionError}
                </div>
              )}
              {/* Type chooser — create flow only. Edit mode keeps the type fixed. */}
              {!isEditMode && (
                <fieldset className="flex flex-col gap-1.5">
                  <label className="text-label text-[var(--foreground-muted)]">Type</label>
                  <ChipTrack>
                    {GENERAL_TYPE_OPTIONS.map((option) => (
                      <Chip
                        key={option.general}
                        active={option.general === generalKey}
                        onClick={() => selectGeneral(option)}
                      >
                        {option.label}
                      </Chip>
                    ))}
                  </ChipTrack>

                  {/* Specialize — shown for umbrellas (optional) + groupings (required) */}
                  {generalOption.children.length > 0 && (
                    <div className="mt-1 flex flex-col gap-1.5">
                      <span className="text-caption text-[var(--foreground-muted)]">
                        {generalOption.kind === 'grouping' ? 'Variant' : 'Specialize (optional)'}
                      </span>
                      <ChipTrack>
                        {generalOption.children.map((child) => {
                          const active = childType === child.type;
                          return (
                            <Chip
                              key={child.type}
                              active={active}
                              onClick={() => selectChild(active ? null : child.type)}
                            >
                              {child.label}
                            </Chip>
                          );
                        })}
                      </ChipTrack>
                    </div>
                  )}
                </fieldset>
              )}

              {/* Name */}
              <fieldset className="flex flex-col gap-1.5">
                <label className="flex flex-col gap-1.5">
                  <span className="text-label text-[var(--foreground-muted)]">Name</span>
                  <input
                    ref={nameInputRef}
                    className={`h-8 w-full px-2 rounded-md text-label ${INPUT_GRAY} ${isDuplicate ? 'ring-1 ring-red-400/50' : ''}`}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. color.primary"
                  />
                </label>
                {isDuplicate ? (
                  <span className="text-caption text-red-400/80">A variable with this name already exists</span>
                ) : (
                  <span className="text-caption text-[var(--foreground-muted)]">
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
                <label className="flex items-center gap-2 text-label text-[var(--foreground-muted)]">
                  <input
                    type="checkbox"
                    checked={updateConsumers}
                    onChange={(e) => setUpdateConsumers(e.target.checked)}
                  />
                  <span>Update {usageTotal} usages across the workspace</span>
                </label>
              )}

              {/* Value */}
              <fieldset className="flex flex-col gap-1.5">
                <label className="flex flex-col gap-1.5">
                  <span className="text-label text-[var(--foreground-muted)]">Value</span>
                  <ValueInputSwitch type={type} value={value} onChange={setValue} editingPath={editPath ?? undefined} />
                </label>
              </fieldset>

              {/* Description */}
              <fieldset className="flex flex-col gap-1.5">
                <label className="flex flex-col gap-1.5">
                  <span className="text-label text-[var(--foreground-muted)]">Description</span>
                  <input
                    className={`h-8 w-full px-2 rounded-md text-label ${INPUT_GRAY}`}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Optional"
                  />
                </label>
              </fieldset>

              {/* Scoping */}
              {SCOPES_BY_TYPE[type] && (
                <fieldset className="flex flex-col gap-1.5">
                  <label className="text-label text-[var(--foreground-muted)]">Scoping</label>
                  <ChipTrack>
                    {SCOPES_BY_TYPE[type]?.map((scope) => {
                      const active = scopes.includes(scope.value);
                      return (
                        <Chip
                          key={scope.value}
                          active={active}
                          onClick={() => toggleScope(scope.value)}
                        >
                          {scope.label}
                        </Chip>
                      );
                    })}
                  </ChipTrack>
                </fieldset>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 px-4 py-3.5 border-t border-[var(--panel-separator)]">
              <button
                type="button"
                className="h-8 px-3 rounded-md text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className="h-8 px-3 rounded-md text-label bg-primary text-primary-foreground font-medium transition-colors hover:bg-[var(--primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                onClick={handleSave}
                disabled={!canSave}
              >
                Save
              </button>
            </div>
            {validationError && !isDuplicate && !isEmpty && (
              <div className="px-4 pb-3 text-caption text-red-400/80">{validationError}</div>
            )}
            {saveError && (
              <div role="alert" className="px-4 pb-3 text-caption text-red-400/80">{saveError}</div>
            )}
          </div>
        </Glass>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}
