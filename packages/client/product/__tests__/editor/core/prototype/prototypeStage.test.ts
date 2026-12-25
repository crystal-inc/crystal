import { describe, expect, it } from 'vitest';
import { easeProgress } from '@/features/editor/core/prototype/prototypeEasing';
import { resolvePrototypeFlow } from '@/features/editor/core/prototype/prototypeFlow';
import {
  advancePrototype,
  backPrototype,
  clickPrototype,
  startPrototype,
} from '@/features/editor/core/prototype/prototypePlayer';
import { composePrototypeStage } from '@/features/editor/core/prototype/prototypeStage';
import type { PrototypeTransition } from '@repo/engine/nodes';
import {
  ValueScene,
  click,
  interactions,
  navigateTo,
  openOverlay,
} from './_prototypeScene';

const timed = (
  kind: PrototypeTransition['kind'],
  direction?: PrototypeTransition['direction'],
): PrototypeTransition => ({
  kind,
  direction,
  durationMs: 100,
  easing: 'linear',
});

function sceneWith(action: Parameters<typeof click>[0]) {
  return new ValueScene()
    .add('home', { x: 1000, y: 500, width: 400, height: 800 })
    .add('go', { parentId: 'home', prototype: interactions(click(action)) })
    .add('next', { x: -3000, y: 40, width: 400, height: 900 })
    .add('sheet', { x: 9000, y: 9000, width: 400, height: 200 });
}

function layer(frame: ReturnType<typeof composePrototypeStage>, id: string) {
  return frame!.layers.find((l) => l.kind === 'node' && l.id === id);
}

describe('composePrototypeStage', () => {
  it('places the current screen on the flow start, wherever it sits on the page', () => {
    const s = sceneWith(navigateTo('next'));
    const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
    const frame = composePrototypeStage(state, s, 0)!;
    expect(frame.stage).toEqual({ x: 1000, y: 500, width: 400, height: 900 });
    expect(frame.layers).toEqual([
      { kind: 'node', id: 'next', x: 0, y: 0, opacity: 1 },
    ]);
  });

  it('measures the screens and overlays it places, and keeps the stored box of one it cannot', () => {
    const laidOut = (id: string) =>
      id === 'home'
        ? { width: 400, height: 1200 }
        : id === 'sheet'
          ? { width: 300, height: 500 }
          : null;
    const pushed = sceneWith(navigateTo('next', timed('push', 'down')));
    const leaving = clickPrototype(
      startPrototype(pushed, 'home', 0)!,
      pushed,
      'go',
      0,
    );
    // The screen going out is the taller one, once laid out.
    expect(
      composePrototypeStage(leaving, pushed, 50, laidOut)!.stage.height,
    ).toBe(1200);
    expect(
      composePrototypeStage(
        advancePrototype(leaving, pushed, 1000),
        pushed,
        1000,
        laidOut,
      )!.stage.height,
    ).toBe(900);

    const covered = sceneWith(openOverlay('sheet', { position: 'bottom' }));
    const open = clickPrototype(
      startPrototype(covered, 'home', 0)!,
      covered,
      'go',
      0,
    );
    const frame = composePrototypeStage(open, covered, 0, laidOut);
    expect(layer(frame, 'sheet')).toMatchObject({ x: 50, y: 700 });
  });

  it('dissolves the incoming screen over the outgoing one', () => {
    const s = sceneWith(navigateTo('next', timed('dissolve')));
    const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
    const frame = composePrototypeStage(state, s, 25)!;
    expect(frame.layers.map((l) => (l.kind === 'node' ? l.id : l.key))).toEqual(
      ['home', 'next'],
    );
    expect(layer(frame, 'home')).toMatchObject({ x: 0, y: 0, opacity: 1 });
    expect(layer(frame, 'next')).toMatchObject({ opacity: 0.25 });
  });

  it('slides the incoming screen in from the side it names; the outgoing one stays', () => {
    const s = sceneWith(navigateTo('next', timed('slide-in', 'left')));
    const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
    const frame = composePrototypeStage(state, s, 50)!;
    expect(layer(frame, 'next')).toMatchObject({ x: -200, y: 0, opacity: 1 });
    expect(layer(frame, 'home')).toMatchObject({ x: 0, y: 0 });
  });

  it('push moves the outgoing screen away by as much as the incoming one moves in', () => {
    const s = sceneWith(navigateTo('next', timed('push', 'down')));
    const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
    const frame = composePrototypeStage(state, s, 25)!;
    // Stage height is the taller of the two screens, 900.
    expect(layer(frame, 'next')).toMatchObject({ x: 0, y: 675 });
    expect(layer(frame, 'home')).toMatchObject({ x: 0, y: -225 });
  });

  it('settles on the incoming screen alone once the transition ends', () => {
    const s = sceneWith(navigateTo('next', timed('push', 'right')));
    const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
    const frame = composePrototypeStage(state, s, 1000)!;
    expect(layer(frame, 'next')).toMatchObject({ x: 0, y: 0 });
  });

  it.each([
    ['center', 0, 300],
    ['top', 0, 0],
    ['bottom', 0, 600],
  ] as const)(
    'places a %s overlay over the stage, a scrim beneath it',
    (position, x, y) => {
      const s = sceneWith(openOverlay('sheet', { position }));
      const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
      const frame = composePrototypeStage(state, s, 0)!;
      expect(frame.layers).toEqual([
        { kind: 'node', id: 'home', x: 0, y: 0, opacity: 1 },
        { kind: 'scrim', key: expect.any(String), opacity: 1 },
        { kind: 'node', id: 'sheet', x, y, opacity: 1 },
      ]);
    },
  );

  it('fades the scrim in with its overlay', () => {
    const s = sceneWith(
      openOverlay('sheet', {
        position: 'bottom',
        transition: timed('slide-in', 'down'),
      }),
    );
    const state = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
    const frame = composePrototypeStage(state, s, 50)!;
    expect(frame.layers[1]).toMatchObject({ kind: 'scrim', opacity: 0.5 });
    expect(layer(frame, 'sheet')).toMatchObject({ y: 600 + 400 });
  });
});

