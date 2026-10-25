import {
  linearSegmentSelection,
  type LinearSegmentSelection,
} from '../selection/linearSegmentSelection';
import { buildSelectionSummaryHitGeometry } from '../interactions/helpers/selectionHitGeometry';
import {
  getRotatedCornersWorld,
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
  pathEditVerticesWorld,
  worldToScreen,
  WorldTransformCache,
  type Point,
  type ViewportState,
} from '@repo/engine/geometry';
import {
  getSelectionCapabilityVisibility,
  hasComponent,
  type EditTargetContext,
  type SelectionVisualState,
} from '@repo/engine/nodes';
import {
  LocalScene,
  sceneTargetKey,
  type ResolvedSceneTarget,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  cornerHandleScreenPositions,
  rotationControlScreenPoint,
} from '../interactions/helpers/chromeHitTest';
import {
  HANDLE_BIT,
  maskOverlappingCornerHandles,
} from '../rendering/helpers/selectionGeometry';
import { selectionScopeBoxes } from '../rendering/helpers/selectionScopeBoxes';
import {
  resolveNodeSelectionAffordances,
  selectionVisibilityFromCapabilities,
} from '../selection/selectionAffordances';
import {
  effectiveNodeCornerGeometry,
  resolvedTargetCornerGeometry,
  type SelectionCornerGeometry,
} from '../selection/cornerGeometry';
import type { PresenceProvider } from '../core/PresenceProvider';
import {
  AUTO_LAYOUT_HANDLE_HIT_RADIUS_PX,
  isEditableAutoLayoutHandle,
  resolveSelectedAutoLayoutCanvasState,
  type AutoLayoutCanvasContext,
  type AutoLayoutCanvasHandle,
} from '../render-core/chrome/autoLayoutCanvasState';
import type { AutoLayoutGapHandle } from '../render-core/chrome/autoLayoutCanvasGeometry';
import type {
  AccessibleContextualControl,
  ContextualControlKind,
} from './types';

/**
 * Synthetic owner-id PREFIX for the shared handle box of a MULTI-node
 * selection. A box drawn over several nodes has no single scene node to own it,
 * so its handles are attributed to this stable, reserved id plus the box's index
 * (keys become `selection:0:resize:…`, names `Selection — …`). Distinct from any
 * node id.
 */
export const COMBINED_SELECTION_OWNER_ID = 'selection';
/** Human-facing owner label paired with {@link COMBINED_SELECTION_OWNER_ID}. */
const COMBINED_SELECTION_OWNER_NAME = 'Selection';

/**
 * An inert presence: no gesture in flight. The accessibility mirror describes
 * the selection AT REST — a drag is driven by the pointer, and naming a handle
 * mid-drag would report a box the user is already moving.
 */
const NO_GESTURE: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

interface CornerSpec {
  readonly slug: string;
  readonly label: string;
  /** Corner offsets from the box center, as multipliers of half-width / half-height. */
  readonly sx: -1 | 1;
  readonly sy: -1 | 1;
  /** Handle-mask bit (from `HANDLE_BIT`) — the resize handle is emitted only when set. */
  readonly bit: number;
}

/** Order matches `getRotatedCornersWorld`: top-left, top-right, bottom-right, bottom-left. */
const CORNERS: readonly CornerSpec[] = [
  { slug: 'top-left', label: 'top left', sx: -1, sy: -1, bit: HANDLE_BIT.nw },
  { slug: 'top-right', label: 'top right', sx: 1, sy: -1, bit: HANDLE_BIT.ne },
  {
    slug: 'bottom-right',
    label: 'bottom right',
    sx: 1,
    sy: 1,
    bit: HANDLE_BIT.se,
  },
  {
    slug: 'bottom-left',
    label: 'bottom left',
    sx: -1,
    sy: 1,
    bit: HANDLE_BIT.sw,
  },
];

interface EdgeSpec {
  readonly slug: string;
  readonly label: string;
  /** Indices into the corner array whose midpoint is the edge handle position. */
  readonly a: number;
  readonly b: number;
  /** Handle-mask bit (from `HANDLE_BIT`) — the resize handle is emitted only when set. */
  readonly bit: number;
}

