import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useMountEffect, useWindowEvent } from '@repo/shared/react';
import {
  PANEL_RESIZE_HANDLE_THICKNESS,
  usePanelController,
  type PanelContextValue,
} from '@/shared/panel';
import { workspaceModulePersistence } from '@/features/editor/core/storage/editorStorage';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

/**
 * The modules the canvas column stacks, and the names their heights are stored
 * under. Renaming one forgets every reader's height for it, so the strings are
 * the persisted vocabulary, not labels.
 */
export type SidebarModule = 'tasks' | 'layers' | 'tokens';

export interface SidebarModuleHeight {
  /**
   * The height the reader dragged this module to, or `null` while it still
   * sizes itself. `null` is rendered as NO height at all — not as a computed
   * one — which is what leaves the column's automatic rules in charge.
   */
  readonly height: number | null;
  /** Panel state for the module's region and its handle. */
  readonly panel: PanelContextValue;
  /**
   * Goes on the region. While the module sizes itself, this is what tells the
   * drag where the module actually IS.
   */
  readonly regionRef: (element: HTMLElement | null) => void;
}

/** The bounds a resize is held to: the floor it may reach, and the ceiling. */
interface SidebarModuleDragRange {
  readonly min: number;
  readonly max: number;
}

interface SidebarModuleHeightOptions {
  module: SidebarModule;
  /**
   * What a drag starts from before the region has reported its own height.
   *
   * A seed for the first frame only — a `ResizeObserver` reports the moment it
   * is attached — so it matters only where there is no observer to attach: a
   * server render, and jsdom.
   */
  seedHeight: number;
  minHeight: number;
  maxHeight: number;
  /**
   * How much of the window BELOW this module's top edge is already spoken for:
   * the clearance the column keeps at its own bottom, plus the floor and the
   * gap of every module under this one.
   *
   * Declared constants, summed by the column — never a measurement of a
   * sibling. See `reservedBelow` in `SidebarHomeView`, which is where the
   * column's shape is known and where the summing therefore belongs.
   */
  reservedBelow: number;
  /**
   * Whether this module has anything to scale.
   *
   * A module with no content offers no rule, so it is never pinned and renders
   * no height of its own. A height it was pinned to while it HAD content is
   * ignored rather than forgotten — the content can come back, and the reader's
   * arrangement should come back with it.
   */
  resizable?: boolean;
}

/**
 * One module's height in the canvas column: automatic until the reader drags
 * it, pinned to what they dragged it to afterwards, and remembered per
 * workspace.
 *
 * ## Automatic until pinned
 *
 * The column's automatic behaviour — content-driven, ceilinged, Layers last to
 * give way — is CSS the modules already carry. Nothing here reproduces it;
 * `height` is simply `null` until a drag, and a caller renders no height for
 * `null`. So an untouched column is the column that was there before, to the
 * pixel, and pinning is a thing added on top rather than a second sizing model
 * running alongside the first.
 *
 * Pinning is per module. Dragging the rule under Tasks says nothing about
 * Layers, which goes on sizing itself.
 *
 * ## Grabbing where the module is
 *
 * `usePanelController` holds a number at all times, and while a module sizes
 * itself that number is a default nobody chose. The drag reads it at
 * pointerdown to measure its delta from — so, left alone, the first press
 * would snap the card from the height it is at to that default before the
 * pointer had moved a pixel.
 *
 * The fix is that the size this hook PUBLISHES is the region's measured height
 * for as long as the module is automatic, and the controller's own number only
 * once the reader has pinned it. The measurement never travels the other way:
 * it is not fed back into the controller, so the controller's number changes
 * only when someone resizes, and its debounced write to storage can therefore
 * never persist a height nobody asked for.
 *
 * The observer is attached for the whole life of the element, pinned or not.
 * While the module is automatic it reports the height; either way it is the
 * signal that the layout around this module has moved, which is what
 * `enforceRange` has to be re-run against. See `onRegionResize`.
 *
 * ## The range is computed once per gesture
 *
 * `dragRange` is measured at POINTERDOWN and held for the whole drag; every
 * pointer move is arithmetic against the frozen numbers and reads no layout at
 * all. That is not an optimisation. The bound depends on where this module's
 * top edge sits, and a drag can move that edge — so a bound re-derived per move
 * would be measured against the layout the same gesture is producing, and a
 * bound that chases its own drag walks the card down to its floor without the
 * reader asking for it.
 */
