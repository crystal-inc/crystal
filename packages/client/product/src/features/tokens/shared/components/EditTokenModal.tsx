import { useId, useMemo, useRef } from 'react';
import { X } from '@repo/ui-kit/icons';
import { Button } from '@repo/ui-kit/buttons/Button';
import { PANEL_SURFACE_STYLE } from '@repo/ui-kit/containers/panelSurface';
import {
  FloatingFocusManager,
  FloatingPortal,
  useOverlay,
} from '@repo/ui-kit/overlays';
import type { TokenId, TokenType } from '@repo/engine/tokens';
import { useTokenDraft } from '../hooks';
import { ValueInputSwitch } from './ValueInputSwitch';

// Inputs use the app-standard subtle gray surface (`var(--panel-input-bg)`) —
// the same as every other panel/dialog input — not white.
const INPUT_GRAY =
  'bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none';

/** Sheet width (px). The no-anchor fallback centers the modal by half this. */
const MODAL_W = 300;

/** The registry catalog as `Select` options — one entry per concrete type, in
 *  registry order. Built once: the registry is immutable at runtime. */
interface EditTokenModalProps {
  setId: string | null;
  editSetId: string | null;
  editTokenId: TokenId | null;
  editPath: string | null;
  defaultType: TokenType | null;
  /** Group a new Token joins — shown above the field and prepended on save. */
  namePrefix?: string | null;
  onClose: () => void;
  onCreatedInSet?: (setId: string) => void;
  /** Trigger-relative point to open beside (Floating UI flips/shifts/sizes it
   *  fully on-screen). Omit → a near-top fallback point. */
  anchor?: { x: number; y: number };
}

