import { useMemo, useState } from 'react';
import { Maximize2, X } from '@repo/ui-kit/icons';
import { useOrderedSets } from '@/features/editor/core/tokens';
import { useTokenListActions } from '../shared/hooks';
import { EditTokenModal } from '../shared/components/EditTokenModal';
import { ListView } from './views/ListView';
import { ThemesSection } from './views/ThemesSection';
import { TokenSetsSection } from './views/TokenSetsSection';
import { TokensToolsMenu } from './TokensToolsMenu';

interface TokensViewProps {
  /** ✕ — leave the Tokens view (the host returns to the normal sidebar). */
  onClose: () => void;
  /**
   * ⤢ — open the advanced Token manager, the floating modal this panel expands
   * into. Receives the control that was pressed: the manager anchors itself
   * beside the surface holding it, so it lands next to the panel, not over it.
   */
  onOpenAdvanced: (trigger: Element) => void;
}

/**
 * The default Tokens surface: the left editor panel, composed top-to-bottom
 * along the domain hierarchy —
 *
 *   1. Themes        — the active Theme per Theme Group, plus Theme CRUD
 *   2. Token Sets    — canonical cascade order, slash tree, status, reorder
 *   3. Tokens        — the selected Set, grouped by concrete registry type
 *
 * Every section drives the SAME canonical Store commands the advanced manager
 * uses, and every control is an existing primitive: this surface owns
 * information architecture and behavior, not a component system.
 *
 * Creating or editing a Token opens the shared `EditTokenModal` as a
 * floating popup anchored BESIDE the panel. The anchor is supplied by the
 * list's row/group triggers via `anchorBesideTrigger` and threaded through
 * `useTokenListActions`. There is no in-card edit drill-down.
 */
export function TokensView({ onClose, onOpenAdvanced }: TokensViewProps) {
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
  const actions = useTokenListActions(activeSetId);
  // Also guards against the edit target vanishing mid-edit (its Set deleted
  // elsewhere): otherwise the draft's type collapses to 'color' while the value
  // stays non-color and the value input crashes.
  const showEditModal =
    actions.creatingType !== null ||
    (actions.editingPath !== null &&
      actions.editingTokenId !== null &&
      actions.editingSetId !== null);
  const modalSetId = actions.editingTokenId !== null ? actions.editingSetId : activeSetId;

  return (
    // `flex-1` so the panel fills its scroll host even when the list is short —
    // that is what lets the tools rail's `mt-auto` sit on the panel's bottom
    // edge rather than trailing the last row. Deliberately NO `min-h-0`: the
    // flex item's automatic content minimum is what makes a long list grow the
    // host's scroll content instead of being squeezed to the visible height.
    <div className="flex flex-1 flex-col">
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
          onClick={(event) => onOpenAdvanced(event.currentTarget)}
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

      <ThemesSection />

      <TokenSetsSection activeSetId={activeSetId} onSelectSet={setSelectedSetId} />

      {/* Tokens for the selected Set — flush, no bordered card: the type-group
       *  `Section`s carry their own subtle separators, like Pages / Layers. */}
      <ListView activeSetId={activeSetId} actions={actions} />

      {/* Tools — pinned to the panel's bottom-right, floating OVER the list.
       *  A zero-height sticky rail: `mt-auto` puts it on the panel's bottom
       *  edge when the content is short, `sticky bottom-0` holds it there while
       *  the list scrolls beneath, and `h-0` means it overlays the rows instead
       *  of reserving a band of its own. The rail ignores the pointer so the
       *  rows under it stay clickable; the pill takes it back. */}
      <div className="pointer-events-none sticky bottom-0 z-20 mt-auto flex h-0 items-end justify-end">
        <div className="pointer-events-auto mb-3 mr-3">
          <TokensToolsMenu />
        </div>
      </div>

      {/* Edit/create popup — anchored BESIDE the panel (the anchor point comes
       *  from the trigger via `useTokenListActions`). Mounted only while
       *  creating/editing; portals to the body, so it sits over the canvas next
       *  to the sidebar, never inside the card. */}
      {showEditModal && (
        <EditTokenModal
          // Key on the target so re-pointing (edit A → edit B, edit → create)
          // remounts + re-seeds the draft — reset-with-key, no effect.
          key={JSON.stringify(actions.editingTokenId !== null
            ? ['edit', actions.editingSetId, actions.editingTokenId, actions.editingPath]
            : ['new', actions.creatingType])}
          setId={modalSetId}
          editSetId={actions.editingSetId}
          editTokenId={actions.editingTokenId}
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
