import {
  invertAffine,
  mapAffinePoint,
  type Point,
  type Affine2D,
} from '@repo/engine/geometry';
import {
  canonicalizeFlexState,
  canFillAutoLayoutAxis,
  createRuntimeFlexState,
  isCurrentFlexFlowChild,
  resolveFlexLayout,
  resolveTransformedFlowReservation,
  type FlexLayout,
} from '@repo/engine/layout';
import { resolveEditDecision, type BaseNode } from '@repo/engine/nodes';
import {
  resolveInstanceTree,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import { presenceSceneGraph } from '../../rendering/helpers/presenceSceneGraph';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasStateProvider } from '../../types';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import {
  projectAutoLayoutCanvas,
  type AutoLayoutCanvasGeometry,
  type AutoLayoutCanvasQuad,
  type AutoLayoutGapBand,
  type AutoLayoutPaddingBand,
  type AutoLayoutGapHandle,
  type AutoLayoutPaddingHandle,
} from './autoLayoutCanvasGeometry';

export type AutoLayoutCanvasHandle =
  | AutoLayoutGapHandle
  | AutoLayoutPaddingHandle;
export interface AutoLayoutCanvasHit {
  readonly frameId: string;
  readonly target: SceneTarget;
  readonly handle: AutoLayoutCanvasHandle;
  /** CSS pixels to the painted band or short knob, for cross-kind arbitration. */
  readonly distancePx: number;
  readonly knobDistancePx: number;
}
export interface AutoLayoutPointer {
  readonly worldPoint: Point;
  readonly activeHit?: AutoLayoutCanvasHit | null;
  /** Hover winner after time inside a spacing band; null hides bands and value. */
  readonly visualTarget?: AutoLayoutCanvasHit | null;
  readonly target: AutoLayoutCanvasHit | null;
}
export interface AutoLayoutCanvasState {
  readonly frameId: string;
  readonly target: SceneTarget;
  readonly selected: boolean;
  readonly geometry: AutoLayoutCanvasGeometry;
  /** Exact outer borders of direct visible children for unselected hover chrome. */
  readonly childQuads: readonly AutoLayoutCanvasQuad[];
  readonly handles: readonly AutoLayoutCanvasHandle[];
  readonly hit: AutoLayoutCanvasHit | null;
  /** Only the small painted knob and its hit allowance can start an edit.
   * An Auto gap is computed, paints no knob and never claims a press. */
  readonly editHit: AutoLayoutCanvasHit | null;
  readonly scale: number;
  readonly worldAffine: Affine2D;
  readonly direction: 'horizontal' | 'vertical';
  /** Physical sizing: a parent's Fill constraint takes precedence over own Hug. */
  readonly sizing: FlexLayout['sizing'];
}

/** What the resolver reads; the accessibility mirror supplies a settled subset. */
export type AutoLayoutCanvasContext = Pick<
  SharedEngineContext,
  'presence' | 'localScene' | 'worldTransformCache'
> & {
  readonly state: Pick<
    CanvasStateProvider,
    | 'getSelection'
    | 'getActiveTool'
    | 'getEditingPathId'
    | 'getEditingState'
    | 'getGraph'
    | 'getActivePageId'
    | 'getComponentIndex'
    | 'getViewport'
  >;
};

const HANDLE_CLEARANCE_PX = 12;
/** CSS pixels from a knob within which a press starts its edit. */
export const AUTO_LAYOUT_HANDLE_HIT_RADIUS_PX = 8;
const HIT_RADIUS_PX = AUTO_LAYOUT_HANDLE_HIT_RADIUS_PX;

function childBorderQuad(
  node: BaseNode,
  worldAffine: Affine2D,
): AutoLayoutCanvasQuad {
  const { width, height } = node.components.transform;
  return [
    mapAffinePoint(worldAffine, { x: 0, y: 0 }),
    mapAffinePoint(worldAffine, { x: width, y: 0 }),
    mapAffinePoint(worldAffine, { x: width, y: height }),
    mapAffinePoint(worldAffine, { x: 0, y: height }),
  ];
}