const EDGES: readonly EdgeSpec[] = [
  { slug: 'top', label: 'top', a: 0, b: 1, bit: HANDLE_BIT.n },
  { slug: 'right', label: 'right', a: 1, b: 2, bit: HANDLE_BIT.e },
  { slug: 'bottom', label: 'bottom', a: 2, b: 3, bit: HANDLE_BIT.s },
  { slug: 'left', label: 'left', a: 3, b: 0, bit: HANDLE_BIT.w },
];

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** A `size`×`size` box centered on a SCREEN point. */
function centeredControlScreen(
  ownerId: string,
  key: string,
  kind: ContextualControlKind,
  name: string,
  screen: Point,
  size: number,
): AccessibleContextualControl {
  return {
    ownerId,
    key,
    kind,
    name,
    role: 'button',
    screenBounds: {
      x: screen.x - size / 2,
      y: screen.y - size / 2,
      width: size,
      height: size,
    },
  };
}

/** A `size`×`size` box centered on `worldPoint` projected through the viewport. */
function centeredControl(
  ownerId: string,
  key: string,
  kind: ContextualControlKind,
  name: string,
  worldPoint: Point,
  viewport: ViewportState,
  size: number,
): AccessibleContextualControl {
  return centeredControlScreen(
    ownerId,
    key,
    kind,
    name,
    worldToScreen(worldPoint, viewport),
    size,
  );
}

/**
 * Emit the resize handles (up to 4 corners + 4 edge midpoints) and 4 rotation
 * affordances (one per corner) for a box given its 4 world corners in
 * `[top-left, top-right, bottom-right, bottom-left]` order (the
 * `getRotatedCornersWorld` order). `ownerId` prefixes the deterministic keys and
 * identifies the control's owner; `ownerName` prefixes the accessible names.
 * Shared by the per-node projection and the combined multi-selection projection
 * so the two can never drift.
 *
 * `handleMask` gates the RESIZE handles per bit (from `HANDLE_BIT`), so the mirror
 * reports exactly the handles render-core's `draw_handles` paints — a text node's
 * masked corners/edges are omitted here just as they are on the canvas. The
 * per-node caller passes `handleMaskForNode(node)`; the multi-selection caller
 * passes `ALL_HANDLES_MASK`, matching `collectSelectionChrome`.
 */
function emitBoxHandleControls(
  ownerId: string,
  ownerName: string,
  corners: readonly Point[],
  viewport: ViewportState,
  handleSize: number,
  handleMask: number,
  visibility: { readonly resize: boolean; readonly rotation: boolean },
): AccessibleContextualControl[] {
  const controls: AccessibleContextualControl[] = [];
  const screenCorners = corners.map((corner) =>
    worldToScreen(corner, viewport),
  );
  const visibleHandleMask = maskOverlappingCornerHandles(
    handleMask,
    screenCorners,
    handleSize,
  );

  // Resize — 4 corners, each emitted only when its handle-mask bit is set.
  for (let i = 0; i < CORNERS.length; i++) {
    if (!visibility.resize) break;
    const spec = CORNERS[i]!;
    if ((visibleHandleMask & spec.bit) === 0) continue;
    controls.push(
      centeredControl(
        ownerId,
        `${ownerId}:resize:${spec.slug}`,
        'resize-handle',
        `${ownerName} — ${spec.label} resize handle`,
        corners[i]!,
        viewport,
        handleSize,
      ),
    );
  }

  // Resize — 4 edge midpoints, same per-bit gating.
  for (const edge of EDGES) {
    if (!visibility.resize) break;
    if ((visibleHandleMask & edge.bit) === 0) continue;
    controls.push(
      centeredControl(
        ownerId,
        `${ownerId}:resize:${edge.slug}`,
        'resize-handle',
        `${ownerName} — ${edge.label} resize handle`,
        midpoint(corners[edge.a]!, corners[edge.b]!),
        viewport,
        handleSize,
      ),
    );
  }

  // Rotation — one per corner. These are affordance LOCATORS for the real rotation
  // gesture zone at each corner: render-core draws NO rotation glyph (like connector
  // endpoints), so they are emitted UNCONDITIONALLY, independent of `handleMask`.
  // Do NOT gate them — masking would hide a reachable rotation affordance that the
  // canvas still accepts. Their AX centers sit at the radial midpoint of the real
  // off-corner rotate band, distinct from the resize handles at the corners.
  const center = midpoint(screenCorners[0]!, screenCorners[2]!);
  for (let i = 0; i < CORNERS.length; i++) {
    if (!visibility.rotation) break;
    const spec = CORNERS[i]!;
    const corner = screenCorners[i]!;
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const length = Math.hypot(dx, dy) || 1;
    controls.push(
      centeredControlScreen(
        ownerId,
        `${ownerId}:rotation:${spec.slug}`,
        'rotation-handle',
        `${ownerName} — ${spec.label} rotation`,
        rotationControlScreenPoint(
          { pos: corner, outX: dx / length, outY: dy / length },
          handleSize,
        ),
        handleSize,
      ),
    );
  }

  return controls;
}

