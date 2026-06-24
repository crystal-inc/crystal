import { useLayoutEffect, useMemo } from 'react';
import {
  useFloating,
  useInteractions,
  useDismiss,
  useRole,
  autoUpdate,
  type Placement,
  type UseFloatingReturn,
} from './floating';
import { overlayMiddleware } from './overlayMiddleware';

/** An overlay anchor: a live element, a static rect, or a raw point. */
export type OverlayAnchor = HTMLElement | DOMRect | { x: number; y: number };

type Interactions = ReturnType<typeof useInteractions>;

/**
 * Explicit return shape (annotated, not inferred) so the type stays portable —
 * Floating UI's positioning types live in `@floating-ui/react-dom`, which TS
 * can't name across the pnpm symlink layout when inferring.
 */
export interface UseOverlayReturn {
  refs: UseFloatingReturn['refs'];
  /** Callback ref for the floating element. Use `ref={setFloating}` directly. */
  setFloating: UseFloatingReturn['refs']['setFloating'];
  /** Callback ref for an element anchor (when not using the `anchor` option). */
  setReference: UseFloatingReturn['refs']['setReference'];
  floatingStyles: UseFloatingReturn['floatingStyles'];
  context: UseFloatingReturn['context'];
  getReferenceProps: Interactions['getReferenceProps'];
  getFloatingProps: Interactions['getFloatingProps'];
}

export interface UseOverlayOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: OverlayAnchor;
  placement?: Placement;
  role?: 'menu' | 'listbox' | 'dialog' | 'tooltip';
  gap?: number;
  /** Defaults: escapeKey true, outsidePress true. */
  dismiss?: { escapeKey?: boolean; outsidePress?: boolean };
}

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
  placement,
  role = 'dialog',
  gap,
  dismiss,
}: UseOverlayOptions): UseOverlayReturn {
  const middleware = useMemo(() => overlayMiddleware({ gap }), [gap]);

  const floating = useFloating({
    open,
    onOpenChange,
    placement,
    middleware,
    whileElementsMounted: autoUpdate,
  });

  const { refs } = floating;

  // Element anchors use the live reference; rect/point anchors go through a
  // virtual element (getBoundingClientRect) via setPositionReference.
  useLayoutEffect(() => {
    if (anchor instanceof HTMLElement) {
      refs.setReference(anchor);
      return;
    }
    const rect =
      anchor instanceof DOMRect ? anchor : new DOMRect(anchor.x, anchor.y, 0, 0);
    refs.setPositionReference({ getBoundingClientRect: () => rect });
  }, [anchor, refs]);

  const dismissInteraction = useDismiss(floating.context, {
    escapeKey: dismiss?.escapeKey ?? true,
    outsidePress: dismiss?.outsidePress ?? true,
  });
  const roleInteraction = useRole(floating.context, { role });

  const interactions = useInteractions([dismissInteraction, roleInteraction]);

  return {
    refs: floating.refs,
    setFloating: floating.refs.setFloating,
    setReference: floating.refs.setReference,
    floatingStyles: floating.floatingStyles,
    context: floating.context,
    getReferenceProps: interactions.getReferenceProps,
    getFloatingProps: interactions.getFloatingProps,
  };
}
