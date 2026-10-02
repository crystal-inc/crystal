import { nodeSceneTargets } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import type { ComponentIndexReader, SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  getRotatedCornersWorld,
  getWorldTransform,
  worldToScreen,
} from '@repo/engine/geometry';
import type { Point, ViewportState } from '@repo/engine/geometry';
import {
  SELECTION_HANDLE_SIZE,
  SELECTION_ROTATE_ZONE,
} from '@repo/renderer/config';
import { uniformValue } from '@repo/shared';
import { page } from '@vitest/browser/context';
import { afterEach, describe, expect, it } from 'vitest';
import { CanvasAccessibilityController } from '@/features/editor/core/accessibility/CanvasAccessibilityController';
import type { AccessibilityStateProvider } from '@/features/editor/core/accessibility/CanvasAccessibilityController';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

/**
 * Real-browser test for the SCREEN-space contextual control layer: a selected
 * node's resize + rotation handles (and a connector's endpoints) must be
 * reachable by their computed ARIA role + accessible name, land in real layout
 * at their projected world anchor (≤1 CSS-px), disappear from the AX tree on
 * deselect, and re-anchor on pan/zoom.
 */

const BOUNDS_TOLERANCE_PX = 1;

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

interface MutableProvider {
  provider: AccessibilityStateProvider;
  notify: () => void;
  setSelection: (ids: Iterable<string>) => void;
  setViewport: (viewport: ViewportState) => void;
  setEditingPathId: (id: string | null) => void;
}

function makeProvider(graph: SceneGraph): MutableProvider {
  let selection = createSceneSelection();
  let viewport: ViewportState = { x: 0, y: 0, scale: 1 };
  let editingPathId: string | null = null;
  let listener: (() => void) | null = null;
  const provider: AccessibilityStateProvider = {
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => EMPTY_COMPONENT_INDEX,
    getViewport: () => viewport,
    getSelection: () => ({
      targets: selection.targets,
      primaryKey: selection.primaryKey,
      hoveredTarget: null,
      dropTargetFrameId: null,
    }),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getEditingPathId: () => editingPathId,
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: '' }),
    subscribe: (next: () => void) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  return {
    provider,
    notify: () => listener?.(),
    setSelection: (ids) => {
      selection = createSceneSelection(nodeSceneTargets(ids));
    },
    setViewport: (next) => {
      viewport = next;
    },
    setEditingPathId: (id) => {
      editingPathId = id;
    },
  };
}

/** A straight path vertex at a local point (no bezier handles). */
function straightVertex(x: number, y: number) {
  return {
    x,
    y,
    handleIn: null,
    handleOut: null,
    vertexType: 'straight' as const,
  };
}

let host: HTMLElement | undefined;
let controller: CanvasAccessibilityController | undefined;

afterEach(() => {
  controller?.destroy();
  host?.remove();
  controller = undefined;
  host = undefined;
});

function mountHost(): HTMLElement {
  const element = document.createElement('div');
  Object.assign(element.style, {
    position: 'relative',
    width: '900px',
    height: '700px',
  });
  document.body.append(element);
  return element;
}

/** The 4 world corners of a node's selection box, in [nw, ne, se, sw] order. */
function nodeCorners(graph: SceneGraph, id: string): Point[] {
  const node = graph.getNode(id)!;
  const world = getWorldTransform(graph, id);
  const { width, height } = node.components.transform;
  return getRotatedCornersWorld(
    world.x,
    world.y,
    width,
    height,
    world.rotation,
    world.skew,
  );
}

/** Physical center of the off-corner rotation band, away from the box center. */
function rotationAnchor(corner: Point, center: Point): Point {
  const dx = corner.x - center.x;
  const dy = corner.y - center.y;
  const length = Math.hypot(dx, dy) || 1;
  const resizeRadius = SELECTION_HANDLE_SIZE / 2 + 2;
  const rotateRadius = SELECTION_HANDLE_SIZE / 2 + SELECTION_ROTATE_ZONE;
  const radius = (resizeRadius + rotateRadius) / 2;
  return {
    x: corner.x + (dx / length) * radius,
    y: corner.y + (dy / length) * radius,
  };
}

