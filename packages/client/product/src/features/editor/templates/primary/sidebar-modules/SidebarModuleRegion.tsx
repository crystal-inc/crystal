import { useRef, type ReactNode } from 'react';
import {
  PANEL_RESIZE_HANDLE_THICKNESS,
  Panel,
  type PanelContextValue,
} from '@/shared/panel';
import type {
  SidebarModuleDragRange,
  SidebarModuleHeight,
} from './useSidebarModuleHeight';

/**
 * Where a module's grip sits.
 *
 * `gap` means the gesture also resizes the card below by the inverse amount.
 * The control still belongs to this card and stays on its bottom border: the
 * two cards are separate surfaces, not two halves of a shared container.
 *
 * `edge` puts it ON the card's bottom edge, for the LAST module in the column,
 * where there is no lower card to resize in the opposite direction.
 */
export type SidebarModuleHandlePlacement = 'gap' | 'edge';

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
  /** Independent horizontal controller for this card, never for the stack. */
  width: PanelContextValue;
  /** Accessible name of this card's own right-edge width control. */
  widthHandleLabel: string;
  /** A collapsed card fits its heading and offers no resize handles. */
  collapsed?: boolean;
  /** The card radius the hover affordance follows around either corner. */
  surfaceRadius: number;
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
  /** Extra classes for the module's box, e.g. how it enters the column. */
  className?: string;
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
  width,
  widthHandleLabel,
  collapsed = false,
  surfaceRadius,
  below = null,
  children,
  handle,
  shrink,
  shrinkPastContent = false,
  pinnedClaim,
  className,
}: SidebarModuleRegionProps) {
  const pinned = module.height !== null;

  return (
    <Panel.Provider {...module.panel}>
      <Panel.Region
        elementRef={module.regionRef}
        className={className}
        style={{
          height: undefined,
          width: collapsed ? 'fit-content' : width.state.size,
          maxWidth: collapsed ? width.state.size : undefined,
          flexShrink: shrink,
          // Three states, and the middle one is the whole of the fix: squeeze
          // freely (Layers), claim a stated floor while pinned (Tokens), or
          // leave flexbox's automatic minimum to relay whatever the content
          // asks for (everything else, and every module before it was pinned).
          minHeight: shrinkPastContent ? 0 : pinned ? pinnedClaim : undefined,
        }}
      >
        <Panel.Provider {...width}>
          {children}
          {!collapsed && (
            <Panel.ResizeHandle
              label={widthHandleLabel}
              surfaceRadius={surfaceRadius}
            />
          )}
        </Panel.Provider>

        {collapsed || handle === null ? null : (
          /* The grip's own strip is a containing block, so the handle anchors
           * to this card's bottom border rather than to another positioned
           * ancestor. Its proximity target straddles that border invisibly.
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
              surfaceRadius={surfaceRadius}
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
  surfaceRadius,
}: {
  above: SidebarModuleHeight;
  below: SidebarModuleHeight | null;
  handle: SidebarModuleHandle;
  surfaceRadius: number;
}) {
  const gesture = useRef<PairedResizeGesture | null>(null);
  const paired =
    handle.placement === 'gap' && below !== null && below.resizable;

  const resizeHandle = (
    <Panel.ResizeHandle label={handle.label} surfaceRadius={surfaceRadius} />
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
    const aboveSize = active.aboveSize + delta;
    const belowSize = active.belowSize - delta;
    if (aboveSize !== above.panel.state.size)
      above.resizeGesture.resizeShared(aboveSize);
    if (belowSize !== below.panel.state.size)
      below.resizeGesture.resizeShared(belowSize);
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
    // The outer footprint stays fixed. Each half must fit between its floor
    // and the height of its content, independently of the viewport ceiling.
    minDelta: Math.max(
      aboveRange.min - aboveSize,
      belowSize - (below.contentHeight ?? Infinity),
    ),
    maxDelta: Math.min(
      belowSize - belowRange.min,
      (above.contentHeight ?? Infinity) - aboveSize,
    ),
  };
}

/** The upper module's reachable range after the lower one's limits are added. */
function pairedRange(
  above: SidebarModuleHeight,
  below: SidebarModuleHeight,
): PanelContextValue['meta'] {
  const { aboveSize, minDelta, maxDelta } = pairedGesture(
    above,
    below,
    { min: above.panel.meta.minSize, max: above.panel.meta.maxSize },
    { min: below.panel.meta.minSize, max: below.panel.meta.maxSize },
  );
  return { minSize: aboveSize + minDelta, maxSize: aboveSize + maxDelta };
}

/**
 * Where the grip's strip is pinned within the region.
 *
 * Both placements stay on the bottom border of the card they resize. For a
 * pinned last module that paints past the height claimed by its region, that
 * visible border is measured from the top; everywhere else it is the region's
 * own bottom edge.
 */
function handleOffset(
  placement: SidebarModuleHandlePlacement,
  height: number | null,
): { top: number } | { bottom: number } {
  if (placement === 'gap' || height === null) return { bottom: 0 };
  return { top: height - PANEL_RESIZE_HANDLE_THICKNESS };
}
