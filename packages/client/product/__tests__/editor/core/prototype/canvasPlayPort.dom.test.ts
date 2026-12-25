import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  CreationHandler,
  EyedropperHandler,
  InteractionLayer,
  PenCreationHandler,
  PencilCreationHandler,
  PlayInteractionHandler,
  SelectionHandler,
  type SharedEngineContext,
} from '@repo/renderer';
import { WorldTransformCache } from '@repo/engine/geometry';
import { nodeSceneTarget, type SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { createCanvasPlayPort } from '@/features/editor/core/prototype/canvasPlayPort';
import { createCanvasEyedropperPort } from '@/features/editor/core/eyedropper/createCanvasEyedropperPort';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  interactionContext,
  pointer,
} from '../engine/_stateProviderInteractionDomFixtures';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let context: SharedEngineContext;
let layer: InteractionLayer;
let detach: () => void;

beforeEach(async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `play-port-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  graph = page.sceneGraph;
  graph.addNode({
    ...createTestNode('rect', {
      transform: { x: 400, y: 300, width: 100, height: 100 },
    }),
    id: 'box',
  });
  detach = attachSceneGraph(graph);
  setCurrentDoc(doc);
  useActivePageStore.getState().setActivePageId(page.id);
  useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const state = createStateProvider();
  context = interactionContext(state, graph, new WorldTransformCache());
  context.textEditing = {
    enterEditing: state.enterEditing,
    exitEditing: state.exitEditing,
    destroy: () => {},
  };
  context.spatialIndex.insert('box', {
    x: 400,
    y: 300,
    width: 100,
    height: 100,
  });
  layer = new InteractionLayer();
  for (const handler of [
    new SelectionHandler(),
    new CreationHandler(),
    new PenCreationHandler(),
    new PencilCreationHandler(),
    new EyedropperHandler(() => ({ r: 1, g: 0, b: 0, a: 1 })),
    new PlayInteractionHandler(),
  ])
    layer.register(handler);
  layer.initAll(context);
  doc.undo.clear();
});

afterEach(async () => {
  layer.destroy();
  detach();
  useToolStore.setState({ presenting: false, activeTool: 'move' });
  useSelectionStore.getState().clearSelection();
  useEditingStore.getState().exitEditingSilently();
  setCurrentDoc(null);
  useActivePageStore.getState().setActivePageId(null);
  useViewportStore.getState().resetViewport();
  await doc.destroy();
});

const route = async (type: string, x: number, y: number) => {
  layer.route(pointer(type, { x, y }), context.canvas);
  await context.interactionTasks.awaitCurrentTasks();
};

/** Starts a play as the player does: presenting first, then the canvas. */
function play(onClick: (nodeId: string | null) => void = () => {}) {
  useToolStore.getState().setPresenting(true);
  const end = createCanvasPlayPort(layer)!.start({ onClick });
  return () => {
    end();
    useToolStore.getState().setPresenting(false);
  };
}

const boxes = () =>
  [...graph.getAllNodes().values()].map(({ id, components }) => {
    const { x, y, width, height } = components.transform;
    return { id, x, y, width, height };
  });

describe('a gesture held when a play starts', () => {
  it.each([
    ['frame', 'frame'],
    ['shapes', 'rect'],
  ] as const)(
    'stops drawing with the %s tool where the play began',
    async (tool, subTool) => {
      useToolStore.getState().setSubTool(tool, subTool);
      await route('pointerdown', 20, 20);
      await route('pointermove', 120, 80);
      const steps = doc.undo.undoStackLength;

      const exit = play();
      await context.interactionTasks.awaitCurrentTasks();
      const drawn = boxes();
      await route('pointermove', 300, 260);
      await route('pointerup', 300, 260);
      expect(boxes()).toEqual(drawn);
      expect(doc.undo.undoStackLength).toBe(steps);
      expect(useEditingStore.getState().nodeId).toBeNull();
      expect(context.localScene.isEmpty()).toBe(true);
      exit();

      // What was drawn before Play is one whole step, as after Escape.
      await doc.undo.undo();
      expect(boxes().map(({ id }) => id)).toEqual(['box']);
    },
  );

  /** Nobody typed into it, and empty it would stay on the page unseen. */
  it.each([
    [
      'dragged',
      async () => {
        await route('pointerdown', 20, 20);
        await route('pointermove', 120, 80);
      },
    ],
    [
      'just clicked',
      async () => {
        await route('pointerdown', 20, 20);
        layer.route(pointer('pointerup', { x: 20, y: 20 }), context.canvas);
      },
    ],
  ])('leaves nothing of a text box %s as the play began', async (_, begin) => {
    useToolStore.getState().setSubTool('text', 'text');
    await begin();
    const exit = play();
    await context.interactionTasks.awaitCurrentTasks();
    await route('pointerup', 120, 80);
    expect(useEditingStore.getState().nodeId).toBeNull();
    exit();
    expect(boxes().map(({ id }) => id)).toEqual(['box']);
    expect(doc.undo.canUndo()).toBe(false);
    expect(doc.undo.canRedo()).toBe(false);
    expect(context.localScene.isEmpty()).toBe(true);
  });

  it('takes back only the text box when other work followed it', async () => {
    useToolStore.getState().setSubTool('text', 'text');
    await route('pointerdown', 20, 20);
    await route('pointermove', 120, 80);
    await runWorkspaceAction(doc, 'Move', () =>
      graph.updateComponent('box', 'transform', { x: 700 }),
    );
    const exit = play();
    await context.interactionTasks.awaitCurrentTasks();
    exit();
    expect(boxes()).toMatchObject([{ id: 'box', x: 700 }]);
    doc.undo.undo();
    expect(boxes()).toMatchObject([{ id: 'box', x: 400 }]);
    doc.undo.undo();
    expect(boxes()).toMatchObject([{ id: 'box', x: 400 }]);
    doc.undo.redo();
    expect(boxes()).toMatchObject([{ id: 'box', x: 400 }]);
  });

  it('drops a stroke the Pencil had not finished', async () => {
    useToolStore.getState().setTool('pen');
    useToolStore.getState().setSubTool('pen', 'pencil');
    await route('pointerdown', 20, 20);
    await route('pointermove', 60, 60);
    await route('pointermove', 120, 80);
    const steps = doc.undo.undoStackLength;
    play();
    await route('pointermove', 200, 200);
    await route('pointerup', 200, 200);
    expect(boxes().map(({ id }) => id)).toEqual(['box']);
    expect(doc.undo.undoStackLength).toBe(steps);
    expect(context.localScene.isEmpty()).toBe(true);
  });

  it('drops a path the Pen was still staging', async () => {
    useToolStore.getState().setSubTool('pen', 'pen');
    for (const [x, y] of [
      [20, 20],
      [120, 20],
    ] as const) {
      await route('pointerdown', x, y);
      await route('pointerup', x, y);
    }
    expect(context.localScene.isEmpty()).toBe(false);
    const steps = doc.undo.undoStackLength;
    const onClick = vi.fn();
    play(onClick);
    expect(context.localScene.isEmpty()).toBe(true);
    await route('pointerdown', 450, 350);
    await route('pointerup', 450, 350);
    expect(onClick).toHaveBeenCalledWith('box');
    expect(boxes().map(({ id }) => id)).toEqual(['box']);
    expect(doc.undo.undoStackLength).toBe(steps);
  });

  it.each([
    ['resize', 500, 400],
    ['move', 450, 350],
  ])('puts a layer back that a %s had not dropped yet', async (_, x, y) => {
    useSelectionStore.getState().setSelection([nodeSceneTarget('box')]);
    const before = boxes();
    const steps = doc.undo.undoStackLength;
    await route('pointerdown', x, y);
    await route('pointermove', x + 60, y + 60);
    expect(context.presence.getLocalPresence()).not.toBeNull();
    play();
    await route('pointermove', x + 100, y + 100);
    await route('pointerup', x + 100, y + 100);
    expect(boxes()).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(steps);
    expect(context.presence.getLocalPresence()).toBeNull();
  });
});

describe('a colour being picked when a play starts', () => {
  const pick = () => {
    const onCancel = vi.fn();
    const cancel = createCanvasEyedropperPort(layer, context.canvas).start({
      onPick: vi.fn(),
      onCancel,
    });
    return { cancel, onCancel };
  };

  it('ends, and never gives the canvas back to editing', async () => {
    const { cancel, onCancel } = pick();
    const onClick = vi.fn();
    const exit = play(onClick);
    expect(onCancel).toHaveBeenCalledOnce();
    cancel();

    const before = boxes();
    await route('pointerdown', 450, 350);
    await route('pointermove', 451, 350);
    await route('pointerup', 451, 350);
    expect(onClick).toHaveBeenCalledWith('box');
    await route('pointerdown', 450, 350);
    await route('pointermove', 600, 500);
    await route('pointerup', 600, 500);
    expect(boxes()).toEqual(before);
    exit();
    expect(layer.getMode()).toBe('select');
  });

  it('gives the canvas back to the play it started in, or to editing after it', () => {
    const exit = play();
    const during = pick();
    expect(layer.getMode()).toBe('eyedropper');
    during.cancel();
    expect(layer.getMode()).toBe('play');

    const outlasting = pick();
    exit();
    outlasting.cancel();
    expect(layer.getMode()).toBe('select');
  });
});
