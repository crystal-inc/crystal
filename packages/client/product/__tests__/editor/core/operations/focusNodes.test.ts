import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitBoundsToViewport, type ViewportState } from '@repo/engine/geometry';
import { createTestNode } from '@repo/engine/testing';
import { LocalScene, componentLayerId } from '@repo/engine/scene';
import {
  createInstanceNode,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createSceneStore } from '@/features/editor/core/stores/scene';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { focusNodes } from '@/features/editor/core/operations/interactive/focusNodes';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

/**
 * `focusNodes` resolves ids to a world rectangle and hands it to `focusBounds`. This pins the
 * delegation: the visible-rect offset is stated once, and a second copy that drifted from it would
 * show up here rather than as a viewport that centres content behind a panel.
 */
const realAnimateTo = useViewportStore.getState().animateTo;
let animated: ViewportState[] = [];
let doc: Awaited<ReturnType<typeof WorkspaceTesting.open>> | null = null;
let detachScene: (() => void) | null = null;

const box = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
  rotation: 0,
});

beforeEach(async () => {
  animated = [];
  useViewportStore.setState({
    animateTo: vi.fn((target: ViewportState) => {
      animated.push(target);
    }),
  });
  useCanvasViewportSizeStore.getState().setSize(1200, 800);
  useCanvasViewportSizeStore
    .getState()
    .setVisible(
      { x: 260, y: 40, width: 800, height: 600 },
      { x: 260, y: 40, width: 800, height: 600 },
    );
  doc = await WorkspaceTesting.open({
    workspaceId: `focus-nodes-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const first = createTestNode('rect');
  const second = createTestNode('rect');
  page.sceneGraph.addNode({
    ...first,
    id: 'a',
    components: { ...first.components, transform: box(0, 0, 200, 100) },
  });
  page.sceneGraph.addNode({
    ...second,
    id: 'b',
    components: { ...second.components, transform: box(400, 300, 200, 100) },
  });
  detachScene = attachSceneGraph(page.sceneGraph);
});

afterEach(async () => {
  setCurrentLocalScene(null);
  detachScene?.();
  detachScene = null;
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  await doc?.destroy();
  doc = null;
  useViewportStore.setState({ animateTo: realAnimateTo });
  useViewportStore.getState().resetViewport();
  useCanvasViewportSizeStore.getState().setSize(0, 0);
  useCanvasViewportSizeStore
    .getState()
    .setVisible(
      { x: 0, y: 0, width: 0, height: 0 },
      { x: 0, y: 0, width: 0, height: 0 },
    );
});

function geometrySource(
  local: LocalScene,
  metrics: TextLayoutMetricsProvider | null = null,
) {
  const page = doc!.getPages()[0]!;
  return {
    state: {
      getGraph: () => page.sceneGraph,
      getActivePageId: () => page.id,
      getComponentIndex: () => doc!.componentIndex,
    },
    getLocalScene: () => local,
    getTextLayoutMetricsProvider: () => metrics,
  };
}

describe('focusNodes', () => {
  it('fits the drawn layout position and size through its effective parent without changing the document', () => {
    const graph = doc!.getPages()[0]!.sceneGraph;
    const parent = createTestNode('frame');
    graph.addNode({
      ...parent,
      id: 'layout',
      components: {
        ...parent.components,
        transform: box(200, 300, 1800, 3200),
      },
    });
    graph.moveNode('a', 'layout');
    graph.updateComponent('a', 'transform', box(0, 0, 1440, 900));
    const local = new LocalScene(graph);
    const derived = local.forOwner(Symbol('layout'), {
      role: 'derived-background',
    });
    derived.overrideNode('layout', { transform: { x: 400, y: 500 } });
    derived.overrideNode('a', { transform: { y: 1174, height: 939 } });
    setCurrentLocalScene(local);
    const source = graph.getNode('a');
    const parentSource = graph.getNode('layout');

    focusNodes(['a'], mainCanvasViewState, geometrySource(local));

    const fitted = fitBoundsToViewport(
      { x: 400, y: 1674, width: 1440, height: 939 },
      { width: 800, height: 600 },
    );
    expect(animated).toEqual([
      { x: fitted.x + 260, y: fitted.y + 40, scale: fitted.scale },
    ]);
    expect(graph.getNode('a')).toBe(source);
    expect(graph.getNode('layout')).toBe(parentSource);
    expect(graph.getNode('a')?.components.transform).toEqual(
      box(0, 0, 1440, 900),
    );
  });

  it('fits a bound view using its own effective geometry and camera even when Main shows the same graph', () => {
    const graph = doc!.getPages()[0]!.sceneGraph;
    const mainLocal = new LocalScene(graph);
    mainLocal
      .forOwner(Symbol('main'))
      .overrideNode('a', { transform: { y: 5000 } });
    setCurrentLocalScene(mainLocal);
    const local = new LocalScene(graph);
    local
      .forOwner(Symbol('side'))
      .overrideNode('a', { transform: { x: 500, y: 1200, height: 300 } });
    const scene = createSceneStore();
    scene.setState({ graph });
    const viewport = createViewportStore();
    const viewportSize = createCanvasViewportSizeStore();
    viewportSize.getState().setSize(400, 300);
    const animateTo = vi.fn();
    viewport.setState({ animateTo });
    const ports = { ...mainCanvasViewState, scene, viewport, viewportSize };

    focusNodes(['a'], ports, geometrySource(local));

    expect(animateTo).toHaveBeenCalledWith(
      fitBoundsToViewport(
        { x: 500, y: 1200, width: 200, height: 300 },
        { width: 400, height: 300 },
      ),
    );
    expect(animated).toEqual([]);
    animateTo.mockClear();
    scene.setState({ graph: null });
    focusNodes(['a'], ports, geometrySource(local));
    expect(animateTo).not.toHaveBeenCalled();
    expect(animated).toEqual([]);
  });

  it.each([
    { count: 1, refused: false, frameSelected: false },
    { count: 60, refused: false, frameSelected: false },
    { count: 1, refused: true, frameSelected: false },
    { count: 1, refused: true, frameSelected: true },
  ])(
    'fits drawn instance geometry when available and handles text refusal ($count instances, refused: $refused, frame selected: $frameSelected)',
    ({ count, refused, frameSelected }) => {
      const graph = doc!.getPages()[0]!.sceneGraph;
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      graph.addNode({ ...set, id: 'set' });
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'horizontal',
            sizing: { horizontal: 'hug', vertical: 'hug' },
            distribution: { mode: 'packed', gap: 0 },
            padding: { top: 5, right: 5, bottom: 5, left: 5 },
          },
        },
      });
      graph.addNode({ ...variant, id: 'variant' }, 'set');
      const layer = componentLayerId('label');
      const text = createTestNode('text', {
        componentLayer: { id: layer },
        transform: box(5, 5, 20, 10),
      });
      text.components.text!.autoResize = 'auto-both';
      setPlainTextOnYFragment(text.components.text!.doc, 'Base');
      graph.addNode({ ...text, id: 'label' }, 'variant');
      const frameBounds = box(350, 760, 300, 120);
      if (frameSelected) {
        graph.addNode({
          ...createTestNode('frame', {
            transform: frameBounds,
            children: { clipContent: true },
          }),
          id: 'frame',
        });
      }
      const ids: string[] = [];
      for (let index = 0; index < count; index++) {
        const instance = createInstanceNode({
          componentSetId: 'set',
          variantId: 'variant',
          transform: frameSelected
            ? box(50, 40, 30, 20)
            : box(400, 800 + index * 60, 30, 20),
        });
        instance.components.instanceOverrides = {
          properties: [
            {
              layerPath: [layer],
              property: { kind: 'text-field', field: 'content' },
              value: {
                kind: 'value',
                value: refused
                  ? 'x'.repeat(5000)
                  : count > 1 && index === count - 1
                    ? 'wide'
                    : 'override',
              },
            },
          ],
        };
        const id = `instance-${index}`;
        graph.addNode({ ...instance, id }, frameSelected ? 'frame' : null);
        ids.push(id);
      }
      const metrics: TextLayoutMetricsProvider = {
        internFont: () => 1,
        measureText: ({ revision, document }) => ({
          revision,
          logicalSize: {
            width: new TextDecoder().decode(document).includes('wide')
              ? 1000
              : 120,
            height: 40,
          },
          firstLine: { blockSize: 40, baselineFromTop: 30 },
        }),
      };

      focusNodes(
        frameSelected ? ['frame'] : ids,
        mainCanvasViewState,
        geometrySource(new LocalScene(graph), metrics),
      );

      if (refused && !frameSelected) {
        expect(animated).toEqual([]);
        return;
      }
      const fitted = fitBoundsToViewport(
        frameSelected
          ? frameBounds
          : {
              x: 400,
              y: 800,
              width: count > 1 ? 1010 : 130,
              height: (count - 1) * 60 + 50,
            },
        { width: 800, height: 600 },
      );
      expect(animated).toEqual([
        { x: fitted.x + 260, y: fitted.y + 40, scale: fitted.scale },
      ]);
      expect(graph.getNode(ids[0]!)?.components.transform).toMatchObject({
        width: 30,
        height: 20,
      });
    },
  );

  it('frames the union of the given nodes through the shared bounds framing', () => {
    focusNodes(['a', 'b']);

    const fitted = fitBoundsToViewport(
      { x: 0, y: 0, width: 600, height: 400 },
      { width: 800, height: 600 },
    );
    expect(animated).toEqual([
      { x: fitted.x + 260, y: fitted.y + 40, scale: fitted.scale },
    ]);
  });
});

// There is deliberately no "does nothing for an empty id list" case. `getFramingBounds` returns
// null for an empty list, so the early return in `focusNodes` is a redundant shortcut: a test for
// it survives deleting the very line it claims to cover, and a test nothing can kill is noise.
