import {
  cornersToTuple,
  expandCornerValue,
  perCornerValue,
  uniformValue,
} from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { PathVertex, TransformComponent } from '@repo/engine/nodes';
import {
  computeCombinedBounds,
  getWorldTransform,
  WorldTransformCache,
  worldToScreen,
} from '@repo/engine/geometry';
import type { Point, ViewportState } from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  COMBINED_SELECTION_OWNER_ID,
  projectScopeSelectionHandleControls,
  projectConnectorEndpointControls,
  projectCornerRadiusControls,
  projectPathVertexControls,
  projectSelectionHandleControls,
} from '../../src/accessibility/contextualControls';
import type { AccessibleContextualControl } from '../../src/accessibility';
import { CORNER_RADIUS_MIN_SIZE } from '../../src/config';
import { cornerHandleScreenPositions } from '../../src/interactions/helpers/chromeHitTest';
import { hitTestHandles } from '../../src/interactions/helpers/chromeHitTest';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { toVisualCornerOrder } from '../../src/selection/cornerGeometry';
import {
  ALL_HANDLES_MASK,
  HANDLE_BIT,
  handleMaskForNode,
} from '../../src/rendering/helpers/selectionGeometry';

const HANDLE = 8;

const NO_PRESENCE = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

/** A world-space box corner offset from its own center, rotated in world space. */
function rotatedCorner(
  transform: TransformComponent,
  offsetX: number,
  offsetY: number,
): Point {
  const cx = transform.x + transform.width / 2;
  const cy = transform.y + transform.height / 2;
  const rad = (transform.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: cx + offsetX * cos - offsetY * sin,
    y: cy + offsetX * sin + offsetY * cos,
  };
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Independent expectation: a `HANDLE`×`HANDLE` box centered on the projected world point. */
function expectCenteredOn(
  control: AccessibleContextualControl,
  worldPoint: Point,
  viewport: ViewportState,
): void {
  const screen = worldToScreen(worldPoint, viewport);
  expect(control.screenBounds.width).toBe(HANDLE);
  expect(control.screenBounds.height).toBe(HANDLE);
  expect(control.screenBounds.x).toBeCloseTo(screen.x - HANDLE / 2, 9);
  expect(control.screenBounds.y).toBeCloseTo(screen.y - HANDLE / 2, 9);
  // The box is centered on the projected point.
  expect(control.screenBounds.x + HANDLE / 2).toBeCloseTo(screen.x, 9);
  expect(control.screenBounds.y + HANDLE / 2).toBeCloseTo(screen.y, 9);
}

function addRect(
  transform: Partial<TransformComponent>,
  name: string,
): { graph: ReturnType<typeof createStandaloneSceneGraph>; id: string } {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect', { transform });
  node.name = name;
  graph.addNode(node);
  return { graph, id: node.id };
}

describe('projectSelectionHandleControls', () => {
  const viewport: ViewportState = { x: 40, y: -20, scale: 2 };

  it('projects 8 resize handles + 4 rotation handles with unique keys and names', () => {
    const { graph, id } = addRect(
      { x: 100, y: 200, width: 120, height: 80, rotation: 0 },
      'Card',
    );

    const controls = projectSelectionHandleControls(
      graph,
      id,
      viewport,
      HANDLE,
    );

    const resize = controls.filter((c) => c.kind === 'resize-handle');
    const rotation = controls.filter((c) => c.kind === 'rotation-handle');
    expect(resize).toHaveLength(8);
    expect(rotation).toHaveLength(4);
    expect(controls).toHaveLength(12);

    // Every control is a button, owned by the node, no slider value fields.
    for (const control of controls) {
      expect(control.role).toBe('button');
      expect(control.ownerId).toBe(id);
      expect(control.valueNow).toBeUndefined();
      expect(control.valueMin).toBeUndefined();
      expect(control.valueMax).toBeUndefined();
    }

    // Keys and names are unique across the whole set.
    expect(new Set(controls.map((c) => c.key)).size).toBe(12);
    expect(new Set(controls.map((c) => c.name)).size).toBe(12);

    // Deterministic keys/names per the contract.
    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    expect(byKey.get(`${id}:resize:bottom-right`)?.name).toBe(
      'Card — bottom right resize handle',
    );
    expect(byKey.get(`${id}:resize:top`)?.name).toBe(
      'Card — top resize handle',
    );
    expect(byKey.get(`${id}:rotation:top-left`)?.name).toBe(
      'Card — top left rotation',
    );
  });

  it('centers each resize handle on its projected corner and edge midpoint', () => {
    const transform: TransformComponent = {
      x: 100,
      y: 200,
      width: 120,
      height: 80,
      rotation: 0,
    };
    const { graph, id } = addRect(transform, 'Card');
    const controls = projectSelectionHandleControls(
      graph,
      id,
      viewport,
      HANDLE,
    );
    const byKey = new Map(controls.map((c) => [c.key, c] as const));

    const hw = transform.width / 2;
    const hh = transform.height / 2;
    const nw = rotatedCorner(transform, -hw, -hh);
    const ne = rotatedCorner(transform, hw, -hh);
    const se = rotatedCorner(transform, hw, hh);
    const sw = rotatedCorner(transform, -hw, hh);

    expectCenteredOn(byKey.get(`${id}:resize:top-left`)!, nw, viewport);
    expectCenteredOn(byKey.get(`${id}:resize:top-right`)!, ne, viewport);
    expectCenteredOn(byKey.get(`${id}:resize:bottom-right`)!, se, viewport);
    expectCenteredOn(byKey.get(`${id}:resize:bottom-left`)!, sw, viewport);
    expectCenteredOn(
      byKey.get(`${id}:resize:top`)!,
      midpoint(nw, ne),
      viewport,
    );
    expectCenteredOn(
      byKey.get(`${id}:resize:right`)!,
      midpoint(ne, se),
      viewport,
    );
    expectCenteredOn(
      byKey.get(`${id}:resize:bottom`)!,
      midpoint(se, sw),
      viewport,
    );
    expectCenteredOn(
      byKey.get(`${id}:resize:left`)!,
      midpoint(sw, nw),
      viewport,
    );
  });

  it('centers each rotation control on its real rotate hit zone, distinct from resize', () => {
    const transform: TransformComponent = {
      x: 100,
      y: 200,
      width: 120,
      height: 80,
      rotation: 30,
    };
    const { graph, id } = addRect(transform, 'Rotated card');
    const controls = projectSelectionHandleControls(
      graph,
      id,
      viewport,
      HANDLE,
    );
    const byKey = new Map(controls.map((c) => [c.key, c] as const));

    const geometry = buildSelectionHitGeometry({
      selectedIds: new Set([id]),
      graph,
      presence: NO_PRESENCE,
      worldTransformCache: new WorldTransformCache(),
      viewport,
      editingNodeId: null,
      hoveredId: null,
    });

    for (const [slug, position] of [
      ['top-left', 'nw'],
      ['top-right', 'ne'],
      ['bottom-right', 'se'],
      ['bottom-left', 'sw'],
    ] as const) {
      const resize = byKey.get(`${id}:resize:${slug}`)!;
      const rotation = byKey.get(`${id}:rotation:${slug}`)!;
      const centerX = rotation.screenBounds.x + rotation.screenBounds.width / 2;
      const centerY =
        rotation.screenBounds.y + rotation.screenBounds.height / 2;

      expect(hitTestHandles(centerX, centerY, geometry)).toEqual({
        type: 'rotate',
        position,
        scopeIndex: 0,
      });
      expect(rotation.screenBounds).not.toEqual(resize.screenBounds);
    }
  });

  it('returns no controls for a degenerate (zero-size) node', () => {
    const { graph, id } = addRect(
      { x: 0, y: 0, width: 0, height: 40 },
      'Sliver',
    );
    expect(projectSelectionHandleControls(graph, id, viewport, HANDLE)).toEqual(
      [],
    );
  });

  it('returns no controls for an absent owner', () => {
    const graph = createStandaloneSceneGraph();
    expect(
      projectSelectionHandleControls(graph, 'missing', viewport, HANDLE),
    ).toEqual([]);
  });

  it('emits only the resize handles enabled by the node handle mask (masked text node)', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 100, y: 200, width: 160, height: 80, rotation: 0 },
    });
    text.name = 'Label';
    graph.addNode(text);

    const node = graph.getNode(text.id)!;
    const mask = handleMaskForNode(node);
    // A text node is masked — this is the whole point: fewer than all 8 resize handles.
    expect(mask).not.toBe(ALL_HANDLES_MASK);

    const controls = projectSelectionHandleControls(
      graph,
      text.id,
      viewport,
      HANDLE,
    );

    // Exactly the resize handles whose bit is set — derived from the mask, not
    // hardcoded, so a retune of `handleMaskForNode` can't silently drift this test.
    const enabledResizeKeys = new Set(
      controls.filter((c) => c.kind === 'resize-handle').map((c) => c.key),
    );
    const expected = new Set<string>();
    const want = (bit: number, slug: string) => {
      if (mask & bit) expected.add(`${text.id}:resize:${slug}`);
    };
    want(HANDLE_BIT.nw, 'top-left');
    want(HANDLE_BIT.ne, 'top-right');
    want(HANDLE_BIT.se, 'bottom-right');
    want(HANDLE_BIT.sw, 'bottom-left');
    want(HANDLE_BIT.n, 'top');
    want(HANDLE_BIT.e, 'right');
    want(HANDLE_BIT.s, 'bottom');
    want(HANDLE_BIT.w, 'left');
    expect(enabledResizeKeys).toEqual(expected);

    // Rotation handles are affordance locators — always all 4, independent of the mask.
    expect(controls.filter((c) => c.kind === 'rotation-handle')).toHaveLength(
      4,
    );
  });
});

