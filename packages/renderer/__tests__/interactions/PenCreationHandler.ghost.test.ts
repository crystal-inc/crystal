import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { PenCreationHandler } from '../../src/interactions/handlers/PenCreationHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import type { CanvasStateProvider } from '../../src/types';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;

function makeHarness() {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const commit = vi.fn(async (_label: string, action: (scene: typeof graph) => void) => action(graph));
  let keydown: ((event: KeyboardEvent) => void) | undefined;
  const state = {
    getActiveTool: vi.fn(() => ({ activeTool: 'pen', activeSubTool: 'pen' } satisfies ActiveTool)),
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

  it('keeps a multi-click open path in LocalScene until Escape commits once', async () => {
    click(handler, canvas, 10, 10);
    click(handler, canvas, 80, 30);
    click(handler, canvas, 120, 90);

    expect(harness.graph.getAllNodes().size).toBe(0);
    expect([...harness.localScene.ghostIds()]).toHaveLength(1);
    expect(harness.state.commit).not.toHaveBeenCalled();

    harness.press('Escape');
    await vi.waitFor(() => expect(harness.graph.getAllNodes().size).toBe(1));

    const node = [...harness.graph.getAllNodes().values()][0]!;
    expect(node.components.path?.subPaths[0]?.closed).toBe(false);
    expect(node.components.path?.subPaths[0]?.vertices).toHaveLength(3);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    expect(harness.localScene.isEmpty()).toBe(true);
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