/** Paint and click share the same surviving controls. Hide both members of a
 * collision so ordering cannot leave one arbitrary control on a tiny frame. */
export function visibleAutoLayoutHandles(
  geometry: AutoLayoutCanvasGeometry,
  scale: number,
): readonly AutoLayoutCanvasHandle[] {
  const handles = [...geometry.paddingHandles, ...geometry.gapHandles];
  return handles.filter(
    (handle, index) =>
      !handles.some(
        (other, otherIndex) =>
          index !== otherIndex &&
          Math.hypot(
            handle.position.x - other.position.x,
            handle.position.y - other.position.y,
          ) *
            scale <
            HANDLE_CLEARANCE_PX,
      ),
  );
}

/** A numeric value the canvas may drag or type; Auto gaps are read-only. */
export function isEditableAutoLayoutHandle(
  handle: AutoLayoutCanvasHandle,
): boolean {
  return handle.value !== 'Auto';
}

function segmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared,
          ),
        );
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

function bandDistance(point: Point, quad: AutoLayoutCanvasQuad): number {
  let positive = false;
  let negative = false;
  let distance = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % 4]!;
    const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    positive ||= cross > 0;
    negative ||= cross < 0;
    distance = Math.min(distance, segmentDistance(point, a, b));
  }
  return positive !== negative ? 0 : distance;
}

/** Match Rust's constant 10 CSS-pixel knob at the projected segment midpoint.
 * Padding knobs are perpendicular to their measurement segment. */
function knobDistance(
  point: Point,
  handle: AutoLayoutCanvasHandle,
  scale: number,
): number {
  const [a, b] = handle.segment;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  let ux = length > 0 ? dx / length : 1;
  let uy = length > 0 ? dy / length : 0;
  if (handle.id.startsWith('padding:')) [ux, uy] = [-uy, ux];
  const half = 5 / scale;
  return segmentDistance(
    point,
    { x: handle.position.x - ux * half, y: handle.position.y - uy * half },
    { x: handle.position.x + ux * half, y: handle.position.y + uy * half },
  );
}

/** Distance wins; equal distances retain the stable projection order (padding
 * top/right/bottom/left, then structural main gaps, then counter gaps). */
export function hitAutoLayoutHandles(
  target: SceneTarget,
  handles: readonly AutoLayoutCanvasHandle[],
  point: Point,
  scale: number,
  bands: readonly (AutoLayoutGapBand | AutoLayoutPaddingBand)[] = [],
): AutoLayoutCanvasHit | null {
  let hit: AutoLayoutCanvasHit | null = null;
  const bandsById = new Map(bands.map((band) => [band.id, band]));
  for (const handle of handles) {
    const band = bandsById.get(handle.id);
    const knobDistancePx = knobDistance(point, handle, scale) * scale;
    const distancePx = Math.min(
      knobDistancePx,
      band ? bandDistance(point, band.quad) * scale : Infinity,
    );
    if (
      distancePx <= HIT_RADIUS_PX &&
      (hit === null || distancePx < hit.distancePx)
    )
      hit = {
        frameId: target.kind === 'node' ? target.nodeId : target.instanceId,
        target,
        handle,
        distancePx,
        knobDistancePx,
      };
  }
  return hit;
}

/** Bounded by one selected/hovered frame, its children and ancestor chain. */
export function resolveAutoLayoutCanvasState(
  context: AutoLayoutCanvasContext,
  point: Point | null,
  readOnly = false,
  activeHit: AutoLayoutCanvasHit | null = null,
): AutoLayoutCanvasState | null {
  return point ? resolveCanvasState(context, point, readOnly, activeHit) : null;
}

/** The selected frame's controls at rest. The pointer decides only when chrome
 * paints them, never which controls exist or where they sit. */
export function resolveSelectedAutoLayoutCanvasState(
  context: AutoLayoutCanvasContext,
  readOnly = false,
): AutoLayoutCanvasState | null {
  return resolveCanvasState(context, null, readOnly, null);
}

