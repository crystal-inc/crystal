import { useMemo, useState } from 'react';
import { ChevronLeft, Boxes, Maximize2, X } from 'lucide-react';
import type { VariableType } from '@repo/engine/variables';
import { useOrderedSets } from '@/features/editor/core/variables';
import { useViewStack, ViewStackView } from '@/shared/components/ViewStack';
import { useVariableDraft, useVariableListActions } from '../shared/hooks';
import { ListView } from './views/ListView';
import { EditView } from './views/EditView';
import { TypePickerView } from './views/TypePickerView';

interface VariablesViewProps {
  /** ✕ — leave the variables view (the host returns to the normal sidebar). */
  onClose: () => void;
  /** ⤢ — open the advanced variable manager. */
  onPopOut: () => void;
}

/**
 * The host-agnostic variables drill-down: presents the workspace variables as an
 * in-place List → Edit → Type-picker stack over the reusable `ViewStack`
 * primitive. The SHALLOW counterpart to the `VariableManager` pop-out — no sets
 * sidebar, no JSON/import/export/bulk/modes. Re-hosted from the old floating
 * popover into the left sidebar's card view; the chrome (header + body scroll)
 * is owned here, the outer card shell is the host's concern.
 *
 * State is LIFTED so a push/pop never destroys the draft: this view owns one
 * `useVariableDraft` shared by the Edit + Type-picker views, the active-set
 * selection, the list actions, and the view stack. `draft.reset(...)` re-targets
 * the form for a different token without a remount.
 *
 * Structural note — the view FILLS its parent (`h-full min-h-0`): the header is
 * `shrink-0` and the body is the `flex-1 min-h-0 overflow-y-auto` scroll
 * container, so the header stays pinned while rows scroll under it.
 */
export function VariablesView({ onClose, onPopOut }: VariablesViewProps) {
  const sets = useOrderedSets();

  // Active set — defaults to the first; falls back when a selected set is
  // removed.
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

  // Group/variable mutation handlers + the confirm dialog. The view drives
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
    push({ key: 'edit', title: 'New variable' });
  }

  function openTypePicker() {
    push({ key: 'type', title: 'Select type' });
  }

  async function handleSave() {
    const result = await draft.save();
    if (!result.conflict) pop();
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header — pinned (`shrink-0`); the body below scrolls under it. */}
      <header className="shrink-0 flex items-center gap-2 px-2 py-2 border-b border-[var(--panel-separator)]">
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
      </header>

      {/* Body — the scroll container; slides between views keyed by the stack's
       *  current key. */}
      <div className="flex-1 min-h-0 overflow-y-auto">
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
      {actions.confirmDialog}
    </div>
  );
}
