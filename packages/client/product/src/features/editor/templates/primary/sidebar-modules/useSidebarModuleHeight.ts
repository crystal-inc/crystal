import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  PANEL_RESIZE_HANDLE_THICKNESS,
  usePanelController,
  type PanelContextValue,
} from '@/shared/panel';
import { workspaceModulePersistence } from '@/features/editor/core/storage/editorStorage';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';

/**
 * The modules the canvas column stacks, and the names their heights are stored
 * under. Renaming one forgets every reader's height for it, so the strings are
 * the persisted vocabulary, not labels.
 */
export type SidebarModule = 'tasks' | 'layers' | 'tokens';

export interface SidebarModuleHeight {
  /**
   * The visible pinned height, capped by the content, or `null` when the
   * column's automatic sizing rules apply.
   */
  readonly height: number | null;
  /** Panel state for the module's region and its handle. */
  readonly panel: PanelContextValue;
  /** Whether this module currently has content whose height can be chosen. */
  readonly resizable: boolean;
  /** Intrinsic ceiling, including chrome, for the shared divider. */
  readonly contentHeight: number | undefined;
  /**
   * Starts and ends this module's frozen resize range.
   *
   * Exposed beside `panel` for a divider shared by two modules: it needs both
   * exact frozen ranges to find the delta that both sides can accept. The
   * ordinary one-module handle calls the same functions through `panel`.
   */
  readonly resizeGesture: {
    begin: () => SidebarModuleDragRange;
    end: () => void;
    /**
     * Pins an exact shared-divider size after the divider has enforced both
     * modules' floors. Its footprint does not grow, so the one-panel viewport
     * ceiling does not apply to either half independently.
     */
    resizeShared: (size: number) => void;
  };
  /**
   * Goes on the region. While the module sizes itself, this is what tells the
   * drag where the module actually IS.
   */
  readonly regionRef: (element: HTMLElement | null) => void;
}

