import { useMemo, useState } from 'react';
import { Maximize2, X } from '@repo/ui-kit/icons';
import { useOrderedSets } from '@/features/editor/core/variables';
import { useVariableListActions } from '../shared/hooks';
import { EditVariableModal } from '../shared/components/EditVariableModal';
import { ListView } from './views/ListView';

interface VariablesViewProps {
  /** ✕ — leave the variables view (the host returns to the normal sidebar). */
  onClose: () => void;
  /** ⤢ — open the advanced variable manager. */
  onPopOut: () => void;
}

/**
 * The host-agnostic variables card: presents the workspace variables as a flat
 * in-sidebar list (set selector + create + the shared `VariableList`). The
 * SHALLOW counterpart to the `VariableManager` pop-out — no sets sidebar, no
 * JSON/import/export/bulk/modes.
 *
 * Creating or editing a variable opens the shared `EditVariableModal` as a
 * floating popup anchored BESIDE the panel (just outside the left `<aside>`,
 * never over the card, never centered). The anchor is supplied by the list's
 * row/group triggers via `anchorBesideTrigger` and threaded through
 * `useVariableListActions` (`startCreate` / `startEdit` carry the trigger
 * point; `anchor` feeds the modal). There is no in-card edit drill-down.
 *
 * Structural note — the view grows to its CONTENT (`flex flex-col`, no fixed
 * height): it expands INLINE inside the sidebar's outer `ScrollArea`. The header
 * is a flat mini-header (title + pop-out + close) matching the rest of the left
 * panel; it has room to grow (search, set switching come next). The body is
 * flush — no bordered card — so the type-group `Section`s read like Pages /
 * Layers.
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

  // Edit/create modal state (editingPath / creatingType / anchor) + the
  // group/variable mutation handlers + the confirm dialog, all scoped to the
  // active set. The list triggers feed the modal via startEdit / startCreate.
  const actions = useVariableListActions(activeSetId);
  // Also guards against the edit target vanishing mid-edit (its set deleted
  // elsewhere): otherwise the draft's type collapses to 'color' while the value
  // stays non-color and the value input crashes.
  const showEditModal =
    actions.creatingType !== null ||
    (actions.editingPath !== null &&
      actions.editingVariableId !== null &&
      actions.editingSetId !== null);
  const modalSetId = actions.editingVariableId !== null ? actions.editingSetId : activeSetId;

  return (
    <div className="flex flex-col">
      {/* Mini header — flat chrome (no gradient). Title on the left; pop-out +
       *  close on the right. Deliberately roomy for what lands here next (a
       *  search field, set switching). */}
      <header className="flex items-center gap-1 px-3 py-2">
        <span className="flex-1 min-w-0 truncate text-section-label font-medium text-foreground-secondary">
          Variables
        </span>
        <button
          type="button"
          aria-label="Open in manager"
          title="Open in manager"
          onClick={onPopOut}
          className="flex items-center justify-center w-5 h-5 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
        >
          <Maximize2 size={13} />
        </button>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="flex items-center justify-center w-5 h-5 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
        >
          <X size={14} />
        </button>
      </header>

      {/* Body — flush, no bordered card: the type-group `Section`s carry their
       *  own subtle separators, like Pages / Layers. */}
      <ListView
        sets={sets}
        activeSetId={activeSetId}
        onSelectSet={setSelectedSetId}
        onEditVariable={actions.startEdit}
        onCreateVariable={(type, at) => actions.startCreate(type ?? 'color', at)}
        actions={actions}
      />

      {/* Edit/create popup — anchored BESIDE the panel (the anchor point comes
       *  from the trigger via `useVariableListActions`). Mounted only while
       *  creating/editing; portals to the body, so it sits over the canvas next
       *  to the sidebar, never inside the card. */}
      {showEditModal && (
        <EditVariableModal
          // Key on the target so re-pointing (edit A → edit B, edit → create)
          // remounts + re-seeds the draft — reset-with-key, no effect.
          key={JSON.stringify(actions.editingVariableId !== null
            ? ['edit', actions.editingSetId, actions.editingVariableId, actions.editingPath]
            : ['new', actions.creatingType])}
          setId={modalSetId}
          editSetId={actions.editingSetId}
          editVariableId={actions.editingVariableId}
          editPath={actions.editingPath}
          defaultType={actions.creatingType}
          onClose={actions.handleCloseEdit}
          onCreatedInSet={setSelectedSetId}
          anchor={actions.anchor ?? undefined}
        />
      )}
      {actions.confirmDialog}
    </div>
  );
}