describe('projectConnectorEndpointControls', () => {
  const viewport: ViewportState = { x: 0, y: 0, scale: 1 };

  it('projects start + end controls for a two-point line', () => {
    const graph = createStandaloneSceneGraph();
    const line = createNode('line', {
      transform: { x: 50, y: 60, width: 100, height: 0, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
    });
    line.name = 'Connector';
    graph.addNode(line);

    const controls = projectConnectorEndpointControls(
      graph,
      line.id,
      viewport,
      HANDLE,
    );

    expect(controls).toHaveLength(2);
    expect(controls.map((c) => c.kind)).toEqual([
      'connector-endpoint',
      'connector-endpoint',
    ]);
    expect(controls.map((c) => c.name)).toEqual([
      'Connector — start point',
      'Connector — end point',
    ]);
    expect(controls.map((c) => c.key)).toEqual([
      `${line.id}:point:0`,
      `${line.id}:point:1`,
    ]);
    for (const control of controls) {
      expect(control.role).toBe('button');
      expect(control.ownerId).toBe(line.id);
    }

    // Points are node-local; world = node offset + local (no parent, no rotation).
    expectCenteredOn(controls[0]!, { x: 50, y: 60 }, viewport);
    expectCenteredOn(controls[1]!, { x: 150, y: 60 }, viewport);
  });

  it('names intermediate vertices as "point N" for a polyline', () => {
    const graph = createStandaloneSceneGraph();
    const arrow = createNode('arrow', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [40, 20],
          [70, 60],
          [100, 100],
        ],
      },
    });
    arrow.name = 'Path';
    graph.addNode(arrow);

    const controls = projectConnectorEndpointControls(
      graph,
      arrow.id,
      viewport,
      HANDLE,
    );

    expect(controls.map((c) => c.name)).toEqual([
      'Path — start point',
      'Path — point 2',
      'Path — point 3',
      'Path — end point',
    ]);
    expect(new Set(controls.map((c) => c.key)).size).toBe(4);
  });

  it('maps points through the node world affine (parent offset + node offset)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 200, y: 100, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const line = createNode('line', {
      transform: { x: 10, y: 20, width: 100, height: 0, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
    });
    line.name = 'Nested connector';
    graph.addNode(line, frame.id);

    const controls = projectConnectorEndpointControls(
      graph,
      line.id,
      viewport,
      HANDLE,
    );

    // World start = frame(200,100) + node(10,20) + local(0,0) = (210,120).
    expectCenteredOn(controls[0]!, { x: 210, y: 120 }, viewport);
    expectCenteredOn(controls[1]!, { x: 310, y: 120 }, viewport);
  });

  it('returns no endpoints for a node without a points component', () => {
    const { graph, id } = addRect(
      { x: 0, y: 0, width: 100, height: 100 },
      'Rectangle',
    );
    expect(
      projectConnectorEndpointControls(graph, id, viewport, HANDLE),
    ).toEqual([]);
  });

  it('returns no endpoints for an absent owner', () => {
    const graph = createStandaloneSceneGraph();
    expect(
      projectConnectorEndpointControls(graph, 'missing', viewport, HANDLE),
    ).toEqual([]);
  });
});

