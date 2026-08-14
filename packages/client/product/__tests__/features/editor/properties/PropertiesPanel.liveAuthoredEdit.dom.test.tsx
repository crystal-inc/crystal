import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  canonicalLinearSegment,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import {
  CreationHandler,
  createAuthoredEditProjectionPublisher,
  SelectionHandler,
  type AuthoredEditProjectionPublisher,
  type GesturePresence,
} from '@repo/renderer';
import { ChromeProducer } from '@repo/renderer/render-core/chrome/ChromeProducer';
import { uniformValue } from '@repo/shared';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { Layers } from '@/features/editor/ui/layers';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import {
  clearLocalPresence,
  presenceProvider,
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

let activeHandler: { destroy(): void } | null = null;
let activePublisher: AuthoredEditProjectionPublisher | null = null;

afterEach(() => {
  activeHandler?.destroy();
  activeHandler = null;
  activePublisher?.clear();
  activePublisher = null;
  cleanup();
  clearLocalPresence();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  setCurrentLocalScene(null);
  publishCurrentCanvasEngine(null);
});

function inputValue(name: string): string {
  return (screen.getByLabelText(name) as HTMLInputElement).value;
}

function publishAuthoredEdit(snapshot: GesturePresence): void {
  activePublisher?.clear();
  activePublisher = createAuthoredEditProjectionPublisher(
    presenceProvider,
    snapshot.gestureId,
  );
  activePublisher.publish(snapshot);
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
      publishAuthoredEdit({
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
      await renderWithDoc(<PrimaryPropertiesPanel />, {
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
        publishAuthoredEdit({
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

  it('shows the effective corner radius before canonical commit', async () => {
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

    act(() => {
      publishAuthoredEdit({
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
    });
    expect(
      graph.getNode('target')!.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
  });

  it('derives concrete and mixed multi-selection values from effective nodes', async () => {
    await renderWithDoc(<PrimaryPropertiesPanel />, {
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
      publishAuthoredEdit({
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
      publishAuthoredEdit({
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

  it('ignores LocalScene and keyed AI previews', async () => {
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
    setCurrentLocalScene(localScene);

    act(() => {
      localScene.forOwner('local-only-test').overrideNode('target', {
        transform: { x: 999, y: 999, width: 999, height: 999, rotation: 0 },
      });
      presenceProvider.setLocalKey('ai/preview/test', {
        nodeId: 'target',
        transform: { x: 777, y: 777, width: 777, height: 777, rotation: 0 },
      });
    });

    expect(inputValue('X')).toBe('10');
    expect(inputValue('Y')).toBe('20');
    expect(inputValue('Width')).toBe('100');
    expect(inputValue('Height')).toBe('80');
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
      presenceProvider,
    );
    const handler = new SelectionHandler();
    activeHandler = handler;
    handler.init(context);
    const transformInteraction = (
      handler as unknown as {
        transformInteraction: {
          hitTestSelectionHandles(
            x: number,
            y: number,
          ): {
            geometry: {
              handles: Array<{
                position: string;
                screenX: number;
                screenY: number;
              }>;
            };
          };
        };
      }
    ).transformInteraction;
    const southeast = transformInteraction
      .hitTestSelectionHandles(
        Number.NEGATIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      )
      .geometry.handles.find(({ position }) => position === 'se');
    if (!southeast) throw new Error('selected node has no southeast handle');
    const start: Point = { x: southeast.screenX, y: southeast.screenY };
    const held: Point = { x: start.x + 40, y: start.y + 20 };

    handler.onPointerDown(pointer('pointerdown', start), context.canvas);
    handler.onPointerMove(pointer('pointermove', held), context.canvas);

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

    await handler.onPointerUp(pointer('pointercancel', held), context.canvas);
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
      presenceProvider,
    );
    setCurrentLocalScene(context.localScene);
    const handler = new CreationHandler();
    activeHandler = handler;
    handler.init(context);

    act(() => {
      handler.onPointerDown(
        pointer('pointerdown', { x: 10, y: 10 }),
        context.canvas,
      );
      handler.onPointerMove(
        pointer('pointermove', { x: 60, y: 80 }),
        context.canvas,
      );
      handler.onPointerMove(
        pointer('pointermove', { x: 110, y: 130 }),
        context.canvas,
      );
    });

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
      expect.objectContaining({ sizeBadge: true, text: '100 × 120' }),
    ]);
    expect(chrome.cornerHandles).toEqual([]);
    expect(created.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });

    await act(async () => {
      await handler.onPointerUp(
        pointer('pointerup', { x: 110, y: 130 }),
        context.canvas,
      );
    });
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
        presenceProvider,
      );
      setCurrentLocalScene(context.localScene);
      const handler = new CreationHandler();
      activeHandler = handler;
      handler.init(context);
      const start = { x: 10, y: 10 };
      const threshold = { x: 60, y: 80 };
      const held = { x: 110, y: 130 };
      const firstGeometry = canonicalLinearSegment(start, threshold);
      const finalGeometry = canonicalLinearSegment(start, held);

      act(() => {
        handler.onPointerDown(pointer('pointerdown', start), context.canvas);
        handler.onPointerMove(pointer('pointermove', threshold), context.canvas);
        handler.onPointerMove(pointer('pointermove', held), context.canvas);
      });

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
      expect(chrome.selection).toHaveLength(1);
      expect(chrome.selection[0]?.isPrimary).toBe(true);
      expect(chrome.selection[0]?.bbox.w).toBeCloseTo(
        finalGeometry.transform.width,
        10,
      );
      expect(chrome.selection[0]?.bbox.h).toBeCloseTo(
        finalGeometry.transform.height,
        10,
      );

      await act(async () => {
        if (terminal === 'release') {
          await handler.onPointerUp(pointer('pointerup', held), context.canvas);
        } else if (terminal === 'Escape') {
          await handler.onEscape({
            pointerEvent: pointer('pointerup', held),
            canvas: context.canvas,
          }).task;
        } else {
          await handler.onPointerUp(
            pointer('pointercancel', held),
            context.canvas,
          );
        }
      });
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
      presenceProvider,
    );
    setCurrentLocalScene(context.localScene);
    const handler = new CreationHandler();
    activeHandler = handler;
    handler.init(context);
    const start = { x: 10, y: 10 };
    const threshold = { x: 60, y: 80 };
    const held = { x: 110, y: 130 };
    const finalGeometry = canonicalLinearSegment(start, held);

    act(() => {
      handler.onPointerDown(pointer('pointerdown', start), context.canvas);
      handler.onPointerMove(pointer('pointermove', threshold), context.canvas);
      handler.onPointerMove(pointer('pointermove', held), context.canvas);
    });
    await waitFor(() => expect(graph.getAllNodes().size).toBe(1));
    const createdId = [...graph.getAllNodes().keys()][0]!;
    const engine: CanvasEngineResetPort = {
      id: 'held-creation-engine',
      beginReset: async () => {
        await handler.onCancel(
          'reset',
          pointer('pointercancel', held),
          context.canvas,
        );
      },
      endReset: () => undefined,
      settleApplied: async () => true,
    };
    publishCurrentCanvasEngine(engine);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    await waitFor(() => expect(graph.getNode(createdId)).toBeUndefined());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      );
    });
    await waitFor(() => expect(graph.getNode(createdId)).toBeDefined());
    expect(graph.getNode(createdId)?.components.transform).toEqual(
      finalGeometry.transform,
    );
    expect(graph.getNode(createdId)?.components.points?.points).toEqual(
      finalGeometry.points,
    );
  });
});
