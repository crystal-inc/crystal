import { describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { PlayInteractionHandler } from '../../../src/interactions/handlers/PlayInteractionHandler';

function setup() {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createTestNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id: 'button',
  });
  const localScene = new LocalScene(graph);
  const setHovered = vi.fn();
  const cursor = { setTemporary: vi.fn(), resetTemporary: vi.fn() };
  const handler = new PlayInteractionHandler();
  handler.init({
    canvas,
    localScene,
    presence: { getLocalPresence: () => null },
    getPlugin: (name: string) =>
      name === 'cursorManager' ? cursor : undefined,
    state: {
      getGraph: () => graph,
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getActivePageId: () => 'page',
      getComponentIndex: () => ({}),
      getSelection: () => ({ hoveredTarget: { kind: 'node', id: 'button' } }),
      setHovered,
    },
  } as unknown as SharedEngineContext);
  return { canvas, handler, localScene, cursor, setHovered };
}

const at = (type: string, x: number, y: number) =>
  new PointerEvent(type, { clientX: x, clientY: y, button: 0 });

describe('PlayInteractionHandler', () => {
  it('claims nothing until a session is active', () => {
    const { canvas, handler } = setup();
    expect(handler.canHandle(at('pointerdown', 10, 10))).toBe(false);
    expect(handler.isActiveInMode('play')).toBe(false);
    expect(handler.holdsPointer()).toBe(false);
    handler.activate({ onClick: () => {} });
    expect(handler.canHandle(at('pointerdown', 10, 10))).toBe(true);
    expect(handler.isActiveInMode('play')).toBe(true);
    expect(handler.isActiveInMode('select')).toBe(false);
    expect(handler.holdsPointer()).toBe(true);
    void canvas;
  });

  it('clears the editor hover when a session starts', () => {
    const { handler, setHovered } = setup();
    handler.activate({ onClick: () => {} });
    expect(setHovered).toHaveBeenCalledWith(null);
  });

  it('reports the drawn node a click lands on, read from the effective scene', () => {
    const { canvas, handler, localScene } = setup();
    // A presenter moved the node onto a stage at x 300 without touching the document.
    localScene
      .forOwner('stage')
      .overrideNode('button', { transform: { x: 300 } as never });
    const onClick = vi.fn();
    handler.activate({ onClick });

    handler.onPointerDown(at('pointerdown', 350, 50), canvas);
    handler.onPointerUp(at('pointerup', 350, 50), canvas);
    expect(onClick).toHaveBeenLastCalledWith('button');

    handler.onPointerDown(at('pointerdown', 50, 50), canvas);
    handler.onPointerUp(at('pointerup', 50, 50), canvas);
    expect(onClick).toHaveBeenLastCalledWith(null);
  });

  it('is not a click when the press is released over another node', () => {
    const { canvas, handler } = setup();
    const onClick = vi.fn();
    handler.activate({ onClick });
    handler.onPointerDown(at('pointerdown', 50, 50), canvas);
    handler.onPointerUp(at('pointerup', 500, 500), canvas);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('shows the pointer cursor over an interactive node only', () => {
    const { canvas, handler, cursor } = setup();
    handler.activate({
      onClick: () => {},
      isInteractive: (id) => id === 'button',
    });
    handler.onPointerMove(at('pointermove', 50, 50), canvas);
    expect(cursor.setTemporary).toHaveBeenLastCalledWith('pointer');
    handler.onPointerMove(at('pointermove', 500, 500), canvas);
    expect(cursor.setTemporary).toHaveBeenLastCalledWith('default');
  });

  it('ends only the session it started, and restores the cursor', () => {
    const { handler, cursor } = setup();
    const endFirst = handler.activate({ onClick: () => {} });
    handler.activate({ onClick: () => {} });
    endFirst();
    expect(handler.isPlaying()).toBe(true);
    handler.deactivate();
    expect(handler.isPlaying()).toBe(false);
    expect(cursor.resetTemporary).toHaveBeenCalled();
  });
});
