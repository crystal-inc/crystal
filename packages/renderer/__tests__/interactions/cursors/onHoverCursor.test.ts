/**
 * The wiring, rather than the pieces.
 *
 * `resizeCursorFor` and the glyph are unit-tested next door, but nothing there
 * proves the gesture reaches them and uses the shared selection frame when
 * selected nodes live under different parents. This drives `onHover` the way
 * a pointer does and reads what the cursor manager was handed.
 */
import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { TransformInteraction } from '../../../src/interactions/gestures/TransformInteraction';
import { resizeCursorForWorldBox } from '../../../src/interactions/cursors/resizeCursor';
import { ROTATE_CURSOR } from '../../../src/interactions/cursors/rotateCursor';
import { nodeSelection } from '../../_sceneSelection';
import { testCanvasStateProvider } from '../_testCanvasStateProvider';

const RECT = { left: 0, top: 0 } as DOMRect;
const VIEWPORT = { x: 0, y: 0, scale: 1 };

function hoverAt(x: number, y: number): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    type: 'pointermove',
  } as unknown as PointerEvent;
}

interface NodeSpec {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

function setup(specs: readonly NodeSpec[]) {
  const graph = createStandaloneSceneGraph();
  for (const spec of specs) {
    graph.addNode({
      ...createNode('rect', {
        transform: {
          x: spec.x,
          y: spec.y,
          width: spec.width,
          height: spec.height,
          rotation: spec.rotation ?? 0,
        },
      }),
      id: spec.id,
    });
  }

  const cursors: string[] = [];
  let resets = 0;
  const cursorManager = {
    setTemporary: (cursor: string) => cursors.push(cursor),
    resetTemporary: () => {
      resets += 1;
    },
  };

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(new Set(specs.map((s) => s.id))),
    getViewport: () => VIEWPORT,
    getEditingState: () => ({ nodeId: null }),
  });

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence: { getLocalPresence: () => null, setLocalPresence: () => {} },
    getPlugin: (name: string) =>
      name === 'cursorManager' ? cursorManager : undefined,
  } as unknown as SharedEngineContext;

  return {
    interaction: new TransformInteraction(ctx),
    lastCursor: () => cursors.at(-1),
    resetCount: () => resets,
  };
}

/**
 * Two selected rects under DIFFERENT frames, so `resolveScopes` yields two
 * scopes rather than one. Each frame sits at the child's world origin, so the
 * child's local (0,0) is the world position named below.
 */
function setupScopes() {
  const graph = createStandaloneSceneGraph();
  const frame = (id: string, x: number, y: number) => {
    graph.addNode({
      ...createNode('frame', {
        transform: { x, y, width: 200, height: 200, rotation: 0 },
      }),
      id,
    });
  };
  frame('fa', 0, 0);
  frame('fb', 600, 400);
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'a',
    },
    'fa',
  );
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 35 },
      }),
      id: 'b',
    },
    'fb',
  );

  const cursors: string[] = [];
  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(new Set(['a', 'b'])),
    getViewport: () => VIEWPORT,
    getEditingState: () => ({ nodeId: null }),
  });
  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence: { getLocalPresence: () => null, setLocalPresence: () => {} },
    getPlugin: (name: string) =>
      name === 'cursorManager'
        ? {
            setTemporary: (c: string) => cursors.push(c),
            resetTemporary: () => {},
          }
        : undefined,
  } as unknown as SharedEngineContext;

  return {
    interaction: new TransformInteraction(ctx),
    lastCursor: () => cursors.at(-1),
  };
}

