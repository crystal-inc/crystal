import { useMemo, useState } from 'react';
import { ChevronLeft, Boxes, Maximize2, X } from 'lucide-react';
import { FloatingFocusManager, FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { Glass } from '@repo/ui-kit/containers/Glass';
import type { VariableType } from '@repo/engine/variables';
import { useOrderedSets } from '@/features/editor/core/variables';
import { useViewStack, ViewStackView } from '@/shared/components/ViewStack';
import { useVariableDraft, useVariableListActions } from '../../shared/hooks';
import { ListView } from './views/ListView';
import { EditView } from './views/EditView';
import { TypePickerView } from './views/TypePickerView';

interface VariablesPopoverProps {
  /** Trigger-relative point to open beside (Floating UI flips/shifts/sizes it
   *  fully on-screen). */
  anchor: { x: number; y: number };
  /** ✕ / Escape — the host closes the popover. */
  onClose: () => void;
  /** ⤢ — open the advanced variable manager. */
  onPopOut: () => void;
}

/**
 * A vertical, non-draggable glass popover that presents the workspace variables
 * as an in-place drill-down (List → Edit → Type-picker) over the reusable
 * `ViewStack` primitive. The SHALLOW counterpart to the `VariableManager`
 * pop-out — no sets sidebar, no JSON/import/export/bulk/modes.
 *
 * State is LIFTED so a push/pop never destroys the draft: the host owns one
 * `useVariableDraft` shared by the Edit + Type-picker views, the active-set
 * selection, the list actions, and the view stack. `draft.reset(...)` re-targets
 * the form for a different token without a remount.
 *
 * Structural note — the overlay `size` middleware makes the FLOATING div the
 * vertical scroll container (`maxHeight` + `overflowY:auto`, re-applied on every
 * autoUpdate). So the header is `position: sticky; top: 0` with its OWN opaque
 * background; scrolled rows can't bleed through it and the back / ✕ / ⤢ controls
 * stay pinned. The scroll CANNOT live on an inner element — the middleware would
 * re-apply overflow to the floating element and unpin the header.
 */
export function VariablesPopover({ anchor, onClose, onPopOut }: VariablesPopoverProps) {
  const sets = useOrderedSets();

  // Active set — defaults to the first; falls back when a selected set is
  // removed. Mirrors VariablesPanel.
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);
  const activeSetId = useMemo(() => {
    const fallback = sets[0]?.id ?? null;
    if (selectedSetId && sets.some((s) => s.id === selectedSetId)) return selectedSetId;
    return fallback;
  }, [sets, selectedSetId]);

  // ONE lifted draft, shared by Edit + Type-picker. Re-targeted via reset(...)
  // on each edit/create push — never remounted, so the form survives a
  // type-picker round trip.
  const draft = useVariableDraft(activeSetId ?? '', { editPath: null, defaultType: null });

  // Group/variable mutation handlers + the confirm dialog. The popover drives
  // edit/create through the view stack, so the modal-oriented bits of this hook
  // (editingPath/creatingType/anchor/startEdit/…) are intentionally unused.
  const actions = useVariableListActions(activeSetId);

  const { current, direction, canPop, push, pop } = useViewStack({ key: 'list', title: 'Variables' });
  const [editPath, setEditPath] = useState<string | null>(null);

  function beginEdit(path: string) {
    draft.reset(path, null);
    setEditPath(path);
    push({ key: 'edit', title: path });
  }

  function beginCreate(type?: VariableType) {
    draft.reset(null, type ?? null);
    setEditPath(null);
    push({ key: 'edit', title: 'New token' });
  }

  function openTypePicker() {
    push({ key: 'type', title: 'Select type' });
  }

  async function handleSave() {
    const result = await draft.save();
    if (!result.conflict) pop();
  }

  // Position + size beside the panel: Floating UI offset/flip/shift/size keeps
  // the whole sheet on-screen and caps its height (it scrolls INSIDE). Outside-
  // press is OFF so a click on a nested colour-picker / autocomplete can't tear
  // the popover down — it closes via ✕ / Escape / pop-out.
  const { setFloating, floatingStyles, context, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    anchor,
    placement: 'bottom-start',
    role: 'dialog',
    dismiss: { outsidePress: false, escapeKey: true },
  });

  return (
    <FloatingPortal>
      <FloatingFocusManager context={context} modal={false}>
        <Glass>
          <div
            ref={setFloating}
            style={{ ...floatingStyles, zIndex: 50 }}
            {...getFloatingProps()}
            className="w-[300px] rounded-2xl flex flex-col"
          >
            {/* Sticky header — its OWN opaque background + bottom border so
             *  scrolled rows never bleed through it (the floating div is the
             *  scroll container). */}
            <div
              className="sticky top-0 z-10 flex items-center gap-2 px-2 py-2 border-b border-[var(--panel-separator)]"
              style={{ background: 'var(--glass-bg)' }}
            >
              {/* LEFT — back when drilled in, else a variables glyph. */}
              {canPop ? (
                <button
                  type="button"
                  aria-label="Back"
                  onClick={pop}
                  className="p-1 rounded-md text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                >
                  <ChevronLeft size={14} />
                </button>
              ) : (
                <span className="p-1 text-[var(--foreground-muted)]">
                  <Boxes size={14} />
                </span>
              )}

              {/* CENTER — current view's title. */}
              <span className="flex-1 min-w-0 truncate text-[11px] font-semibold text-[var(--foreground)]">
                {current.title ?? 'Variables'}
              </span>

              {/* RIGHT — pop-out (always) + close. */}
              <button
                type="button"
                aria-label="Open in manager"
                title="Open in manager"
                onClick={onPopOut}
                className="p-1 rounded-md text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
              >
                <Maximize2 size={13} />
              </button>
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="p-1 rounded-md text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
              >
                <X size={14} />
              </button>
            </div>

            {/* Body — slide between views keyed by the stack's current key. */}
            <ViewStackView viewKey={current.key} direction={direction} className="min-h-0">
              {current.key === 'list' && (
                <ListView
                  sets={sets}
                  activeSetId={activeSetId}
                  onSelectSet={setSelectedSetId}
                  onEditVariable={beginEdit}
                  onCreateVariable={beginCreate}
                  actions={actions}
                />
              )}
              {current.key === 'edit' && (
                <EditView
                  draft={draft}
                  editPath={editPath}
                  onSave={handleSave}
                  onCancel={pop}
                  onOpenTypePicker={openTypePicker}
                />
              )}
              {current.key === 'type' && <TypePickerView draft={draft} onPicked={pop} />}
            </ViewStackView>
          </div>
        </Glass>
      </FloatingFocusManager>
      {actions.confirmDialog}
    </FloatingPortal>
  );
}