/** Assert a named button sits (centered) on `worldPoint` projected through `viewport`. */
function expectButtonAt(
  name: string,
  worldPoint: Point,
  viewport: ViewportState,
): void {
  const element = page.getByRole('button', { name }).element();
  const rect = element.getBoundingClientRect();
  const hostRect = host!.getBoundingClientRect();
  const screen = worldToScreen(worldPoint, viewport);
  expect(rect.width).toBeCloseTo(SELECTION_HANDLE_SIZE, 1);
  expect(rect.height).toBeCloseTo(SELECTION_HANDLE_SIZE, 1);
  const centerX = rect.left - hostRect.left + rect.width / 2;
  const centerY = rect.top - hostRect.top + rect.height / 2;
  expect(Math.abs(centerX - screen.x)).toBeLessThanOrEqual(BOUNDS_TOLERANCE_PX);
  expect(Math.abs(centerY - screen.y)).toBeLessThanOrEqual(BOUNDS_TOLERANCE_PX);
}

describe('contextual control accessibility layer', () => {
  it("exposes a selected node's 8 resize + 4 rotation controls at their projected corners", () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 120, y: 90, width: 200, height: 140, rotation: 0 },
    });
    rect.name = 'Card';
    graph.addNode(rect);
    host = mountHost();
    const state = makeProvider(graph);
    controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();

    state.setSelection([rect.id]);
    state.notify();

    // 12 selection handles + 4 corner-radius handles (the rect carries the component).
    expect(page.getByRole('button').elements()).toHaveLength(16);

    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    const [nw, ne, se, sw] = nodeCorners(graph, rect.id) as [
      Point,
      Point,
      Point,
      Point,
    ];
    expectButtonAt('Card — top left resize handle', nw, viewport);
    expectButtonAt('Card — top right resize handle', ne, viewport);
    expectButtonAt('Card — bottom right resize handle', se, viewport);
    expectButtonAt('Card — bottom left resize handle', sw, viewport);
    expectButtonAt(
      'Card — top resize handle',
      { x: (nw.x + ne.x) / 2, y: (nw.y + ne.y) / 2 },
      viewport,
    );
    expectButtonAt(
      'Card — right resize handle',
      { x: (ne.x + se.x) / 2, y: (ne.y + se.y) / 2 },
      viewport,
    );
    expectButtonAt(
      'Card — bottom resize handle',
      { x: (se.x + sw.x) / 2, y: (se.y + sw.y) / 2 },
      viewport,
    );
    expectButtonAt(
      'Card — left resize handle',
      { x: (sw.x + nw.x) / 2, y: (sw.y + nw.y) / 2 },
      viewport,
    );
    // Rotation controls sit at the physical midpoint of the off-corner hit band,
    // distinct from resize handles centered on the corners themselves.
    const center = { x: (nw.x + se.x) / 2, y: (nw.y + se.y) / 2 };
    expectButtonAt(
      'Card — top left rotation',
      rotationAnchor(nw, center),
      viewport,
    );
    expectButtonAt(
      'Card — bottom right rotation',
      rotationAnchor(se, center),
      viewport,
    );
  });

  it('exposes start/end point controls for a selected arrow at its endpoints', () => {
    const graph = createStandaloneSceneGraph();
    const arrow = createNode('arrow', {
      transform: { x: 200, y: 150, width: 160, height: 80, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [160, 80],
        ],
      },
    });
    arrow.name = 'Arrow';
    graph.addNode(arrow);
    host = mountHost();
    const state = makeProvider(graph);
    controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();

    state.setSelection([arrow.id]);
    state.notify();

    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    // Local (0,0) and (160,80) → world (200,150) and (360,230).
    expectButtonAt('Arrow — start point', { x: 200, y: 150 }, viewport);
    expectButtonAt('Arrow — end point', { x: 360, y: 230 }, viewport);
  });

  it('removes every contextual control from the AX tree on deselect', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 100, y: 100, width: 120, height: 80, rotation: 0 },
    });
    rect.name = 'Card';
    graph.addNode(rect);
    host = mountHost();
    const state = makeProvider(graph);
    controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();

    state.setSelection([rect.id]);
    state.notify();
    // 12 selection handles + 4 corner-radius handles.
    expect(page.getByRole('button').elements()).toHaveLength(16);

    state.setSelection([]);
    state.notify();
    expect(page.getByRole('button').elements()).toHaveLength(0);
    expect(
      page
        .getByRole('button', { name: 'Card — top left resize handle' })
        .elements(),
    ).toHaveLength(0);
  });

  it('exposes path-vertex controls for a node in path-edit mode and clears them on exit', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 140, y: 120, width: 160, height: 100, rotation: 0 },
      path: {
        subPaths: [
          {
            vertices: [straightVertex(0, 0), straightVertex(160, 100)],
            closed: false,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Curve';
    graph.addNode(path);
    host = mountHost();
    const state = makeProvider(graph);
    controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();

    // Enter path-edit mode — the vertex handles enter the AX tree by name.
    state.setEditingPathId(path.id);
    state.notify();

    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    // Local (0,0) and (160,100) → world (140,120) and (300,220) (root, no rotation).
    expectButtonAt('Curve — vertex 1', { x: 140, y: 120 }, viewport);
    expectButtonAt('Curve — vertex 2', { x: 300, y: 220 }, viewport);
    expect(page.getByRole('button').elements()).toHaveLength(2);

    // Exit path-edit mode — the vertex handles leave the AX tree.
    state.setEditingPathId(null);
    state.notify();
    expect(
      page.getByRole('button', { name: 'Curve — vertex 1' }).elements(),
    ).toHaveLength(0);
    expect(page.getByRole('button').elements()).toHaveLength(0);
  });

  it('exposes a corner-radius handle for a selected node carrying the component', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 120, y: 90, width: 200, height: 140, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(24) },
    });
    rect.name = 'Card';
    graph.addNode(rect);
    host = mountHost();
    const state = makeProvider(graph);
    controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();

    state.setSelection([rect.id]);
    state.notify();

    // Each of the four corner-radius handles is reachable by its accessible name.
    expect(
      page
        .getByRole('button', { name: 'Card — top left corner radius handle' })
        .elements(),
    ).toHaveLength(1);
    expect(
      page
        .getByRole('button', {
          name: 'Card — bottom right corner radius handle',
        })
        .elements(),
    ).toHaveLength(1);
    // 12 selection handles + 4 corner-radius handles.
    expect(page.getByRole('button').elements()).toHaveLength(16);
  });

  it('exposes ONE combined-bounds handle set named "Selection" for a multi-selection', () => {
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
    host = mountHost();
    const state = makeProvider(graph);
    controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();

    state.setSelection([a.id, b.id]);
    state.notify();

    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    // Union AABB of A(100,100,100,100) and B(300,250,100,50): (100,100)→(400,300).
    expectButtonAt(
      'Selection — top left resize handle',
      { x: 100, y: 100 },
      viewport,
    );
    expectButtonAt(
      'Selection — bottom right resize handle',
      { x: 400, y: 300 },
      viewport,
    );
    // No per-node resize handles remain in a multi-selection.
    expect(
      page
        .getByRole('button', { name: 'A — top left resize handle' })
        .elements(),
    ).toHaveLength(0);
    // 12 combined handles only — corner-radius handles are single-selection (the
    // collector's `selectedIds.size === 1` gate), so neither rect contributes one.
    expect(page.getByRole('button').elements()).toHaveLength(12);
  });

  it('re-anchors contextual controls on pan and zoom', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 100, y: 100, width: 120, height: 80, rotation: 0 },
    });
    rect.name = 'Card';
    graph.addNode(rect);
    host = mountHost();
    const state = makeProvider(graph);
    controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();
    state.setSelection([rect.id]);
    state.notify();

    const corners = nodeCorners(graph, rect.id);
    const nw = corners[0]!;

    // Pan + zoom — screen-space chrome must move with the viewport.
    const panned: ViewportState = { x: 60, y: -30, scale: 1.5 };
    state.setViewport(panned);
    state.notify();

    expectButtonAt('Card — top left resize handle', nw, panned);
    expectButtonAt('Card — bottom right resize handle', corners[2]!, panned);
  });
});