/** Expose the same two endpoint targets and outward rotation regions as pointer input. */
function emitSegmentHandleControls(
  ownerId: string,
  ownerName: string,
  segment: LinearSegmentSelection,
  viewport: ViewportState,
  handleSize: number,
  visibility: { readonly resize: boolean; readonly rotation: boolean },
): AccessibleContextualControl[] {
  const geometry = buildSelectionSummaryHitGeometry(
    {
      box: segment.box,
      segment: segment.points,
      resize: {
        enabled: visibility.resize,
        visible: visibility.resize,
        handleMask: 0,
      },
      rotation: { enabled: visibility.rotation, visible: visibility.rotation },
    },
    viewport,
  );
  const controls: AccessibleContextualControl[] = [];
  if (visibility.resize)
    for (const [index, point] of geometry.segment!.points.entries()) {
      const label = index === 0 ? 'start' : 'end';
      controls.push(
        centeredControlScreen(
          ownerId,
          `${ownerId}:endpoint:${label}`,
          'segment-endpoint',
          `${ownerName} — ${label} point`,
          point,
          handleSize,
        ),
      );
    }
  for (const corner of geometry.corners)
    controls.push(
      centeredControlScreen(
        ownerId,
        `${ownerId}:rotation:${corner.position}`,
        'rotation-handle',
        `${ownerName} — rotate`,
        rotationControlScreenPoint(corner, handleSize),
        handleSize,
      ),
    );
  return controls;
}

/**
 * The 8 resize handles (4 rotated corners + 4 edge midpoints) and 4 rotation
 * affordances (one per corner) of a selected node, as screen-space controls.
 *
 * Corners follow the renderer's selection-box model: the node's accumulated
 * world transform (`getWorldTransform`) drives `getRotatedCornersWorld`, so the
 * projection matches the drawn handles. Degenerate (zero-area) or absent nodes
 * yield no controls (matching the renderer, which draws no handles for them).
 */
export function projectSelectionHandleControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
  visualState: Omit<SelectionVisualState, 'node'> = {
    isSelected: true,
    isHovered: false,
    isEditing: false,
  },
  targetContexts?: readonly EditTargetContext[],
): AccessibleContextualControl[] {
  const node = graph.getNode(nodeId);
  if (!node) return [];
  const { width, height } = node.components.transform;

  const world = getWorldTransform(graph, nodeId);
  const corners = getRotatedCornersWorld(
    world.x,
    world.y,
    width,
    height,
    world.rotation,
    world.skew,
  );
  const affordances = resolveNodeSelectionAffordances(
    graph,
    [nodeId],
    selectionVisibilityFromCapabilities(
      getSelectionCapabilityVisibility({ node, ...visualState }),
    ),
    targetContexts,
  );
  const segment = linearSegmentSelection(node, nodeWorldAffine(graph, nodeId));
  if (segment)
    return emitSegmentHandleControls(
      nodeId,
      node.name,
      segment,
      viewport,
      handleSize,
      {
        resize: affordances.resize.visible,
        rotation: affordances.rotation.visible,
      },
    );
  if (width === 0 || height === 0) return [];
  // Faithful to render-core in BOTH the handle set and the handle positions.
  // `handleMaskForNode` is the same helper the chrome path calls, and the
  // corners above are projected through `world.skew` — which the chrome wire now
  // carries too (`FlatChromeBox.skew` → `ChromeBox::skew` → `device_corners`),
  // so a sheared node's outline and handles ride its parallelogram on the canvas
  // as well as in this mirror. That agreement is what makes the mirror usable as
  // the E2E oracle: while the wire could not express a shear, an E2E could
  // certify handle positions the canvas never drew.
  return emitBoxHandleControls(
    nodeId,
    node.name,
    corners,
    viewport,
    handleSize,
    affordances.resize.handleMask,
    {
      resize: affordances.resize.visible,
      rotation: affordances.rotation.visible,
    },
  );
}

