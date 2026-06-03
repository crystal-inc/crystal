import { useLayoutEffect, useRef, type RefObject } from 'react';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import { useViewportStore } from '../stores/viewport';
import { requireGraph } from '../stores/scene';

/**
 * Generic canvas-anchor primitive — positions a DOM element relative to a
 * spot on the PixiJS canvas (a node, or raw world coordinates) and keeps it
 * synced across pan / zoom and the target's own movement.
 *
 * Design intent (matches the engine's typeConfig `validate` callbacks and
 * `@repo/ai`'s open behavior plugins): the primitive owns ONLY the reactive
 * geometry — resolving the target to a world rect, mapping it to screen pixels,
 * and re-running on every viewport / node change. It assumes NOTHING about what
 * the consumer renders, whether the element scales with zoom, where it anchors,
 * or whether anything is selected. The consumer's `position` callback is the
 * escape hatch: it receives the full geometry + the host element and does
 * literally whatever it wants.
 *
 * Performance: viewport ticks (the high-frequency pan/zoom path) are handled
 * IMPERATIVELY — we subscribe to the stores' vanilla `.subscribe` and write to
 * the element directly, never through React state. So a live pan/zoom updates
 * the transform without a single React re-render, mirroring tldraw's
 * `useQuickReactor` shape-positioning pattern. (A naive hook returning a rect
 * via a Zustand selector would reconcile React on every frame — fine for one
 * overlay, a re-render storm for many.)
 */

export interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasAnchorGeometry {
  /** The target's world-space rect (node visual bounds, or supplied coords). */
  world: CanvasRect;
  /** Same rect mapped to canvas-relative screen pixels (pan + zoom applied). */
  screen: CanvasRect;
  /** The live viewport. `scale` lets the consumer opt into zoom-scaling. */
  viewport: { x: number; y: number; scale: number };
}

/** What to anchor to: a scene node (tracked by id, NOT by selection) or raw world coords. */
export type CanvasAnchorTarget =
  | { nodeId: string }
  | { world: { x: number; y: number; width?: number; height?: number } };

/**
 * Consumer-supplied positioner — the open escape hatch. Called imperatively on
 * every viewport / target change with the current geometry and the host
 * element. Do anything: set `el.style.transform`, toggle visibility, scale with
 * zoom (`geom.viewport.scale`) or not, anchor to any corner, render-policy per
 * node type — all of it lives here, none of it in the primitive.
 */
export type CanvasAnchorPosition = (geom: CanvasAnchorGeometry, el: HTMLElement) => void;

function resolveWorldRect(target: CanvasAnchorTarget): CanvasRect | null {
  if ('world' in target) {
    const { x, y, width = 0, height = 0 } = target.world;
    return { x, y, width, height };
  }
  try {
    // `Bounds` is structurally a `CanvasRect` ({ x, y, width, height }).
    return getNodeWorldBounds(requireGraph(), target.nodeId);
  } catch {
    // Graph not mounted yet, or node gone — caller's component gating handles
    // visibility; here we simply report "unresolvable".
    return null;
  }
}

function toScreen(world: CanvasRect, vp: { x: number; y: number; scale: number }): CanvasRect {
  return {
    x: world.x * vp.scale + vp.x,
    y: world.y * vp.scale + vp.y,
    width: world.width * vp.scale,
    height: world.height * vp.scale,
  };
}

/** Stable key so the effect only re-subscribes when the TARGET changes, not on every render. */
function targetKey(target: CanvasAnchorTarget): string {
  return 'world' in target
    ? `w:${target.world.x},${target.world.y},${target.world.width ?? 0},${target.world.height ?? 0}`
    : `n:${target.nodeId}`;
}

export function useCanvasAnchor(
  ref: RefObject<HTMLElement | null>,
  target: CanvasAnchorTarget,
  position: CanvasAnchorPosition,
): void {
  // Keep the latest callback in a ref so an inline `position` (new identity
  // each render) doesn't tear down + rebuild the subscriptions every render.
  const positionRef = useRef(position);
  positionRef.current = position;

  const key = targetKey(target);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const apply = (): void => {
      const world = resolveWorldRect(target);
      if (!world) {
        // Unresolvable (node removed / graph not mounted) — hide. You can't
        // anchor to nothing; this is universal, not a presentation policy.
        el.style.visibility = 'hidden';
        return;
      }
      el.style.visibility = '';
      const vp = useViewportStore.getState();
      const viewport = { x: vp.x, y: vp.y, scale: vp.scale };
      positionRef.current({ world, screen: toScreen(world, viewport), viewport }, el);
    };

    apply();

    // High-frequency path: pan/zoom. Imperative — no React re-render.
    const unsubViewport = useViewportStore.subscribe(apply);

    // Low-frequency path: the node moving / resizing. Imperative per-node
    // subscription (skipped for raw-world targets — those never move on their
    // own, only the viewport does).
    let unsubNode = (): void => {};
    if ('nodeId' in target) {
      try {
        unsubNode = requireGraph().subscribeNode(target.nodeId, apply);
      } catch {
        // graph not ready — viewport ticks will still re-resolve once it is.
      }
    }

    return () => {
      unsubViewport();
      unsubNode();
    };
    // `position` intentionally excluded (read via ref). Re-subscribe only when
    // the host ref or the target identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, key]);
}

// ---------------------------------------------------------------------------
// Composable anchor presets — ready-made `position` callbacks that place the
// element's TOP-LEFT at one of the target's corners (+ a screen-px `offset`).
//
// SIZE-INDEPENDENT: top-left placement needs neither the element's size nor any
// measurement — so one preset works for any element, AND it composes cleanly
// with a `scale(...)` a consumer appends (a `translate(-100%)` corner-pin would
// break under scale, since `%` is the pre-scale size). The element flows
// down-right from the anchor point; `offset` pushes it off the frame
// (e.g. `anchorTopRight({ x: 16 })` sits 16px to the right of the frame).
//
// Each keeps a FIXED screen size — scaling stays the consumer's choice
// (see AiFrameButton, which reuses `anchorTopRight` then appends its own scale).
// ---------------------------------------------------------------------------

type AnchorOffset = { x?: number; y?: number };

const translatePx = (x: number, y: number): string => `translate(${x}px, ${y}px)`;

/** Element top-left at the target's top-left corner. */
export function anchorTopLeft(offset: AnchorOffset = {}): CanvasAnchorPosition {
  return ({ screen }, el) => {
    el.style.transform = translatePx(screen.x + (offset.x ?? 0), screen.y + (offset.y ?? 0));
  };
}

/** Element top-left at the target's top-right corner (flows right). */
export function anchorTopRight(offset: AnchorOffset = {}): CanvasAnchorPosition {
  return ({ screen }, el) => {
    el.style.transform = translatePx(screen.x + screen.width + (offset.x ?? 0), screen.y + (offset.y ?? 0));
  };
}

/** Element top-left at the target's bottom-left corner (flows down). */
export function anchorBottomLeft(offset: AnchorOffset = {}): CanvasAnchorPosition {
  return ({ screen }, el) => {
    el.style.transform = translatePx(screen.x + (offset.x ?? 0), screen.y + screen.height + (offset.y ?? 0));
  };
}

/** Element top-left at the target's bottom-right corner (flows down-right). */
export function anchorBottomRight(offset: AnchorOffset = {}): CanvasAnchorPosition {
  return ({ screen }, el) => {
    el.style.transform = translatePx(
      screen.x + screen.width + (offset.x ?? 0),
      screen.y + screen.height + (offset.y ?? 0),
    );
  };
}