/** A straight path vertex at a local point (no bezier handles). */
function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

/** A curved path vertex — handle offsets are LOCAL, relative to the vertex. */
function curvedVertex(
  x: number,
  y: number,
  handleIn: Point | null,
  handleOut: Point | null,
): PathVertex {
  return { x, y, handleIn, handleOut, vertexType: 'mirrored' };
}

/**
 * Independent re-derivation of `pathEditVerticesWorld`'s anchor mapping: offset
 * the local point by the world origin, then rotate about the box's world center.
 */
function pathAnchorWorld(
  frame: Pick<TransformComponent, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  local: Point,
): Point {
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  const rad = (frame.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const ox = frame.x + local.x - cx;
  const oy = frame.y + local.y - cy;
  return { x: cx + ox * cos - oy * sin, y: cy + ox * sin + oy * cos };
}

describe('projectPathVertexControls', () => {
  const viewport: ViewportState = { x: 40, y: -20, scale: 2 };

  it('projects one button per anchor with unique 1-indexed names + keys', () => {
    const graph = createStandaloneSceneGraph();
    const transform: TransformComponent = {
      x: 100,
      y: 200,
      width: 120,
      height: 80,
      rotation: 0,
    };
    const path = createTestNode('path', {
      transform,
      path: {
        subPaths: [
          {
            vertices: [straightVertex(0, 0), straightVertex(60, 40)],
            closed: false,
          },
          { vertices: [straightVertex(120, 80)], closed: false },
        ],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Curve';
    graph.addNode(path);

    const controls = projectPathVertexControls(
      graph,
      path.id,
      viewport,
      HANDLE,
    );

    // One control per vertex ANCHOR (bezier handle-in/out points are a future slice).
    expect(controls).toHaveLength(3);
    expect(controls.map((c) => c.kind)).toEqual([
      'path-vertex',
      'path-vertex',
      'path-vertex',
    ]);
    expect(controls.map((c) => c.name)).toEqual([
      'Curve — vertex 1',
      'Curve — vertex 2',
      'Curve — vertex 3',
    ]);
    expect(controls.map((c) => c.key)).toEqual([
      `${path.id}:vertex:0`,
      `${path.id}:vertex:1`,
      `${path.id}:vertex:2`,
    ]);
    expect(new Set(controls.map((c) => c.name)).size).toBe(3);
    for (const control of controls) {
      expect(control.role).toBe('button');
      expect(control.ownerId).toBe(path.id);
      expect(control.valueNow).toBeUndefined();
      expect(control.valueMin).toBeUndefined();
      expect(control.valueMax).toBeUndefined();
    }

    // Each box is centered on its independently-projected world anchor.
    expectCenteredOn(
      controls[0]!,
      pathAnchorWorld(transform, { x: 0, y: 0 }),
      viewport,
    );
    expectCenteredOn(
      controls[1]!,
      pathAnchorWorld(transform, { x: 60, y: 40 }),
      viewport,
    );
    expectCenteredOn(
      controls[2]!,
      pathAnchorWorld(transform, { x: 120, y: 80 }),
      viewport,
    );
  });

  it('rotates anchors about the box center via the committed world transform', () => {
    const graph = createStandaloneSceneGraph();
    const transform: TransformComponent = {
      x: 100,
      y: 200,
      width: 120,
      height: 80,
      rotation: 30,
    };
    const path = createTestNode('path', {
      transform,
      path: {
        subPaths: [
          {
            vertices: [straightVertex(0, 0), straightVertex(120, 80)],
            closed: false,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Rotated curve';
    graph.addNode(path);

    const controls = projectPathVertexControls(
      graph,
      path.id,
      viewport,
      HANDLE,
    );

    expect(controls).toHaveLength(2);
    expectCenteredOn(
      controls[0]!,
      pathAnchorWorld(transform, { x: 0, y: 0 }),
      viewport,
    );
    expectCenteredOn(
      controls[1]!,
      pathAnchorWorld(transform, { x: 120, y: 80 }),
      viewport,
    );
  });

  it('emits a path-handle control per present bezier handle-in / handle-out', () => {
    const graph = createStandaloneSceneGraph();
    const transform: TransformComponent = {
      x: 100,
      y: 200,
      width: 120,
      height: 80,
      rotation: 0,
    };
    const path = createTestNode('path', {
      transform,
      path: {
        subPaths: [
          {
            vertices: [
              // Curved vertex: both handles present.
              curvedVertex(20, 20, { x: -10, y: -4 }, { x: 12, y: 6 }),
              // Straight vertex: no handles → anchor only.
              straightVertex(60, 40),
              // Curved vertex: only an in-handle.
              curvedVertex(100, 60, { x: -8, y: 8 }, null),
            ],
            closed: false,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Bezier';
    graph.addNode(path);

    const controls = projectPathVertexControls(
      graph,
      path.id,
      viewport,
      HANDLE,
    );

    // 3 anchors + (2 handles on v0) + (0 on v1) + (1 handle on v2) = 6 controls.
    expect(controls.filter((c) => c.kind === 'path-vertex')).toHaveLength(3);
    const handles = controls.filter((c) => c.kind === 'path-handle');
    expect(handles).toHaveLength(3);
    expect(controls).toHaveLength(6);

    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    expect(byKey.get(`${path.id}:vertex:0:handle-in`)?.name).toBe(
      'Bezier — vertex 1 handle in',
    );
    expect(byKey.get(`${path.id}:vertex:0:handle-out`)?.name).toBe(
      'Bezier — vertex 1 handle out',
    );
    // The straight middle vertex contributes NO handle controls.
    expect(byKey.has(`${path.id}:vertex:1:handle-in`)).toBe(false);
    expect(byKey.has(`${path.id}:vertex:1:handle-out`)).toBe(false);
    // The third vertex has only an in-handle.
    expect(byKey.get(`${path.id}:vertex:2:handle-in`)?.name).toBe(
      'Bezier — vertex 3 handle in',
    );
    expect(byKey.has(`${path.id}:vertex:2:handle-out`)).toBe(false);

    // Keys and names are unique across the whole set; every control is a button.
    expect(new Set(controls.map((c) => c.key)).size).toBe(6);
    expect(new Set(controls.map((c) => c.name)).size).toBe(6);
    for (const control of controls) {
      expect(control.role).toBe('button');
      expect(control.ownerId).toBe(path.id);
    }

    // Handle endpoints project to the vertex local point PLUS the handle offset.
    expectCenteredOn(
      byKey.get(`${path.id}:vertex:0:handle-in`)!,
      pathAnchorWorld(transform, { x: 20 - 10, y: 20 - 4 }),
      viewport,
    );
    expectCenteredOn(
      byKey.get(`${path.id}:vertex:0:handle-out`)!,
      pathAnchorWorld(transform, { x: 20 + 12, y: 20 + 6 }),
      viewport,
    );
    expectCenteredOn(
      byKey.get(`${path.id}:vertex:2:handle-in`)!,
      pathAnchorWorld(transform, { x: 100 - 8, y: 60 + 8 }),
      viewport,
    );
  });

  it('emits only anchors (no path-handle controls) for an all-straight path', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      path: {
        subPaths: [
          {
            vertices: [straightVertex(0, 0), straightVertex(50, 50)],
            closed: false,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Straight';
    graph.addNode(path);

    const controls = projectPathVertexControls(
      graph,
      path.id,
      viewport,
      HANDLE,
    );
    expect(controls.filter((c) => c.kind === 'path-handle')).toHaveLength(0);
    expect(controls.map((c) => c.kind)).toEqual(['path-vertex', 'path-vertex']);
  });

  it('returns no controls for a node without a path component', () => {
    const { graph, id } = addRect(
      { x: 0, y: 0, width: 100, height: 100 },
      'Rectangle',
    );
    expect(projectPathVertexControls(graph, id, viewport, HANDLE)).toEqual([]);
  });

  it('returns no controls for a path with no vertices', () => {
    const graph = createStandaloneSceneGraph();
    const path = createTestNode('path');
    graph.addNode(path);
    expect(projectPathVertexControls(graph, path.id, viewport, HANDLE)).toEqual(
      [],
    );
  });

  it('returns no controls for an absent owner', () => {
    const graph = createStandaloneSceneGraph();
    expect(
      projectPathVertexControls(graph, 'missing', viewport, HANDLE),
    ).toEqual([]);
  });
});

/** Minimum screen-px inset mirrored from the renderer's corner-radius handle. */
const MIN_CORNER_RADIUS_OFFSET_PX = 16;

/**
 * The four corner-radius handle slugs/labels in the VISUAL order the projector
 * (and `cornerHandleScreenPositions`) emit: top-left, top-right, bottom-right,
 * bottom-left. Shared with the resize corners' vocabulary.
 */
const CORNER_SLUGS = [
  'top-left',
  'top-right',
  'bottom-right',
  'bottom-left',
] as const;
const CORNER_LABELS = [
  'top left',
  'top right',
  'bottom right',
  'bottom left',
] as const;

/** Corner fractions of (w,h) and inward diagonal directions, VISUAL order (TL,TR,BR,BL). */
const CORNER_FRACS: readonly Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];
const CORNER_INWARD_DIRS: readonly Point[] = [
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
];

/**
 * Independent re-derivation of ONE corner-radius handle's world anchor (no call
 * into the shared formula): inset from the box corner `i` along its inward
 * diagonal by `max(min(radius, min(w,h)/2), 16px-in-world)`, rotated about the
 * box center. Used to prove the radius VALUE that lands at a corner (floor / flip)
 * without leaning on `cornerHandleScreenPositions`.
 */
function cornerRadiusHandleWorld(
  transform: TransformComponent,
  radius: number,
  viewport: ViewportState,
  corner = 0,
): Point {
  const { x, y, width, height, rotation } = transform;
  const maxRadius = Math.min(width, height) / 2;
  const r = Math.min(radius, maxRadius);
  const offset = Math.max(r, MIN_CORNER_RADIUS_OFFSET_PX / viewport.scale);
  const frac = CORNER_FRACS[corner]!;
  const dir = CORNER_INWARD_DIRS[corner]!;
  const localX = (frac.x - 0.5) * width + dir.x * offset;
  const localY = (frac.y - 0.5) * height + dir.y * offset;
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = x + width / 2;
  const cy = y + height / 2;
  return {
    x: cx + localX * cos - localY * sin,
    y: cy + localX * sin + localY * cos,
  };
}

/**
 * The four drawn corner-radius handle SCREEN positions, independently re-derived
 * through the SAME shared `cornerHandleScreenPositions` source the projector
 * consumes (fed visual-order radii via `toVisualCornerOrder`), so the accessible
 * boxes can never drift off the drawn handles.
 */
function cornerRadiusPositions(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
  viewport: ViewportState,
) {
  const node = graph.getNode(id)!;
  const world = getWorldTransform(graph, id);
  const { width, height } = node.components.transform;
  const stored = cornersToTuple(
    expandCornerValue(node.components.cornerRadius!.cornerRadius),
  );
  const radii = toVisualCornerOrder(
    stored,
    node.components.transform.flipHorizontal ?? false,
  );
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

/** Assert a control is a `HANDLE`×`HANDLE` box centered on a SCREEN point. */
function expectCenteredOnScreen(
  control: AccessibleContextualControl,
  screenX: number,
  screenY: number,
): void {
  expect(control.screenBounds.width).toBe(HANDLE);
  expect(control.screenBounds.height).toBe(HANDLE);
  expect(control.screenBounds.x + HANDLE / 2).toBeCloseTo(screenX, 9);
  expect(control.screenBounds.y + HANDLE / 2).toBeCloseTo(screenY, 9);
}

describe('projectCornerRadiusControls', () => {
  const viewport: ViewportState = { x: 40, y: -20, scale: 2 };

  it('projects FOUR corner-radius handles — one per visual corner — with unique keys + names', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 100, y: 200, width: 120, height: 80, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(30) },
    });
    rect.name = 'Card';
    graph.addNode(rect);

    const controls = projectCornerRadiusControls(
      graph,
      rect.id,
      viewport,
      HANDLE,
    );

    // Render-core draws one handle per corner (`for i in 0..4`) and each is
    // independently hit-testable, so the mirror exposes all four.
    expect(controls).toHaveLength(CORNER_SLUGS.length);
    for (const control of controls) {
      expect(control.kind).toBe('corner-radius-handle');
      expect(control.role).toBe('button');
      expect(control.ownerId).toBe(rect.id);
      expect(control.valueNow).toBeUndefined();
      expect(control.valueMin).toBeUndefined();
      expect(control.valueMax).toBeUndefined();
    }
    expect(new Set(controls.map((c) => c.key)).size).toBe(CORNER_SLUGS.length);
    expect(new Set(controls.map((c) => c.name)).size).toBe(CORNER_SLUGS.length);

    // Per-corner key + name follow the resize corners' slug/label vocabulary.
    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    const positions = cornerRadiusPositions(graph, rect.id, viewport);
    CORNER_SLUGS.forEach((slug, i) => {
      const control = byKey.get(`${rect.id}:corner-radius:${slug}`);
      expect(control).toBeDefined();
      expect(control!.name).toBe(
        `Card — ${CORNER_LABELS[i]} corner radius handle`,
      );
      // Each box sits exactly on its drawn handle (shared inset formula).
      expectCenteredOnScreen(
        control!,
        positions[i]!.screenX,
        positions[i]!.screenY,
      );
    });

    // Independent (non-shared) TL re-derivation: radius 30 < maxRadius 40 and >
    // worldFloor (16/2=8) → inset by 30.
    expectCenteredOn(
      byKey.get(`${rect.id}:corner-radius:top-left`)!,
      cornerRadiusHandleWorld(rect.components.transform, 30, viewport, 0),
      viewport,
    );
  });

  it('floors the inset at 16 screen-px when the radius is small', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(2) },
    });
    rect.name = 'Small radius';
    graph.addNode(rect);

    const controls = projectCornerRadiusControls(
      graph,
      rect.id,
      viewport,
      HANDLE,
    );
    expect(controls).toHaveLength(CORNER_SLUGS.length);
    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    // radius 2 < worldFloor (16/2 = 8) → inset floored at 8 world-units, per corner.
    CORNER_SLUGS.forEach((slug, i) => {
      expectCenteredOn(
        byKey.get(`${rect.id}:corner-radius:${slug}`)!,
        cornerRadiusHandleWorld(rect.components.transform, 2, viewport, i),
        viewport,
      );
    });
  });

  it('rotates every handle anchor about the box center', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 100, y: 200, width: 120, height: 80, rotation: 30 },
      cornerRadius: { cornerRadius: uniformValue(24) },
    });
    rect.name = 'Rotated';
    graph.addNode(rect);

    const controls = projectCornerRadiusControls(
      graph,
      rect.id,
      viewport,
      HANDLE,
    );
    expect(controls).toHaveLength(CORNER_SLUGS.length);
    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    CORNER_SLUGS.forEach((slug, i) => {
      expectCenteredOn(
        byKey.get(`${rect.id}:corner-radius:${slug}`)!,
        cornerRadiusHandleWorld(rect.components.transform, 24, viewport, i),
        viewport,
      );
    });
  });

  it('reads the radius painted at each VISUAL corner for a flipped node (toVisualCornerOrder)', () => {
    const graph = createStandaloneSceneGraph();
    // Per-corner radii [TL, TR, BR, BL]; a horizontal flip mirrors WHICH stored
    // index paints at each visual corner → visual TL shows stored TR (40), etc.
    const rect = createNode('rect', {
      transform: {
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        rotation: 0,
        flipHorizontal: true,
      },
      cornerRadius: {
        cornerRadius: perCornerValue({
          topLeft: 10,
          topRight: 40,
          bottomRight: 20,
          bottomLeft: 30,
        }),
      },
    });
    rect.name = 'Flipped';
    graph.addNode(rect);

    const controls = projectCornerRadiusControls(
      graph,
      rect.id,
      viewport,
      HANDLE,
    );
    expect(controls).toHaveLength(CORNER_SLUGS.length);
    const byKey = new Map(controls.map((c) => [c.key, c] as const));

    // All four boxes sit on the shared positions (which read visual-order radii).
    const positions = cornerRadiusPositions(graph, rect.id, viewport);
    CORNER_SLUGS.forEach((slug, i) => {
      expectCenteredOnScreen(
        byKey.get(`${rect.id}:corner-radius:${slug}`)!,
        positions[i]!.screenX,
        positions[i]!.screenY,
      );
    });

    // Independent proof the flip moved the visual-TL radius from stored 10 → 40.
    const visualRadii = toVisualCornerOrder([10, 40, 20, 30], true);
    expect(visualRadii[0]).toBe(40);
    expectCenteredOn(
      byKey.get(`${rect.id}:corner-radius:top-left`)!,
      cornerRadiusHandleWorld(rect.components.transform, 40, viewport, 0),
      viewport,
    );
  });

  it('returns no controls for a node without a cornerRadius component', () => {
    const graph = createStandaloneSceneGraph();
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    ellipse.name = 'Ellipse';
    graph.addNode(ellipse);
    expect(
      projectCornerRadiusControls(graph, ellipse.id, viewport, HANDLE),
    ).toEqual([]);
  });

  it('returns no controls for a degenerate (zero-size) node', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 0, height: 80, rotation: 0 },
    });
    graph.addNode(rect);
    expect(
      projectCornerRadiusControls(graph, rect.id, viewport, HANDLE),
    ).toEqual([]);
  });

  it('returns no controls for an absent owner', () => {
    const graph = createStandaloneSceneGraph();
    expect(
      projectCornerRadiusControls(graph, 'missing', viewport, HANDLE),
    ).toEqual([]);
  });

  it('emits no handles when the node is below the min on-screen size (gate mirrors the collector)', () => {
    const graph = createStandaloneSceneGraph();
    // width * scale falls below CORNER_RADIUS_MIN_SIZE on ONE axis → gated out
    // (height stays comfortably above the threshold).
    const belowWorldWidth = CORNER_RADIUS_MIN_SIZE / viewport.scale - 1;
    const rect = createNode('rect', {
      transform: {
        x: 0,
        y: 0,
        width: belowWorldWidth,
        height: 200,
        rotation: 0,
      },
      cornerRadius: { cornerRadius: uniformValue(8) },
    });
    rect.name = 'Tiny';
    graph.addNode(rect);

    expect(rect.components.transform.width * viewport.scale).toBeLessThan(
      CORNER_RADIUS_MIN_SIZE,
    );
    expect(
      projectCornerRadiusControls(graph, rect.id, viewport, HANDLE),
    ).toEqual([]);
  });

  it('emits all four handles exactly at the min on-screen size threshold on both axes', () => {
    const graph = createStandaloneSceneGraph();
    const atWorldSize = CORNER_RADIUS_MIN_SIZE / viewport.scale;
    const rect = createNode('rect', {
      transform: {
        x: 0,
        y: 0,
        width: atWorldSize,
        height: atWorldSize,
        rotation: 0,
      },
      cornerRadius: { cornerRadius: uniformValue(4) },
    });
    rect.name = 'At threshold';
    graph.addNode(rect);

    expect(rect.components.transform.width * viewport.scale).toBe(
      CORNER_RADIUS_MIN_SIZE,
    );
    expect(
      projectCornerRadiusControls(graph, rect.id, viewport, HANDLE),
    ).toHaveLength(CORNER_SLUGS.length);
  });

  it('places each handle on cornerHandleScreenPositions[i] (the shared inset formula)', () => {
    const graph = createStandaloneSceneGraph();
    // Rotated + per-corner + flipped: exercises every input the shared formula reads.
    const rect = createNode('rect', {
      transform: {
        x: 100,
        y: 200,
        width: 120,
        height: 80,
        rotation: 20,
        flipHorizontal: true,
      },
      cornerRadius: {
        cornerRadius: perCornerValue({
          topLeft: 10,
          topRight: 40,
          bottomRight: 20,
          bottomLeft: 30,
        }),
      },
    });
    rect.name = 'Shared';
    graph.addNode(rect);

    const controls = projectCornerRadiusControls(
      graph,
      rect.id,
      viewport,
      HANDLE,
    );
    expect(controls).toHaveLength(CORNER_SLUGS.length);

    // Independently re-derive ALL four drawn handles through the SAME shared source
    // and assert each accessible box is centered exactly on its handle.
    const positions = cornerRadiusPositions(graph, rect.id, viewport);
    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    CORNER_SLUGS.forEach((slug, i) => {
      const control = byKey.get(`${rect.id}:corner-radius:${slug}`)!;
      expect(control.screenBounds.x + HANDLE / 2).toBeCloseTo(
        positions[i]!.screenX,
        9,
      );
      expect(control.screenBounds.y + HANDLE / 2).toBeCloseTo(
        positions[i]!.screenY,
        9,
      );
    });
  });
});

