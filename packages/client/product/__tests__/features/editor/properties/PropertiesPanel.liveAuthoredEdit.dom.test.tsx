import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { StrictMode } from 'react';
import { usePropertyPanelSelection } from '@/features/editor/ui/properties/hooks/usePropertyPanelSelection';
import {
  canonicalLinearSegment,
  getNodeWorldCorners,
  WorldTransformCache,
} from '@repo/engine/geometry';
import {
  LocalScene,
  nodeSceneTarget,
  resolveSceneTargets,
  type ResolvedSceneTarget,
  type SceneGraph,
} from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { EditIntent } from '@repo/engine/operations';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  CreationHandler,
  InteractionLayer,
  SceneLiveEditSession,
  SelectionHandler,
  type GesturePresence,
} from '@repo/renderer';
import * as renderer from '@repo/renderer';
import { useAuthoredEditProjection } from '@/features/editor/core/hooks/useAuthoredEditProjection';
import { ChromeProducer } from '@repo/renderer/render-core/chrome/ChromeProducer';
import { uniformValue } from '@repo/shared';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { Layers } from '@/features/editor/ui/layers';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import {
  clearLocalPresence,
  getDocumentPresence,
} from '@/features/editor/core/engine/presenceProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  publishCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useUndoKeyboard } from '@/features/editor/core/workspace/useUndoKeyboard';
import {
  interactionContext,
  pointer,
} from '@test/editor/core/engine/_stateProviderInteractionDomFixtures';
import { renderWithDoc } from '../../../_test-utils';

let canvasPresence: ReturnType<typeof getDocumentPresence> | null = null;
let activeInteractionLayer: InteractionLayer | null = null;
let activeProjectionSession: SceneLiveEditSession | null = null;
const META = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';

afterEach(() => {
  activeInteractionLayer?.destroy();
  activeInteractionLayer = null;
  activeProjectionSession?.cancel();
  activeProjectionSession = null;
  cleanup();
  if (canvasPresence) {
    setCurrentLocalScene(null, canvasPresence);
    canvasPresence.clearLocal();
    canvasPresence = null;
  }
  clearLocalPresence();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  publishCurrentCanvasEngine(null);
});

function inputValue(name: string): string {
  return (screen.getByLabelText(name) as HTMLInputElement).value;
}

function transformIntent(
  nodeId: string,
  field: 'x' | 'y' | 'width' | 'height' | 'rotation',
  value: number,
): EditIntent {
  const target = nodeSceneTarget(nodeId);
  switch (field) {
    case 'x':
      return {
        kind: 'set-property',
        target,
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['x'],
        },
        value,
      };
    case 'y':
      return {
        kind: 'set-property',
        target,
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['y'],
        },
        value,
      };
    case 'width':
      return {
        kind: 'set-property',
        target,
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        value,
      };
    case 'height':
      return {
        kind: 'set-property',
        target,
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['height'],
        },
        value,
      };
    case 'rotation':
      return {
        kind: 'set-property',
        target,
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['rotation'],
        },
        value,
      };
  }
}

function publishAuthoredEdit(
  presence: ReturnType<typeof getDocumentPresence>,
  snapshot: GesturePresence,
): void {
  activeProjectionSession?.cancel();
  const intents: EditIntent[] = [];
  for (const [nodeId, override] of snapshot.overrides) {
    if (override.transform) {
      for (const field of ['x', 'y', 'width', 'height', 'rotation'] as const) {
        const value = override.transform[field];
        if (value === undefined) continue;
        intents.push(transformIntent(nodeId, field, value));
      }
    }
    if (override.cornerRadius?.cornerRadius !== undefined) {
      intents.push({
        kind: 'set-property',
        target: nodeSceneTarget(nodeId),
        property: {
          kind: 'component-field',
          component: 'cornerRadius',
          path: ['cornerRadius'],
        },
        value: override.cornerRadius.cornerRadius,
      });
    }
  }
  const session = new SceneLiveEditSession({
    state: createStateProvider(),
    preview: {
      kind: 'presence',
      presence,
      gestureKind: snapshot.kind,
      gestureId: snapshot.gestureId,
      seedNodeIds: snapshot.nodeIds,
    },
  });
  session.begin();
  session.preview(intents);
  activeProjectionSession = session;
}

