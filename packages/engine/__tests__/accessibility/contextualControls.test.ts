import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes';
import type { PathVertex, TransformComponent } from '../../src/nodes';
import { worldToScreen } from '../../src/geometry';
import type { Point, ViewportState } from '../../src/geometry';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  projectConnectorEndpointControls,
  projectPathVertexControls,
  projectSelectionHandleControls,
} from '../../src/accessibility/contextualControls';
import type { AccessibleContextualControl } from '../../src/accessibility';

const HANDLE = 8;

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
  const node = createNode('rect', { transform });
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

    const controls = projectSelectionHandleControls(graph, id, viewport, HANDLE);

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
    expect(byKey.get(`${id}:resize:bottom-right`)?.name).toBe('Card — bottom right resize handle');
    expect(byKey.get(`${id}:resize:top`)?.name).toBe('Card — top resize handle');
    expect(byKey.get(`${id}:rotation:top-left`)?.name).toBe('Card — top left rotation');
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
    const controls = projectSelectionHandleControls(graph, id, viewport, HANDLE);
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
    expectCenteredOn(byKey.get(`${id}:resize:top`)!, midpoint(nw, ne), viewport);
    expectCenteredOn(byKey.get(`${id}:resize:right`)!, midpoint(ne, se), viewport);
    expectCenteredOn(byKey.get(`${id}:resize:bottom`)!, midpoint(se, sw), viewport);
    expectCenteredOn(byKey.get(`${id}:resize:left`)!, midpoint(sw, nw), viewport);
  });

  it('folds rotation into the corner positions (rotation handles share the resize corners)', () => {
    const transform: TransformComponent = {
      x: 100,
      y: 200,
      width: 120,
      height: 80,
      rotation: 30,
    };
    const { graph, id } = addRect(transform, 'Rotated card');
    const controls = projectSelectionHandleControls(graph, id, viewport, HANDLE);
    const byKey = new Map(controls.map((c) => [c.key, c] as const));

    const hw = transform.width / 2;
    const hh = transform.height / 2;
    const corners: Record<string, Point> = {
      'top-left': rotatedCorner(transform, -hw, -hh),
      'top-right': rotatedCorner(transform, hw, -hh),
      'bottom-right': rotatedCorner(transform, hw, hh),
      'bottom-left': rotatedCorner(transform, -hw, hh),
    };

    for (const [slug, corner] of Object.entries(corners)) {
      expectCenteredOn(byKey.get(`${id}:resize:${slug}`)!, corner, viewport);
      // The rotation handle at the same corner shares the projected position.
      expectCenteredOn(byKey.get(`${id}:rotation:${slug}`)!, corner, viewport);
    }
  });

  it('returns no controls for a degenerate (zero-size) node', () => {
    const { graph, id } = addRect({ x: 0, y: 0, width: 0, height: 40 }, 'Sliver');
    expect(projectSelectionHandleControls(graph, id, viewport, HANDLE)).toEqual([]);
  });

  it('returns no controls for an absent owner', () => {
    const graph = createStandaloneSceneGraph();
    expect(projectSelectionHandleControls(graph, 'missing', viewport, HANDLE)).toEqual([]);
  });
});