describe('easeProgress', () => {
  it('pins the ends and orders the curves as CSS does', () => {
    for (const easing of [
      'linear',
      'ease-in',
      'ease-out',
      'ease-in-out',
    ] as const) {
      expect(easeProgress(easing, 0)).toBe(0);
      expect(easeProgress(easing, 1)).toBe(1);
      expect(easeProgress(easing, -1)).toBe(0);
      expect(easeProgress(easing, 2)).toBe(1);
    }
    expect(easeProgress('linear', 0.3)).toBeCloseTo(0.3);
    expect(easeProgress('ease-in', 0.5)).toBeLessThan(0.5);
    expect(easeProgress('ease-out', 0.5)).toBeGreaterThan(0.5);
    expect(easeProgress('ease-in-out', 0.5)).toBeCloseTo(0.5, 5);
    // cubic-bezier(0.42, 0, 1, 1) at x = 0.5 is ≈ 0.3153 (CSS reference value).
    expect(easeProgress('ease-in', 0.5)).toBeCloseTo(0.3153, 3);
  });
});

describe('resolvePrototypeFlow', () => {
  const scene = () =>
    new ValueScene()
      .add('loose')
      .add('a', {
        prototype: { interactions: [], flowStart: { name: 'Onboarding' } },
      })
      .add('b', {
        prototype: { interactions: [], flowStart: { name: 'Checkout' } },
      })
      .add('inB', { type: 'rect', parentId: 'b' })
      .add('inLoose', { type: 'rect', parentId: 'loose' });

  it('prefers the flow start the selection sits on', () => {
    expect(resolvePrototypeFlow(scene(), ['inB'])).toEqual({
      frameId: 'b',
      name: 'Checkout',
    });
  });

  it('falls back to the first flow start on the page', () => {
    expect(resolvePrototypeFlow(scene(), [])).toEqual({
      frameId: 'a',
      name: 'Onboarding',
    });
    expect(resolvePrototypeFlow(scene(), ['inLoose'])).toEqual({
      frameId: 'a',
      name: 'Onboarding',
    });
  });

  it('plays the selected screen when the page has no flow start', () => {
    const s = new ValueScene()
      .add('loose', { name: 'Screen 1' })
      .add('x', { parentId: 'loose' });
    expect(resolvePrototypeFlow(s, ['x'])).toEqual({
      frameId: 'loose',
      name: 'Screen 1',
    });
    expect(resolvePrototypeFlow(s, [])).toBeNull();
  });
});

describe('back plays the arriving transition in reverse', () => {
  /** Navigate home → next with `transition`, let it settle, then go back at t=1000. */
  function backFrom(transition: PrototypeTransition, at: number) {
    const s = sceneWith(navigateTo('next', transition));
    const there = clickPrototype(startPrototype(s, 'home', 0)!, s, 'go', 0);
    const back = backPrototype(there, s, 1000);
    expect(back.screen.frameId).toBe('home');
    return composePrototypeStage(
      advancePrototype(back, s, 1000 + at),
      s,
      1000 + at,
    )!;
  }
  const order = (frame: ReturnType<typeof composePrototypeStage>) =>
    frame!.layers.map((l) => (l.kind === 'node' ? l.id : l.key));

  it('a slide-in slides back out the side it came from, over the screen returned to', () => {
    const frame = backFrom(timed('slide-in', 'left'), 50);
    expect(order(frame)).toEqual(['home', 'next']);
    expect(layer(frame, 'home')).toMatchObject({ x: 0, y: 0, opacity: 1 });
    expect(layer(frame, 'next')).toMatchObject({ x: -200, y: 0, opacity: 1 });
  });

  it('a dissolve fades the leaving screen out over the one returned to', () => {
    const frame = backFrom(timed('dissolve'), 25);
    expect(order(frame)).toEqual(['home', 'next']);
    expect(layer(frame, 'next')).toMatchObject({ opacity: 0.75 });
    expect(layer(frame, 'home')).toMatchObject({ opacity: 1 });
  });

  it('a push runs the other way: both screens move back together', () => {
    // Forward, `down`: the next screen came up from below and home went up.
    const frame = backFrom(timed('push', 'down'), 25);
    expect(layer(frame, 'next')).toMatchObject({ x: 0, y: 225 });
    expect(layer(frame, 'home')).toMatchObject({ x: 0, y: -675 });
  });

  it('settles on the screen returned to alone', () => {
    const frame = backFrom(timed('push', 'right'), 100);
    expect(order(frame)).toEqual(['home']);
    expect(layer(frame, 'home')).toMatchObject({ x: 0, y: 0, opacity: 1 });
  });

  it('an instant arrival goes back instantly', () => {
    const frame = backFrom(
      { kind: 'instant', durationMs: 0, easing: 'linear' },
      0,
    );
    expect(order(frame)).toEqual(['home']);
  });
});