function mountCanvasInput(
  handler: CreationHandler | SelectionHandler,
  context: ReturnType<typeof interactionContext>,
  container: HTMLElement,
): HTMLCanvasElement {
  const layer = new InteractionLayer();
  layer.register(handler);
  layer.initAll(context);
  for (const eventName of [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
  ] as const) {
    context.canvas.addEventListener(eventName, (event) => {
      layer.route(event, context.canvas);
    });
  }
  context.canvas.setAttribute('aria-label', 'Canvas');
  container.append(context.canvas);
  activeInteractionLayer = layer;
  return context.canvas;
}

function CreationSurfaces() {
  return (
    <div>
      <Layers.Provider>
        <Layers.Tree />
      </Layers.Provider>
      <PrimaryPropertiesPanel />
    </div>
  );
}

function CreationSurfacesWithUndo() {
  useUndoKeyboard(useWorkspaceDoc());
  return <CreationSurfaces />;
}

describe('PropertiesPanel — live authored edits', () => {
  it('shows effective move coordinates before canonical commit', async () => {
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            transform: { x: 10, y: 20, width: 100, height: 80 },
          }),
          id: 'target',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore.getState().setSelection([nodeSceneTarget('target')]);
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const committed = graph.getNode('target')!.components.transform;

    act(() => {
      publishAuthoredEdit(rendered.presence, {
        gestureId: 'held-move',
        kind: 'drag',
        nodeIds: ['target'],
        overrides: new Map([
          ['target', { transform: { ...committed, x: 45, y: 70 } }],
        ]),
      });
    });

    await waitFor(() => {
      expect(inputValue('X')).toBe('45');
      expect(inputValue('Y')).toBe('70');
    });
    expect(graph.getNode('target')!.components.transform).toEqual(committed);
  });

  it.each([
    {
      kind: 'scale' as const,
      transform: {
        x: 120,
        y: 80,
        width: 150,
        height: 160,
        rotation: 0,
      },
      expected: {
        x: '20',
        y: '30',
        width: '150',
        height: '160',
        rotation: '0',
      },
    },
    {
      kind: 'rotate' as const,
      transform: {
        x: 115,
        y: 75,
        width: 100,
        height: 80,
        rotation: 45,
      },
      expected: {
        x: '15',
        y: '25',
        width: '100',
        height: '80',
        rotation: '45',
      },
    },
  ])(
    'shows decoded $kind values in parent-local inspector units',
    async ({ kind, transform, expected }) => {
      const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
        setup: (doc) => {
          const page = doc.getPages()[0]!;
          page.sceneGraph.addNode({
            ...createTestNode('frame', {
              transform: { x: 100, y: 50, width: 400, height: 300 },
            }),
            id: 'parent',
          });
          page.sceneGraph.addNode(
            {
              ...createTestNode('rect', {
                transform: { x: 10, y: 20, width: 100, height: 80 },
              }),
              id: 'target',
            },
            'parent',
          );
          attachSceneGraph(page.sceneGraph);
          useActivePageStore.setState({ activePageId: page.id });
          useSelectionStore
            .getState()
            .setSelection([nodeSceneTarget('target')]);
        },
      });

      act(() => {
        publishAuthoredEdit(rendered.presence, {
          gestureId: `held-${kind}`,
          kind,
          nodeIds: ['target'],
          overrides: new Map([['target', { transform }]]),
        });
      });

      await waitFor(() => {
        expect(inputValue('X')).toBe(expected.x);
        expect(inputValue('Y')).toBe(expected.y);
        expect(inputValue('Width')).toBe(expected.width);
        expect(inputValue('Height')).toBe(expected.height);
        expect(inputValue('Rotation')).toBe(expected.rotation);
      });
    },
  );

  it('shows authored corner radius without losing untouched private dimensions', async () => {
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'target',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore.getState().setSelection([nodeSceneTarget('target')]);
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    // Corner radius reads from inside Appearance, which is open by default.

    act(() => {
      rendered.localScene
        .forOwner('geometry', { role: 'derived-background' })
        .overrideNode('target', { transform: { width: 153, height: 48 } });
      publishAuthoredEdit(rendered.presence, {
        gestureId: 'held-corner-radius',
        kind: 'corner-radius',
        nodeIds: ['target'],
        overrides: new Map([
          ['target', { cornerRadius: { cornerRadius: uniformValue(24) } }],
        ]),
      });
    });

    await waitFor(() => {
      expect(inputValue('Corner radius')).toBe('24');
      expect(inputValue('Width')).toBe('153');
      expect(inputValue('Height')).toBe('48');
    });
    expect(
      graph.getNode('target')!.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
  });

  it('derives concrete and mixed multi-selection values from effective nodes', async () => {
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        for (const id of ['first', 'second']) {
          page.sceneGraph.addNode({
            ...createTestNode('rect', {
              transform: { x: 10, y: 20, width: 100, height: 80 },
            }),
            id,
          });
        }
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore
          .getState()
          .setSelection([nodeSceneTarget('first'), nodeSceneTarget('second')]);
      },
    });
    const transform = {
      x: 10,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    };

    act(() => {
      publishAuthoredEdit(rendered.presence, {
        gestureId: 'held-multi-mixed',
        kind: 'drag',
        nodeIds: ['first', 'second'],
        overrides: new Map([
          ['first', { transform: { ...transform, x: 30 } }],
          ['second', { transform: { ...transform, x: 40 } }],
        ]),
      });
    });
    await waitFor(() => {
      const x = screen.getByLabelText('X') as HTMLInputElement;
      expect(x.value).toBe('');
      expect(x.placeholder).toBe('Mixed');
    });

    act(() => {
      publishAuthoredEdit(rendered.presence, {
        gestureId: 'held-multi-concrete',
        kind: 'drag',
        nodeIds: ['first', 'second'],
        overrides: new Map([
          ['first', { transform: { ...transform, x: 50 } }],
          ['second', { transform: { ...transform, x: 50 } }],
        ]),
      });
    });
    await waitFor(() => expect(inputValue('X')).toBe('50'));
  });

  it('reads rendered LocalScene geometry without projecting raw keyed AI previews', async () => {
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            transform: { x: 10, y: 20, width: 100, height: 80 },
          }),
          id: 'target',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore.getState().setSelection([nodeSceneTarget('target')]);
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const localScene = new LocalScene(graph);
    canvasPresence = rendered.presence;
    setCurrentLocalScene(localScene, rendered.presence);

    act(() => {
      localScene.forOwner('local-only-test').overrideNode('target', {
        transform: { x: 999, y: 999, width: 999, height: 999, rotation: 0 },
      });
      rendered.presence.setLocalKey('plugin/preview/test', {
        nodeId: 'target',
        transform: { x: 777, y: 777, width: 777, height: 777, rotation: 0 },
      });
    });

    expect(inputValue('X')).toBe('999');
    expect(inputValue('Y')).toBe('999');
    expect(inputValue('Width')).toBe('999');
    expect(inputValue('Height')).toBe('999');
  });

  it('shows effective resize values while the real canvas pointer remains held', async () => {
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            transform: { x: 10, y: 20, width: 100, height: 80 },
          }),
          id: 'target',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useViewportStore.setState({ x: 0, y: 0, scale: 1 });
        useSelectionStore.getState().setSelection([nodeSceneTarget('target')]);
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const context = interactionContext(
      createStateProvider(),
      graph,
      new WorldTransformCache(),
      rendered.presence,
    );
    const handler = new SelectionHandler();
    const canvas = mountCanvasInput(handler, context, rendered.container);
    const start = { x: 110, y: 100 };
    const held = { x: 150, y: 120 };

    await rendered.user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: { clientX: start.x, clientY: start.y },
      },
      {
        target: canvas,
        coords: { clientX: held.x, clientY: held.y },
      },
    ]);

    await waitFor(() => {
      expect(inputValue('X')).toBe('10');
      expect(inputValue('Y')).toBe('20');
      expect(inputValue('Width')).toBe('140');
      expect(inputValue('Height')).toBe('100');
    });
    expect(graph.getNode('target')!.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 100,
      height: 80,
    });

    await rendered.user.pointer({
      keys: '[/MouseLeft]',
      target: canvas,
      coords: { clientX: held.x, clientY: held.y },
    });
  });

  it('keeps canvas, Layers, and inspector synchronized during held rect creation', async () => {
    const rendered = await renderWithDoc(<CreationSurfaces />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useViewportStore.setState({ x: 0, y: 0, scale: 1 });
        useToolStore.getState().setSubTool('shapes', 'rect');
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const context = interactionContext(
      createStateProvider(),
      graph,
      new WorldTransformCache(),
      rendered.presence,
    );
    canvasPresence = rendered.presence;
    setCurrentLocalScene(context.localScene, rendered.presence);
    const handler = new CreationHandler();
    const canvas = mountCanvasInput(handler, context, rendered.container);

    await rendered.user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: { clientX: 10, clientY: 10 },
      },
      {
        target: canvas,
        coords: { clientX: 60, clientY: 80 },
      },
      {
        target: canvas,
        coords: { clientX: 110, clientY: 130 },
      },
    ]);

    await waitFor(() => expect(graph.getAllNodes().size).toBe(1));
    const created = [...graph.getAllNodes().values()][0]!;

    await waitFor(() => {
      expect(
        screen
          .getByRole('treeitem', { name: created.name })
          .getAttribute('aria-selected'),
      ).toBe('true');
      expect(inputValue('Width')).toBe('100');
      expect(inputValue('Height')).toBe('120');
    });

    const chrome = new ChromeProducer(context, (text, fontSize) => ({
      width: text.length * fontSize,
      height: fontSize,
    })).build();
    expect(chrome.selection).toEqual([
      expect.objectContaining({ isPrimary: true, showHandles: true }),
    ]);
    expect(chrome.labels).toEqual([
      expect.objectContaining({
        text: '100 × 120',
        anchorX: 60,
        anchorY: 130,
        tangentX: 1,
        normalX: 0,
        normalY: 1,
      }),
    ]);
    // Both signed zeros represent the same exactly horizontal tangent.
    expect(chrome.labels[0]?.tangentY === 0).toBe(true);
    expect(chrome.cornerHandles).toEqual([]);
    expect(created.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });

    await rendered.user.pointer({
      keys: '[/MouseLeft]',
      target: canvas,
      coords: { clientX: 110, clientY: 130 },
    });
    await context.interactionTasks.beginReset();
    expect(graph.getNode(created.id)?.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 100,
      height: 120,
    });

    act(() => rendered.doc.undo.undo());
    expect(graph.getNode(created.id)).toBeUndefined();
    act(() => rendered.doc.undo.redo());
    expect(graph.getNode(created.id)?.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 100,
      height: 120,
    });
  });

  it('captures a transformed sibling through frame creation and frozen undo/redo history', async () => {
    const rendered = await renderWithDoc(<CreationSurfaces />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            transform: {
              x: 20,
              y: 20,
              width: 20,
              height: 20,
              rotation: 17,
              skew: -12,
              flipHorizontal: true,
            },
          }),
          id: 'contained',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useViewportStore.setState({ x: 0, y: 0, scale: 1 });
        useToolStore.getState().setSubTool('frame', 'frame');
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const containedTransformBefore = {
      ...graph.getNode('contained')!.components.transform,
    };
    const containedCornersBefore = getNodeWorldCorners(graph, 'contained')!;
    const context = interactionContext(
      createStateProvider(),
      graph,
      new WorldTransformCache(),
      rendered.presence,
    );
    canvasPresence = rendered.presence;
    setCurrentLocalScene(context.localScene, rendered.presence);
    const canvas = mountCanvasInput(
      new CreationHandler(),
      context,
      rendered.container,
    );

    await rendered.user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: { clientX: 0, clientY: 0 },
      },
      { target: canvas, coords: { clientX: 50, clientY: 50 } },
      { target: canvas, coords: { clientX: 100, clientY: 100 } },
    ]);

    await waitFor(() => expect(graph.getAllNodes().size).toBe(2));
    const created = [...graph.getAllNodes().values()].find(
      (node) => node.id !== 'contained',
    )!;
    await waitFor(() => {
      expect(inputValue('Width')).toBe('100');
      expect(inputValue('Height')).toBe('100');
      expect(screen.getByDisplayValue('#FFFFFF')).toBeTruthy();
    });
    expect(graph.getNode('contained')?.parentId).toBeNull();
    expect(graph.getNode(created.id)?.components.fills?.fills).toHaveLength(1);
    expect(graph.getNode(created.id)?.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 50,
      height: 50,
    });
    expect(
      context.localScene.getEffectiveNode(created.id)?.components.fills?.fills,
    ).toEqual([]);
    const chrome = new ChromeProducer(context, (text, fontSize) => ({
      width: text.length * fontSize,
      height: fontSize,
    })).build();
    expect(chrome.selection).toEqual([
      expect.objectContaining({ isPrimary: true, showHandles: true }),
    ]);
    expect(chrome.labels).toEqual([
      expect.objectContaining({
        text: '100 × 100',
        anchorX: 50,
        anchorY: 100,
        tangentX: 1,
        normalX: 0,
        normalY: 1,
      }),
      // The new frame's name, above it. Labels are no longer gated by LOD here;
      // render-core shows one only where it fits (92f76b874).
      expect.objectContaining({
        text: 'Frame 1',
        anchorX: 0,
        anchorY: 0,
        normalY: -1,
        fitBasedVisibility: true,
      }),
    ]);

    expect(chrome.labels[0]?.tangentY === 0).toBe(true);

    await rendered.user.pointer({
      keys: '[/MouseLeft]',
      target: canvas,
      coords: { clientX: 100, clientY: 100 },
    });
    await context.interactionTasks.beginReset();
    expect(graph.getNode('contained')?.parentId).toBe(created.id);
    expect(graph.getNode('contained')?.components.transform).toMatchObject({
      x: 20,
      y: 20,
      rotation: 17,
      skew: -12,
      flipHorizontal: true,
    });
    const containedCornersAfter = getNodeWorldCorners(graph, 'contained')!;
    for (let index = 0; index < containedCornersBefore.length; index += 1) {
      expect(containedCornersAfter[index]!.x).toBeCloseTo(
        containedCornersBefore[index]!.x,
        9,
      );
      expect(containedCornersAfter[index]!.y).toBeCloseTo(
        containedCornersBefore[index]!.y,
        9,
      );
    }
    expect(
      context.localScene.getEffectiveNode(created.id)?.components.fills?.fills,
    ).toHaveLength(1);

    await act(async () => {
      await rendered.doc.atomic('Unrelated later action', () => {
        graph.addNode({
          ...createTestNode('rect', {
            transform: { x: 200, y: 200, width: 20, height: 20 },
          }),
          id: 'later-unrelated',
        });
      });
    });
    await act(async () => rendered.doc.undo.undoAsync());
    expect(graph.getNode('later-unrelated')).toBeUndefined();
    expect(graph.getNode(created.id)).toBeDefined();
    expect(graph.getNode('contained')?.parentId).toBe(created.id);

    await act(async () => rendered.doc.undo.undoAsync());
    expect(graph.getNode(created.id)).toBeUndefined();
    expect(graph.getNode('contained')?.parentId).toBeNull();
    expect(graph.getNode('contained')?.components.transform).toEqual(
      containedTransformBefore,
    );

    await act(async () => rendered.doc.undo.redoAsync());
    expect(graph.getNode(created.id)).toBeDefined();
    expect(graph.getNode('contained')?.parentId).toBe(created.id);
    expect(graph.getNode('later-unrelated')).toBeUndefined();

    await act(async () => rendered.doc.undo.redoAsync());
    expect(graph.getNode('later-unrelated')).toBeDefined();
    expect(graph.getNode('contained')?.parentId).toBe(created.id);
  });

  it('uses transparent flow insertion when a frame is drawn inside auto-layout', async () => {
    const rendered = await renderWithDoc(<CreationSurfaces />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('frame', {
            transform: { x: 0, y: 0, width: 300, height: 300 },
            children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
          }),
          id: 'auto-layout-parent',
          name: 'Auto layout parent',
        });
        page.sceneGraph.addNode(
          {
            ...createTestNode('rect', {
              transform: { x: 20, y: 20, width: 40, height: 40 },
            }),
            id: 'flow-sibling',
            name: 'Flow sibling',
          },
          'auto-layout-parent',
        );
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useViewportStore.setState({ x: 0, y: 0, scale: 1 });
        useToolStore.getState().setSubTool('frame', 'frame');
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const context = interactionContext(
      createStateProvider(),
      graph,
      new WorldTransformCache(),
      rendered.presence,
    );
    canvasPresence = rendered.presence;
    setCurrentLocalScene(context.localScene, rendered.presence);
    const canvas = mountCanvasInput(
      new CreationHandler(),
      context,
      rendered.container,
    );

    await rendered.user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: { clientX: 10, clientY: 10 },
      },
      { target: canvas, coords: { clientX: 100, clientY: 100 } },
    ]);

    await waitFor(() =>
      expect(graph.getChildIds('auto-layout-parent')).toHaveLength(2),
    );
    const created = graph
      .getChildren('auto-layout-parent')
      .find((node) => node.id !== 'flow-sibling')!;
    expect(created.type).toBe('frame');
    expect(graph.getNode('flow-sibling')?.parentId).toBe('auto-layout-parent');
    expect(graph.getChildren(created.id)).toEqual([]);
    expect(created.components.fills?.fills).toEqual([]);
    expect(
      context.localScene.getEffectiveNode(created.id)?.components.fills?.fills,
    ).toEqual([]);

    await rendered.user.pointer({
      keys: '[/MouseLeft]',
      target: canvas,
      coords: { clientX: 100, clientY: 100 },
    });
    await context.interactionTasks.beginReset();

    // Creation follows the pointer-owned spatial slot. The drag starts before
    // the existing sibling's midpoint, so the new ordinary flow child is first.
    expect(graph.getChildIds('auto-layout-parent')).toEqual([
      created.id,
      'flow-sibling',
    ]);
    expect(graph.getNode('flow-sibling')?.parentId).toBe('auto-layout-parent');
    expect(graph.getChildren(created.id)).toEqual([]);
    expect(graph.getNode(created.id)?.components.fills?.fills).toEqual([]);
  });

  it('keeps held section surfaces authored and captures a legal nested section in one history step', async () => {
    const rendered = await renderWithDoc(<CreationSurfaces />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('section', {
            transform: { x: 20, y: 20, width: 20, height: 20 },
          }),
          id: 'nested-section',
          name: 'Contained section',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useViewportStore.setState({ x: 0, y: 0, scale: 1 });
        useToolStore.getState().setSubTool('frame', 'section');
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const context = interactionContext(
      createStateProvider(),
      graph,
      new WorldTransformCache(),
      rendered.presence,
    );
    canvasPresence = rendered.presence;
    setCurrentLocalScene(context.localScene, rendered.presence);
    const canvas = mountCanvasInput(
      new CreationHandler(),
      context,
      rendered.container,
    );

    await rendered.user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: { clientX: 0, clientY: 0 },
      },
      { target: canvas, coords: { clientX: 50, clientY: 50 } },
      { target: canvas, coords: { clientX: 100, clientY: 100 } },
    ]);

    await waitFor(() => expect(graph.getAllNodes().size).toBe(2));
    const created = [...graph.getAllNodes().values()].find(
      (node) => node.id !== 'nested-section',
    )!;
    await waitFor(() => {
      expect(
        screen
          .getByRole('treeitem', { name: created.name })
          .getAttribute('aria-selected'),
      ).toBe('true');
      expect(inputValue('Width')).toBe('100');
      expect(inputValue('Height')).toBe('100');
      expect(screen.getByDisplayValue('#FFFFFF')).toBeTruthy();
    });
    expect(graph.getNode('nested-section')?.parentId).toBeNull();
    expect(graph.getNode(created.id)?.components.fills?.fills).toHaveLength(1);
    expect(
      context.localScene.getEffectiveNode(created.id)?.components.fills?.fills,
    ).toEqual([]);
    expect(
      screen
        .getByRole('treeitem', { name: 'Contained section' })
        .getAttribute('aria-level'),
    ).toBe('1');

    await rendered.user.pointer({
      keys: '[/MouseLeft]',
      target: canvas,
      coords: { clientX: 100, clientY: 100 },
    });
    await context.interactionTasks.beginReset();
    expect(graph.getNode('nested-section')?.parentId).toBe(created.id);
    expect(
      context.localScene.getEffectiveNode(created.id)?.components.fills?.fills,
    ).toHaveLength(1);
    // A new container starts collapsed; opening it shows what it captured.
    const createdRow = screen.getByRole('treeitem', { name: created.name });
    expect(createdRow.getAttribute('aria-expanded')).toBe('false');
    act(() => createdRow.focus());
    await rendered.user.keyboard('{ArrowRight}');
    expect(
      screen
        .getByRole('treeitem', { name: 'Contained section' })
        .getAttribute('aria-level'),
    ).toBe('2');

    await act(async () => rendered.doc.undo.undoAsync());
    expect(graph.getNode(created.id)).toBeUndefined();
    expect(graph.getNode('nested-section')?.parentId).toBeNull();
    await act(async () => rendered.doc.undo.redoAsync());
    expect(graph.getNode(created.id)).toBeDefined();
    expect(graph.getNode('nested-section')?.parentId).toBe(created.id);
  });

  it.each([
    ['line', 'release'],
    ['arrow', 'Escape'],
    ['line', 'pointercancel'],
  ] as const)(
    'keeps held %s creation synchronized through %s and one-step undo/redo',
    async (subTool, terminal) => {
      const rendered = await renderWithDoc(<CreationSurfaces />, {
        setup: (doc) => {
          const page = doc.getPages()[0]!;
          attachSceneGraph(page.sceneGraph);
          useActivePageStore.setState({ activePageId: page.id });
          useViewportStore.setState({ x: 0, y: 0, scale: 1 });
          useToolStore.getState().setSubTool('shapes', subTool);
        },
      });
      const graph = rendered.doc.getPages()[0]!.sceneGraph;
      const context = interactionContext(
        createStateProvider(),
        graph,
        new WorldTransformCache(),
        rendered.presence,
      );
      canvasPresence = rendered.presence;
      setCurrentLocalScene(context.localScene, rendered.presence);
      const handler = new CreationHandler();
      const canvas = mountCanvasInput(handler, context, rendered.container);
      const start = { x: 10, y: 10 };
      const threshold = { x: 60, y: 80 };
      const held = { x: 110, y: 130 };
      const firstGeometry = canonicalLinearSegment(start, threshold);
      const finalGeometry = canonicalLinearSegment(start, held);

      await rendered.user.pointer([
        {
          keys: '[MouseLeft>]',
          target: canvas,
          coords: { clientX: start.x, clientY: start.y },
        },
        {
          target: canvas,
          coords: { clientX: threshold.x, clientY: threshold.y },
        },
        {
          target: canvas,
          coords: { clientX: held.x, clientY: held.y },
        },
      ]);

      await waitFor(() => expect(graph.getAllNodes().size).toBe(1));
      const created = [...graph.getAllNodes().values()][0]!;
      await waitFor(() => {
        expect(
          screen
            .getByRole('treeitem', { name: created.name })
            .getAttribute('aria-selected'),
        ).toBe('true');
        expect(Number(inputValue('Width'))).toBe(
          Math.round(finalGeometry.transform.width),
        );
        expect(Number(inputValue('Rotation'))).toBe(
          Math.round(finalGeometry.transform.rotation),
        );
      });
      expect(created.components.transform).toEqual(firstGeometry.transform);
      expect(created.components.points?.points).toEqual(firstGeometry.points);

      const chrome = new ChromeProducer(context, (text, fontSize) => ({
        width: text.length * fontSize,
        height: fontSize,
      })).build();
      // A straight line has one selection axis, independent of stroke thickness.
      const [primary, ...outlines] = chrome.selection;
      const axis = canonicalLinearSegment(start, held, 0).transform;
      expect(primary?.isPrimary).toBe(true);
      expect(primary?.showHandles).toBe(true);
      expect(primary?.bbox.x).toBeCloseTo(axis.x, 10);
      expect(primary?.bbox.y).toBeCloseTo(axis.y, 10);
      expect(primary?.bbox.w).toBeCloseTo(axis.width, 10);
      expect(primary?.bbox.h).toBe(0);
      expect(primary?.bbox.rotation).toBeCloseTo(
        (axis.rotation * Math.PI) / 180,
        10,
      );
      expect(outlines).toHaveLength(0);

      if (terminal === 'release') {
        await rendered.user.pointer({
          keys: '[/MouseLeft]',
          target: canvas,
          coords: { clientX: held.x, clientY: held.y },
        });
      } else if (terminal === 'Escape') {
        await rendered.user.keyboard('{Escape}');
      } else {
        act(() => {
          canvas.dispatchEvent(pointer('pointercancel', held));
        });
      }
      await context.interactionTasks.beginReset();
      expect(graph.getNode(created.id)?.components.transform).toEqual(
        finalGeometry.transform,
      );
      expect(graph.getNode(created.id)?.components.points?.points).toEqual(
        finalGeometry.points,
      );

      await act(async () => rendered.doc.undo.undoAsync());
      expect(graph.getNode(created.id)).toBeUndefined();
      await act(async () => rendered.doc.undo.redoAsync());
      expect(graph.getNode(created.id)?.components.transform).toEqual(
        finalGeometry.transform,
      );
      expect(graph.getNode(created.id)?.components.points?.points).toEqual(
        finalGeometry.points,
      );
    },
  );

  it('settles a held line before keyboard undo and redoes its complete final geometry', async () => {
    const rendered = await renderWithDoc(<CreationSurfacesWithUndo />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useViewportStore.setState({ x: 0, y: 0, scale: 1 });
        useToolStore.getState().setSubTool('shapes', 'line');
      },
    });
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const context = interactionContext(
      createStateProvider(),
      graph,
      new WorldTransformCache(),
      rendered.presence,
    );
    canvasPresence = rendered.presence;
    setCurrentLocalScene(context.localScene, rendered.presence);
    const handler = new CreationHandler();
    const canvas = mountCanvasInput(handler, context, rendered.container);
    const start = { x: 10, y: 10 };
    const threshold = { x: 60, y: 80 };
    const held = { x: 110, y: 130 };
    const finalGeometry = canonicalLinearSegment(start, held);

    await rendered.user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: { clientX: start.x, clientY: start.y },
      },
      {
        target: canvas,
        coords: { clientX: threshold.x, clientY: threshold.y },
      },
      {
        target: canvas,
        coords: { clientX: held.x, clientY: held.y },
      },
    ]);
    await waitFor(() => expect(graph.getAllNodes().size).toBe(1));
    const createdId = [...graph.getAllNodes().keys()][0]!;
    const engine: CanvasEngineResetPort = {
      id: 'held-creation-engine',
      beginReset: async () => {
        await activeInteractionLayer?.beginReset();
      },
      endReset: () => activeInteractionLayer?.endReset(),
      resync: () => {},
      settleApplied: async () => true,
    };
    publishCurrentCanvasEngine(engine);

    await rendered.user.keyboard(`{${META}>}z{/${META}}`);
    await waitFor(() => expect(graph.getNode(createdId)).toBeUndefined());

    await rendered.user.keyboard(`{Shift>}{${META}>}z{/${META}}{/Shift}`);
    await waitFor(() => expect(graph.getNode(createdId)).toBeDefined());
    expect(graph.getNode(createdId)?.components.transform).toEqual(
      finalGeometry.transform,
    );
    expect(graph.getNode(createdId)?.components.points?.points).toEqual(
      finalGeometry.points,
    );
  });
});

