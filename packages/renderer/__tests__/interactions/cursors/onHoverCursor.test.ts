/**
 * The wiring, rather than the pieces.
 *
 * `resizeCursorFor` and the glyph are unit-tested next door, but nothing there
 * proves the gesture reaches them and uses the shared selection frame when
 * selected nodes live under different parents. This drives `onHover` the way
 * a pointer does and reads what the cursor manager was handed.
 */
import { describe, expect, it, vi } from 'vitest';
import { ENDPOINT_CURSOR } from '../../../src/interactions/cursors';
import { CursorManager } from '../../../src/systems/CursorManager';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { TransformInteraction } from '../../../src/interactions/gestures/TransformInteraction';
import { resizeCursorForWorldBox } from '../../../src/interactions/cursors/resizeCursor';
import { rotateCursorForWorldBox } from '../../../src/interactions/cursors/rotateCursor';
import { rotatedScreenCorners } from '../../../src/rendering/helpers/selectionGeometry';
import { rotationControlScreenPoint } from '../../../src/interactions/helpers/chromeHitTest';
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

function dragAt(
  type: string,
  x: number,
  y: number,
  shiftKey = false,
): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

interface NodeSpec {
  type?: 'rect' | 'line' | 'arrow';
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
      ...createNode(spec.type ?? 'rect', {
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
    setHoverCursor: (cursor: string | null) => {
      if (cursor === null) resets += 1;
      else cursors.push(cursor);
    },
    resetTemporary: () => {
      resets += 1;
    },
  };

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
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
    ctx,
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
            setHoverCursor: (c: string | null) => {
              if (c !== null) cursors.push(c);
            },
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
  it.each([
    { x: -1, y: 5, position: 'nw' as const },
    { x: -1, y: 15, position: 'w' as const },
    { x: 3, y: -1, position: 'n' as const },
    { x: 7, y: 5, position: 'ne' as const },
    { x: 7, y: 15, position: 'e' as const },
    { x: 3, y: 101, position: 's' as const },
  ])(
    'shows the $position cursor on a thin selection with hidden corner squares',
    ({ x, y, position }) => {
      const box = { x: 0, y: 0, width: 6, height: 100, rotation: 0, skew: 0 };
      const { interaction, lastCursor } = setup([{ id: 'a', ...box }]);
      interaction.onHover(hoverAt(x, y), RECT);
      expect(lastCursor()).toBe(
        resizeCursorForWorldBox(position, box, VIEWPORT),
      );
    },
  );

  it('keeps the rotate cursor aligned with the live box during a drag', () => {
    const box = { x: 100, y: 50, width: 100, height: 80, rotation: 0, skew: 0 };
    const { interaction, lastCursor } = setup([
      { id: 'a', x: box.x, y: box.y, width: box.width, height: box.height },
    ]);
    const corner = { x: box.x, y: box.y };
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const radius = Math.hypot(corner.x - center.x, corner.y - center.y);
    const grab = rotationControlScreenPoint({
      pos: corner,
      outX: (corner.x - center.x) / radius,
      outY: (corner.y - center.y) / radius,
    });
    interaction.onHover(hoverAt(grab.x, grab.y), RECT);
    expect(lastCursor()).toBe(rotateCursorForWorldBox('nw', box, VIEWPORT));
    expect(
      interaction.onPointerDown(
        dragAt('pointerdown', grab.x, grab.y),
        grab,
        RECT,
      ),
    ).toBe(true);

    const startAngle = Math.atan2(grab.y - center.y, grab.x - center.x);
    const distance = Math.hypot(grab.x - center.x, grab.y - center.y);
    const targetAfter = (degrees: number) => {
      const turn = (degrees * Math.PI) / 180;
      return {
        x: center.x + Math.cos(startAngle + turn) * distance,
        y: center.y + Math.sin(startAngle + turn) * distance,
      };
    };
    const target = targetAfter(40);
    interaction.onPointerMove(
      dragAt('pointermove', target.x, target.y),
      target,
      RECT,
    );
    expect(lastCursor()).toBe(
      rotateCursorForWorldBox('nw', { ...box, rotation: 40 }, VIEWPORT),
    );
    const snappedTarget = targetAfter(13);
    interaction.onPointerMove(
      dragAt('pointermove', snappedTarget.x, snappedTarget.y, true),
      snappedTarget,
      RECT,
    );
    expect(lastCursor()).toBe(
      rotateCursorForWorldBox('nw', { ...box, rotation: 15 }, VIEWPORT),
    );
    interaction.destroy();
  });

  it('turns the rotate cursor with both the hovered corner and the box', () => {
    const cursorsAt = (rotation: number) => {
      const { interaction, lastCursor } = setup([
        { id: 'a', x: 100, y: 50, width: 100, height: 80, rotation },
      ]);
      const center = { x: 150, y: 90 };
      return rotatedScreenCorners({
        x: 100,
        y: 50,
        w: 100,
        h: 80,
        rotation,
        skew: 0,
      }).map((pos) => {
        const dx = pos.x - center.x;
        const dy = pos.y - center.y;
        const distance = Math.hypot(dx, dy);
        const point = rotationControlScreenPoint({
          pos,
          outX: dx / distance,
          outY: dy / distance,
        });
        interaction.onHover(hoverAt(point.x, point.y), RECT);
        return lastCursor();
      });
    };

    const upright = cursorsAt(0);
    expect(new Set(upright).size).toBe(4);
    expect(cursorsAt(40)[0]).not.toBe(upright[0]);
  });

  it('uses a drawn rotate cursor at an off-corner rotation control', () => {
    const { interaction, lastCursor } = setup([
      { id: 'a', x: 100, y: 50, width: 100, height: 80 },
    ]);
    const point = rotationControlScreenPoint({
      pos: { x: 100, y: 50 },
      outX: -50 / Math.hypot(50, 40),
      outY: -40 / Math.hypot(50, 40),
    });
    interaction.onHover(hoverAt(point.x, point.y), RECT);
    expect(lastCursor()).toBe(
      rotateCursorForWorldBox(
        'nw',
        { x: 100, y: 50, width: 100, height: 80, rotation: 0, skew: 0 },
        VIEWPORT,
      ),
    );
    expect(lastCursor()).toMatch(
      /^image-set\(url\("data:image\/svg\+xml,.+"\) 2x\) 14 14, alias$/,
    );
  });

  it('hands the drawn cursor to the cursor manager, not a bare keyword', () => {
    // A 100×80 rect at (100,50); its `e` handle midpoint is world/screen (200,90).
    const { interaction, lastCursor } = setup([
      { id: 'a', x: 100, y: 50, width: 100, height: 80 },
    ]);
    interaction.onHover(hoverAt(200, 90), RECT);
    expect(lastCursor()).toMatch(/^image-set\(url\("data:image\/svg\+xml,/);
    expect(lastCursor()).toBe(
      resizeCursorForWorldBox(
        'e',
        { x: 100, y: 50, width: 100, height: 80, rotation: 0, skew: 0 },
        VIEWPORT,
      ),
    );
  });

  it.each([
    { width: 12, height: 100, x: 6, y: -1, position: 'n' as const },
    { width: 100, height: 12, x: 101, y: 6, position: 'e' as const },
  ])(
    'shows the $position side cursor between overlapping corner targets',
    ({ width, height, x, y, position }) => {
      const { interaction, lastCursor } = setup([
        { id: 'a', x: 0, y: 0, width, height },
      ]);
      interaction.onHover(hoverAt(x, y), RECT);
      expect(lastCursor()).toBe(
        resizeCursorForWorldBox(
          position,
          { x: 0, y: 0, width, height, rotation: 0, skew: 0 },
          VIEWPORT,
        ),
      );
    },
  );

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

    expect(turned.lastCursor()).toMatch(
      /^image-set\(url\("data:image\/svg\+xml,/,
    );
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
    expect(lastCursor()).toMatch(/^image-set\(/);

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

it('stabilizes real hover changes for 20ms but selects the pressed handle cursor immediately', () => {
  vi.useFakeTimers();
  const { ctx, interaction } = setup([
    { id: 'a', x: 0, y: 0, width: 100, height: 80 },
  ]);
  const canvas = document.createElement('canvas');
  const manager = new CursorManager();
  const previousPlugin = ctx.getPlugin;
  ctx.getPlugin = (name) =>
    name === 'cursorManager' ? (manager as never) : previousPlugin(name);
  manager.init({ ...ctx, canvas });
  const box = { x: 0, y: 0, width: 100, height: 80, rotation: 0, skew: 0 };
  const east = resizeCursorForWorldBox('e', box, VIEWPORT);
  const corner = resizeCursorForWorldBox('ne', box, VIEWPORT);
  try {
    manager.update();
    interaction.onHover(hoverAt(101, 40), RECT);
    vi.advanceTimersByTime(20);
    expect(canvas.style.cursor).toBe(east);
    interaction.onHover(hoverAt(101, -1), RECT);
    vi.advanceTimersByTime(10);
    expect(canvas.style.cursor).toBe(east);
    interaction.onHover(hoverAt(101, 40), RECT);
    vi.advanceTimersByTime(20);
    expect(canvas.style.cursor).toBe(east);
    interaction.onHover(hoverAt(101, -1), RECT);
    expect(
      interaction.onPointerDown(
        dragAt('pointerdown', 101, -1),
        { x: 101, y: -1 },
        RECT,
      ),
    ).toBe(true);
    expect(canvas.style.cursor).toBe(corner);
    vi.advanceTimersByTime(50);
    expect(canvas.style.cursor).toBe(corner);
  } finally {
    interaction.destroy();
    manager.destroy();
    vi.useRealTimers();
  }
});

describe('line endpoint cursor', () => {
  it.each(['line', 'arrow'] as const)(
    'uses the approved endpoint cursor for a selected %s in both geometry paths',
    (type) => {
      const f = setup([
        { id: 'a', type, x: 10, y: 20, width: 100, height: 40 },
      ]);
      try {
        f.interaction.onHover(hoverAt(10, 40), RECT);
        expect(f.lastCursor()).toBe(ENDPOINT_CURSOR);
        f.ctx.readSelectionWorldSummary = () => ({
          box: { x: 10, y: 40, width: 100, height: 0, rotation: 0, skew: 0 },
          segment: [
            { x: 10, y: 40 },
            { x: 110, y: 40 },
          ],
          resize: { enabled: true, visible: true, handleMask: 3 },
          rotation: { enabled: true, visible: true },
        });
        f.interaction.onHover(hoverAt(110, 40), RECT);
        expect(f.lastCursor()).toBe(ENDPOINT_CURSOR);
        f.interaction.onHover(hoverAt(60, 20), RECT);
        expect(f.resetCount()).toBeGreaterThan(0);
      } finally {
        f.interaction.destroy();
      }
    },
  );
});

it('shares current summary geometry with control arbitration and distinguishes empty from unavailable', () => {
  const { ctx, interaction } = setup([
    { id: 'a', x: 100, y: 50, width: 100, height: 80 },
  ]);
  try {
    ctx.readSelectionWorldSummary = () => undefined;
    expect(interaction.hitDistance(200, 90)).toBe(0);
    ctx.readSelectionWorldSummary = () => null;
    expect(interaction.hitDistance(200, 90)).toBeNull();
    ctx.readSelectionWorldSummary = () => ({
      box: { x: 300, y: 100, width: 100, height: 80, rotation: 0, skew: 0 },
      resize: { enabled: true, visible: true, handleMask: 255 },
      rotation: { enabled: true, visible: true },
    });
    expect(interaction.hitDistance(200, 90)).toBeNull();
    expect(interaction.hitDistance(403, 140)).toBe(3);
  } finally {
    interaction.destroy();
  }
});
