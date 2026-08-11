import {
  cornersToTuple,
  expandCornerValue,
  uniformValue,
} from '@repo/shared';
/**
 * Build the screen-space `SelectionHitGeometry` (8 resize handles + 4 rotate
 * corners PER SCOPE BOX) for the current selection — render-AGNOSTICALLY. This
 * is the geometry `hitTestHandles` (in `chromeHitTest.ts`) consumes to pick a
 * resize/rotate gesture.
 *
 * It is not merely computed from the same inputs as the drawn chrome: it rides
 * the SAME derivation. `selectionScopeBoxes` measures the boxes once, and both
 * `collectSelectionChrome` and this module read its output, so what the user can
 * grab and what the user can see are one answer rather than two that agree.
 *
 * Geometry stays separate from DRAWING so `TransformInteraction` can hit-test
 * handles without reading renderer-owned state.
 */
import {
  affineBoxCenter,
  visualToStoredCorner,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import { hasComponent, shouldHideSelectionHandles } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { CORNER_RADIUS_MIN_SIZE } from '../../config';
import { createEffectiveTransformFrame } from '../../core/effectiveTransform';
import { effectiveWorldBoxProjection } from '../../rendering/helpers/effectiveWorldBox';
import {
  ALL_HANDLES_MASK,
  HANDLE_BIT,
  handleMaskForNode,
  handlePointsFromCorners,
  rotatedScreenCorners,
  screenBoxFromWorld,
} from '../../rendering/helpers/selectionGeometry';
import { selectionScopeBoxes } from '../../rendering/helpers/selectionScopeBoxes';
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
const EMPTY: SelectionHitGeometry = { handles: [], corners: [], scopes: [] };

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
  scopeIndex: number,
): CornerHitInfo[] {
  return corners.map((c) => {
    const dx = c.x - cx;
    const dy = c.y - cy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return { pos: c, outX: dx / len, outY: dy / len, scopeIndex };
  });
}

/**
 * Compute the selection's screen-space handle + rotate-corner geometry — ONE set
 * per SCOPE, on the very boxes `collectSelectionChrome` draws
 * (`selectionScopeBoxes` is the single derivation both call).
 *
 * A selection that reaches into two frames therefore advertises two grabbable
 * boxes, and each handle and rotate corner reports which one it belongs to, so
 * the gesture can turn the scope whose control was grabbed about ITS centre.
 *
 * The single-selection gates are the node's, and stay: a zero-dimension node
 * advertises nothing, `shouldHideSelectionHandles` suppresses the resize handles
 * (rotate corners are ALWAYS computed — "hide handles" is not "freeze rotation"),
 * and `handleMaskForNode` restricts which edges a text node may be dragged by.
 * From two elements upward the box belongs to no single node, so it shows all
 * eight.
 */
export function buildSelectionHitGeometry(
  inputs: BuildSelectionHitGeometryInputs,
): SelectionHitGeometry {
  const { selectedIds, graph, presence, worldTransformCache, viewport, editingNodeId, hoveredId } =
    inputs;

  const scopes = selectionScopeBoxes({ selectedIds, graph, presence, worldTransformCache });
  if (scopes.length === 0) return EMPTY;

  const single = selectedIds.size === 1;
  const handles: HandleHitInfo[] = [];
  const corners: CornerHitInfo[] = [];

  for (const [scopeIndex, { scope, box }] of scopes.entries()) {
    if (single && (box.width === 0 || box.height === 0)) continue;

    const screenBox = screenBoxFromWorld(box, viewport);
    const worldCentre = affineBoxCenter(box);
    const cx = worldCentre.x * viewport.scale + viewport.x;
    const cy = worldCentre.y * viewport.scale + viewport.y;
    const boxCorners = rotatedScreenCorners(screenBox);
    corners.push(...cornersFrom(boxCorners, cx, cy, scopeIndex));

    const soleNode = single ? graph.getNode(scope.members[0]!.id) : null;
    if (
      soleNode &&
      shouldHideSelectionHandles({
        node: soleNode,
        isSelected: true,
        isHovered: hoveredId === soleNode.id,
        isEditing: editingNodeId === soleNode.id,
      })
    ) {
      continue;
    }

    const mask = soleNode ? handleMaskForNode(soleNode) : ALL_HANDLES_MASK;
    const pts = handlePointsFromCorners(boxCorners);
    for (const position of ALL_HANDLE_POSITIONS) {
      if ((mask & HANDLE_BIT[position]) === 0) continue;
      const p = pts[position];
      handles.push({ position, screenX: p.x, screenY: p.y, scopeIndex });
    }
  }

  return { handles, corners, scopes };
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
 * selection using the same gates as the chrome producer:
 *
 * - single selection only (corner radius is a single-node gesture),
 * - the node must carry a `cornerRadius` component,
 * - the on-screen box must be at least `CORNER_RADIUS_MIN_SIZE` in both dims.
 *
 * Geometry is built independently from drawing so `CornerRadiusInteraction`
 * consumes the exact same `cornerHandleScreenPositions` formula as the chrome path.
 */
export function buildCornerRadiusHitHandles(
  inputs: BuildCornerRadiusHitHandlesInputs,
): CornerHandleScreenInfo[] {
  const { selectedIds, graph, presence, worldTransformCache, viewport } = inputs;
  if (selectedIds.size !== 1) return [];

  const id = selectedIds.values().next().value!;
  const node = graph.getNode(id);
  if (!node || !hasComponent(node, 'cornerRadius')) return [];

  const transformFrame = createEffectiveTransformFrame(
    presence.getLocalPresence(),
  );
  const projection = effectiveWorldBoxProjection(
    graph,
    worldTransformCache,
    presence,
    id,
    transformFrame,
  );
  if (!projection) return [];
  const { box, flipHorizontal } = projection;
  const { width, height } = box;
  const screenW = width * viewport.scale;
  const screenH = height * viewport.scale;
  if (screenW < CORNER_RADIUS_MIN_SIZE || screenH < CORNER_RADIUS_MIN_SIZE) return [];

  // Prefer the live presence radii (mid-gesture preview) over the committed value,
  // matching the renderer so the handle inset tracks the live rounding.
  const presenceOverride = transformFrame.presence?.overrides.get(id);
  const cr = presenceOverride?.cornerRadius?.cornerRadius
    ?? node.components.cornerRadius?.cornerRadius
    ?? uniformValue(0);
  const stored = cornersToTuple(expandCornerValue(cr));

  // `cornerHandleScreenPositions` places handle i at box-corner i (frac order).
  // For a flipped node the radius painted at box-corner i is the STORED radius at
  // `visualToStoredCorner(i)`, so the handle inset uses the radius actually drawn
  // there — keeping the handle hugging its rounded corner.
  const radii = toVisualCornerOrder(stored, flipHorizontal);

  return cornerHandleScreenPositions({
    x: box.x,
    y: box.y,
    width,
    height,
    rotation: box.rotation,
    skew: box.skew,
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
