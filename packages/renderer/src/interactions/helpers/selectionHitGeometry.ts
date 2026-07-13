/**
 * Build the screen-space `SelectionHitGeometry` (8 resize handles + 4 rotate
 * corners) for the current selection — render-AGNOSTICALLY. This is the geometry
 * `hitTestHandles` (in `chromeHitTest.ts`) consumes to pick a resize/rotate
 * gesture, and it is computed from the SAME inputs the chrome pass draws from:
 * the effective (presence-aware) world transforms + the shared `handleMaskForNode`
 * / `shouldHideSelectionHandles` gates.
 *
 * Why it exists: under the PixiJS engine, `SelectionRenderer` computed this
 * geometry as a side effect of drawing (storing `this.handles` / `this.corners`)
 * and `TransformInteraction` reached for it via `getPlugin('selection')`. Under
 * the forked render-core engine there is no `SelectionRenderer` (render-core
 * paints the chrome), so the handle-grab gesture had nothing to hit-test against.
 * Sourcing the geometry from this pure builder makes handle-grab work on BOTH
 * backends — the Pixi `SelectionRenderer` delegates to it too, so the two paths
 * can never drift.
 */
import {
  computeCombinedBounds,
  visualToStoredCorner,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import { hasComponent, shouldHideSelectionHandles } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { CORNER_RADIUS_MIN_SIZE } from '../../config';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../../core/effectiveTransform';
import {
  HANDLE_BIT,
  handleMaskForNode,
  handlePointsFromCorners,
  rotatedScreenCorners,
  screenBoxFromWorld,
} from '../../rendering/helpers/selectionGeometry';
import {
  cornerHandleScreenPositions,
  type CornerHandleScreenInfo,
  type CornerHitInfo,
  type HandleHitInfo,
  type SelectionHitGeometry,
} from './chromeHitTest';

export interface BuildSelectionHitGeometryInputs {
  selectedIds: Set<string>;
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  viewport: { x: number; y: number; scale: number };
  /** The node id being text-edited, if any (gates `shouldHideSelectionHandles`). */
  editingNodeId: string | null;
  /** The currently hovered node id, if any (gates `shouldHideSelectionHandles`). */
  hoveredId: string | null;
}

/** Empty geometry (no selection, or a degenerate / zero-size single selection). */
const EMPTY: SelectionHitGeometry = { handles: [], corners: [] };

/** All eight named handle positions, in the renderer's draw order. */
const ALL_HANDLE_POSITIONS: readonly HandlePosition[] = [
  'nw',
  'n',
  'ne',
  'e',
  'se',
  's',
  'sw',
  'w',
];

/** Corner outward-vector info from the four rotated screen corners + the center. */
function cornersFrom(
  corners: readonly [Point, Point, Point, Point],
  cx: number,
  cy: number,
): CornerHitInfo[] {
  return corners.map((c) => {
    const dx = c.x - cx;
    const dy = c.y - cy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return { pos: c, outX: dx / len, outY: dy / len };
  });
}

/**
 * Compute the selection's screen-space handle + rotate-corner geometry. Mirrors
 * `SelectionRenderer.drawSingleSelection` / `drawMultiSelection` exactly:
 *
 * - single selection: per-node handle mask + zero-size skip + `shouldHideSelectionHandles`
 *   gate (resize handles only — rotate corners are ALWAYS computed, matching the
 *   renderer's "hide handles ≠ freeze rotation" rule),
 * - multi selection: the combined bbox (presence-aware AABB during a gesture, else
 *   `computeCombinedBounds`) with all eight handles + four rotate corners.
 */
export function buildSelectionHitGeometry(
  inputs: BuildSelectionHitGeometryInputs,
): SelectionHitGeometry {
  const { selectedIds, graph, presence, worldTransformCache, viewport, editingNodeId, hoveredId } =
    inputs;

  if (selectedIds.size === 1) {
    const id = selectedIds.values().next().value!;
    const node = graph.getNode(id);
    if (!node) return EMPTY;

    const size = getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
    const { width, height } = size;
    // Zero-dimension nodes advertise no draggable surface (mirrors the renderer).
    if (width === 0 || height === 0) return EMPTY;

    const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, id);
    const screenBox = screenBoxFromWorld(
      { x: world.x, y: world.y, width, height, rotation: world.rotation },
      viewport,
    );
    const cx = screenBox.x + screenBox.w / 2;
    const cy = screenBox.y + screenBox.h / 2;
    const corners = rotatedScreenCorners(screenBox);
    const pts = handlePointsFromCorners(corners);

    // Rotate corners are ALWAYS available (rotation isn't frozen by hide-handles).
    const cornerInfos = cornersFrom(corners, cx, cy);

    const skipHandles = shouldHideSelectionHandles({
      node,
      isSelected: true,
      isHovered: hoveredId === node.id,
      isEditing: editingNodeId === node.id,
    });
    if (skipHandles) return { handles: [], corners: cornerInfos };

    const mask = handleMaskForNode(node);
    const handles: HandleHitInfo[] = [];
    for (const position of ALL_HANDLE_POSITIONS) {
      if ((mask & HANDLE_BIT[position]) === 0) continue;
      const p = pts[position];
      handles.push({ position, screenX: p.x, screenY: p.y });
    }
    return { handles, corners: cornerInfos };
  }

  if (selectedIds.size > 1) {
    // The combined bbox: presence-aware world AABB during a live gesture, else the
    // engine's committed `computeCombinedBounds` (the same source the renderer uses).
    const presenceActive = presence.getLocalPresence() !== null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    if (presenceActive) {
      for (const id of selectedIds) {
        const node = graph.getNode(id);
        if (!node) continue;
        const size = getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
        const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, id);
        const rad = (world.rotation * Math.PI) / 180;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);
        const hw = size.width / 2;
        const hh = size.height / 2;
        const wcx = world.x + size.width / 2;
        const wcy = world.y + size.height / 2;
        const worldCorners: Point[] = [
          { x: wcx + -hw * cosA - -hh * sinA, y: wcy + -hw * sinA + -hh * cosA },
          { x: wcx + hw * cosA - -hh * sinA, y: wcy + hw * sinA + -hh * cosA },
          { x: wcx + hw * cosA - hh * sinA, y: wcy + hw * sinA + hh * cosA },
          { x: wcx + -hw * cosA - hh * sinA, y: wcy + -hw * sinA + hh * cosA },
        ];
        for (const c of worldCorners) {
          if (c.x < minX) minX = c.x;
          if (c.y < minY) minY = c.y;
          if (c.x > maxX) maxX = c.x;
          if (c.y > maxY) maxY = c.y;
        }
      }
    }

    const bounds = presenceActive
      ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
      : computeCombinedBounds(graph, selectedIds);

    if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return EMPTY;

    const sx = bounds.x * viewport.scale + viewport.x;
    const sy = bounds.y * viewport.scale + viewport.y;
    const sw = bounds.width * viewport.scale;
    const sh = bounds.height * viewport.scale;

    const corners: [Point, Point, Point, Point] = [
      { x: sx, y: sy },
      { x: sx + sw, y: sy },
      { x: sx + sw, y: sy + sh },
      { x: sx, y: sy + sh },
    ];
    const midpoints: [Point, Point, Point, Point] = [
      { x: sx + sw / 2, y: sy },
      { x: sx + sw, y: sy + sh / 2 },
      { x: sx + sw / 2, y: sy + sh },
      { x: sx, y: sy + sh / 2 },
    ];

    const handles: HandleHitInfo[] = [
      { position: 'nw', screenX: corners[0].x, screenY: corners[0].y },
      { position: 'n', screenX: midpoints[0].x, screenY: midpoints[0].y },
      { position: 'ne', screenX: corners[1].x, screenY: corners[1].y },
      { position: 'e', screenX: midpoints[1].x, screenY: midpoints[1].y },
      { position: 'se', screenX: corners[2].x, screenY: corners[2].y },
      { position: 's', screenX: midpoints[2].x, screenY: midpoints[2].y },
      { position: 'sw', screenX: corners[3].x, screenY: corners[3].y },
      { position: 'w', screenX: midpoints[3].x, screenY: midpoints[3].y },
    ];

    const centerX = sx + sw / 2;
    const centerY = sy + sh / 2;
    return { handles, corners: cornersFrom(corners, centerX, centerY) };
  }

  return EMPTY;
}