it('disposes authored projection cache when source teardown throws', async () => {
  const teardownError = new Error('projection source teardown failed');
  const subscribe = renderer.subscribeActiveAuthoredEditProjection;
  const sourceSubscription = vi
    .spyOn(renderer, 'subscribeActiveAuthoredEditProjection')
    .mockImplementation((owner, notify) => {
      const stop = subscribe(owner, notify);
      return () => {
        stop();
        throw teardownError;
      };
    });
  const dispose = vi.spyOn(WorldTransformCache.prototype, 'dispose');
  let graph!: SceneGraph;
  let targets!: readonly ResolvedSceneTarget[];
  function ProjectedPosition() {
    const projected = useAuthoredEditProjection(graph, targets);
    return (
      <output aria-label='Projected X'>
        {projected[0]?.node.components.transform.x}
      </output>
    );
  }
  try {
    const rendered = await renderWithDoc(<ProjectedPosition />, {
      setup(doc) {
        const page = doc.getPages()[0]!;
        graph = page.sceneGraph;
        graph.addNode({
          ...createTestNode('rect', {
            transform: { x: 10, y: 20, width: 100, height: 80 },
          }),
          id: 'teardown-projection',
        });
        attachSceneGraph(graph);
        useActivePageStore.setState({ activePageId: page.id });
        targets = resolveSceneTargets({
          pageId: page.id,
          graph,
          components: doc.componentIndex,
          targets: [nodeSceneTarget('teardown-projection')],
        });
      },
    });
    act(() => {
      publishAuthoredEdit(rendered.presence, {
        gestureId: 'teardown-projection-drag',
        kind: 'drag',
        nodeIds: ['teardown-projection'],
        overrides: new Map([
          [
            'teardown-projection',
            {
              transform: {
                ...graph.getNode('teardown-projection')!.components.transform,
                x: 45,
                y: 70,
              },
            },
          ],
        ]),
      });
    });
    expect(screen.getByLabelText('Projected X').textContent).toBe('45');
    expect(graph.getNode('teardown-projection')!.components.transform.x).toBe(
      10,
    );
    dispose.mockClear();
    expect(() => rendered.unmount()).toThrow(teardownError);
    expect(dispose).toHaveBeenCalledOnce();
  } finally {
    sourceSubscription.mockRestore();
    dispose.mockRestore();
  }
});

