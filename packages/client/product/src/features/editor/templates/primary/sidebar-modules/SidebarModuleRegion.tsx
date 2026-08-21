import { useRef, type ReactNode } from 'react';
import {
  PANEL_RESIZE_HANDLE_THICKNESS,
  Panel,
  type PanelContextValue,
} from '@/shared/panel';
import { CONTROL_ROW_INSET } from '@/shared/app-shell';
import type {
  SidebarModuleDragRange,
  SidebarModuleHeight,
} from './useSidebarModuleHeight';

/**
 * Where a module's grip sits.
 *
 * `gap` puts it in the column's own gap, BELOW the card — the rule between two
 * cards, which is what a reader reaches for to change how the space above and
 * below it is divided. The RULE goes at the gap's exact centre and the hit
 * strip is centred on the rule, so what the reader grabs is where they see it.
 *
 * `edge` puts it ON the card's bottom edge, for the LAST module in the column,
 * where the gap below is not a gap between two things but the empty rest of the
 * canvas. A grip floating out there would belong to nothing, so here the rule
 * IS the edge and the strip sits just inside it.
 */
export type SidebarModuleHandlePlacement = 'gap' | 'edge';

/**
 * Where a `gap` grip's hit strip starts, measured up from the card's bottom
 * edge — i.e. how far the strip's own bottom hangs below that edge.
 *
 * The rule belongs at the gap's centre, the strip belongs centred on the rule,
 * and the strip's rule is drawn across its middle (`linePlacement: 'center'`).
 * So the strip's centre and the gap's centre are the same point, and its bottom
 * is half a strip past it.
 *
 * With a 6px gap and a 6px strip these come out equal and the strip fills the
 * gap exactly, touching both cards and covering neither. A gap NARROWER than
 * the strip leaves it overlapping each card by half the difference, which is
 * the right trade: a rule that overlaps a card is wrong, a few pixels of
 * grabbable area over one is not.
 */
const GAP_HANDLE_DROP =
  CONTROL_ROW_INSET / 2 + PANEL_RESIZE_HANDLE_THICKNESS / 2;

export interface SidebarModuleHandle {
  placement: SidebarModuleHandlePlacement;
  /**
   * Which module's bottom edge this grip moves, in the reader's words. The
   * three grips are different controls and have to say so — "Resize panel"
   * three times over is one control to anyone who cannot see where they sit.
   */
  label: string;
}

interface SidebarModuleRegionProps {
  module: SidebarModuleHeight;
  /** The next visible module, when this region's rule sits between two cards. */
  below?: SidebarModuleHeight | null;
  children: ReactNode;
  /**
   * The grip, or `null` when this module has no resizable edge. The region
   * stays either way — a height the reader pinned goes on holding whether or
   * not the neighbour that gave them a shared divider is still on screen.
   */
  handle: SidebarModuleHandle | null;
  /**
   * How readily the column takes this module's height back when it runs out —
   * the flex shrink factor, carried on this box because this box is now the
   * column's child. Tokens gives way first, then Layers, and Tasks never; the
   * numbers are the ones the modules themselves carried before a region wrapped
   * them.
   */
  shrink: number;
  /**
   * Whether the column may squeeze this module past its own content.
   *
   * Only Layers may, and only because it scrolls: a short column shows fewer
   * rows rather than spilling. Everything else keeps flexbox's automatic
   * minimum, which is also how the Tokens module's own floor still reaches the
   * column through this box — the box asks for at least what it holds, and what
   * it holds asks for its floor.
   */
  shrinkPastContent?: boolean;
  /**
   * How much of the column this module CLAIMS once the reader has pinned it —
   * normally the floor it would have given way to on its own.
   *
   * Pass it for a module whose pinned height must be PAINTED without being
   * CLAIMED. A pinned module refuses to shrink, so without this its full pinned
   * height is what the column has to find; in a column that is already full,
   * that is found by shrinking the module ABOVE, whose bottom edge is this
   * module's top — and the reader who dragged the bottom edge down watches the
   * whole card slide up instead.
   *
   * Stating the claim as this floor puts the column back exactly where it was:
   * the module gives way on the same terms it did before it was pinned, the
   * modules above it are asked for nothing, and the pinned height overflows the
   * bottom of the region rather than coming out of a neighbour. The column is a
   * floating overlay over the canvas, so a card that runs past its bottom runs
   * over the canvas — which is where the reader dragged it to.
   *
   * It only means anything for a module whose CONTENT can outlive this box:
   * one that carries its own height (Tokens does, through its bounds) rather
   * than taking it from the card, which shrinks along with the region.
   */
  pinnedClaim?: number;
}

