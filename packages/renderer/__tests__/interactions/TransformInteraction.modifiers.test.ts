import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
/**
 * TransformInteraction — modifier behaviors on resize / rotate.
 *
 * - Resize + Shift = constrain aspect ratio (proportional).
 * - Resize + Alt   = resize from the center (symmetric).
 * - Rotate + Shift = snap to 15° increments.
 *
 * AND — the critical live behavior — a modifier key pressed or RELEASED
 * MID-gesture (without moving the pointer) must recompute the result from the
 * last pointer position and re-write presence. The bug being fixed: the keyup
 * that releases Shift/Alt never recomputed (the modifier-held check went false,
 * and the physical modifier key name was filtered out), so the constraint stuck.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { rotationControlScreenPoint } from '../../src/interactions/helpers/chromeHitTest';
import { KeyboardEmitter } from '../../src/core/KeyboardEmitter';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';

interface TransformOverride {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipHorizontal?: boolean;
}
interface PresenceOverride {
  transform?: TransformOverride;
}
interface Presence {
  kind: string;
  overrides: Map<string, PresenceOverride>;
}

function setup() {
  const graph = createStandaloneSceneGraph();
  // A single 100×80 node at world (100,50). Its right-edge midpoint ('e' handle)
  // sits at world (200,90); its se corner at (200,130); nw corner at (100,50).
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
    }),
    id: 'a',
  });
  const selectedIds = new Set<string>(['a']);
  let lastPresence: Presence | null = null;

  // Capture the registered keyboard callbacks so the test can fire a mid-gesture
  // keydown/keyup without moving the pointer.
  const keydownCbs = new Set<(e: KeyboardEvent) => void>();
  const keyupCbs = new Set<(e: KeyboardEvent) => void>();

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    commit: async (_label: string, fn: (scene: typeof graph) => void) => {
      fn(graph);
    },
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
  });

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: {
      onKeydown: (cb: (e: KeyboardEvent) => void) => {
        keydownCbs.add(cb);
        return () => keydownCbs.delete(cb);
      },
      onKeyup: (cb: (e: KeyboardEvent) => void) => {
        keyupCbs.add(cb);
        return () => keyupCbs.delete(cb);
      },
    },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      setLocalPresence: (p: Presence | null) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;

  const fireKeydown = (e: Partial<KeyboardEvent>) => {
    for (const cb of keydownCbs) cb(e as KeyboardEvent);
  };
  const fireKeyup = (e: Partial<KeyboardEvent>) => {
    for (const cb of keyupCbs) cb(e as KeyboardEvent);
  };

  return {
    graph,
    ctx,
    getPresence: () => lastPresence,
    fireKeydown,
    fireKeyup,
  };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function ptr(
  type: string,
  screenX: number,
  screenY: number,
  mods: {
    shiftKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
    ctrlKey?: boolean;
  } = {},
): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey: mods.shiftKey ?? false,
    altKey: mods.altKey ?? false,
    metaKey: mods.metaKey ?? false,
    ctrlKey: mods.ctrlKey ?? false,
    type,
  } as unknown as PointerEvent;
}

describe('TransformInteraction resize modifiers', () => {
  it('Alt double click gives an in-flow child Fill and fixes its Hug parent', () => {
    const { ctx, graph } = setup();
    const parent = {
      ...createNode('frame', {
        transform: { width: 320, height: 200 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'hug', vertical: 'fixed' },
          },
        },
      }),
      id: 'parent',
    };
    graph.addNode(parent);
    graph.moveNode('a', 'parent');
    const t = new TransformInteraction(ctx);
    const event = {
      ...ptr('pointerdown', 200, 90, { altKey: true }),
      detail: 2,
    } as PointerEvent;
    expect(t.onPointerDown(event, { x: 200, y: 90 }, RECT)).toBe(true);
    expect(graph.getNode('a')?.components.layoutChild?.sizing.horizontal).toBe(
      'fill',
    );
    expect(
      graph.getNode('parent')?.components.children?.flexLayout?.sizing
        .horizontal,
    ).toBe('fixed');
  });

  it('Alt double click leaves a top-level auto-layout frame unchanged', () => {
    const { ctx, graph } = setup();
    graph.updateNode('a', { type: 'frame' });
    graph.updateComponent('a', 'children', { flexLayout: DEFAULT_FLEX_LAYOUT });
    const before = graph.getVersion();
    const t = new TransformInteraction(ctx);
    t.onPointerDown(
      {
        ...ptr('pointerdown', 200, 90, { altKey: true }),
        detail: 2,
      } as PointerEvent,
      { x: 200, y: 90 },
      RECT,
    );
    expect(graph.getVersion()).toBe(before);
  });

  it.each(['absolute', 'wrapped-cross', 'locked'] as const)(
    'rejects %s Fill gestures',
    (kind) => {
      const { ctx, graph } = setup();
      graph.addNode({
        ...createNode('frame', {
          transform: { width: 320, height: 200 },
          children: {
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              wrap: kind === 'wrapped-cross',
            },
          },
          appearance: { locked: kind === 'locked' },
        }),
        id: 'parent',
      });
      graph.moveNode('a', 'parent');
      if (kind === 'absolute')
        graph.updateComponent('a', 'layoutChild', {
          participation: 'absolute',
        });
      const vertical = kind === 'wrapped-cross';
      const point = vertical ? { x: 150, y: 130 } : { x: 200, y: 90 };
      const before = graph.getVersion();
      new TransformInteraction(ctx).onPointerDown(
        {
          ...ptr('pointerdown', point.x, point.y, { altKey: true }),
          detail: 2,
        } as PointerEvent,
        point,
        RECT,
      );
      expect(graph.getVersion()).toBe(before);
    },
  );

  it('Shift constrains aspect ratio (proportional resize from se corner)', () => {
    const { ctx, getPresence } = setup();
    const t = new TransformInteraction(ctx);
    // Grab the se corner at world (200,130).
    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    // Drag +100 x, +0 y WITHOUT shift → free resize: width 200, height 80.
    t.onPointerMove(ptr('pointermove', 300, 130), { x: 300, y: 130 }, RECT);
    const free = getPresence()!.overrides.get('a')!.transform!;
    expect(free.width).toBe(200);
    expect(free.height).toBe(80);

    // Same drag WITH Shift projects (200, 80) onto the 100:80 diagonal.
    // Factor 66/41 rounds to 161×129 under the transform write policy.
    t.onPointerMove(
      ptr('pointermove', 300, 130, { shiftKey: true }),
      { x: 300, y: 130 },
      RECT,
    );
    const prop = getPresence()!.overrides.get('a')!.transform!;
    expect(prop.width).toBe(161);
    expect(prop.height).toBe(129);
  });

  it('Alt resizes from the center (opposite edge moves too)', () => {
    const { ctx, getPresence } = setup();
    const t = new TransformInteraction(ctx);
    // Grab the e handle at world (200,90).
    t.onPointerDown(ptr('pointerdown', 200, 90), { x: 200, y: 90 }, RECT);
    // Drag +40 x WITHOUT alt → width 140, x unchanged at 100.
    t.onPointerMove(ptr('pointermove', 240, 90), { x: 240, y: 90 }, RECT);
    const free = getPresence()!.overrides.get('a')!.transform!;
    expect(free.width).toBe(140);
    expect(free.x).toBe(100);

    // Same drag WITH alt → symmetric: both edges move, width grows by 2×40 = 80
    // → width 180, x shifts left to keep center fixed (100 - 40 = 60).
    t.onPointerMove(
      ptr('pointermove', 240, 90, { altKey: true }),
      { x: 240, y: 90 },
      RECT,
    );
    const sym = getPresence()!.overrides.get('a')!.transform!;
    expect(sym.width).toBe(180);
    expect(sym.x).toBe(60);
  });
});

describe('TransformInteraction rotate modifiers', () => {
  it('Shift snaps rotation to 15° increments', () => {
    const { ctx, getPresence } = setup();
    const t = new TransformInteraction(ctx);
    // Grab the rotation band beyond the resize reach at the NW corner.
    const start = rotationControlScreenPoint({
      pos: { x: 100, y: 50 },
      outX: -Math.SQRT1_2,
      outY: -Math.SQRT1_2,
    });
    expect(
      t.onPointerDown(ptr('pointerdown', start.x, start.y), start, RECT),
    ).toBe(true);
    // Node center is (150,90). Rotate to a
    // cursor that yields ~20° of delta WITHOUT shift → unsnapped (not a multiple
    // of 15). WITH shift it snaps to the nearest 15° multiple.
    // Place the cursor straight left of center for a clean angle.
    t.onPointerMove(ptr('pointermove', 60, 96), { x: 60, y: 96 }, RECT);
    const free = getPresence()!.overrides.get('a')!.transform!.rotation;

    t.onPointerMove(
      ptr('pointermove', 60, 96, { shiftKey: true }),
      { x: 60, y: 96 },
      RECT,
    );
    const snapped = getPresence()!.overrides.get('a')!.transform!.rotation;
    // Snapped rotation must be a multiple of 15°.
    expect(Math.abs(snapped % 15)).toBeLessThan(1e-6);
    // And it differs from the free (unsnapped) value.
    expect(snapped).not.toBe(free);
  });
});

describe('TransformInteraction live mid-gesture modifier recompute (snap without moving)', () => {
  it('consumes physical DOM key edges in either order and restores the default preview', async () => {
    const { ctx, getPresence } = setup();
    const keyboard = new KeyboardEmitter();
    keyboard.start();
    Object.assign(ctx, { keyboard });
    const t = new TransformInteraction(ctx);
    const dispatch = (
      type: 'keydown' | 'keyup',
      key: 'Shift' | 'Alt',
      shiftKey: boolean,
      altKey: boolean,
    ) =>
      window.dispatchEvent(
        new KeyboardEvent(type, {
          key,
          shiftKey,
          altKey,
          bubbles: true,
        }),
      );

    try {
      t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
      t.onPointerMove(ptr('pointermove', 300, 130), { x: 300, y: 130 }, RECT);
      const read = () => getPresence()!.overrides.get('a')!.transform!;
      expect(read()).toMatchObject({ x: 100, y: 50, width: 200, height: 80 });

      dispatch('keydown', 'Alt', false, true);
      expect(read()).toMatchObject({ x: 0, y: 50, width: 300, height: 80 });
      dispatch('keydown', 'Shift', true, true);
      expect(read()).toMatchObject({ x: 39, y: 1, width: 222, height: 178 });
      dispatch('keyup', 'Alt', true, false);
      expect(read()).toMatchObject({ x: 100, y: 50, width: 161, height: 129 });
      dispatch('keyup', 'Shift', false, false);
      expect(read()).toMatchObject({ x: 100, y: 50, width: 200, height: 80 });

      await t.onPointerUp(ptr('pointercancel', 300, 130));
    } finally {
      keyboard.destroy();
    }
  });

  it('Shift keydown mid-resize recomputes to proportional WITHOUT a pointer move', () => {
    const { ctx, getPresence, fireKeydown } = setup();
    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    // Free drag to the se: width 200, height 80.
    t.onPointerMove(ptr('pointermove', 300, 130), { x: 300, y: 130 }, RECT);
    expect(getPresence()!.overrides.get('a')!.transform!.height).toBe(80);

    // Press Shift WITHOUT moving the pointer → recompute to proportional.
    fireKeydown({
      key: 'Shift',
      shiftKey: true,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
    });
    expect(getPresence()!.overrides.get('a')!.transform!.height).toBe(129);
  });

  it('Shift keyup mid-resize recomputes back to free WITHOUT a pointer move', () => {
    const { ctx, getPresence, fireKeyup } = setup();
    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 200, 130), { x: 200, y: 130 }, RECT);
    // Drag WITH shift held → proportional (height 129).
    t.onPointerMove(
      ptr('pointermove', 300, 130, { shiftKey: true }),
      { x: 300, y: 130 },
      RECT,
    );
    expect(getPresence()!.overrides.get('a')!.transform!.height).toBe(129);

    // Release Shift WITHOUT moving the pointer. The keyup event reports
    // shiftKey:false — the old code's `isKey(e, 'shift')` went false and the
    // physical 'Shift' key was filtered out, so NO recompute fired and the
    // proportional lock stuck. It must now recompute back to free (height 80).
    fireKeyup({
      key: 'Shift',
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
    });
    expect(getPresence()!.overrides.get('a')!.transform!.height).toBe(80);
  });

  it('Alt keyup mid-resize recomputes back to corner-anchored WITHOUT a pointer move', () => {
    const { ctx, getPresence, fireKeyup } = setup();
    const t = new TransformInteraction(ctx);
    t.onPointerDown(ptr('pointerdown', 200, 90), { x: 200, y: 90 }, RECT);
    // Drag WITH alt held → symmetric (x 60, width 180).
    t.onPointerMove(
      ptr('pointermove', 240, 90, { altKey: true }),
      { x: 240, y: 90 },
      RECT,
    );
    expect(getPresence()!.overrides.get('a')!.transform!.x).toBe(60);

    // Release Alt without moving → recompute back to corner-anchored (x 100).
    fireKeyup({
      key: 'Alt',
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
    });
    expect(getPresence()!.overrides.get('a')!.transform!.x).toBe(100);
  });
});
