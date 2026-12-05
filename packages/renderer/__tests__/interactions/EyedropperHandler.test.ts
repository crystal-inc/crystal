import { describe, expect, it, vi } from 'vitest';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { EyedropperHandler } from '../../src/interactions/EyedropperHandler';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { CursorManager } from '../../src/systems/CursorManager';
import { CREATION_CURSOR, MAIN_CURSOR } from '../../src/interactions/cursors';

describe('EyedropperHandler cursor', () => {
  it('hides the canvas cursor while picking and restores the current tool cursor on cancel', () => {
    const canvas = document.createElement('canvas');
    const bodyCursor = document.body.style.cursor;
    const cursorManager = new CursorManager();
    let active = { activeTool: 'move', activeSubTool: 'move' };
    const context = {
      canvas,
      state: { getActiveTool: () => active },
      keyboard: {
        onKeydown: () => () => {},
        onKeyup: () => () => {},
      },
      getPlugin: (name: string) =>
        name === 'cursorManager' ? cursorManager : undefined,
    } as unknown as SharedEngineContext;
    cursorManager.init(context);
    const eyedropper = new EyedropperHandler(() => null);
    eyedropper.init(context);

    try {
      for (const [activeTool, activeSubTool, restoredCursor] of [
        ['move', 'move', MAIN_CURSOR],
        ['shapes', 'rect', CREATION_CURSOR],
      ] as const) {
        active = { activeTool, activeSubTool };
        eyedropper.activate(
          () => {},
          () => {},
        );
        expect(canvas.style.cursor).toBe('none');
        eyedropper.onPointerMove(new PointerEvent('pointermove'), canvas);
        cursorManager.update();
        expect(canvas.style.cursor).toBe('none');
        expect(document.body.style.cursor).toBe(bodyCursor);
        eyedropper.cancel();
        expect(canvas.style.cursor).toBe(restoredCursor);
      }
    } finally {
      eyedropper.destroy();
      cursorManager.destroy();
    }
  });
});