/**
 * One module's box in the canvas column: what the column measures, and what a
 * resize handle has to be positioned against.
 *
 * It renders NO height of its own — `Panel.Region` spreads the caller's style
 * after its own, so `height: undefined` leaves the box automatic. The height
 * the reader pinned goes on what the region HOLDS: the card itself, or, for a
 * module that owns its own box, the bounds that box is given. The region then
 * shrink-wraps it, which is what puts a handle on its bottom edge on the bottom
 * edge of the thing the reader can see.
 *
 * With a `pinnedClaim` the two come apart, deliberately and in one direction
 * only: the column may squeeze the region below what it holds, and what it
 * holds paints on past it. `handleOffset` is where that is accounted for.
 */
export function SidebarModuleRegion({
  module,
  below = null,
  children,
  handle,
  shrink,
  shrinkPastContent = false,
  pinnedClaim,
}: SidebarModuleRegionProps) {
  const pinned = module.height !== null;

  return (
    <Panel.Provider {...module.panel}>
      <Panel.Region
        elementRef={module.regionRef}
        style={{
          height: undefined,
          flexShrink: shrink,
          // Three states, and the middle one is the whole of the fix: squeeze
          // freely (Layers), claim a stated floor while pinned (Tokens), or
          // leave flexbox's automatic minimum to relay whatever the content
          // asks for (everything else, and every module before it was pinned).
          minHeight: shrinkPastContent ? 0 : pinned ? pinnedClaim : undefined,
        }}
      >
        {children}

        {handle === null ? null : (
          /* The grip's own strip, so the handle inside it can be positioned
           * OUTSIDE the region — a `gap` grip sits in the space between two
           * cards, which the handle's own `bottom-0` could never reach on its
           * own. An absolutely positioned box is a containing block, so the
           * handle anchors here rather than to the region.
           *
           * The column ignores the pointer and hands it back per card, so a
           * grip that did not take it back would not be grabbable. */
          <div
            className='pointer-events-auto absolute inset-x-0'
            style={{
              ...handleOffset(handle.placement, module.height),
              height: PANEL_RESIZE_HANDLE_THICKNESS,
            }}
          >
            {/* No rule at rest. The cards' own edges already divide the
             *  column, and a hairline drawn in the gap between two of them
             *  would read as something left over on the canvas. */}
            <SidebarModuleResizeHandle
              above={module}
              below={below}
              handle={handle}
            />
          </div>
        )}
      </Panel.Region>
    </Panel.Provider>
  );
}

interface PairedResizeGesture {
  above: SidebarModuleHeight;
  below: SidebarModuleHeight;
  aboveSize: number;
  belowSize: number;
  minDelta: number;
  maxDelta: number;
}

/**
 * The handle between two cards is one shared divider: whatever height one side
 * gains, the other gives back. A handle on the column's last edge remains the
 * ordinary one-panel control.
 */