describe('projectConnectorEndpointControls', () => {
  const viewport: ViewportState = { x: 0, y: 0, scale: 1 };

  it('projects start + end controls for a two-point line', () => {
    const graph = createStandaloneSceneGraph();
    const line = createNode('line', {
      transform: { x: 50, y: 60, width: 100, height: 0 },
      points: { points: [[0, 0], [100, 0]] },
    });
    line.name = 'Connector';
    graph.addNode(line);

    const controls = projectConnectorEndpointControls(graph, line.id, viewport, HANDLE);

    expect(controls).toHaveLength(2);
    expect(controls.map((c) => c.kind)).toEqual(['connector-endpoint', 'connector-endpoint']);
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
      transform: { x: 0, y: 0, width: 100, height: 100 },
      points: { points: [[0, 0], [40, 20], [70, 60], [100, 100]] },
    });
    arrow.name = 'Path';
    graph.addNode(arrow);

    const controls = projectConnectorEndpointControls(graph, arrow.id, viewport, HANDLE);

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
    const frame = createNode('frame', { transform: { x: 200, y: 100, width: 400, height: 400 } });
    graph.addNode(frame);
    const line = createNode('line', {
      transform: { x: 10, y: 20, width: 100, height: 0 },
      points: { points: [[0, 0], [100, 0]] },
    });
    line.name = 'Nested connector';
    graph.addNode(line, frame.id);

    const controls = projectConnectorEndpointControls(graph, line.id, viewport, HANDLE);

    // World start = frame(200,100) + node(10,20) + local(0,0) = (210,120).
    expectCenteredOn(controls[0]!, { x: 210, y: 120 }, viewport);
    expectCenteredOn(controls[1]!, { x: 310, y: 120 }, viewport);
  });

  it('returns no endpoints for a node without a points component', () => {
    const { graph, id } = addRect({ x: 0, y: 0, width: 100, height: 100 }, 'Rectangle');
    expect(projectConnectorEndpointControls(graph, id, viewport, HANDLE)).toEqual([]);
  });

  it('returns no endpoints for an absent owner', () => {
    const graph = createStandaloneSceneGraph();
    expect(projectConnectorEndpointControls(graph, 'missing', viewport, HANDLE)).toEqual([]);
  });
});

/** A straight path vertex at a local point (no bezier handles). */
function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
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
    const transform: TransformComponent = { x: 100, y: 200, width: 120, height: 80, rotation: 0 };
    const path = createNode('path', {
      transform,
      path: {
        subPaths: [
          { vertices: [straightVertex(0, 0), straightVertex(60, 40)], closed: false },
          { vertices: [straightVertex(120, 80)], closed: false },
        ],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Curve';
    graph.addNode(path);

    const controls = projectPathVertexControls(graph, path.id, viewport, HANDLE);

    // One control per vertex ANCHOR (bezier handle-in/out points are a future slice).
    expect(controls).toHaveLength(3);
    expect(controls.map((c) => c.kind)).toEqual(['path-vertex', 'path-vertex', 'path-vertex']);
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
    expectCenteredOn(controls[0]!, pathAnchorWorld(transform, { x: 0, y: 0 }), viewport);
    expectCenteredOn(controls[1]!, pathAnchorWorld(transform, { x: 60, y: 40 }), viewport);
    expectCenteredOn(controls[2]!, pathAnchorWorld(transform, { x: 120, y: 80 }), viewport);
  });

  it('rotates anchors about the box center via the committed world transform', () => {
    const graph = createStandaloneSceneGraph();
    const transform: TransformComponent = { x: 100, y: 200, width: 120, height: 80, rotation: 30 };
    const path = createNode('path', {
      transform,
      path: {
        subPaths: [{ vertices: [straightVertex(0, 0), straightVertex(120, 80)], closed: false }],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Rotated curve';
    graph.addNode(path);

    const controls = projectPathVertexControls(graph, path.id, viewport, HANDLE);

    expect(controls).toHaveLength(2);
    expectCenteredOn(controls[0]!, pathAnchorWorld(transform, { x: 0, y: 0 }), viewport);
    expectCenteredOn(controls[1]!, pathAnchorWorld(transform, { x: 120, y: 80 }), viewport);
  });

  it('returns no controls for a node without a path component', () => {
    const { graph, id } = addRect({ x: 0, y: 0, width: 100, height: 100 }, 'Rectangle');
    expect(projectPathVertexControls(graph, id, viewport, HANDLE)).toEqual([]);
  });

  it('returns no controls for a path with no vertices', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path');
    graph.addNode(path);
    expect(projectPathVertexControls(graph, path.id, viewport, HANDLE)).toEqual([]);
  });

  it('returns no controls for an absent owner', () => {
    const graph = createStandaloneSceneGraph();
    expect(projectPathVertexControls(graph, 'missing', viewport, HANDLE)).toEqual([]);
  });
});