/** The bounds a resize is held to: the floor it may reach, and the ceiling. */
export interface SidebarModuleDragRange {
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
  contentHeight?: number;
  /**
   * How much of the window BELOW this module's top edge is already spoken for:
   * the clearance the column keeps at its own bottom, plus the CLAIM and the
   * gap of every module under this one.
   *
   * Declared numbers, summed by the column — never a measurement of a sibling.
   * See `reservedBelow` in `SidebarHomeView`, which is where the column's shape
   * is known and where the summing therefore belongs.
   */
  reservedBelow: number;
  /**
   * Changes whenever any region in this column reports a resize.
   *
   * A module's range depends on its TOP edge, and a sibling above can move that
   * edge without resizing this module when the column still has spare room.
   * The column therefore broadcasts every region resize so all modules can
   * re-check their own position instead of assuming their own observer will
   * always fire.
   */
  columnLayoutVersion: number;
  /** Reports this region's resize to the column-wide signal above. */
  reportColumnLayout: () => void;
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
 * This hook owns one persisted height. The outside edge pins one such height;
 * a shared divider composes two hooks in `SidebarModuleRegion`, pins both, and
 * applies equal inverse deltas without changing either hook's storage model.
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
 * While the module is automatic it reports the height; either way it tells the
 * column that some top edge may have moved. The column broadcasts that fact so
 * every module re-runs `enforceRange` against its own position. See
 * `onRegionResize`.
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
  contentHeight,
  reservedBelow,
  columnLayoutVersion,
  reportColumnLayout,
  resizable = true,
}: SidebarModuleHeightOptions): SidebarModuleHeight {
  const minSize = Math.min(minHeight, contentHeight ?? Infinity);
  // Read once, like `pageGroupCollapse` before it: both assume the editor tree
  // is remounted for a different workspace, which is what navigating to one
  // does. Neither re-reads on the id changing under a mounted tree.
  const { key: workspaceId, legacyKey } = useWorkspaceViewIdentity();
  const persistence = useMemo(
    () =>
      workspaceModulePersistence({ workspaceId, legacyKey, sizeKey: module }),
    [workspaceId, legacyKey, module],
  );

  // The tri-state, kept as a flag beside the controller's number rather than as
  // a second number: a stored height means the reader has already pinned this
  // module, and `null` as the fallback is what distinguishes "stored" from
  // "defaulted to the same value".
  const [pinned, setPinned] = useState(
    () => persistence.storage.get<number | null>(module, null) !== null,
  );

  const controller = usePanelController({
    // This controller describes the module itself: dragging its bottom edge
    // down grows it. A gap divider composes two such controllers and sends the
    // inverse size to the module below.
    side: 'top',
    defaultSize: seedHeight,
    minSize,
    // NO ceiling here, and that is the point rather than an omission. How tall
    // this module may be is `dragRange`'s measured answer, and it is applied
    // before this action is ever called; a number here could only be a SECOND
    // bound, which is either the same one said twice or a quieter one that wins
    // without saying why. The floor stays, because it is a constant that knows
    // itself.
    maxSize: Number.POSITIVE_INFINITY,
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
  const requestedHeight = resizable && pinned ? controller.state.size : null;
  // The reader's preferred height can outlive a temporary change in content.
  const pinnedHeight =
    requestedHeight === null
      ? null
      : Math.min(requestedHeight, contentHeight ?? Infinity);
  const automatic = pinnedHeight === null;

  /**
   * How far this module may be dragged, and how far back.
   *
   *   max = the window's bottom
   *       − this module's top edge        the ONE measurement
   *       − `reservedBelow`               the clearance the column keeps at its
   *                                       own bottom, plus the claim and the
   *                                       gap of every module under this one
   *       − the rule's own thickness      so all of it stays grabbable
   *
   * and never below the declared floor.
   *
   * That is the WHOLE bound. There is no taste ceiling over it, and taking one
   * away is the fix rather than a tidy-up: a ceiling is a statement about how
   * much of a module anyone would WANT to see, and a reader dragging a rule is
   * overriding exactly that. Measured, the old ceilings stopped a Tasks drag at
   * 480 on a 1400px window with 668px of column left visibly empty below it —
   * a control that refuses to move, next to the space it refuses to move into,
   * and no way to find out why. Taste still governs the AUTOMATIC height, where
   * nobody has said otherwise; see `TASKS_MAX_HEIGHT` / `TOKENS_MAX_HEIGHT`.
   *
   * Two things it must NOT be. It must not be a declared constant: where a
   * module's top edge sits is a fact about the document above it and the window
   * around it, and no constant knows either. And it must not be measured
   * against the WINDOW's bottom — the column stops short of that to clear the
   * toolbar, and a pinned module paints past its region, so a bound taken to
   * the window ran the card over the toolbar and over whatever sits under it in
   * the column.
   *
   * What lies below is DECLARED rather than measured: each module states its
   * claim, and this leaves the sum of them alone. No module measures another,
   * so a drag cannot be bounded by a neighbour's current content — which would
   * be the same layout-chases-gesture mistake one card further along.
   */
  const dragRange = useCallback((): SidebarModuleDragRange => {
    if (typeof window === 'undefined') {
      return { min: minSize, max: minSize };
    }
    // A module that has not reported a box yet is measured as though it sat at
    // the very top of the window — the most room any module in this column
    // could have. It is a BOUND rather than a guess, so the first real
    // measurement narrows it and never widens it.
    const top = region.current?.getBoundingClientRect().top ?? 0;
    const reach =
      window.innerHeight - top - reservedBelow - PANEL_RESIZE_HANDLE_THICKNESS;
    // Floored, because a top edge is fractional and everything downstream of
    // this is not: the height it bounds is written to a style, read back as a
    // whole number, persisted, and — the reason it matters here — SPOKEN, and
    // "maximum 748.40625" is not a thing to say to anybody. Down rather than
    // up, so the number promised is one the column can actually give.
    return { min: minSize, max: Math.max(minSize, Math.floor(reach)) };
  }, [minSize, reservedBelow]);

  const limitToContent = useCallback(
    ({ min, max }: SidebarModuleDragRange): SidebarModuleDragRange => ({
      min: Math.min(min, contentHeight ?? Infinity),
      max: Math.min(max, contentHeight ?? Infinity),
    }),
    [contentHeight],
  );

  // What the rule REPORTS, which has to be what the resize enforces. Held as
  // state rather than derived per render because deriving it would measure the
  // layout during a render, and the number only changes at the three moments
  // below.
  //
  // Seeded at the floor, which is the only honest thing to say before anything
  // has been measured — and never seen, because the first of those three
  // moments is a LAYOUT effect and so lands before the first paint.
  const [range, setRange] = useState<SidebarModuleDragRange>(() => ({
    min: minSize,
    max: minSize,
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
   * (below): the terms of the bound changed, the window changed, or this
   * module's own box was re-laid-out. Between them they cover the two halves of
   * the bound — what the column leaves below, and where this module's top edge
   * sits — so neither half can move without the other side of the rule hearing
   * about it.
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
   *   - A viewport correction only shrinks the stored height, so a chain of
   *     corrections is monotone and bounded.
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
  // Reached through a ref for the same reason `onRegionResize` is: an effect
  // that fires on a CHANGE must run this render's answer, and a dependency
  // array cannot name a function rebuilt every render without re-running on
  // every render. Assigned in a layout effect declared BEFORE the trigger
  // below, so the trigger's own first run already has it.
  const latestEnforceRange = useRef(enforceRange);
  useLayoutEffect(() => {
    latestEnforceRange.current = enforceRange;
  });

  /**
   * 1. The TERMS of the bound changed — including the first time they were
   *    stated.
   *
   * `reservedBelow` is what the column leaves for the modules under this one,
   * and it moves without anything on screen resizing: a module appears below
   * or is dismissed, or one of them is pinned to a height smaller than the
   * floor it would otherwise have claimed. `resizable` is the other term — a
   * module with nothing to scale publishes no range, and the range it should
   * publish the moment content arrives is not the one it had while empty.
   *
   * Measured before this existed: with Tokens shown under a pinned Layers, the
   * Layers rule went on reporting `aria-valuemax="830"` while its drag enforced
   * 664 — the reserve had grown by 166 and nothing had told the rule. A rule
   * that advertises a control the reader does not have is worst for the reader
   * who can ONLY hear the advertisement.
   *
   * A LAYOUT effect, so an arriving stored height is brought inside its range
   * before the first paint rather than one frame into it.
   */
  useLayoutEffect(() => {
    latestEnforceRange.current();
  }, [reservedBelow, resizable, contentHeight]);
  // A sibling reported a resize, so this module's top edge may have moved even
  // when its own box did not. Do not re-check the module producing the current
  // gesture: its range is frozen until release, while every neighbour remains
  // free to react to the same column change.
  useLayoutEffect(() => {
    if (gestureRange.current !== null) return;
    latestEnforceRange.current();
  }, [columnLayoutVersion]);
  // 2. The window it had to fit in is not the window any more — which moves the
  //    column's bottom, and so every module's range at once.
  useWindowEvent('resize', enforceRange);

  /**
   * 3. Any module in the column was re-laid-out.
   *
   * A range is the column's bottom less this module's TOP edge, and that edge
   * moves whenever the column redistributes: a chat arrives and grows Tasks,
   * the Tasks/Layers rule is dragged, Tokens appears or is dismissed. None of
   * the three is a window resize, and until this trigger existed none of them
   * re-validated anything — the pinned card simply went on standing over space
   * it no longer had, which is Layers pushed past Tokens.
   *
   * ## Why one observer is not enough, and why the broadcast is honest
   *
   * Watching only THIS module's region misses a real layout: while the column
   * has spare room, Tasks can grow and move Layers' top edge down without
   * changing Layers' own height. The browser then reports Tasks and owes Layers
   * no resize notification at all. Waiting for Layers' observer leaves its
   * range stale until some later change happens to squeeze it.
   *
   * Every module therefore observes only its OWN region and reports the bare
   * fact that the column changed. `columnLayoutVersion` broadcasts that fact;
   * each module then measures its OWN top edge and re-checks its OWN range. No
   * module reads a sibling's box or content, so the boundary that prevents a
   * layout from chasing its neighbour still stands.
   *
   * This trigger does NOT stand in for trigger 1. A module appearing below can
   * change `reservedBelow` without resizing anything, so the declared terms of
   * the bound still have their own layout effect above.
   *
   * ## Inert during this module's own gesture
   *
   * A drag grows the card, the card re-lays out the region, and the observer
   * reports the column change. Re-measuring THIS module there would put back
   * precisely the feedback loop the frozen range exists to prevent, so a held
   * `gestureRange` silences its local work and its response to the broadcast.
   * The broadcast itself still goes out: every NEIGHBOUR's gesture remains
   * audible, because this module's range is not the one that gesture froze.
   */
  const onRegionResize = () => {
    // Always tell the column first. During this module's own gesture the local
    // work below is deliberately silent, but a module further down still has
    // to hear that its top edge may have moved under the held rule.
    reportColumnLayout();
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

  return useMemo<SidebarModuleHeight>(() => {
    const visibleRange = limitToContent(range);
    const visibleHeight =
      pinnedHeight ?? Math.min(measured, contentHeight ?? Infinity);
    const beginResize = (): SidebarModuleDragRange => {
      const next = limitToContent(refreshRange());
      gestureRange.current = next;
      return next;
    };
    const endResize = (): void => {
      gestureRange.current = null;
      controller.actions.endResize?.();
    };
    const resizeShared = (size: number): void => {
      if (!resizable) return;
      setPinned(true);
      controller.actions.resize(
        Math.min(Math.max(size, minSize), contentHeight ?? Infinity),
      );
    };

    return {
      height: pinnedHeight,
      resizable,
      contentHeight,
      resizeGesture: { begin: beginResize, end: endResize, resizeShared },
      panel: {
        state: {
          ...controller.state,
          size: visibleHeight,
        },
        actions: {
          ...controller.actions,
          // Freeze the range for the gesture, and let it go again. Everything
          // between the two runs against the frozen numbers.
          beginResize,
          endResize,
          resize: (size: number) => {
            // Nothing to scale means no rule, so nothing should be calling
            // this — refusing here is what makes "cannot be pinned" a fact
            // about the module rather than about the column drawing it.
            if (!resizable) return;
            // The gesture's own range while one is running; a fresh measurement
            // otherwise, which is what a keyboard step gets — one press is a
            // discrete act, not a gesture, so it may read the layout it starts
            // from. This is the ONLY bound: the controller behind it declares a
            // floor and no ceiling, so nothing downstream can quietly hold the
            // size somewhere else.
            const { min, max } = limitToContent(
              gestureRange.current ?? refreshRange(),
            );
            const next = Math.min(Math.max(size, min), max);
            if (next === visibleHeight) return;
            resizeShared(next);
          },
        },
        // The range the drag ENFORCES, not the one taste declares — so the rule
        // reports the control the reader actually has.
        meta: { minSize: visibleRange.min, maxSize: visibleRange.max },
      },
      regionRef,
    };
  }, [
    controller,
    measured,
    contentHeight,
    limitToContent,
    minSize,
    pinnedHeight,
    range,
    refreshRange,
    regionRef,
    resizable,
  ]);
}
