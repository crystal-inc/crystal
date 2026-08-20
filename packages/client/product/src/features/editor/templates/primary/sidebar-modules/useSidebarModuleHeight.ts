import { useCallback, useMemo, useRef, useState } from 'react';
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
 * The observer is attached only while the module is automatic. Once pinned, the
 * rendered height IS the controller's number and there is nothing left to
 * measure — what is watched then is whether that number still leaves the rule
 * on screen. See `enforceReach`.
 */
export function useSidebarModuleHeight({
  module,
  seedHeight,
  minHeight,
  maxHeight,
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
  // stops at pinning, but the reach check below needs the region's POSITION
  // every time the reader asks for a new height.
  const region = useRef<HTMLElement | null>(null);

  /**
   * The tallest this module may be and still be draggable back.
   *
   * A pinned module may paint past the bottom of the column — that is what
   * keeps the modules above it still — and its rule rides its bottom edge, so
   * far enough down is a rule below the window with no way to reach it. This is
   * the only thing standing between the reader and that, so it is measured
   * rather than assumed: the room left under the module's own top edge, less
   * enough for the rule itself to be fully on screen.
   *
   * A declared ceiling cannot do this job. Where a module's top edge sits is a
   * fact about the document above it and the window around it, and no constant
   * knows either.
   */
  const reachableHeight = useCallback((): number => {
    const element = region.current;
    if (element === null || typeof window === 'undefined') return maxHeight;
    const top = element.getBoundingClientRect().top;
    return Math.max(
      minHeight,
      window.innerHeight - top - PANEL_RESIZE_HANDLE_THICKNESS,
    );
  }, [maxHeight, minHeight]);

  /**
   * Bring a pinned height back within reach.
   *
   * A drag is clamped as it happens, but a height can arrive out of reach
   * without one: pinned on a tall window and restored on a short one, or pinned
   * and then the window resized under it. Either way the rule would be off the
   * bottom of the screen, and the rule is the only way back — so the two
   * moments a height can arrive that way are the two that check it.
   */
  const enforceReach = () => {
    if (!pinned) return;
    const reach = reachableHeight();
    // Strictly greater, so every correction shrinks and the check settles.
    if (controller.state.size > reach) controller.actions.resize(reach);
  };
  // Arriving: the stored height is this render's height, and the layout it has
  // to fit in exists by the time a mount effect runs.
  useMountEffect(enforceReach);
  // And again whenever the window it had to fit in is not the window any more.
  useWindowEvent('resize', enforceReach);

  const regionRef = useCallback(
    (element: HTMLElement | null) => {
      region.current = element;
      if (pinned || element === null) return;
      // Absent under jsdom, where there is no layout to observe anyway. The
      // seed then stands in, as it does on the first frame everywhere else.
      if (typeof ResizeObserver === 'undefined') return;
      const observe = new ResizeObserver(() =>
        // The BORDER box, because that is what a `height` style sets. Rounded
        // so a fractional layout does not re-render the column over a
        // hundredth of a pixel.
        setMeasured(Math.round(element.getBoundingClientRect().height)),
      );
      observe.observe(element);
      // React 19 calls a ref callback's return value on detach, so the
      // observer's life is exactly the element's. `region.current` is left as
      // it is: React hands the next element over before it would matter, and
      // clearing it here would race a detach against an in-flight drag.
      return () => observe.disconnect();
    },
    [pinned],
  );

  return useMemo<SidebarModuleHeight>(
    () => ({
      height: pinned ? controller.state.size : null,
      panel: {
        state: {
          ...controller.state,
          size: pinned ? controller.state.size : measured,
        },
        actions: {
          ...controller.actions,
          resize: (size: number) => {
            // A resize IS the pinning — there is no separate gesture for it,
            // and the keyboard's arrows pin exactly as the pointer does.
            setPinned(true);
            // The controller clamps to the declared range; this clamps to the
            // room the window actually has. The declared range is a matter of
            // taste and stays on `meta` for the rule to report; this one is
            // what keeps the rule reachable, so it is applied last and cannot
            // be reported ahead of time.
            controller.actions.resize(Math.min(size, reachableHeight()));
          },
        },
        meta: controller.meta,
      },
      regionRef,
    }),
    [controller, measured, pinned, reachableHeight, regionRef],
  );
}
