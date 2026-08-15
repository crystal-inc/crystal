import { useMemo, useState } from 'react';
import { Maximize2, X } from '@repo/ui-kit/icons';
import { useOrderedSets } from '@/features/editor/core/variables';
import { useVariableListActions } from '../shared/hooks';
import { EditVariableModal } from '../shared/components/EditVariableModal';
import { ListView } from './views/ListView';
import { TeamSelector } from './views/TeamSelector';
import { ThemesSection } from './views/ThemesSection';
import { TokenSetsSection } from './views/TokenSetsSection';

interface VariablesViewProps {
  /** ✕ — leave the Tokens view (the host returns to the normal sidebar). */
  onClose: () => void;
  /** ⤢ — open the advanced Token manager. */
  onPopOut: () => void;
}

/**
 * The default Tokens surface: the left editor panel, composed top-to-bottom
 * along the domain hierarchy —
 *
 *   1. Team          — which Team's workspace is open (document-owned Tokens)
 *   2. Themes        — the active Theme per Theme Group, plus Theme CRUD
 *   3. Token Sets    — canonical cascade order, slash tree, status, reorder
 *   4. Tokens        — the selected Set, grouped by concrete registry type
 *
 * Every section drives the SAME canonical Store commands the advanced manager
 * uses, and every control is an existing primitive: this surface owns
 * information architecture and behavior, not a component system.
 *
 * Creating or editing a Token opens the shared `EditVariableModal` as a
 * floating popup anchored BESIDE the panel. The anchor is supplied by the
 * list's row/group triggers via `anchorBesideTrigger` and threaded through
 * `useVariableListActions`. There is no in-card edit drill-down.
 */
export function VariablesView({ onClose, onPopOut }: VariablesViewProps) {
  const sets = useOrderedSets();

  // Selected Set — defaults to the first in cascade order; falls back when a
  // selected Set is removed. Derived, never synced with an effect.
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);
  const activeSetId = useMemo(() => {
    const fallback = sets[0]?.id ?? null;
    if (selectedSetId && sets.some((s) => s.id === selectedSetId)) return selectedSetId;
    return fallback;
  }, [sets, selectedSetId]);

  // Edit/create modal state (editingPath / creatingType / anchor) + the
  // group/token mutation handlers + the confirm dialog, all scoped to the
  // active Set. The list triggers feed the modal via startEdit / startCreate.
  const actions = useVariableListActions(activeSetId);
  // Also guards against the edit target vanishing mid-edit (its Set deleted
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
       *  close on the right. */}
      <header className="flex items-center gap-1 px-3 py-2">
        <span className="flex-1 min-w-0 truncate text-section-label font-medium text-foreground-secondary">
          Tokens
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

      <TeamSelector />

      <ThemesSection />

      <TokenSetsSection activeSetId={activeSetId} onSelectSet={setSelectedSetId} />

      {/* Tokens for the selected Set — flush, no bordered card: the type-group
       *  `Section`s carry their own subtle separators, like Pages / Layers. */}
      <ListView
        activeSetId={activeSetId}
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