export function useSidebarModuleHeight({
  module,
  seedHeight,
  minHeight,
  maxHeight,
  reservedBelow,
  resizable = true,
}: SidebarModuleHeightOptions): SidebarModuleHeight {
  // Read once, like `pageGroupCollapse` before it: both assume the editor tree
  // is remounted for a different workspace, which is what navigating to one
  // does. Neither re-reads on the id changing under a mounted tree.
  const workspaceId = useWorkspaceDoc().id;
  const persistence = useMemo(
    () => workspaceModulePersistence({ workspaceId, sizeKey: module }),
    [workspaceId, module],
  );

  // The tri-state, kept as a flag beside the controller's number rather than as
  // a second number: a stored height means the reader has already pinned this
  // module, and `null` as the fallback is what distinguishes "stored" from
  // "defaulted to the same value".
  const [pinned, setPinned] = useState(
    () => persistence.storage.get<number | null>(module, null) !== null,
  );

  const controller = usePanelController({
    // The region resized is the one ABOVE the handle, and dragging down grows
    // it — the same reading `TokensView` gives its own top region.
    side: 'top',
    defaultSize: seedHeight,
    minSize: minHeight,
    maxSize: maxHeight,
    persistence,
  });

  const [measured, setMeasured] = useState(seedHeight);
  // Held for the whole life of the element, pinned or not — the measurement
  // stops at pinning, but the range below needs the region's POSITION every
  // time the reader starts asking for a new height.
  const region = useRef<HTMLElement | null>(null);

  /**
   * The height this module renders at, or `null` while it sizes itself.
   *
   * A module with nothing to scale is automatic whatever is in storage: it
   * offers no rule, so there is no gesture that could have meant that height
   * for the card it draws now. The stored number is left where it is.
   */
  const pinnedHeight = resizable && pinned ? controller.state.size : null;
  const automatic = pinnedHeight === null;

  /**
   * How far this module may be dragged, and how far back.
   *
   *   max = the window's bottom
   *       − this module's top edge        the ONE measurement
   *       − `reservedBelow`               the clearance the column keeps at its
   *                                       own bottom, plus the declared floor
   *                                       and gap of every module under this one
   *       − the rule's own thickness      so all of it stays grabbable
   *
   * clamped under the declared ceiling, which is a matter of taste rather than
   * of reach, and never below the declared floor.
   *
   * Two things it must NOT be. It must not be a declared constant: where a
   * module's top edge sits is a fact about the document above it and the window
   * around it, and no constant knows either. And it must not be measured
   * against the WINDOW's bottom, which is what it used to be — the column stops
   * short of that to clear the toolbar, and a pinned module paints past its
   * region, so a bound taken to the window ran the card over the toolbar and
   * over whatever sits under it in the column.
   *
   * What lies below is DECLARED rather than measured: each module states a
   * floor, and this leaves the sum of them alone. No module measures another,
   * so a drag cannot be bounded by a neighbour's current content — which would
   * be the same layout-chases-gesture mistake one card further along. Reserving
   * a floor for a module whose content is shorter than it stops the drag a
   * little early, which is the harmless direction.
   */
  const dragRange = useCallback((): SidebarModuleDragRange => {
    const element = region.current;
    if (element === null || typeof window === 'undefined') {
      return { min: minHeight, max: maxHeight };
    }
    const top = element.getBoundingClientRect().top;
    const reach =
      window.innerHeight - top - reservedBelow - PANEL_RESIZE_HANDLE_THICKNESS;
    return {
      min: minHeight,
      max: Math.max(minHeight, Math.min(maxHeight, reach)),
    };
  }, [maxHeight, minHeight, reservedBelow]);

  // What the rule REPORTS, which has to be what the resize enforces. Held as
  // state rather than derived per render because deriving it would measure the
  // layout during a render, and the number only changes at the three moments
  // below.
  const [range, setRange] = useState<SidebarModuleDragRange>(() => ({
    min: minHeight,
    max: maxHeight,
  }));
  // The gesture's own range, frozen at pointerdown. `null` between gestures.
  const gestureRange = useRef<SidebarModuleDragRange | null>(null);

  /** Measure the range, publish it for the rule to report, and return it. */
  const refreshRange = useCallback((): SidebarModuleDragRange => {
    const next = dragRange();
    setRange((current) =>
      current.min === next.min && current.max === next.max ? current : next,
    );
    return next;
  }, [dragRange]);

  /**
   * Bring a pinned height back within the range, without a gesture.
   *
   * A drag is clamped as it happens, but a pinned height refuses to shrink, so
   * it goes on standing over space the column no longer has the moment its
   * range moves under it. This is the one validation for that, and it measures
   * through the SAME `dragRange` the gesture does — two statements of one bound
   * would agree until the day one of them was edited.
   *
   * It is the TRIGGERS that decide whether it is any good, and there are three
   * (below). Two of them used to be all of them, described here as "the two
   * moments a height can arrive that way", which was true only while a module's
   * top edge could not move.
   *
   * ## Why a correction settles rather than chasing itself
   *
   * A correction changes the layout, which fires the trigger below, which runs
   * this again. It stops, for three reasons that hold together:
   *
   *   - It is IDEMPOTENT at a fixed top edge. `max` is measured from this
   *     module's TOP, and a module's own height cannot move its own top — what
   *     is above it did not change. So the re-run finds `pinnedHeight === max`,
   *     the strict `>` fails, and nothing is written.
   *   - It only ever SHRINKS. A height never grows without a gesture, and it is
   *     floored at `minHeight`, so a chain of corrections is monotone and
   *     bounded.
   *   - It cannot start one below it. Shrinking this card RELEASES space, so a
   *     module further down sees its `max` GROW — and a grown `max` is never a
   *     trigger, because the condition is one-sided.
   */
  const enforceRange = () => {
    if (!resizable) return;
    const { max } = refreshRange();
    // Strictly greater, so every correction shrinks and the check settles.
    if (pinnedHeight !== null && pinnedHeight > max) {
      controller.actions.resize(max);
    }
  };
  // 1. Arriving: the stored height is this render's height, and the layout it
  //    has to fit in exists by the time a mount effect runs.
  useMountEffect(enforceRange);
  // 2. The window it had to fit in is not the window any more — which moves the
  //    column's bottom, and so every module's range at once.
  useWindowEvent('resize', enforceRange);

  /**
   * 3. This module's own box was re-laid-out.
   *
   * The third trigger, and the one the other two cannot stand in for. A range
   * is the column's bottom less this module's TOP edge, and that edge moves
   * whenever the column redistributes: a chat arrives and grows Tasks, the
   * Tasks/Layers rule is dragged, Tokens appears or is dismissed. None of the
   * three is a window resize, and until this existed none of them re-validated
   * anything — the pinned card simply went on standing over space it no longer
   * had, which is Layers pushed past Tokens.
   *
   * ## Why the module's own box is enough, and why it is the only honest signal
   *
   * The cause is always a SIBLING changing size, and reading a sibling to learn
   * that is exactly what this column does not do — a module bounded by its
   * neighbour's current content is the layout-chases-gesture mistake one card
   * further along. It does not have to. The column is a fixed box, so a sibling
   * growing is a deficit the column must find, and it finds it by SQUEEZING the
   * regions that will give — this one among them. A module's top edge moving
   * down and its own region being squeezed are the same event seen from two
   * ends, so watching its own box catches every cause without naming any of
   * them. That is also why `reservedBelow` needs no trigger of its own: a
   * reserve that stops being satisfiable is, by definition, a column that has
   * run out, and a column that has run out squeezes.
   *
   * The one module this leaves on the old two triggers is Tasks, which the
   * column may never squeeze (`shrink: 0`) — and Tasks is first, so its top
   * edge is the only one that cannot move. Its range was already complete.
   *
   * ## Inert during this module's own gesture
   *
   * A drag grows the card, the card re-lays out the region, the region fires
   * this. Re-measuring there would put back precisely the feedback loop the
   * frozen range exists to prevent, so a held `gestureRange` means silence.
   * A NEIGHBOUR's gesture is not silenced and must not be: a rule dragged above
   * this module is one of the three causes, and this module's own range is not
   * the one that gesture froze.
   */
  const onRegionResize = () => {
    if (gestureRange.current !== null) return;
    const element = region.current;
    if (element === null) return;
    if (automatic) {
      // The BORDER box, because that is what a `height` style sets. Rounded so
      // a fractional layout does not re-render the column over a hundredth of a
      // pixel. Only while automatic: pinned, the region may be squeezed below
      // the card painting past it, and that is not the module's height.
      setMeasured(Math.round(element.getBoundingClientRect().height));
    }
    enforceRange();
  };
  // The observer outlives the render that attached it, so it calls through a
  // ref rather than closing over one render's answer. A stale closure would
  // check last render's height against last render's range — the one thing
  // this trigger exists to stop being true.
  //
  // Kept current after commit rather than during render, which is the rule
  // React's own lint states and the shape `DragProvider` already uses for its
  // manager. A LAYOUT effect, though, not a passive one: a passive effect is
  // flushed on the scheduler's terms, while a `ResizeObserver` fires once the
  // browser has recalculated layout and before it paints — so the commit that
  // MOVED this box could deliver its own callback ahead of the update that told
  // it what moved.
  const latestRegionResize = useRef(onRegionResize);
  useLayoutEffect(() => {
    latestRegionResize.current = onRegionResize;
  });

  const regionRef = useCallback((element: HTMLElement | null) => {
    region.current = element;
    if (element === null) return;
    // Absent under jsdom, where there is no layout to observe anyway. The
    // seed then stands in, as it does on the first frame everywhere else.
    if (typeof ResizeObserver === 'undefined') return;
    const observe = new ResizeObserver(() => latestRegionResize.current());
    observe.observe(element);
    // React 19 calls a ref callback's return value on detach, so the observer's
    // life is exactly the element's — and this callback has no dependencies, so
    // that life is the whole of it rather than one per pinned/automatic state.
    // `region.current` is left as it is: React hands the next element over
    // before it would matter, and clearing it here would race a detach against
    // an in-flight drag.
    return () => observe.disconnect();
  }, []);

  return useMemo<SidebarModuleHeight>(
    () => ({
      height: pinnedHeight,
      panel: {
        state: {
          ...controller.state,
          size: pinnedHeight ?? measured,
        },
        actions: {
          ...controller.actions,
          // Freeze the range for the gesture, and let it go again. Everything
          // between the two runs against the frozen numbers.
          beginResize: () => {
            gestureRange.current = refreshRange();
          },
          endResize: () => {
            gestureRange.current = null;
          },
          resize: (size: number) => {
            // Nothing to scale means no rule, so nothing should be calling
            // this — refusing here is what makes "cannot be pinned" a fact
            // about the module rather than about the column drawing it.
            if (!resizable) return;
            // A resize IS the pinning — there is no separate gesture for it,
            // and the keyboard's arrows pin exactly as the pointer does.
            setPinned(true);
            // The gesture's own range while one is running; a fresh measurement
            // otherwise, which is what a keyboard step gets — one press is a
            // discrete act, not a gesture, so it may read the layout it starts
            // from. The controller clamps to the declared range afterwards, and
            // this range already sits inside it.
            const { min, max } = gestureRange.current ?? refreshRange();
            controller.actions.resize(Math.min(Math.max(size, min), max));
          },
        },
        // The range the drag ENFORCES, not the one taste declares — so the rule
        // reports the control the reader actually has.
        meta: { minSize: range.min, maxSize: range.max },
      },
      regionRef,
    }),
    [
      controller,
      measured,
      pinnedHeight,
      range,
      refreshRange,
      regionRef,
      resizable,
    ],
  );
}