export interface BuildCornerRadiusHitHandlesInputs {
  selectedIds: Set<string>;
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  viewport: { x: number; y: number; scale: number };
}

/**
 * Build the four corner-radius handles' screen positions for the current
 * selection — render-AGNOSTICALLY, mirroring `CornerRadiusRenderer.draw`'s gates:
 *
 * - single selection only (corner radius is a single-node gesture),
 * - the node must carry a `cornerRadius` component,
 * - the on-screen box must be at least `CORNER_RADIUS_MIN_SIZE` in both dims.
 *
 * Why it exists: under the PixiJS engine, `CornerRadiusRenderer` computed the
 * handle positions as a side effect of drawing (storing `this.handles`) and
 * `CornerRadiusInteraction` hit-tested them via `getPlugin('cornerRadius')`. Under
 * the forked render-core engine there is no `CornerRadiusRenderer` (render-core
 * paints the chrome), so `getPlugin('cornerRadius')` returns undefined and the
 * corner-radius gesture never started. Sourcing the geometry from this pure builder
 * makes the corner-radius drag work on BOTH backends — it consumes the exact same
 * `cornerHandleScreenPositions` formula the renderer's draw path uses.
 */
export function buildCornerRadiusHitHandles(
  inputs: BuildCornerRadiusHitHandlesInputs,
): CornerHandleScreenInfo[] {
  const { selectedIds, graph, presence, worldTransformCache, viewport } = inputs;
  if (selectedIds.size !== 1) return [];

  const id = selectedIds.values().next().value!;
  const node = graph.getNode(id);
  if (!node || !hasComponent(node, 'cornerRadius')) return [];

  const size = getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
  const { width, height } = size;
  const screenW = width * viewport.scale;
  const screenH = height * viewport.scale;
  if (screenW < CORNER_RADIUS_MIN_SIZE || screenH < CORNER_RADIUS_MIN_SIZE) return [];

  const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, id);

  // Prefer the live presence radii (mid-gesture preview) over the committed value,
  // matching the renderer so the handle inset tracks the live rounding.
  const presenceOverride = presence.getLocalPresence()?.overrides.get(id);
  const cr = presenceOverride?.cornerRadius?.cornerRadius ?? node.components.cornerRadius?.cornerRadius ?? 0;
  const stored: [number, number, number, number] = Array.isArray(cr) ? cr : [cr, cr, cr, cr];

  // `cornerHandleScreenPositions` places handle i at box-corner i (frac order).
  // For a flipped node the radius painted at box-corner i is the STORED radius at
  // `visualToStoredCorner(i)`, so the handle inset uses the radius actually drawn
  // there — keeping the handle hugging its rounded corner.
  const flipHorizontal = node.components.transform.flipHorizontal ?? false;
  const radii = toVisualCornerOrder(stored, flipHorizontal);

  return cornerHandleScreenPositions({
    x: world.x,
    y: world.y,
    width,
    height,
    rotation: world.rotation,
    radii,
    viewport,
  });
}

/**
 * Re-order STORED corner radii ([TL, TR, BR, BL]) into VISUAL box-corner order
 * for a (possibly flipped) node — `visual[i] = stored[visualToStoredCorner(i)]`.
 * Identity when not flipped.
 */
export function toVisualCornerOrder(
  stored: readonly [number, number, number, number],
  flipHorizontal: boolean,
): [number, number, number, number] {
  return [
    stored[visualToStoredCorner(0, flipHorizontal)],
    stored[visualToStoredCorner(1, flipHorizontal)],
    stored[visualToStoredCorner(2, flipHorizontal)],
    stored[visualToStoredCorner(3, flipHorizontal)],
  ];
}