describe('projectScopeSelectionHandleControls', () => {
  /**
   * MEASURED (probe R5): one box per scope. The mirror is the oracle the E2E
   * suite reads, so it has to report the SAME number of boxes the canvas draws
   * — a single combined set would let a test certify a box that is painted
   * nowhere. Each box owns its handles under its own indexed owner, so a test
   * can name the one it means.
   */
  it('emits one shared owner for a selection spanning two parents', () => {
    const graph = createStandaloneSceneGraph();
    const f1 = createNode('frame', {
      transform: { x: 500, y: 300, width: 2000, height: 2000, rotation: 0 },
    });
    const f2 = createNode('frame', {
      transform: { x: 1000, y: 700, width: 2000, height: 2000, rotation: 0 },
    });
    graph.addNode(f1);
    graph.addNode(f2);
    const a = createNode('rect', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    const d = createNode('rect', {
      transform: { x: 150, y: 150, width: 200, height: 100, rotation: 0 },
    });
    graph.addNode(a, f1.id);
    graph.addNode(d, f2.id);

    const controls = projectScopeSelectionHandleControls(
      graph,
      new Set([a.id, d.id]),
      viewport,
      HANDLE,
    );
    // Two boxes × (8 resize + 4 rotation).
    expect(controls).toHaveLength(12);
    expect(new Set(controls.map((c) => c.ownerId))).toEqual(
      new Set([`${COMBINED_SELECTION_OWNER_ID}:0`]),
    );
    expect(new Set(controls.map((c) => c.key)).size).toBe(12);

    // Each box's handles anchor on ITS OWN corners, in world space.
    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    expectCenteredOn(
      byKey.get('selection:0:resize:top-left')!,
      { x: 600, y: 400 },
      viewport,
    );
    expectCenteredOn(
      byKey.get('selection:0:resize:bottom-right')!,
      { x: 1350, y: 950 },
      viewport,
    );
  });

  const viewport: ViewportState = { x: 40, y: -20, scale: 2 };

  it('projects 8 resize + 4 rotation handles on the union AABB, owned by "Selection"', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    a.name = 'A';
    const b = createNode('rect', {
      transform: { x: 300, y: 250, width: 100, height: 50, rotation: 0 },
    });
    b.name = 'B';
    graph.addNode(a);
    graph.addNode(b);

    const controls = projectScopeSelectionHandleControls(
      graph,
      new Set([a.id, b.id]),
      viewport,
      HANDLE,
    );

    expect(controls.filter((c) => c.kind === 'resize-handle')).toHaveLength(8);
    expect(controls.filter((c) => c.kind === 'rotation-handle')).toHaveLength(
      4,
    );
    expect(controls).toHaveLength(12);

    for (const control of controls) {
      expect(control.role).toBe('button');
      expect(control.ownerId).toBe(`${COMBINED_SELECTION_OWNER_ID}:0`);
    }
    // Unique keys + names, all under the synthetic "Selection" owner.
    expect(new Set(controls.map((c) => c.key)).size).toBe(12);
    expect(new Set(controls.map((c) => c.name)).size).toBe(12);

    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    expect(byKey.get('selection:0:resize:bottom-right')?.name).toBe(
      'Selection — bottom right resize handle',
    );
    expect(byKey.get('selection:0:resize:top')?.name).toBe(
      'Selection — top resize handle',
    );
    expect(byKey.get('selection:0:rotation:top-left')?.name).toBe(
      'Selection — top left rotation',
    );

    // The union AABB of A (100,100,100,100) and B (300,250,100,50) is
    // (100,100) → (400,300): width 300, height 200.
    const nw: Point = { x: 100, y: 100 };
    const ne: Point = { x: 400, y: 100 };
    const se: Point = { x: 400, y: 300 };
    const sw: Point = { x: 100, y: 300 };
    expectCenteredOn(byKey.get('selection:0:resize:top-left')!, nw, viewport);
    expectCenteredOn(byKey.get('selection:0:resize:top-right')!, ne, viewport);
    expectCenteredOn(
      byKey.get('selection:0:resize:bottom-right')!,
      se,
      viewport,
    );
    expectCenteredOn(
      byKey.get('selection:0:resize:bottom-left')!,
      sw,
      viewport,
    );
    expectCenteredOn(
      byKey.get('selection:0:resize:top')!,
      midpoint(nw, ne),
      viewport,
    );
    expectCenteredOn(
      byKey.get('selection:0:resize:right')!,
      midpoint(ne, se),
      viewport,
    );
    expectCenteredOn(
      byKey.get('selection:0:resize:bottom')!,
      midpoint(se, sw),
      viewport,
    );
    expectCenteredOn(
      byKey.get('selection:0:resize:left')!,
      midpoint(sw, nw),
      viewport,
    );
    // Rotation controls target the combined selection's real off-corner bands.
    const geometry = buildSelectionHitGeometry({
      selectedIds: new Set([a.id, b.id]),
      graph,
      presence: NO_PRESENCE,
      worldTransformCache: new WorldTransformCache(),
      viewport,
      editingNodeId: null,
      hoveredId: null,
    });
    for (const [slug, position] of [
      ['top-left', 'nw'],
      ['bottom-right', 'se'],
    ] as const) {
      const rotation = byKey.get(`selection:0:rotation:${slug}`)!;
      const resize = byKey.get(`selection:0:resize:${slug}`)!;
      const centerX = rotation.screenBounds.x + rotation.screenBounds.width / 2;
      const centerY =
        rotation.screenBounds.y + rotation.screenBounds.height / 2;
      expect(hitTestHandles(centerX, centerY, geometry)).toEqual({
        type: 'rotate',
        position,
        scopeIndex: 0,
      });
      expect(rotation.screenBounds).not.toEqual(resize.screenBounds);
    }
  });

  it('expands the union AABB to bound a rotated member', () => {
    const graph = createStandaloneSceneGraph();
    // A 100×100 square rotated 45° about its center has an AABB wider than 100.
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
    });
    a.name = 'Rotated';
    graph.addNode(a);
    const b = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    b.name = 'Tiny';
    graph.addNode(b);

    const ids = new Set([a.id, b.id]);
    const controls = projectScopeSelectionHandleControls(
      graph,
      ids,
      viewport,
      HANDLE,
    );
    expect(controls).toHaveLength(12);

    // The rotated square's AABB (~141px wide) dominates the union; project its
    // corners independently and match the handle anchors.
    const bounds = computeCombinedBounds(graph, ids);
    const nw: Point = { x: bounds.x, y: bounds.y };
    const se: Point = {
      x: bounds.x + bounds.width,
      y: bounds.y + bounds.height,
    };
    const byKey = new Map(controls.map((c) => [c.key, c] as const));
    expectCenteredOn(byKey.get('selection:0:resize:top-left')!, nw, viewport);
    expectCenteredOn(
      byKey.get('selection:0:resize:bottom-right')!,
      se,
      viewport,
    );
    expect(bounds.width).toBeGreaterThan(100);
  });

  it('emits nothing for a selection whose ids are all absent (collector parity)', () => {
    const graph = createStandaloneSceneGraph();
    // A scope is a group of REAL nodes sharing a parent, so a selection of ids
    // the graph does not hold resolves to no scopes and therefore no boxes —
    // and `collectSelectionChrome` walks the same derivation, so the canvas
    // draws nothing either.
    //
    // `computeCombinedBounds` would instead clamp the empty union to a finite
    // {0,0,0,0}, which used to make both sides emit a full handle set at the
    // world origin: a grabbable box over nodes that do not exist.
    const controls = projectScopeSelectionHandleControls(
      graph,
      new Set(['x', 'y']),
      viewport,
      HANDLE,
    );
    expect(controls).toEqual([]);
  });

  it('hides overlapping corner controls for a finite zero-area union', () => {
    const graph = createStandaloneSceneGraph();
    // Two zero-width members at the same x → union is finite-origin but zero-area
    // on the width axis ({x, y, 0, h}). The frame remains drawable, but its
    // coincident corner squares and controls are hidden together.
    const a = createNode('rect', {
      transform: { x: 10, y: 0, width: 0, height: 50, rotation: 0 },
    });
    graph.addNode(a);
    const b = createNode('rect', {
      transform: { x: 10, y: 100, width: 0, height: 50, rotation: 0 },
    });
    graph.addNode(b);

    const ids = new Set([a.id, b.id]);
    const bounds = computeCombinedBounds(graph, ids);
    // Finite origin, zero-area on one axis — the exact case the collector still draws.
    expect(Number.isFinite(bounds.x)).toBe(true);
    expect(Number.isFinite(bounds.y)).toBe(true);
    expect(bounds.width).toBe(0);

    const controls = projectScopeSelectionHandleControls(
      graph,
      ids,
      viewport,
      HANDLE,
    );
    expect(controls.filter((c) => c.kind === 'resize-handle')).toHaveLength(4);
    expect(controls.filter((c) => c.kind === 'rotation-handle')).toHaveLength(
      4,
    );
    expect(controls).toHaveLength(8);
    for (const control of controls) {
      expect(control.ownerId).toBe(`${COMBINED_SELECTION_OWNER_ID}:0`);
    }

    expect(
      controls.filter((c) => c.kind === 'resize-handle').map((c) => c.key),
    ).toEqual([
      'selection:0:resize:top',
      'selection:0:resize:right',
      'selection:0:resize:bottom',
      'selection:0:resize:left',
    ]);
  });
});

describe('linear segment accessible controls', () => {
  it.each(['line', 'arrow'] as const)(
    'exposes two %s endpoints and rotation instead of box resize controls',
    (type) => {
      const graph = createStandaloneSceneGraph();
      const node = createNode(type, {
        transform: { x: 10, y: 20, width: 100, height: 40, rotation: 0 },
      });
      graph.addNode(node);
      const controls = projectSelectionHandleControls(
        graph,
        node.id,
        { x: 0, y: 0, scale: 1 },
        HANDLE,
      );
      expect(controls.map((c) => c.kind)).toEqual([
        'segment-endpoint',
        'segment-endpoint',
        'rotation-handle',
        'rotation-handle',
      ]);
      expectCenteredOn(
        controls[0]!,
        { x: 10, y: 40 },
        { x: 0, y: 0, scale: 1 },
      );
      expectCenteredOn(
        controls[1]!,
        { x: 110, y: 40 },
        { x: 0, y: 0, scale: 1 },
      );
    },
  );
});
