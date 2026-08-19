import { useMemo, useState } from 'react';
import {
  PANEL_RESIZE_HANDLE_THICKNESS,
  Panel,
  usePanelController,
} from '@/shared/panel';
import { CONTROL_HEIGHT } from '@/shared/app-shell';
import {
  EDITOR_STORAGE_KEYS,
  editorPanelPersistence,
} from '@/features/editor/core/storage/editorStorage';
import { useOrderedSets } from '@/features/editor/core/tokens';
import { useTokenListActions } from '../shared/hooks';
import { EditTokenModal } from '../shared/components/EditTokenModal';
import { ListView } from './views/ListView';
import { TokenThemesSection } from './views/TokenThemesSection';
import { TokenSetsSection } from './views/TokenSetsSection';
import { TokensToolsMenu } from './TokensToolsMenu';

/**
 * The Tokens surface — the ONE of them: the left editor panel, composed
 * top-to-bottom along the domain hierarchy —
 *
 *   1. Token Themes — the active one per Token Theme Group, plus their CRUD
 *   2. Token Sets   — canonical cascade order, slash tree, status, reorder
 *   3. Tokens       — the selected Set, grouped by concrete registry type
 *
 * Every section drives the canonical Store commands, and every control is an
 * existing primitive: this surface owns information architecture and behavior,
 * not a component system.
 *
 * It carries NO header. The shell titlebar above it names the surface and holds
 * the panel toggle that closes it, so a title or a ✕ here would be a second
 * control for an act the shell already owns.
 *
 * Creating or editing a Token opens the shared `EditTokenModal` as a
 * floating popup anchored BESIDE the panel. The anchor is supplied by the
 * list's row/group triggers via `anchorBesideTrigger` and threaded through
 * `useTokenListActions`. There is no in-card edit drill-down.
 */
/**
 * Bounds for the Token Themes + Sets region, in pixels.
 *
 * The floor is the resize handle's own hit strip. Dragged all the way up, the
 * region collapses to nothing but its handle: Token Themes and Sets go away and
 * the Tokens list gets the whole panel, which is what someone deep in a Set
 * wants.
 *
 * It deliberately stops AT the handle rather than at zero. The handle is
 * positioned against the region's bottom edge, so a zero-height region would
 * push it above the panel, where the surface's `overflow-hidden` clips it —
 * and a user who dragged that far could never drag back.
 *
 * The maximum keeps the Tokens list — the thing the panel is for — from being
 * squeezed to a sliver.
 *
 * The default is measured rather than felt: 46 for the Token Themes row (its
 * control plus the row's padding), 36 for the Set section's header, 8 for the
 * body's foot, and 28 per Set row. 180 therefore opens on three Sets and the
 * top of a fourth — enough for the documents that have a handful, and the
 * clipped row is what says the list goes on. The Tokens keep the rest, because
 * they are what the panel is for and what a designer scrolls.
 */
const TOP_REGION_MIN_HEIGHT = PANEL_RESIZE_HANDLE_THICKNESS;
const TOP_REGION_DEFAULT_HEIGHT = 180;
const TOP_REGION_MAX_HEIGHT = 520;

/** The gap the Tools pill keeps from the panel's bottom and trailing edges. */
const TOOLS_INSET = 12;

/**
 * How far the last Token row must be able to scroll past the Tools pill.
 *
 * The pill floats OVER the list on a zero-height rail, so nothing in the layout
 * reserves the band it covers and the final rows would come to rest underneath
 * it. This is that band: the pill's own height, the inset it keeps from the
 * panel's edge, and one more of the same so the last row clears the pill rather
 * than stopping against it.
 */
const TOOLS_CLEARANCE = CONTROL_HEIGHT + TOOLS_INSET * 2;