export function EditTokenModal({
  setId,
  editSetId,
  editTokenId,
  editPath,
  defaultType,
  namePrefix,
  onClose,
  onCreatedInSet,
  anchor,
}: EditTokenModalProps) {
  // All create/edit form logic lives in the shared `useTokenDraft` hook so
  // the panel + the manager drive the SAME type/value/validation/save
  // behavior. The modal owns only chrome: overlay positioning, the rendered
  // JSX, and the close-on-save decision.
  const {
    type,
    name,
    value,
    description,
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
    setName,
    setValue,
    setDescription,
    setUpdateConsumers,
    save,
    namePrefix: draftPrefix,
  } = useTokenDraft(setId, {
    editSetId,
    editTokenId,
    editPath,
    defaultType,
    namePrefix,
  });

  // Accessible name (header) + initial-focus target (the Name input) for the
  // dialog's focus manager — without an explicit initialFocus, the manager
  // focuses the first tabbable (the ✕) instead of the Name field.
  const titleId = useId();
  const nameFieldId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Re-targeting at a different token/type (edit A → edit B, edit → create)
  // is a REMOUNT, not an in-place mutation: the call site keys this modal on its
  // target, so `useTokenDraft` re-seeds from `init` on its own (React's
  // reset-with-key pattern — no effect choreography). See TokensView /
  // TokensWorkbench.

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
    () =>
      anchor ?? { x: Math.max(8, window.innerWidth / 2 - MODAL_W / 2), y: 72 },
    [anchor],
  );
  const { setFloating, floatingStyles, context, getFloatingProps } = useOverlay(
    {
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
    },
  );

  return (
    <FloatingPortal>
      <FloatingFocusManager
        context={context}
        modal={false}
        initialFocus={nameInputRef}
      >
        {/* The shared opaque modal surface — neither frosted nor translucent,
         *  since this is a form and whatever shows through it competes with the
         *  thing being typed into. Narrow + tall. Its PLACE is unchanged: the
         *  anchor below still puts it beside the row that opened it. */}
        <div
          ref={setFloating}
          style={{
            ...PANEL_SURFACE_STYLE,
            ...floatingStyles,
            zIndex: 50,
            width: MODAL_W,
          }}
          {...getFloatingProps()}
          aria-labelledby={titleId}
          className='rounded-xl'
        >
          {/* Header */}
          <div className='flex items-center justify-between px-4 py-3.5 border-b border-[var(--panel-separator)]'>
            <span
              id={titleId}
              className='text-title font-medium text-[var(--foreground)]'
            >
              {isEditMode ? 'Edit Token' : 'New Token'}
            </span>
            <button
              type='button'
              aria-label='Close'
              className='p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors'
              onClick={onClose}
            >
              <X size={14} />
            </button>
          </div>

          {/* Body — one surface with the sheet, its inset now reading as
                padding. The white card that used to sit here existed to give
                the fields a plain ground on a sheet that was not one; the sheet
                IS that ground now, so a second one is a card the same colour as
                what it sits on. Gray inputs on it = the app-standard look. */}
          <div className='flex flex-col gap-4 mx-3 my-3 rounded-xl p-3'>
            {resolutionError && (
              <div role='alert' className='text-caption text-red-400/80'>
                {resolutionError}
              </div>
            )}
            {/* No type chooser. A Token's type comes from the group whose `+`
                  opened this form, and it never changes afterwards: the type
                  decides what the value even MEANS, so switching it would not
                  edit the Token but replace it with a different one wearing the
                  same name. */}
            {/* Name */}
            <fieldset className='flex flex-col gap-1.5'>
              {/* Associated by id rather than wrapping, so the group line
               *  below can sit between the caption and the field without
               *  becoming part of what the field is CALLED. */}
              <label
                htmlFor={nameFieldId}
                className='text-label text-[var(--foreground-muted)]'
              >
                Name
              </label>
              {/* The group is already decided by the `+` that opened this
               *  form, so the field asks only for the leaf — this says where
               *  that leaf lands. */}
              {draftPrefix !== null && (
                <span className='text-caption text-[var(--foreground)]'>
                  {draftPrefix}.
                </span>
              )}
              <input
                id={nameFieldId}
                ref={nameInputRef}
                className={`h-8 w-full px-2 rounded-md text-label ${INPUT_GRAY} ${isDuplicate ? 'ring-1 ring-red-400/50' : ''}`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder='Enter name (use . to group)'
              />
              {/* The grouping rule lives in the placeholder, where it is read
               *  while the field is empty and gone once it is not. A standing
               *  paragraph under every name field explains the same thing to
               *  someone who has already done it. */}
              {isDuplicate && (
                <span className='text-caption text-red-400/80'>
                  A Token with this name already exists
                </span>
              )}
            </fieldset>

            {/* Rename-consumer consent — only shown when this is a rename
                  (existing token, name changed) AND there are consumers to
                  migrate. Default-checked: refs follow the renamed token. */}
            {showConsentRow && (
              <label className='flex items-center gap-2 text-label text-[var(--foreground-muted)]'>
                <input
                  type='checkbox'
                  checked={updateConsumers}
                  onChange={(e) => setUpdateConsumers(e.target.checked)}
                />
                <span>Update {usageTotal} usages across the workspace</span>
              </label>
            )}

            {/* Value — `ValueInputSwitch` brings its own label, because only
                  the registry knows whether this type authors ONE control or a
                  group of fields, and those want different markup. */}
            <ValueInputSwitch
              type={type}
              value={value}
              onChange={setValue}
              editingPath={editPath ?? undefined}
            />

            {/* Description */}
            <fieldset className='flex flex-col gap-1.5'>
              <label className='flex flex-col gap-1.5'>
                <span className='text-label text-[var(--foreground-muted)]'>
                  Description
                </span>
                <input
                  className={`h-8 w-full px-2 rounded-md text-label ${INPUT_GRAY}`}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder='Optional'
                />
              </label>
            </fieldset>
          </div>

          {/* Footer */}
          <div className='flex items-center justify-end gap-2 px-4 py-3.5 border-t border-[var(--panel-separator)]'>
            <Button variant='ghost' className='h-8 px-3' onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant='primary'
              className='h-8 px-3'
              onClick={handleSave}
              disabled={!canSave}
            >
              Save
            </Button>
          </div>
          {validationError && !isDuplicate && !isEmpty && (
            <div className='px-4 pb-3 text-caption text-red-400/80'>
              {validationError}
            </div>
          )}
          {saveError && (
            <div
              role='alert'
              className='px-4 pb-3 text-caption text-red-400/80'
            >
              {saveError}
            </div>
          )}
        </div>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}