function resolveCanvasState(
  context: AutoLayoutCanvasContext,
  point: Point | null,
  readOnly: boolean,
  activeHit: AutoLayoutCanvasHit | null,
): AutoLayoutCanvasState | null {
  const { state, worldTransformCache } = context;
  const selection = state.getSelection();
  const presence = context.presence.getLocalPresence();
  if (
    readOnly ||
    selection.targets.size > 1 ||
    state.getActiveTool().activeTool !== 'move' ||
    presence?.kind === 'drag' ||
    presence?.kind === 'resize' ||
    presence?.kind === 'rotate' ||
    presence?.kind === 'scale' ||
    state.getEditingPathId() !== null ||
    state.getEditingState().nodeId !== null
  )
    return null;
  const selectedTarget = selection.targets.values().next().value;
  const trees = new Map<string, ReturnType<typeof resolveInstanceTree>>();
  const resolveTarget = (
    target: SceneTarget,
    selected: boolean,
  ): AutoLayoutCanvasState | null => {
    const graph = effectiveSceneGraph(state.getGraph(), context.localScene);
    const frame = createEffectiveTransformFrame(presence);
    const frameId = target.kind === 'node' ? target.nodeId : target.instanceId;
    const source = graph.getNode(frameId);
    if (!source) return null;
    let node = projectAuthoredEditNode(
      graph,
      worldTransformCache,
      source,
      presence,
      frame,
    );
    let worldAffine = resolveEffectiveWorldAffine(
      graph,
      worldTransformCache,
      source.id,
      frame,
    );
    let parentLayout = source.parentId
      ? (graph.getNode(source.parentId)?.components.children?.flexLayout ??
        null)
      : null;
    let children: BaseNode[];
    const childQuads: AutoLayoutCanvasQuad[] = [];
    if (source.components.instance) {
      // The existing occurrence API resolves one instance tree. Reuse that one
      // result for both the active target and its direct effective children.
      if (!trees.has(source.id))
        trees.set(
          source.id,
          resolveInstanceTree({
            pageId: state.getActivePageId(),
            graph: presenceSceneGraph(graph, worldTransformCache, presence),
            components: state.getComponentIndex(),
            instanceId: source.id,
          }),
        );
      const tree = trees.get(source.id);
      const resolved =
        target.kind === 'node'
          ? tree?.root
          : tree?.layers.find(
              (layer) =>
                sceneTargetKey(layer.target) === sceneTargetKey(target),
            );
      if (!resolved) return null;
      // Logical parents are absent from the concrete graph's ancestry. Read
      // their effective locks from this same occurrence tree so source locks
      // and instance overrides govern descendant controls identically.
      const occurrenceTargets = new Map(
        [tree!.root, ...tree!.layers].map((layer) => [
          sceneTargetKey(layer.target),
          layer,
        ]),
      );
      let parentTarget = resolved.parentTarget;
      while (parentTarget !== null) {
        const ancestor = occurrenceTargets.get(sceneTargetKey(parentTarget));
        if (!ancestor) break; // Concrete page ancestors are checked below.
        if (
          ancestor.node.components.appearance.locked ||
          !ancestor.node.components.appearance.visible
        )
          return null;
        parentTarget = ancestor.parentTarget;
      }
      if (resolved.parentTarget !== null) {
        const logicalParent = occurrenceTargets.get(
          sceneTargetKey(resolved.parentTarget),
        );
        if (logicalParent)
          parentLayout =
            logicalParent.node.components.children?.flexLayout ?? null;
      }
      node = resolved.node;
      worldAffine = resolved.worldAffine;
      const targetKey = sceneTargetKey(target);
      const directLayers = tree!.layers.filter(
        (layer) =>
          layer.parentTarget !== null &&
          sceneTargetKey(layer.parentTarget) === targetKey,
      );
      children = directLayers.map((layer) => layer.node);
      if (!selected && node.components.children?.flexLayout) {
        for (const layer of directLayers) {
          if (layer.node.components.appearance.visible)
            childQuads.push(childBorderQuad(layer.node, layer.worldAffine));
        }
      }
    } else {
      if (target.kind !== 'node') return null;
      children = graph.getChildIds(node.id).flatMap((id) => {
        const child = graph.getNode(id);
        if (!child) return [];
        const projected = projectAuthoredEditNode(
          graph,
          worldTransformCache,
          child,
          presence,
          frame,
        );
        if (
          !selected &&
          node.components.children?.flexLayout &&
          projected.components.appearance.visible
        ) {
          childQuads.push(
            childBorderQuad(
              projected,
              resolveEffectiveWorldAffine(
                graph,
                worldTransformCache,
                child.id,
                frame,
              ),
            ),
          );
        }
        return [projected];
      });
    }
    if (
      !node.components.children?.flexLayout ||
      !node.components.appearance.visible ||
      !resolveEditDecision({
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'padding', 'top'],
        },
        targets: [{ target, node, readOnly }],
      }).enabled
    )
      return null;
    // A locked/hidden ancestor makes the occurrence unavailable too.
    for (const ancestor of [source, ...graph.getAncestors(source.id)]) {
      if (
        ancestor.components.appearance.locked ||
        !ancestor.components.appearance.visible
      )
        return null;
    }
    if (point && selected && !activeHit) {
      let local: Point;
      try {
        local = mapAffinePoint(invertAffine(worldAffine), point);
      } catch {
        return null;
      }
      const { width, height } = node.components.transform;
      if (local.x < 0 || local.y < 0 || local.x > width || local.y > height)
        return null;
    }
    const authored = createRuntimeFlexState(node, children, {
      surface: 'canvas-chrome',
      revision: 'crystal-flex-1',
    });
    if (!authored) return null;
    const canonical = canonicalizeFlexState(authored);
    if (canonical.diagnostics.length || canonical.truncatedDiagnosticCount)
      return null;
    const resolved = resolveFlexLayout(canonical.state);
    if (resolved.diagnostics.length) return null;
    const items = children.filter(isCurrentFlexFlowChild).map((child) => ({
      id: child.id,
      ...resolveTransformedFlowReservation(child.components.transform),
    }));
    // The solver supplies membership only. Rendering has already settled the
    // effective positions (including text baselines and live previews); a second
    // solve without those intrinsic inputs must never move the visible bands.
    const lineItemCounts = resolved.stats.lines.map((line) => line.itemCount);
    const membershipMatches =
      lineItemCounts.reduce((sum, count) => sum + count, 0) === items.length;
    const geometry = projectAutoLayoutCanvas({
      node,
      worldAffine,
      items: membershipMatches ? items : [],
      lineItemCounts: membershipMatches ? lineItemCounts : [],
    });
    if (!geometry) return null;
    const scale = state.getViewport().scale;
    const handles = selected ? visibleAutoLayoutHandles(geometry, scale) : [];
    const sizing = { ...node.components.children.flexLayout.sizing };
    for (const axis of ['horizontal', 'vertical'] as const) {
      if (
        node.components.layoutChild?.sizing[axis] === 'fill' &&
        canFillAutoLayoutAxis(node, parentLayout, axis)
      )
        sizing[axis] = 'fixed';
    }
    return {
      frameId,
      target,
      selected,
      worldAffine,
      direction: node.components.children.flexLayout.direction,
      sizing,
      geometry,
      childQuads,
      handles,
      editHit: point
        ? hitAutoLayoutHandles(
            target,
            handles.filter(isEditableAutoLayoutHandle),
            point,
            scale,
          )
        : null,
      hit: activeHit
        ? {
            ...activeHit,
            handle:
              [...geometry.paddingHandles, ...geometry.gapHandles].find(
                (handle) => handle.id === activeHit.handle.id,
              ) ?? activeHit.handle,
          }
        : point
          ? hitAutoLayoutHandles(target, handles, point, scale, [
              ...geometry.gapBands,
              ...geometry.paddingBands,
            ])
          : null,
      scale,
    };
  };
  const selectedState = selectedTarget
    ? resolveTarget(selectedTarget, true)
    : null;
  if (selectedState || !point) return selectedState;
  const hoveredTarget = selection.hoveredTarget;
  if (
    !hoveredTarget ||
    (selectedTarget &&
      sceneTargetKey(hoveredTarget) === sceneTargetKey(selectedTarget))
  )
    return null;
  return resolveTarget(hoveredTarget, false);
}