/** Accessibility controls mirror the single world selection frame. */
export function projectScopeSelectionHandleControls(
  graph: SceneGraphLike,
  selectedIds: Set<string>,
  viewport: ViewportState,
  handleSize: number,
  targetContexts?: readonly EditTargetContext[],
): AccessibleContextualControl[] {
  const scopeBoxes = selectionScopeBoxes({
    selectedIds,
    graph,
    presence: NO_GESTURE,
    worldTransformCache: new WorldTransformCache(),
  });

  return scopeBoxes.slice(0, 1).flatMap(({ box, segment }, index) => {
    const corners = getRotatedCornersWorld(
      box.x,
      box.y,
      box.width,
      box.height,
      box.rotation,
      box.skew,
    );
    const affordances = resolveNodeSelectionAffordances(
      graph,
      scopeBoxes.flatMap(({ scope }) => scope.members.map(({ id }) => id)),
      undefined,
      targetContexts,
    );
    if (segment)
      return emitSegmentHandleControls(
        `${COMBINED_SELECTION_OWNER_ID}:${index}`,
        COMBINED_SELECTION_OWNER_NAME,
        { box, points: segment },
        viewport,
        handleSize,
        {
          resize: affordances.resize.visible,
          rotation: affordances.rotation.visible,
        },
      );
    return emitBoxHandleControls(
      `${COMBINED_SELECTION_OWNER_ID}:${index}`,
      COMBINED_SELECTION_OWNER_NAME,
      corners,
      viewport,
      handleSize,
      affordances.resize.handleMask,
      {
        resize: affordances.resize.visible,
        rotation: affordances.rotation.visible,
      },
    );
  });
}

/**
 * The FOUR corner-radius handles of a selected node — the inset circles dragged
 * to round each corner. Faithful to render-core's `collectCornerHandlesChrome`
 * gating: emitted only when the node carries a `cornerRadius` component (the
 * "type supports it" check — the factory attaches the component per-type, so
 * `hasComponent` IS the type gate; no `node.type` branch) AND the node's
 * ON-SCREEN size is at least `CORNER_RADIUS_MIN_SIZE` on BOTH axes
 * (`width * scale`, `height * scale`). Degenerate (zero-area) or absent nodes,
 * and nodes below that on-screen size, yield nothing — matching the canvas,
 * which draws no corner handles for them.
 *
 * All four visual corners are exposed, matching render-core: `draw_corner_handles`
 * paints one handle per corner (`for i in 0..4`), and `CornerRadiusInteraction`
 * independently hit-tests + drags each corner (`hit.cornerIndex`), so every corner
 * is a reachable affordance the mirror must expose. Each handle's POSITION comes
 * from the SHARED `cornerHandleScreenPositions` — the single owner of the inset
 * formula that render-core's chrome pass and the gesture hit-test also consume — so
 * the accessible boxes sit exactly on the drawn handles and can never drift. The
 * controls are emitted in visual-corner order (top-left, top-right, bottom-right,
 * bottom-left — the same order `cornerHandleScreenPositions` returns and `CORNERS`
 * enumerates). Radii are remapped to VISUAL-corner order (`toVisualCornerOrder`) so
 * a horizontally-flipped node reads the radius that actually paints at each corner.
 *
 * The collector's `transformActive` clause is intentionally NOT mirrored: the a11y
 * layer is not presence/gesture-aware yet (a settled-state mirror), so it does not
 * suppress the handles mid-gesture.
 */