describe('TransformInteraction.onHover — resize cursor', () => {
  it('uses a drawn rotate cursor at an off-corner rotation control', () => {
    const { interaction, lastCursor } = setup([
      { id: 'a', x: 100, y: 50, width: 100, height: 80 },
    ]);
    interaction.onHover(hoverAt(93, 43), RECT);
    expect(lastCursor()).toBe(ROTATE_CURSOR);
    expect(lastCursor()).toMatch(/^url\("data:image\/svg\+xml,/);
  });

  it('hands the drawn cursor to the cursor manager, not a bare keyword', () => {
    // A 100×80 rect at (100,50); its `e` handle midpoint is world/screen (200,90).
    const { interaction, lastCursor } = setup([
      { id: 'a', x: 100, y: 50, width: 100, height: 80 },
    ]);
    interaction.onHover(hoverAt(200, 90), RECT);
    expect(lastCursor()).toMatch(/^url\("data:image\/svg\+xml,/);
    expect(lastCursor()).toBe(
      resizeCursorForWorldBox(
        'e',
        { x: 100, y: 50, width: 100, height: 80, rotation: 0, skew: 0 },
        VIEWPORT,
      ),
    );
  });

  it('turns the cursor with the element, which is the whole point', () => {
    const upright = setup([
      { id: 'a', x: 100, y: 50, width: 100, height: 100 },
    ]);
    upright.interaction.onHover(hoverAt(200, 100), RECT);
    const flat = upright.lastCursor();

    // The same square turned 40°. Its `e` handle has moved, so hover the corner
    // the rotation put it at rather than the old screen position.
    const turned = setup([
      { id: 'a', x: 100, y: 50, width: 100, height: 100, rotation: 40 },
    ]);
    const centre = { x: 150, y: 100 };
    const rad = (40 * Math.PI) / 180;
    const handle = {
      x: centre.x + 50 * Math.cos(rad),
      y: centre.y + 50 * Math.sin(rad),
    };
    turned.interaction.onHover(hoverAt(handle.x, handle.y), RECT);

    expect(turned.lastCursor()).toMatch(/^url\("data:image\/svg\+xml,/);
    expect(turned.lastCursor()).not.toBe(flat);
  });

  it('exposes the shared frame edge and no obsolete member-box handle', () => {
    const { interaction, lastCursor } = setupScopes();
    // A is (0,0)..(100,100). B is a rotated square centred at (650,450).
    const halfExtent =
      50 * (Math.cos((35 * Math.PI) / 180) + Math.sin((35 * Math.PI) / 180));
    const box = {
      x: 0,
      y: 0,
      width: 650 + halfExtent,
      height: 450 + halfExtent,
      rotation: 0,
      skew: 0,
    };
    // The old B-only east control sits inside the shared frame's edge.
    const rad = (35 * Math.PI) / 180;
    interaction.onHover(
      hoverAt(650 + 50 * Math.cos(rad), 450 + 50 * Math.sin(rad)),
      RECT,
    );
    expect(lastCursor()).toBeUndefined();
    interaction.onHover(hoverAt(box.width, 450), RECT);
    expect(lastCursor()).toBe(resizeCursorForWorldBox('e', box, VIEWPORT));
    interaction.onHover(hoverAt(box.width, box.height / 2), RECT);
    expect(lastCursor()).toBe(resizeCursorForWorldBox('e', box, VIEWPORT));
  });

  it('releases the cursor once the pointer leaves the handle', () => {
    const { interaction, lastCursor, resetCount } = setup([
      { id: 'a', x: 100, y: 50, width: 100, height: 80 },
    ]);
    interaction.onHover(hoverAt(200, 90), RECT);
    expect(lastCursor()).toMatch(/^url\(/);

    // Dead centre of the rect — no handle, so the temporary cursor is dropped.
    interaction.onHover(hoverAt(150, 90), RECT);
    expect(resetCount()).toBe(1);
  });
});

it('uses the resize cursor and arbitration distance along the whole edge', () => {
  const { interaction, lastCursor } = setup([
    { id: 'a', x: 100, y: 50, width: 100, height: 80 },
  ]);
  interaction.onHover(hoverAt(200, 70), RECT);
  expect(lastCursor()).toBe(
    resizeCursorForWorldBox(
      'e',
      { x: 100, y: 50, width: 100, height: 80, rotation: 0, skew: 0 },
      VIEWPORT,
    ),
  );
  expect(interaction.hitDistance(200, 70)).toBe(0);
  expect(interaction.hitDistance(203, 70)).toBe(3);
});
