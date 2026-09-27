import { nodeSceneTargets } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  type ComponentIndexReader,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import type { ViewportState } from '@repo/engine/geometry';
import { SELECTION_HANDLE_SIZE } from '@repo/renderer/config';
import { projectSelectionHandleControls } from '@repo/renderer/accessibility';
import { uniformValue } from '@repo/shared';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { describe, expect, it } from 'vitest';
import type { AccessibilityStateProvider } from '@/features/editor/core/accessibility/CanvasAccessibilityController';
import { projectContextualControls } from '@/features/editor/core/accessibility/projectContextualControls';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

function makeProvider(
  graph: SceneGraph,
  selectedIds: Iterable<string>,
  viewport: ViewportState = { x: 0, y: 0, scale: 1 },
  editingPathId: string | null = null,
): AccessibilityStateProvider {
  const selection = createSceneSelection(nodeSceneTargets(selectedIds));
  return {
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
    subscribe: () => () => {},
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

/** A curved path vertex with local handle offsets. */
function curvedVertex(
  x: number,
  y: number,
  handleIn: { x: number; y: number } | null,
  handleOut: { x: number; y: number } | null,
) {
  return { x, y, handleIn, handleOut, vertexType: 'mirrored' as const };
}

describe('projectContextualControls', () => {
  it('projects 8 resize + 4 rotation handles for a selected rectangle at the rendered handle size', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 100, y: 100, width: 120, height: 80, rotation: 0 },
    });
    rect.name = 'Card';
    graph.addNode(rect);

    const controls = projectContextualControls(makeProvider(graph, [rect.id]));

    expect(controls.filter((c) => c.kind === 'resize-handle')).toHaveLength(8);
    expect(controls.filter((c) => c.kind === 'rotation-handle')).toHaveLength(
      4,
    );
    expect(
      controls.filter((c) => c.kind === 'connector-endpoint'),
    ).toHaveLength(0);
    for (const control of controls) {
      expect(control.ownerId).toBe(rect.id);
      expect(control.screenBounds.width).toBe(SELECTION_HANDLE_SIZE);
      expect(control.screenBounds.height).toBe(SELECTION_HANDLE_SIZE);
    }
  });

  it('adds connector endpoints for a selected arrow (points component) without a node.type branch', () => {
    const graph = createStandaloneSceneGraph();
    const arrow = createNode('arrow', {
      transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [100, 60],
        ],
      },
    });
    arrow.name = 'Arrow';
    graph.addNode(arrow);

    const controls = projectContextualControls(makeProvider(graph, [arrow.id]));

    const endpoints = controls.filter((c) => c.kind === 'connector-endpoint');
    expect(endpoints.map((c) => c.name)).toEqual([
      'Arrow — start point',
      'Arrow — end point',
    ]);
    // A non-degenerate box also exposes the 12 selection handles alongside the endpoints.
    expect(controls).toHaveLength(14);
  });

  it('exposes only endpoints for a zero-height connector (degenerate box → no handles)', () => {
    const graph = createStandaloneSceneGraph();
    const line = createNode('line', {
      transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
    });
    line.name = 'Flat line';
    graph.addNode(line);

    const controls = projectContextualControls(makeProvider(graph, [line.id]));

    expect(
      controls.filter((c) => c.kind !== 'connector-endpoint'),
    ).toHaveLength(0);
    expect(controls.map((c) => c.name)).toEqual([
      'Flat line — start point',
      'Flat line — end point',
    ]);
  });

  it('projects one scope box of handles for a multi-selection, keeping per-node controls', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    rect.name = 'Rect';
    const line = createNode('line', {
      transform: { x: 200, y: 0, width: 100, height: 20, rotation: 0 },
      points: {
        points: [
          [0, 0],
          [100, 20],
        ],
      },
    });
    line.name = 'Line';
    graph.addNode(rect);
    graph.addNode(line);

    const controls = projectContextualControls(
      makeProvider(graph, [rect.id, line.id, 'ghost']),
    );

    // Multi-selection → one resize/rotation set per TRANSFORM SCOPE on an
    // indexed synthetic owner, NOT per-node handles. Both nodes are at the
    // document root, so they are one scope and there is one box. (`ghost` is
    // absent from the graph and contributes nothing.)
    const resize = controls.filter((c) => c.kind === 'resize-handle');
    const rotation = controls.filter((c) => c.kind === 'rotation-handle');
    expect(resize).toHaveLength(8);
    expect(rotation).toHaveLength(4);
    for (const control of [...resize, ...rotation]) {
      expect(control.ownerId).toBe('selection:0');
      expect(control.name.startsWith('Selection — ')).toBe(true);
    }

    // Corner-radius handles are SINGLE-selection only (mirrors the collector's
    // `selectedIds.size === 1` gate) — a multi-selection shows none, even though the
    // rect carries a cornerRadius component.
    expect(controls.filter((c) => c.kind === 'corner-radius-handle')).toEqual(
      [],
    );
    // Connector endpoints stay per-node (affordance locators, not size-gated). 'ghost' is skipped.
    expect(
      controls
        .filter((c) => c.kind === 'connector-endpoint')
        .map((c) => c.name),
    ).toEqual(['Line — start point', 'Line — end point']);

    const owners = new Set(controls.map((c) => c.ownerId));
    // The rect contributes nothing in a multi-selection (no per-node box, no corner-radius).
    expect(owners).toEqual(new Set(['selection:0', line.id]));
    // 12 scope-box handles + 0 corner-radius (multi-select) + 2 line endpoints = 14.
    expect(controls).toHaveLength(14);
  });

  it('adds all four corner-radius handles for a single node carrying the component', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 100, y: 100, width: 120, height: 80, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(20) },
    });
    rect.name = 'Card';
    graph.addNode(rect);

    const controls = projectContextualControls(makeProvider(graph, [rect.id]));

    // Render-core draws one handle per corner and each is independently draggable,
    // so the mirror exposes all four.
    const cornerRadius = controls.filter(
      (c) => c.kind === 'corner-radius-handle',
    );
    expect(cornerRadius).toHaveLength(4);
    expect(cornerRadius.map((c) => c.name)).toEqual([
      'Card — top left corner radius handle',
      'Card — top right corner radius handle',
      'Card — bottom right corner radius handle',
      'Card — bottom left corner radius handle',
    ]);
    for (const control of cornerRadius) expect(control.ownerId).toBe(rect.id);
    // Single selection: 12 selection handles + 4 corner-radius handles.
    expect(controls).toHaveLength(16);
  });

  it('exposes only the supported corner controls for an instance layer', () => {
    const graph = createStandaloneSceneGraph();
    const layerId = componentLayerId('card');
    const set = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 240, height: 240, rotation: 0 },
      }),
      id: 'set',
    };
    set.components.componentSet = {
      defaultVariantId: 'variant',
      variantAxes: [],
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'variant',
    };
    variant.components.componentVariant = { coordinates: {} };
    const source = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
        cornerRadius: { cornerRadius: uniformValue(20) },
      }),
      id: 'source',
      name: 'Card',
    };
    source.components.componentLayer = { id: layerId };
    const instance = {
      ...createNode('frame', {
        transform: { x: 300, y: 100, width: 200, height: 200, rotation: 0 },
      }),
      id: 'instance',
    };
    instance.components.instance = {
      componentSetId: set.id,
      variantId: variant.id,
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(instance);

    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
      getVariant: ({ variantId }) =>
        variantId === variant.id ? variant : undefined,
      getVariantLayer: ({ layerPath }) =>
        layerPath.length === 1 && layerPath[0] === layerId ? source : undefined,
      getInstances: () => [],
    };
    const target = {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    } as const;
    const selection = createSceneSelection([target]);
    const provider = {
      ...makeProvider(graph, []),
      getComponentIndex: () => components,
      getSelection: () => ({
        targets: selection.targets,
        primaryKey: selection.primaryKey,
        hoveredTarget: null,
        dropTargetFrameId: null,
      }),
    } satisfies AccessibilityStateProvider;

    const controls = projectContextualControls(provider);

    expect(controls.filter(({ kind }) => kind === 'resize-handle')).toEqual([]);
    expect(controls.filter(({ kind }) => kind === 'rotation-handle')).toEqual(
      [],
    );
    expect(
      controls.filter(({ kind }) => kind === 'corner-radius-handle'),
    ).toHaveLength(4);
  });

  it('omits a corner-radius handle for a node without the component', () => {
    const graph = createStandaloneSceneGraph();
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
    });
    ellipse.name = 'Ellipse';
    graph.addNode(ellipse);

    const controls = projectContextualControls(
      makeProvider(graph, [ellipse.id]),
    );
    expect(
      controls.filter((c) => c.kind === 'corner-radius-handle'),
    ).toHaveLength(0);
    expect(controls).toHaveLength(12);
  });

  it('passes through the masked resize-handle set for a single text selection', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 100, y: 100, width: 160, height: 80, rotation: 0 },
    });
    text.name = 'Label';
    graph.addNode(text);

    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    const controls = projectContextualControls(
      makeProvider(graph, [text.id], viewport),
    );

    // The dispatcher routes a single selection straight to the projector, so its
    // output IS the projector's faithful (masked) handle set — no extra controls
    // (text has no points / cornerRadius component).
    const expected = projectSelectionHandleControls(
      graph,
      text.id,
      viewport,
      SELECTION_HANDLE_SIZE,
    );
    expect(controls).toEqual(expected);

    // A text node is masked → fewer than the full 8 resize handles are reported…
    expect(
      controls.filter((c) => c.kind === 'resize-handle').length,
    ).toBeLessThan(8);
    // …but all 4 rotation locators remain, and there is no corner-radius handle.
    expect(controls.filter((c) => c.kind === 'rotation-handle')).toHaveLength(
      4,
    );
    expect(
      controls.filter((c) => c.kind === 'corner-radius-handle'),
    ).toHaveLength(0);
  });

  it('returns nothing when nothing is selected', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createTestNode('rect');
    graph.addNode(rect);
    expect(projectContextualControls(makeProvider(graph, []))).toEqual([]);
  });

  it('exposes vertex controls for the path node in path-edit mode', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 100, y: 100, width: 120, height: 80, rotation: 0 },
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
    path.name = 'Curve';
    graph.addNode(path);

    // Editing (not selected) → only the path-vertex controls, gated on getEditingPathId.
    const controls = projectContextualControls(
      makeProvider(graph, [], { x: 0, y: 0, scale: 1 }, path.id),
    );

    const vertices = controls.filter((c) => c.kind === 'path-vertex');
    expect(vertices.map((c) => c.name)).toEqual([
      'Curve — vertex 1',
      'Curve — vertex 2',
    ]);
    expect(controls).toHaveLength(2);
  });

  it('exposes bezier handle controls for a curved vertex in path-edit mode', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
      path: {
        subPaths: [
          {
            vertices: [
              curvedVertex(10, 10, { x: -6, y: 0 }, { x: 6, y: 0 }),
              straightVertex(100, 60),
            ],
            closed: false,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Curve';
    graph.addNode(path);

    const controls = projectContextualControls(
      makeProvider(graph, [], { x: 0, y: 0, scale: 1 }, path.id),
    );

    expect(controls.filter((c) => c.kind === 'path-vertex')).toHaveLength(2);
    const handles = controls.filter((c) => c.kind === 'path-handle');
    expect(handles.map((c) => c.name)).toEqual([
      'Curve — vertex 1 handle in',
      'Curve — vertex 1 handle out',
    ]);
    // 2 anchors + 2 handles on the curved vertex.
    expect(controls).toHaveLength(4);
  });

  it('omits vertex controls when no node is in path-edit mode', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 100, y: 100, width: 120, height: 80, rotation: 0 },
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
    path.name = 'Curve';
    graph.addNode(path);

    const controls = projectContextualControls(
      makeProvider(graph, [], { x: 0, y: 0, scale: 1 }, null),
    );
    expect(controls.filter((c) => c.kind === 'path-vertex')).toHaveLength(0);
  });

  it("exposes the selected Auto Layout frame's editable spacing knobs by name", () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 240, height: 120 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          padding: { top: 12, right: 12, bottom: 12, left: 12 },
          distribution: { mode: 'packed', gap: 12 },
        },
      },
    });
    frame.name = 'Stack';
    graph.addNode(frame);
    for (const x of [12, 64]) {
      graph.addNode(
        createTestNode('rect', {
          transform: { x, y: 12, width: 40, height: 30 },
        }),
        frame.id,
      );
    }
    const spacingNames = (provider: AccessibilityStateProvider) =>
      projectContextualControls(provider)
        .filter((c) => c.kind === 'auto-layout-spacing-handle')
        .map((c) => c.name);

    const selected = makeProvider(graph, [frame.id]);
    expect(spacingNames(selected)).toEqual(
      [
        'top padding',
        'right padding',
        'bottom padding',
        'left padding',
        'gap',
      ].map((part) => `${frame.name} — ${part} handle`),
    );
    expect(
      spacingNames({
        ...selected,
        getActiveTool: () => ({ activeTool: 'frame', activeSubTool: '' }),
      }),
    ).toEqual([]);
    const child = graph.getChildIds(frame.id)[0]!;
    expect(spacingNames(makeProvider(graph, [frame.id, child]))).toEqual([]);
  });

  it('reconciles the projected controls into the mirror contextual layer by role + name', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 100, y: 100, width: 120, height: 80, rotation: 0 },
    });
    rect.name = 'Card';
    graph.addNode(rect);
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    const controls = projectContextualControls(makeProvider(graph, [rect.id]));
    mirror.setContextualControls(controls);

    const layer = host.querySelector<HTMLElement>(
      '[data-canvas-accessibility-contextual]',
    );
    expect(layer).not.toBeNull();
    // Screen-space layer is a sibling of the scene, NOT nested under it.
    const scene = host.querySelector<HTMLElement>(
      '[data-canvas-accessibility-scene]',
    );
    expect(layer!.parentElement).toBe(scene!.parentElement);
    // 12 selection handles + 4 corner-radius handles (the rect carries the component).
    expect(layer!.querySelectorAll('[role="button"]')).toHaveLength(16);
    const bottomRight = layer!.querySelector<HTMLElement>(
      '[aria-label="Card — bottom right resize handle"]',
    );
    expect(bottomRight).not.toBeNull();
    // Positioned by screen bounds (viewport is identity → world == screen).
    // bottom-right corner = (220, 180); box centered → left/top = corner - 4.
    expect(bottomRight!.style.left).toBe(
      `${220 - SELECTION_HANDLE_SIZE / 2}px`,
    );
    expect(bottomRight!.style.top).toBe(`${180 - SELECTION_HANDLE_SIZE / 2}px`);

    // Reconcile to empty removes every contextual control.
    mirror.setContextualControls([]);
    expect(layer!.querySelectorAll('[role="button"]')).toHaveLength(0);

    mirror.destroy();
    host.remove();
  });
});