export function projectCornerRadiusControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const geometry = effectiveNodeCornerGeometry({
    graph,
    presence: NO_GESTURE,
    worldTransformCache: new WorldTransformCache(),
    nodeId,
    scale: viewport.scale,
  });
  const node = graph.getNode(nodeId);
  return geometry === null || node === undefined
    ? []
    : projectCornerGeometryControls(
        nodeId,
        node.name,
        geometry,
        viewport,
        handleSize,
      );
}

export function projectResolvedCornerRadiusControls(
  target: ResolvedSceneTarget,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const geometry = resolvedTargetCornerGeometry(target, viewport.scale);
  if (geometry === null) return [];
  const ownerId = sceneTargetKey(target.target);
  return projectCornerGeometryControls(
    ownerId,
    target.node.name,
    geometry,
    viewport,
    handleSize,
  );
}

function projectCornerGeometryControls(
  ownerId: string,
  ownerName: string,
  geometry: SelectionCornerGeometry,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const positions = cornerHandleScreenPositions({
    ...geometry.box,
    radii: geometry.radii,
    viewport,
  });
  return CORNERS.map((spec, index) => {
    const position = positions[index]!;
    return centeredControlScreen(
      ownerId,
      `${ownerId}:corner-radius:${spec.slug}`,
      'corner-radius-handle',
      `${ownerName} — ${spec.label} corner radius handle`,
      { x: position.screenX, y: position.screenY },
      handleSize,
    );
  });
}

const PADDING_LABELS = {
  top: 'top padding',
  right: 'right padding',
  bottom: 'bottom padding',
  left: 'left padding',
} as const;

/** The largest square inside the knob's hit disc: any point of it starts the edit. */
const AUTO_LAYOUT_HANDLE_BOX_PX = AUTO_LAYOUT_HANDLE_HIT_RADIUS_PX * Math.SQRT2;

/**
 * The selected Auto Layout frame's editable spacing knobs, as screen-space
 * controls. Resolved by the same state the canvas chrome paints and hit-tests
 * from, so the set, order and positions cannot drift; Auto gaps paint no knob.
 * Chrome paints them only while the pointer is over the frame — the mirror
 * reports them at rest, and pointing at one reveals it.
 *
 * Names follow the other handles: `<frame> — left padding handle`, `<frame> —
 * gap handle` (`gap N` in flow order when there are several) and `<frame> — row
 * gap handle` for a Wrap counter-axis gap.
 */
export function projectAutoLayoutSpacingControls(
  state: AutoLayoutCanvasContext['state'],
): AccessibleContextualControl[] {
  const canvas = resolveSelectedAutoLayoutCanvasState({
    state,
    presence: NO_GESTURE,
    localScene: new LocalScene(state.getGraph()),
    worldTransformCache: new WorldTransformCache(),
  });
  if (!canvas) return [];
  const ownerId =
    canvas.target.kind === 'node'
      ? canvas.target.nodeId
      : sceneTargetKey(canvas.target);
  const ownerName =
    state.getGraph().getNode(canvas.frameId)?.name ?? 'Auto Layout frame';
  const viewport = state.getViewport();
  return canvas.handles
    .filter(isEditableAutoLayoutHandle)
    .map((handle) =>
      centeredControl(
        ownerId,
        `${ownerId}:auto-layout:${handle.id}`,
        'auto-layout-spacing-handle',
        `${ownerName} — ${autoLayoutHandleName(handle, canvas.geometry.gapHandles)} handle`,
        handle.position,
        viewport,
        AUTO_LAYOUT_HANDLE_BOX_PX,
      ),
    );
}

/** Numbered by flow position among ALL gaps of the axis, so a knob hidden by a
 * collision never renames its neighbours. */
function autoLayoutHandleName(
  handle: AutoLayoutCanvasHandle,
  gaps: readonly AutoLayoutGapHandle[],
): string {
  if ('side' in handle) return PADDING_LABELS[handle.side];
  const label = handle.axis === 'main' ? 'gap' : 'row gap';
  const axisGaps = gaps.filter((gap) => gap.axis === handle.axis);
  if (axisGaps.length === 1) return label;
  return `${label} ${axisGaps.findIndex((gap) => gap.id === handle.id) + 1}`;
}

