import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { PenCreationHandler } from '../../src/interactions/handlers/PenCreationHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import type { EscapeContext } from '../../src/interactions/InteractionLayer';
import type { CanvasStateProvider } from '../../src/types';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;

function makeHarness() {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const commit = vi.fn(async (_label: string, action: (scene: typeof graph) => void) => action(graph));
  let keydown: ((event: KeyboardEvent) => void) | undefined;
  const state = {
    getActiveTool: vi.fn(() => ({ activeTool: 'pen', activeSubTool: 'pen' } satisfies ActiveTool)),
    isEditable: () => true,
    getViewport: vi.fn(() => ({ x: 0, y: 0, scale: 1 })),
    getGraph: vi.fn(() => graph),
    commit,
    select: vi.fn(),
    setActiveTool: vi.fn(),
  };
  const ctx = {
    state,
    localScene,
    keyboard: {
      onKeydown: vi.fn((listener: (event: KeyboardEvent) => void) => {
        keydown = listener;
        return () => { keydown = undefined; };
      }),
    },
    getPlugin: vi.fn(() => undefined),
    interactionTasks: new InteractionTaskScope(),
  };
  return {
    ctx,
    graph,
    localScene,
    state,
    press: (key: string) => keydown?.(new KeyboardEvent('keydown', { key })),
  };
}

function canvasWithRect(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  } as DOMRect);
  return canvas;
}

function click(handler: PenCreationHandler, canvas: HTMLCanvasElement, x: number, y: number): void {
  handler.onPointerDown(new PointerEvent('pointerdown', { clientX: x, clientY: y }), canvas);
  handler.onPointerUp(new PointerEvent('pointerup', { clientX: x, clientY: y }), canvas);
}

function escapeContext(canvas: HTMLCanvasElement, x: number, y: number): EscapeContext {
  return {
    canvas,
    pointerEvent: new PointerEvent('pointerup', { clientX: x, clientY: y }),
  };
}

describe('PenCreationHandler — staged path creation', () => {
  let harness: ReturnType<typeof makeHarness>;
  let handler: PenCreationHandler;
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    harness = makeHarness();
    handler = new PenCreationHandler();
    handler.init(harness.ctx as any);
    canvas = canvasWithRect();
  });

  it('keeps the existing Shift-constrained mirrored Pen handles after sharing angle geometry', async () => {
    handler.onPointerDown(new PointerEvent('pointerdown', {clientX: 100, clientY: 100}), canvas);
    handler.onPointerMove(new PointerEvent('pointermove', {clientX: 180, clientY: 160, shiftKey: true}), canvas);
    handler.onPointerUp(new PointerEvent('pointerup', {clientX: 180, clientY: 160}), canvas);
    click(handler, canvas, 300, 100);
    const resolution = handler.onEscape(escapeContext(canvas, 300, 100));
    await resolution.task;
    const vertex = [...harness.graph.getAllNodes().values()][0]!.components.path!.subPaths[0]!.vertices[0]!;
    expect(vertex.handleOut!.x).toBeCloseTo(70.71067811865476, 10);
    expect(vertex.handleOut!.y).toBeCloseTo(70.71067811865476, 10);
    expect(vertex.handleIn!.x).toBeCloseTo(-70.71067811865476, 10);
    expect(vertex.handleIn!.y).toBeCloseTo(-70.71067811865476, 10);
  });

  it('declines Escape with no active Pen draft', async () => {
    const resolution = handler.onEscape(escapeContext(canvas, 0, 0));
    await resolution.task;

    expect(resolution).toEqual({ handled: false, releasePointer: false });
    expect(harness.graph.getAllNodes().size).toBe(0);
    expect(harness.state.commit).not.toHaveBeenCalled();
    expect(harness.state.setActiveTool).not.toHaveBeenCalled();
  });

  it('Escape commits a three-point open path once and leaves Pen active', async () => {
    click(handler, canvas, 10, 10);
    click(handler, canvas, 80, 30);
    click(handler, canvas, 120, 90);

    expect(harness.graph.getAllNodes().size).toBe(0);
    expect([...harness.localScene.ghostIds()]).toHaveLength(1);
    expect(harness.state.commit).not.toHaveBeenCalled();

    const resolution = handler.onEscape(escapeContext(canvas, 120, 90));
    await resolution.task;

    const node = [...harness.graph.getAllNodes().values()][0]!;
    expect(node.components.path?.subPaths[0]?.closed).toBe(false);
    expect(node.components.path?.subPaths[0]?.vertices).toHaveLength(3);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    expect(harness.localScene.isEmpty()).toBe(true);
    expect(harness.state.setActiveTool).not.toHaveBeenCalled();
  });

  it('Escape commits a two-point open path once and permits a fresh Pen draft', async () => {
    click(handler, canvas, 10, 10);
    click(handler, canvas, 80, 30);

    const resolution = handler.onEscape(escapeContext(canvas, 80, 30));
    await resolution.task;
    handler.onPointerMove(new PointerEvent('pointermove', { clientX: 120, clientY: 90 }), canvas);

    expect(harness.graph.getAllNodes().size).toBe(1);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    expect(harness.state.setActiveTool).not.toHaveBeenCalled();

    click(handler, canvas, 140, 120);
    expect([...harness.localScene.ghostIds()]).toHaveLength(1);
  });

  it('Escape drops a one-point Pen draft without a document write', async () => {
    click(handler, canvas, 10, 10);

    const resolution = handler.onEscape(escapeContext(canvas, 10, 10));
    await resolution.task;

    expect(harness.graph.getAllNodes().size).toBe(0);
    expect(harness.state.commit).not.toHaveBeenCalled();
    expect(harness.localScene.isEmpty()).toBe(true);
    expect(harness.state.setActiveTool).not.toHaveBeenCalled();
  });

  it('clicking the first point closes and commits the path', async () => {
    click(handler, canvas, 10, 10);
    click(handler, canvas, 80, 10);
    click(handler, canvas, 50, 70);
    click(handler, canvas, 10, 10);

    await vi.waitFor(() => expect(harness.graph.getAllNodes().size).toBe(1));
    const node = [...harness.graph.getAllNodes().values()][0]!;
    expect(node.components.path?.subPaths[0]?.closed).toBe(true);
    expect(node.components.path?.subPaths[0]?.vertices).toHaveLength(3);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(harness.state.setActiveTool).toHaveBeenCalledWith('move'));
  });

  it('Enter commits the open path and returns to Move', async () => {
    click(handler, canvas, 10, 10);
    click(handler, canvas, 80, 30);

    harness.press('Enter');
    await vi.waitFor(() => expect(harness.graph.getAllNodes().size).toBe(1));

    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(harness.state.setActiveTool).toHaveBeenCalledWith('move'));
  });

  it.each(['pointer-cancel', 'lost-capture', 'context-changed', 'destroy'] as const)(
    '%s drops the staged path without a document mutation',
    (reason) => {
      click(handler, canvas, 10, 10);
      click(handler, canvas, 80, 30);

      if (reason === 'destroy') handler.destroy();
      else handler.onCancel(reason);

      expect(harness.graph.getAllNodes().size).toBe(0);
      expect(harness.state.commit).not.toHaveBeenCalled();
      expect(harness.localScene.isEmpty()).toBe(true);
    },
  );
});
