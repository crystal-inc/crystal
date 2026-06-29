import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Boxes, Maximize2, X } from 'lucide-react';
import { useOrderedSets } from '@/features/editor/core/variables';
import { previewStyle } from '@/shared/utils/workspaceGradient';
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
 * is the branded gradient band (the same `previewStyle` the workspace cards use,
 * stable hue from the literal id `'variables'`). Its gradient + title share
 * `layoutId="variables-gradient"` / `layoutId="variables-label"` with the
 * collapsed trigger in `VariablesExpandable`, so both magic-move (one element,
 * shared transition) on expand rather than swapping out for one another.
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
  const showEditModal = actions.editingPath !== null || actions.creatingType !== null;

  return (
    <div className="flex flex-col gap-2">
      {/* Header — its OWN gradient card, detached from the body card below (a gap
       *  separates them). Shares `layoutId="variables-gradient"` with the
       *  collapsed trigger in `VariablesExpandable`, so the gradient does a
       *  magic-move morph between the two states (one element, shared
       *  transition) instead of one swapping out for the other. The gradient
       *  sits in an `inset-0` layer with a faint dark scrim for white-control
       *  legibility; the controls ride in a `relative` row on top. */}
      <motion.header
        layoutId="variables-gradient"
        className="relative flex items-center gap-2 px-2 py-2 overflow-hidden rounded-xl"
      >
        {/* Gradient + scrim — behind the controls. */}
        <div className="absolute inset-0" style={previewStyle('variables')} />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent" />
        <div className="pointer-events-none absolute inset-0 bg-black/10" />

        {/* LEFT — variables glyph (no in-card drilling → no Back button). */}
        <span className="relative p-1 text-white/90">
          <Boxes size={14} />
        </span>

        {/* CENTER — the static title. Shares `layoutId="variables-label"` with
         *  the collapsed trigger's centered label, so "Variables" magic-moves
         *  from the rectangle's center to here on expand. */}
        <motion.span
          layoutId="variables-label"
          className="relative flex-1 min-w-0 truncate text-[11px] font-semibold text-white"
        >
          Variables
        </motion.span>

        {/* RIGHT — pop-out (always) + close. */}
        <button
          type="button"
          aria-label="Open in manager"
          title="Open in manager"
          onClick={onPopOut}
          className="relative p-1 rounded-md text-white/90 hover:text-white hover:bg-white/15 transition-colors"
        >
          <Maximize2 size={13} />
        </button>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="relative p-1 rounded-md text-white/90 hover:text-white hover:bg-white/15 transition-colors"
        >
          <X size={14} />
        </button>
      </motion.header>

      {/* Body — its OWN plain white card, separate from the gradient header
       *  above. Fades in just after the header gradient starts its magic-move
       *  morph (the gradient leads, the list follows). Content-height host; the
       *  outer sidebar `ScrollArea` owns overflow. */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2, delay: 0.05 }}
        className="rounded-xl border border-[var(--panel-separator)] overflow-hidden"
        style={{ background: 'var(--white)' }}
      >
        <ListView
          sets={sets}
          activeSetId={activeSetId}
          onSelectSet={setSelectedSetId}
          onEditVariable={actions.startEdit}
          onCreateVariable={(type, at) => actions.startCreate(type ?? 'color', at)}
          actions={actions}
        />
      </motion.div>

      {/* Edit/create popup — anchored BESIDE the panel (the anchor point comes
       *  from the trigger via `useVariableListActions`). Mounted only while
       *  creating/editing; portals to the body, so it sits over the canvas next
       *  to the sidebar, never inside the card. */}
      {showEditModal && activeSetId && (
        <EditVariableModal
          setId={activeSetId}
          editPath={actions.editingPath}
          defaultType={actions.creatingType}
          onClose={actions.handleCloseEdit}
          anchor={actions.anchor ?? undefined}
        />
      )}
      {actions.confirmDialog}
    </div>
  );
}