/** Name for the vertex at `index` of an `count`-point polyline. */
function endpointName(ownerName: string, index: number, count: number): string {
  if (index === 0) return `${ownerName} — start point`;
  if (index === count - 1) return `${ownerName} — end point`;
  return `${ownerName} — point ${index + 1}`;
}

/**
 * The endpoints (and any intermediate vertices) of a selected connector — a line
 * or arrow, i.e. any node carrying a `points` component — as screen-space
 * controls. Points are node-local, so they map to world space through the node's
 * full COMPOSED world affine (`nodeWorldAffine`) — the same composed transform
 * render-core draws the line / arrow BODY geometry with, exactly as it draws the
 * node box. `getWorldTransform` composes that same chain, so the chrome this
 * positions and the body render-core paints now agree under a rotated ancestor;
 * the affine is used directly here only because a point set has no box to
 * decompose onto. There is no dedicated endpoint-drag gesture yet, so these
 * controls are LOCATORS for the drawn endpoints. A node without a `points`
 * component, or an absent node, yields no controls.
 */
export function projectConnectorEndpointControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'points')) return [];
  const points = node.components.points.points;
  if (points.length === 0) return [];

  const matrix = nodeWorldAffine(graph, nodeId);
  const ownerName = node.name;
  const controls: AccessibleContextualControl[] = [];

  for (let i = 0; i < points.length; i++) {
    const [localX, localY] = points[i]!;
    const world = mapAffinePoint(matrix, { x: localX, y: localY });
    controls.push(
      centeredControl(
        nodeId,
        `${nodeId}:point:${i}`,
        'connector-endpoint',
        endpointName(ownerName, i, points.length),
        world,
        viewport,
        handleSize,
      ),
    );
  }

  return controls;
}

/**
 * The anchor vertices — and their present bezier handle-in / handle-out control
 * points — of a path node in path-edit mode, as screen-space controls (one
 * `button` each). Positions come from the SHARED `pathEditVerticesWorld` mapper
 * (the same helper the renderer's path-edit overlay uses), driven here by the
 * node's COMMITTED world transform (`getWorldTransform` origin + rotation) and
 * its transform-box size for the rotation pivot — `pathEditVerticesWorld`
 * resolves each handle offset to an ABSOLUTE world endpoint.
 *
 * Per vertex the anchor is always emitted; a `path-handle` control is emitted for
 * each of `handleIn` / `handleOut` only when present (a straight vertex has
 * neither, so it contributes only its anchor). A node without a `path`
 * component, or an absent node, yields no controls.
 */
export function projectPathVertexControls(
  graph: SceneGraphLike,
  nodeId: string,
  viewport: ViewportState,
  handleSize: number,
): AccessibleContextualControl[] {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'path')) return [];

  const world = getWorldTransform(graph, nodeId);
  const { width, height } = node.components.transform;
  const vertices = pathEditVerticesWorld(node.components.path, {
    originX: world.x,
    originY: world.y,
    rotationDeg: world.rotation,
    width,
    height,
  });

  const ownerName = node.name;
  const controls: AccessibleContextualControl[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const vertex = vertices[i]!;
    controls.push(
      centeredControl(
        nodeId,
        `${nodeId}:vertex:${i}`,
        'path-vertex',
        `${ownerName} — vertex ${i + 1}`,
        vertex.anchor,
        viewport,
        handleSize,
      ),
    );
    if (vertex.handleIn) {
      controls.push(
        centeredControl(
          nodeId,
          `${nodeId}:vertex:${i}:handle-in`,
          'path-handle',
          `${ownerName} — vertex ${i + 1} handle in`,
          vertex.handleIn,
          viewport,
          handleSize,
        ),
      );
    }
    if (vertex.handleOut) {
      controls.push(
        centeredControl(
          nodeId,
          `${nodeId}:vertex:${i}:handle-out`,
          'path-handle',
          `${ownerName} — vertex ${i + 1} handle out`,
          vertex.handleOut,
          viewport,
          handleSize,
        ),
      );
    }
  }

  return controls;
}
