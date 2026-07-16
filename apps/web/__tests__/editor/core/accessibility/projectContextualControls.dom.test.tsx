import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { ViewportState } from '@repo/engine/geometry';
import { SELECTION_HANDLE_SIZE } from '@repo/renderer/config';
import { describe, expect, it } from 'vitest';
import type { AccessibilityStateProvider } from '@/features/editor/core/accessibility/CanvasAccessibilityController';
import { projectContextualControls } from '@/features/editor/core/accessibility/projectContextualControls';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';

function makeProvider(
  graph: SceneGraph,
  selectedIds: Iterable<string>,
  viewport: ViewportState = { x: 0, y: 0, scale: 1 },
  editingPathId: string | null = null,
): AccessibilityStateProvider {
  return {
    getGraph: () => graph,
    getViewport: () => viewport,
    getSelection: () => ({
      selectedIds: new Set(selectedIds),
      hoveredId: null,
      dropTargetFrameId: null,
    }),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getEditingPathId: () => editingPathId,
    subscribe: () => () => {},
  };
}

/** A straight path vertex at a local point (no bezier handles). */
function straightVertex(x: number, y: number) {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' as const };
}

describe('projectContextualControls', () => {
  it('projects 8 resize + 4 rotation handles for a selected rectangle at the rendered handle size', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 100, y: 100, width: 120, height: 80 } });
    rect.name = 'Card';
    graph.addNode(rect);

    const controls = projectContextualControls(makeProvider(graph, [rect.id]));

    expect(controls.filter((c) => c.kind === 'resize-handle')).toHaveLength(8);
    expect(controls.filter((c) => c.kind === 'rotation-handle')).toHaveLength(4);
    expect(controls.filter((c) => c.kind === 'connector-endpoint')).toHaveLength(0);
    for (const control of controls) {
      expect(control.ownerId).toBe(rect.id);
      expect(control.screenBounds.width).toBe(SELECTION_HANDLE_SIZE);
      expect(control.screenBounds.height).toBe(SELECTION_HANDLE_SIZE);
    }
  });

  it('adds connector endpoints for a selected arrow (points component) without a node.type branch', () => {
    const graph = createStandaloneSceneGraph();
    const arrow = createNode('arrow', {
      transform: { x: 0, y: 0, width: 100, height: 60 },
      points: { points: [[0, 0], [100, 60]] },
    });
    arrow.name = 'Arrow';
    graph.addNode(arrow);

    const controls = projectContextualControls(makeProvider(graph, [arrow.id]));

    const endpoints = controls.filter((c) => c.kind === 'connector-endpoint');
    expect(endpoints.map((c) => c.name)).toEqual(['Arrow — start point', 'Arrow — end point']);
    // A non-degenerate box also exposes the 12 selection handles alongside the endpoints.
    expect(controls).toHaveLength(14);
  });

  it('exposes only endpoints for a zero-height connector (degenerate box → no handles)', () => {
    const graph = createStandaloneSceneGraph();
    const line = createNode('line', {
      transform: { x: 0, y: 0, width: 100, height: 0 },
      points: { points: [[0, 0], [100, 0]] },
    });
    line.name = 'Flat line';
    graph.addNode(line);

    const controls = projectContextualControls(makeProvider(graph, [line.id]));

    expect(controls.filter((c) => c.kind !== 'connector-endpoint')).toHaveLength(0);
    expect(controls.map((c) => c.name)).toEqual([
      'Flat line — start point',
      'Flat line — end point',
    ]);
  });

  it('fans out across a multi-selection and skips ids the graph no longer has', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    rect.name = 'Rect';
    const line = createNode('line', {
      transform: { x: 200, y: 0, width: 100, height: 20 },
      points: { points: [[0, 0], [100, 20]] },
    });
    line.name = 'Line';
    graph.addNode(rect);
    graph.addNode(line);

    const controls = projectContextualControls(
      makeProvider(graph, [rect.id, line.id, 'ghost']),
    );

    const owners = new Set(controls.map((c) => c.ownerId));
    expect(owners).toEqual(new Set([rect.id, line.id]));
    // rect: 12 handles; line: 12 handles + 2 endpoints.
    expect(controls).toHaveLength(26);
  });

  it('returns nothing when nothing is selected', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect');
    graph.addNode(rect);
    expect(projectContextualControls(makeProvider(graph, []))).toEqual([]);
  });

  it('exposes vertex controls for the path node in path-edit mode', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 100, y: 100, width: 120, height: 80 },
      path: {
        subPaths: [{ vertices: [straightVertex(0, 0), straightVertex(120, 80)], closed: false }],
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
    expect(vertices.map((c) => c.name)).toEqual(['Curve — vertex 1', 'Curve — vertex 2']);
    expect(controls).toHaveLength(2);
  });

  it('omits vertex controls when no node is in path-edit mode', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 100, y: 100, width: 120, height: 80 },
      path: {
        subPaths: [{ vertices: [straightVertex(0, 0), straightVertex(120, 80)], closed: false }],
        fillRule: 'nonzero',
      },
    });
    path.name = 'Curve';
    graph.addNode(path);

    const controls = projectContextualControls(makeProvider(graph, [], { x: 0, y: 0, scale: 1 }, null));
    expect(controls.filter((c) => c.kind === 'path-vertex')).toHaveLength(0);
  });

  it('reconciles the projected controls into the mirror contextual layer by role + name', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 100, y: 100, width: 120, height: 80 } });
    rect.name = 'Card';
    graph.addNode(rect);
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    const controls = projectContextualControls(makeProvider(graph, [rect.id]));
    mirror.setContextualControls(controls);

    const layer = host.querySelector<HTMLElement>('[data-canvas-accessibility-contextual]');
    expect(layer).not.toBeNull();
    // Screen-space layer is a sibling of the scene, NOT nested under it.
    const scene = host.querySelector<HTMLElement>('[data-canvas-accessibility-scene]');
    expect(layer!.parentElement).toBe(scene!.parentElement);
    expect(layer!.querySelectorAll('[role="button"]')).toHaveLength(12);
    const bottomRight = layer!.querySelector<HTMLElement>(
      '[aria-label="Card — bottom right resize handle"]',
    );
    expect(bottomRight).not.toBeNull();
    // Positioned by screen bounds (viewport is identity → world == screen).
    // bottom-right corner = (220, 180); box centered → left/top = corner - 4.
    expect(bottomRight!.style.left).toBe(`${220 - SELECTION_HANDLE_SIZE / 2}px`);
    expect(bottomRight!.style.top).toBe(`${180 - SELECTION_HANDLE_SIZE / 2}px`);

    // Reconcile to empty removes every contextual control.
    mirror.setContextualControls([]);
    expect(layer!.querySelectorAll('[role="button"]')).toHaveLength(0);

    mirror.destroy();
    host.remove();
  });
});