function SidebarModuleResizeHandle({
  above,
  below,
  handle,
}: {
  above: SidebarModuleHeight;
  below: SidebarModuleHeight | null;
  handle: SidebarModuleHandle;
}) {
  const gesture = useRef<PairedResizeGesture | null>(null);
  const paired =
    handle.placement === 'gap' && below !== null && below.resizable;

  const resizeHandle = (
    <Panel.ResizeHandle
      label={handle.label}
      linePlacement={handle.placement === 'gap' ? 'center' : 'edge'}
    />
  );

  if (!paired || below === null) return resizeHandle;

  const beginPair = (): PairedResizeGesture => {
    const aboveRange = above.resizeGesture.begin();
    const belowRange = below.resizeGesture.begin();
    const next = pairedGesture(above, below, aboveRange, belowRange);
    gesture.current = next;
    return next;
  };

  const endPair = (active: PairedResizeGesture): void => {
    active.above.resizeGesture.end();
    active.below.resizeGesture.end();
    if (gesture.current === active) gesture.current = null;
  };

  const resizePair = (
    active: PairedResizeGesture,
    requestedAboveSize: number,
  ): void => {
    const requestedDelta = requestedAboveSize - active.aboveSize;
    const delta = Math.min(
      Math.max(requestedDelta, active.minDelta),
      active.maxDelta,
    );
    active.above.resizeGesture.resizeShared(active.aboveSize + delta);
    active.below.resizeGesture.resizeShared(active.belowSize - delta);
  };

  const pairedPanel: PanelContextValue = {
    state: above.panel.state,
    meta: pairedRange(above, below),
    actions: {
      ...above.panel.actions,
      beginResize: () => {
        beginPair();
      },
      endResize: () => {
        const active = gesture.current;
        if (active !== null) endPair(active);
      },
      resize: (size: number) => {
        const active = gesture.current;
        if (active !== null) {
          resizePair(active, size);
          return;
        }

        // A keyboard press is one complete resize rather than a continuous
        // gesture. Freeze both ranges just for this step so it obeys the same
        // shared bounds as a pointer drag.
        const keyboardStep = beginPair();
        resizePair(keyboardStep, size);
        endPair(keyboardStep);
      },
    },
  };

  return <Panel.Provider {...pairedPanel}>{resizeHandle}</Panel.Provider>;
}

function pairedGesture(
  above: SidebarModuleHeight,
  below: SidebarModuleHeight,
  aboveRange: SidebarModuleDragRange,
  belowRange: SidebarModuleDragRange,
): PairedResizeGesture {
  const aboveSize = above.panel.state.size;
  const belowSize = below.panel.state.size;
  return {
    above,
    below,
    aboveSize,
    belowSize,
    // The pair's outer footprint does not move, so neither module's dynamic
    // viewport ceiling limits the split. Only their floors do: the upper half
    // cannot shrink through its own, and cannot grow through the lower one's.
    minDelta: aboveRange.min - aboveSize,
    maxDelta: belowSize - belowRange.min,
  };
}

/** The upper module's reachable range after the lower one's limits are added. */
function pairedRange(
  above: SidebarModuleHeight,
  below: SidebarModuleHeight,
): PanelContextValue['meta'] {
  const total = above.panel.state.size + below.panel.state.size;
  return {
    minSize: above.panel.meta.minSize,
    maxSize: total - below.panel.meta.minSize,
  };
}

/**
 * Where the grip's strip is pinned within the region.
 *
 * A `gap` grip hangs below the region's bottom edge, far enough for its rule to
 * land at the centre of the gap. An `edge` grip sits at the bottom of what the
 * reader can SEE — which is the region's own bottom edge, except where a pinned
 * module paints past it: then the region has been squeezed by the column and
 * the card runs on to the pinned height, so the grip is measured from the top
 * instead. The two agree wherever the region was not squeezed.
 */
function handleOffset(
  placement: SidebarModuleHandlePlacement,
  height: number | null,
): { top: number } | { bottom: number } {
  if (placement === 'gap') return { bottom: -GAP_HANDLE_DROP };
  if (height === null) return { bottom: 0 };
  return { top: height - PANEL_RESIZE_HANDLE_THICKNESS };
}