describe('EyedropperHandler pixel sampling', () => {
  function setup(sample: ConstructorParameters<typeof EyedropperHandler>[0]) {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    canvas.getBoundingClientRect = () => new DOMRect(20, 30, 200, 100);
    const context = {
      canvas,
      getPlugin: () => undefined,
    } as unknown as SharedEngineContext;
    const handler = new EyedropperHandler(sample);
    handler.init(context);
    return { canvas, handler };
  }

  it('does not apply a pending pixel to a restarted session', async () => {
    let resolve!: (color: {
      r: number;
      g: number;
      b: number;
      a: number;
    }) => void;
    const { canvas, handler } = setup(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const firstPick = vi.fn();
    const nextPick = vi.fn();
    handler.activate(firstPick, vi.fn());
    const pending = handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: 40, clientY: 50 }),
      canvas,
    );
    handler.cancel();
    handler.activate(nextPick, vi.fn());
    resolve({ r: 1, g: 0, b: 0, a: 1 });
    await pending;
    expect(firstPick).not.toHaveBeenCalled();
    expect(nextPick).not.toHaveBeenCalled();
    expect(handler.isInteractionActive()).toBe(true);
  });
  it('samples the containing device pixel and applies one click once', async () => {
    const color = { r: 0, g: 1, b: 0, a: 1 };
    const sampler = vi.fn(() => color);
    const { canvas, handler } = setup(sampler);
    const onPick = vi.fn();
    handler.activate(onPick, vi.fn());
    const event = new PointerEvent('pointerdown', {
      clientX: 40.8,
      clientY: 50.8,
    });
    await Promise.all([
      handler.onPointerDown(event, canvas),
      handler.onPointerDown(event, canvas),
    ]);
    expect(sampler).toHaveBeenCalledOnce();
    expect(sampler).toHaveBeenCalledWith(41, 41);
    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick.mock.calls[0]?.[0]).toEqual(color);
    expect(handler.isInteractionActive()).toBe(false);
  });

  it('ignores superseded hover reads and removes authority on destroy', async () => {
    const reads: ((color: {
      r: number;
      g: number;
      b: number;
      a: number;
    }) => void)[] = [];
    const { canvas, handler } = setup(
      () => new Promise((resolve) => reads.push(resolve)),
    );
    const onPreview = vi.fn();
    const onCancel = vi.fn();
    handler.activate(vi.fn(), onCancel, onPreview);
    const first = handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 50, clientY: 60 }),
      canvas,
    );
    const second = handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 55, clientY: 65 }),
      canvas,
    );
    reads[1]!({ r: 0, g: 1, b: 0, a: 1 });
    await second;
    reads[0]!({ r: 1, g: 0, b: 0, a: 1 });
    await first;
    expect(onPreview).toHaveBeenCalledOnce();
    expect(onPreview.mock.calls[0]?.[0].color).toEqual({
      r: 0,
      g: 1,
      b: 0,
      a: 1,
    });
    const third = handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 60, clientY: 70 }),
      canvas,
    );
    handler.destroy();
    reads[2]!({ r: 0, g: 0, b: 1, a: 1 });
    await third;
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onPreview).toHaveBeenCalledOnce();
  });

  it('handles a failed read as cancellation and never reads outside the surface', async () => {
    const sampler = vi.fn(async () => {
      throw new Error('host disposed');
    });
    const { canvas, handler } = setup(sampler);
    const cancel = vi.fn();
    handler.activate(vi.fn(), cancel);
    await handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: 50, clientY: 60 }),
      canvas,
    );
    expect(cancel).toHaveBeenCalledOnce();
    handler.activate(vi.fn(), cancel);
    await handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: 220, clientY: 60 }),
      canvas,
    );
    expect(sampler).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledTimes(2);
  });
  it('previews a centered pixel neighborhood with one region read', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    canvas.getBoundingClientRect = () => new DOMRect(20, 30, 200, 100);
    const bytes = new Uint8Array(7 * 7 * 4);
    bytes.set([0, 255, 0, 255], (3 * 7 + 3) * 4);
    const pixel = vi.fn(() => null);
    const region = vi.fn(() => bytes);
    const handler = new EyedropperHandler(pixel, region);
    handler.init({
      canvas,
      getPlugin: () => undefined,
    } as unknown as SharedEngineContext);
    const preview = vi.fn();
    handler.activate(vi.fn(), vi.fn(), preview);
    await handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 40, clientY: 50 }),
      canvas,
    );
    expect(pixel).not.toHaveBeenCalled();
    expect(region).toHaveBeenCalledOnce();
    expect(region).toHaveBeenCalledWith(37, 37, 7, 7);
    expect(preview).toHaveBeenCalledWith(
      expect.objectContaining({
        color: { r: 0, g: 1, b: 0, a: 1 },
        neighborhood: {
          pixels: bytes,
          width: 7,
          height: 7,
          centerX: 3,
          centerY: 3,
        },
      }),
    );
  });
  it('attributes Shift sampling in node-local coordinates without changing selection', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    canvas.getBoundingClientRect = () => new DOMRect(20, 30, 200, 100);
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createTestNode('rect', {
        transform: { x: 30, y: 20, width: 10, height: 10, rotation: 90 },
      }),
      id: 'source',
    });
    const handler = new EyedropperHandler(() => ({ r: 0, g: 1, b: 0, a: 1 }));
    const selectionMutation = vi.fn();
    handler.init({
      canvas,
      localScene: new LocalScene(graph),
      presence: { getLocalPresence: () => null },
      getPlugin: () => undefined,
      state: {
        getGraph: () => graph,
        getViewport: () => ({ x: 10, y: 20, scale: 2 }),
        getActivePageId: () => 'page',
        getComponentIndex: () => ({}),
        setSelection: selectionMutation,
      },
    } as unknown as SharedEngineContext);
    const pick = vi.fn();
    handler.activate(pick, vi.fn());
    await handler.onPointerDown(
      new PointerEvent('pointerdown', {
        clientX: 100,
        clientY: 100,
        shiftKey: true,
      }),
      canvas,
    );
    expect(pick.mock.calls[0]?.[1]).toMatchObject({
      sourceTarget: nodeSceneTarget('source'),
      sourceLocalPoint: { x: 5, y: 5 },
    });
    expect(selectionMutation).not.toHaveBeenCalled();
  });
});