export function TokensView() {
  const sets = useOrderedSets();

  // The split between "which Set" and "what is in it". `side: 'top'` because
  // the resized region is the upper one: the handle rides its bottom edge and
  // dragging down grows it.
  const topRegion = usePanelController({
    side: 'top',
    defaultSize: TOP_REGION_DEFAULT_HEIGHT,
    minSize: TOP_REGION_MIN_HEIGHT,
    maxSize: TOP_REGION_MAX_HEIGHT,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.tokensTopHeight,
    }),
  });

  // Selected Set — defaults to the first in cascade order; falls back when a
  // selected Set is removed. Derived, never synced with an effect.
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);
  const activeSetId = useMemo(() => {
    const fallback = sets[0]?.id ?? null;
    if (selectedSetId && sets.some((s) => s.id === selectedSetId))
      return selectedSetId;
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
  const modalSetId =
    actions.editingTokenId !== null ? actions.editingSetId : activeSetId;

  return (
    // Two regions, each scrolling on its own, with a draggable rule between
    // them — so choosing a Set never scrolls the Tokens out of view, and a long
    // Set list never pushes them off the bottom. `min-h-0` is what lets the
    // regions be bounded by the panel rather than by their content.
    <div className='flex min-h-0 flex-1 flex-col'>
      {/* WHAT you are looking at: the active TokenThemes, and the Set they resolve
       *  through. Its height is the user's to set, within bounds. */}
      <Panel.Provider {...topRegion}>
        <Panel.Region as='section' aria-label='Themes and Token Sets'>
          {/* The scroll lives INSIDE the region so the handle stays pinned to
           *  its bottom edge instead of scrolling away with the Set list. */}
          <div className='min-h-0 flex-1 overflow-y-auto'>
            <TokenThemesSection />
            <TokenSetsSection
              activeSetId={activeSetId}
              onSelectSet={setSelectedSetId}
            />
          </div>
          {/* The rule IS the division here — there is no surface border under
           *  it — so it is drawn at rest, in the panel's own separator. */}
          <Panel.ResizeHandle showSeparator />
        </Panel.Region>
      </Panel.Provider>

      {/* WHAT IS IN IT: the selected Set's Tokens — flush, no bordered card and
       *  no separator rules, since the list stacks one section per registry
       *  type and a hairline under each would read as a ladder. Takes whatever
       *  height the region above leaves it. */}
      <section
        aria-label='Tokens'
        className='flex min-h-0 flex-1 flex-col overflow-y-auto'
      >
        {/* `shrink-0` because the list's own root carries `min-h-0` and would
         *  otherwise be squeezed to fit, spilling its rows past a box shorter
         *  than they are — and padding on a box the content has already left
         *  reserves nothing. */}
        <div className='shrink-0' style={{ paddingBottom: TOOLS_CLEARANCE }}>
          <ListView activeSetId={activeSetId} actions={actions} />
        </div>

        {/* Tools — pinned to the panel's bottom-right, floating OVER the list.
         *  A zero-height sticky rail: `mt-auto` puts it on the bottom edge when
         *  the content is short, `sticky bottom-0` holds it there while the
         *  list scrolls beneath, and `h-0` means it overlays the rows instead
         *  of reserving a band of its own. The rail ignores the pointer so the
         *  rows under it stay clickable; the pill takes it back. */}
        <div className='pointer-events-none sticky bottom-0 z-20 mt-auto flex h-0 items-end justify-end'>
          <div
            className='pointer-events-auto'
            style={{ marginBottom: TOOLS_INSET, marginRight: TOOLS_INSET }}
          >
            <TokensToolsMenu activeSetId={activeSetId} />
          </div>
        </div>
      </section>

      {/* Edit/create popup — anchored BESIDE the panel (the anchor point comes
       *  from the trigger via `useTokenListActions`). Mounted only while
       *  creating/editing; portals to the body, so it sits over the canvas next
       *  to the sidebar, never inside the card. */}
      {showEditModal && (
        <EditTokenModal
          // Key on the target so re-pointing (edit A → edit B, edit → create)
          // remounts + re-seeds the draft — reset-with-key, no effect.
          key={JSON.stringify(
            actions.editingTokenId !== null
              ? [
                  'edit',
                  actions.editingSetId,
                  actions.editingTokenId,
                  actions.editingPath,
                ]
              : ['new', actions.creatingType],
          )}
          setId={modalSetId}
          editSetId={actions.editingSetId}
          editTokenId={actions.editingTokenId}
          editPath={actions.editingPath}
          defaultType={actions.creatingType}
          namePrefix={actions.creatingPrefix}
          onClose={actions.handleCloseEdit}
          onCreatedInSet={setSelectedSetId}
          anchor={actions.anchor ?? undefined}
        />
      )}
      {actions.confirmDialog}
    </div>
  );
}
