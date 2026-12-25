import { useLayoutEffect, useMemo } from 'react';
import {
  useFloating,
  useInteractions,
  useRole,
  autoUpdate,
  useFloatingNodeId,
  type Placement,
  type SizeOptions,
  type UseFloatingReturn,
} from './floating';
import { overlayMiddleware } from './overlayMiddleware';
import {
  useOverlayInteractions,
  type OverlayDismissOptions,
} from './useOverlayInteractions';

export interface OverlayVirtualAnchor {
  readonly contextElement?: HTMLElement;
  getBoundingClientRect(): DOMRect;
}

/** An overlay anchor: a live element, a static rect, a raw point, or a virtual reference. */
export type OverlayAnchor =
  HTMLElement | DOMRect | { x: number; y: number } | OverlayVirtualAnchor;

type Interactions = ReturnType<typeof useInteractions>;

/**
 * Explicit return shape (annotated, not inferred) so the type stays portable:
 * Floating UI's positioning types live in `@floating-ui/react-dom`, which TS
 * can't name across the pnpm symlink layout when inferring.
 */
export interface UseOverlayReturn {
  nodeId: string | undefined;
  /** Callback ref for the floating element. Use `ref={setFloating}` directly. */
  setFloating: UseFloatingReturn['refs']['setFloating'];
  floatingStyles: UseFloatingReturn['floatingStyles'];
  context: UseFloatingReturn['context'];
  getReferenceProps: Interactions['getReferenceProps'];
  getFloatingProps: Interactions['getFloatingProps'];
}

export interface UseOverlayOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The element / rect / point to anchor against, or `null` for an overlay
   * that is not positioned FROM anything: one whose trigger has not mounted
   * yet, and one that places itself (a centered or free-dragged `Dialog`).
   * Positioning, and with it `autoUpdate`, is skipped for as long as it is
   * `null`, so the rest of the composition (Escape, outside-press, role) is
   * available without an anchor to hang it on.
   * IMPORTANT: pass a STABLE value (an element from state, or a memoised rect);
   * a fresh object every render (e.g. `triggerEl ?? new DOMRect()`) re-runs the
   * positioning effect each render and loops. Use `null` as the "not ready yet"
   * value, never a throwaway rect.
   */
  anchor: OverlayAnchor | null;
  /** Interaction owner, independent of a virtual or static positioning anchor. */
  trigger?: HTMLElement | null;
  placement?: Placement;
  role?: 'menu' | 'listbox' | 'dialog' | 'tooltip';
  gap?: number;
  viewportPadding?: number;
  /** Joined to the anchor (see `overlayMiddleware`). */
  attached?: boolean;
  /** Custom sizing for a surface that owns its scroll behaviour (see `overlayMiddleware`). */
  applySize?: SizeOptions['apply'];
  /** Defaults: escapeKey true, outsidePress true. */
  dismiss?: OverlayDismissOptions;
  /**
   * Re-place the overlay every frame, for an anchor that moves by animation (a panel
   * sliding in) where resize and scroll observers see nothing. Costs a layout read per frame.
   */
  followEveryFrame?: boolean;
}

const followFrames: typeof autoUpdate = (reference, floating, update) =>
  autoUpdate(reference, floating, update, { animationFrame: true });

/**
 * Composition of Floating UI hooks (NOT a reimplementation): positioning via
 * `useFloating` + the shared `overlayMiddleware` preset, plus `useDismiss`
 * (portal- and nesting-aware outside-press + Escape) and `useRole`. Spread the
 * returned `floatingStyles` + `getFloatingProps()` onto your own floating div
 * and attach `refs.setFloating`.
 */
export function useOverlay({
  open,
  onOpenChange,
  anchor,
  trigger,
  placement,
  role = 'dialog',
  gap,
  viewportPadding,
  attached,
  applySize,
  dismiss,
  followEveryFrame = false,
}: UseOverlayOptions): UseOverlayReturn {
  const nodeId = useFloatingNodeId();
  const middleware = useMemo(
    () => overlayMiddleware({ gap, viewportPadding, attached, applySize }),
    [gap, viewportPadding, attached, applySize],
  );

  const floating = useFloating({
    nodeId,
    open,
    onOpenChange,
    placement,
    middleware,
    whileElementsMounted: followEveryFrame ? followFrames : autoUpdate,
  });

  const { refs } = floating;

  // Floating UI keeps DOM interaction and positioning references separately.
  // Reconcile both: setReference alone cannot replace an old virtual anchor.
  useLayoutEffect(() => {
    let positionReference: HTMLElement | OverlayVirtualAnchor | null = null;
    if (anchor && 'getBoundingClientRect' in anchor) {
      positionReference = anchor;
    } else if (anchor) {
      const rect =
        anchor instanceof DOMRect
          ? anchor
          : new DOMRect(anchor.x, anchor.y, 0, 0);
      positionReference = { getBoundingClientRect: () => rect };
    }
    const domReference =
      positionReference instanceof HTMLElement
        ? positionReference
        : (positionReference?.contextElement ?? null);
    refs.setReference(trigger ?? domReference);
    refs.setPositionReference(positionReference);
  }, [anchor, trigger, refs]);

  const dismissInteraction = useOverlayInteractions(
    floating.context,
    nodeId,
    dismiss,
    role !== 'tooltip',
  );
  const roleInteraction = useRole(floating.context, { role });

  const interactions = useInteractions([dismissInteraction, roleInteraction]);

  return {
    nodeId,
    setFloating: floating.refs.setFloating,
    floatingStyles: floating.floatingStyles,
    context: floating.context,
    getReferenceProps: interactions.getReferenceProps,
    getFloatingProps: interactions.getFloatingProps,
  };
}
