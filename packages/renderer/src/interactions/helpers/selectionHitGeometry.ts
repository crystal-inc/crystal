import type { SelectionWorldSummary } from '../../core/SelectionWorldSummary';
/**
 * Build the screen-space `SelectionHitGeometry` (4 corner resize controls,
 * 4 full-edge resize bands + 4 rotate corners) for the shared selection frame. This
 * is the geometry `hitTestHandles` (in `chromeHitTest.ts`) consumes to pick a
 * resize/rotate gesture.
 *
 * It is not merely computed from the same inputs as the drawn chrome: it rides
 * the SAME derivation. `selectionScopeBoxes` measures the boxes once, and both
 * `collectSelectionChrome` and this module read its output, so what the user can
 * grab follows the exact outline the user sees.
 *
 * Geometry stays separate from DRAWING so `TransformInteraction` can hit-test
 * handles without reading renderer-owned state.
 */
import {
  affineBoxCenter,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import {
  getSelectionCapabilityVisibility,
  type EditTargetContext,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { PresenceProvider } from '../../core/PresenceProvider';
import {
  HANDLE_BIT,
  handlePointsFromCorners,
  maskOverlappingCornerHandles,
  rotatedScreenCorners,
  screenBoxFromWorld,
} from '../../rendering/helpers/selectionGeometry';
import { selectionScopeBoxes } from '../../rendering/helpers/selectionScopeBoxes';
import {
  resolveNodeSelectionAffordances,
  selectionVisibilityFromCapabilities,
} from '../../selection/selectionAffordances';
import {
  effectiveNodeCornerGeometry,
  resolvedTargetCornerGeometry,
} from '../../selection/cornerGeometry';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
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
  /** The node id being text-edited, if any (feeds capability visibility). */
  editingNodeId: string | null;
  /** The currently hovered node id, if any (feeds capability visibility). */
  hoveredId: string | null;
  /** Complete semantic selection; hit zones use its capability intersection. */
  targetContexts?: readonly EditTargetContext[];
  /** Canonical effective geometry for selected concrete instance roots. */
  resolvedNodeTargets?: ReadonlyMap<string, ResolvedSceneTarget>;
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
  const positions = ['nw', 'ne', 'se', 'sw'] as const;
  return corners.map((c, index) => {
    const dx = c.x - cx;
    const dy = c.y - cy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return {
      pos: c,
      outX: dx / len,
      outY: dy / len,
      position: positions[index]!,
      scopeIndex,
    };
  });
}

/**
 * Compute one set of screen-space handles and rotate corners on the shared
 * selection frame that `collectSelectionChrome` draws. Parent scopes remain
 * available for transforming each member in its own coordinate system; the
 * shared controls identify scope zero.
 *
 * The single-selection gates are the node's, and stay: a zero-dimension node
 * advertises nothing, the node visibility profile can suppress a specific
 * capability without changing the others, and `handleMaskForNode` restricts
 * which edges a text node may be dragged by.
 * From two elements upward the box belongs to no single node, so it shows all
 * eight.
 */
export function buildSelectionHitGeometry(
  inputs: BuildSelectionHitGeometryInputs,
): SelectionHitGeometry {
  const {
    selectedIds,
    graph,
    presence,
    worldTransformCache,
    viewport,
    editingNodeId,
    hoveredId,
    targetContexts,
    resolvedNodeTargets,
  } = inputs;

  const scopes = selectionScopeBoxes({
    selectedIds,
    graph,
    presence,
    worldTransformCache,
    resolvedNodeTargets,
  });
  if (scopes.length === 0) return EMPTY;

  const single = selectedIds.size === 1;
  const handles: HandleHitInfo[] = [];
  const corners: CornerHitInfo[] = [];

  for (const [scopeIndex, { scope, box }] of scopes.slice(0, 1).entries()) {
    if (single && (box.width === 0 || box.height === 0)) continue;

    const screenBox = screenBoxFromWorld(box, viewport);
    const worldCentre = affineBoxCenter(box);
    const cx = worldCentre.x * viewport.scale + viewport.x;
    const cy = worldCentre.y * viewport.scale + viewport.y;
    const boxCorners = rotatedScreenCorners(screenBox);
    const soleNode = single ? graph.getNode(scope.members[0]!.id) : null;
    const visibility = soleNode
      ? selectionVisibilityFromCapabilities(
          getSelectionCapabilityVisibility({
            node: soleNode,
            isSelected: true,
            isHovered: hoveredId === soleNode.id,
            isEditing: editingNodeId === soleNode.id,
          }),
        )
      : undefined;
    const affordances = resolveNodeSelectionAffordances(
      graph,
      scopes.flatMap(({ scope }) => scope.members.map(({ id }) => id)),
      visibility,
      targetContexts,
    );

    if (affordances.rotation.visible) {
      corners.push(...cornersFrom(boxCorners, cx, cy, scopeIndex));
    }
    if (!affordances.resize.visible) continue;

    const mask = maskOverlappingCornerHandles(
      affordances.resize.handleMask,
      boxCorners,
    );
    const pts = handlePointsFromCorners(boxCorners);
    const [nw, ne, se, sw] = boxCorners;
    const edges: Partial<Record<HandlePosition, readonly [Point, Point]>> = {
      n: [nw, ne],
      e: [ne, se],
      s: [se, sw],
      w: [sw, nw],
    };
    for (const position of ALL_HANDLE_POSITIONS) {
      if ((mask & HANDLE_BIT[position]) === 0) continue;
      const p = pts[position];
      handles.push({
        position,
        screenX: p.x,
        screenY: p.y,
        scopeIndex,
        edge: edges[position],
      });
    }
  }

  return { handles, corners, scopes };
}

/** Derive only the constant-size screen controls; no scene/selection walks. */
export function buildSelectionSummaryHitGeometry(
  summary: SelectionWorldSummary,
  viewport: { x: number; y: number; scale: number },
): Pick<SelectionHitGeometry, 'handles' | 'corners'> {
  const screenBox = screenBoxFromWorld(summary.box, viewport);
  const worldCentre = affineBoxCenter(summary.box);
  const cx = worldCentre.x * viewport.scale + viewport.x;
  const cy = worldCentre.y * viewport.scale + viewport.y;
  const boxCorners = rotatedScreenCorners(screenBox);
  const corners = summary.rotation.visible
    ? cornersFrom(boxCorners, cx, cy, 0)
    : [];
  const handles: HandleHitInfo[] = [];
  if (summary.resize.visible) {
    const mask = maskOverlappingCornerHandles(
      summary.resize.handleMask,
      boxCorners,
    );
    const pts = handlePointsFromCorners(boxCorners);
    const [nw, ne, se, sw] = boxCorners;
    const edges: Partial<Record<HandlePosition, readonly [Point, Point]>> = {
      n: [nw, ne],
      e: [ne, se],
      s: [se, sw],
      w: [sw, nw],
    };
    for (const position of ALL_HANDLE_POSITIONS) {
      if ((mask & HANDLE_BIT[position]) === 0) continue;
      const point = pts[position];
      handles.push({
        position,
        screenX: point.x,
        screenY: point.y,
        scopeIndex: 0,
        edge: edges[position],
      });
    }
  }
  return { handles, corners };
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
  const { selectedIds, graph, presence, worldTransformCache, viewport } =
    inputs;
  if (selectedIds.size !== 1) return [];

  const id = selectedIds.values().next().value!;
  const geometry = effectiveNodeCornerGeometry({
    graph,
    presence,
    worldTransformCache,
    nodeId: id,
    scale: viewport.scale,
  });
  if (geometry === null) return [];
  const { box, radii } = geometry;

  return cornerHandleScreenPositions({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: box.rotation,
    skew: box.skew,
    radii,
    viewport,
  });
}

export function buildResolvedCornerRadiusHitHandles(
  target: ResolvedSceneTarget,
  viewport: { x: number; y: number; scale: number },
): CornerHandleScreenInfo[] {
  const geometry = resolvedTargetCornerGeometry(target, viewport.scale);
  if (geometry === null) return [];
  const { box, radii } = geometry;
  return cornerHandleScreenPositions({ ...box, radii, viewport });
}