// Exercise the actual subscription lifecycle, including React's cleanup/remount.
it.each([false, true])(
  'releases replaced/unmounted inspector caches (StrictMode=%s)',
  (strict) => {
    const targets: readonly ResolvedSceneTarget[] = [];
    const view = renderHook(
      ({ targets }) => {
        const main = usePropertyPanelSelection(targets);
        const style = usePropertyPanelSelection(targets, main);
        return { main, style };
      },
      {
        initialProps: { targets },
        wrapper: strict ? StrictMode : undefined,
      },
    );
    const first = view.result.current.main;
    expect(view.result.current.style).toBe(first);
    const firstSections = first.sections;
    expect(first.sections).toBe(firstSections);
    view.rerender({ targets: [] });
    const next = view.result.current.main;
    expect(first.disposed).toBe(true);
    expect(next).not.toBe(first);
    expect(next.disposed).toBe(false);
    expect(view.result.current.style).toBe(next);
    expect(next.sections).toEqual(firstSections);
    const sections = next.sections;
    view.rerender({ targets: next.targets });
    expect(view.result.current.main).toBe(next);
    expect(next.sections).toBe(sections);
    view.unmount();
    expect(next.disposed).toBe(true);
    expect(first.sections).not.toBe(firstSections);
    expect(next.sections).not.toBe(sections);
  },
);
