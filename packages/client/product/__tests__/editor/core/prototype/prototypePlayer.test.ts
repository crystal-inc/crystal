import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  advancePrototype,
  backPrototype,
  canGoBackPrototype,
  clickPrototype,
  MAX_PROTOTYPE_HISTORY,
  MIN_AFTER_DELAY_MS,
  nextPrototypeWakeAt,
  prototypeClickOutcome,
  restartPrototype,
  startPrototype,
  type PrototypePlayerState,
} from '@/features/editor/core/prototype/prototypePlayer';
import {
  ValueScene,
  afterDelay,
  click,
  interactions,
  navigateTo,
  openOverlay,
} from './_prototypeScene';

function started(scene: ValueScene, flow = 'home'): PrototypePlayerState {
  const state = startPrototype(scene, flow, 0);
  if (!state) throw new Error('flow did not start');
  return state;
}

describe('startPrototype', () => {
  it('starts on a top-level frame', () => {
    const scene = new ValueScene().add('home');
    const state = started(scene);
    expect(state.screen.frameId).toBe('home');
    expect(state.history).toEqual([]);
    expect(state.overlays).toEqual([]);
    expect(state.transition).toBeNull();
  });

  it('refuses a missing node, a nested frame and a non-frame root', () => {
    const scene = new ValueScene()
      .add('home')
      .add('inner', { parentId: 'home' })
      .add('shape', { type: 'rect' });
    expect(startPrototype(scene, 'missing', 0)).toBeNull();
    expect(startPrototype(scene, 'inner', 0)).toBeNull();
    expect(startPrototype(scene, 'shape', 0)).toBeNull();
  });
});

describe('clicks', () => {
  const scene = () =>
    new ValueScene()
      .add('home')
      .add('button', {
        type: 'rect',
        parentId: 'home',
        prototype: interactions(click(navigateTo('detail'))),
      })
      .add('card', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('about'))),
      })
      .add('label', { type: 'text', parentId: 'card' })
      .add('detail', {
        prototype: undefined,
      })
      .add('back', {
        type: 'rect',
        parentId: 'detail',
        prototype: interactions(click({ kind: 'back' })),
      })
      .add('about');

  it('navigates and pushes history', () => {
    const s = scene();
    const next = clickPrototype(started(s), s, 'button', 10);
    expect(next.screen.frameId).toBe('detail');
    expect(next.history.map((entry) => entry.frameId)).toEqual(['home']);
  });

  it('resolves the nearest ancestor-or-self with a click interaction', () => {
    const s = scene();
    const next = clickPrototype(started(s), s, 'label', 10);
    expect(next.screen.frameId).toBe('about');
  });

  it('uses the first click interaction in list order and ignores after-delay ones', () => {
    const s = new ValueScene()
      .add('home')
      .add('a')
      .add('b')
      .add('button', {
        parentId: 'home',
        prototype: interactions(
          afterDelay(5, navigateTo('b')),
          click(navigateTo('a')),
          click(navigateTo('b')),
        ),
      });
    expect(clickPrototype(started(s), s, 'button', 1).screen.frameId).toBe('a');
  });

  it('a click on nothing, or on a node without interactions, changes nothing', () => {
    const s = scene().add('plain', { type: 'rect', parentId: 'home' });
    const state = started(s);
    expect(clickPrototype(state, s, null, 1)).toBe(state);
    expect(clickPrototype(state, s, 'plain', 1)).toBe(state);
  });

  it('ignores clicks on nodes outside the current screen', () => {
    const s = scene();
    const state = started(s);
    expect(clickPrototype(state, s, 'back', 1)).toBe(state);
  });

  it('back returns to the previous screen and is a no-op at the start', () => {
    const s = scene();
    const detail = clickPrototype(started(s), s, 'button', 1);
    const home = clickPrototype(detail, s, 'back', 2);
    expect(home.screen.frameId).toBe('home');
    expect(home.history).toEqual([]);
    const homeState = started(
      s.add('homeBack', {
        parentId: 'home',
        prototype: interactions(click({ kind: 'back' })),
      }),
    );
    expect(clickPrototype(homeState, s, 'homeBack', 1)).toBe(homeState);
  });

  it('ignores a navigate to a missing frame, a nested frame or a non-frame', () => {
    const s = new ValueScene()
      .add('home')
      .add('nested', { parentId: 'home' })
      .add('shape', { type: 'rect' })
      .add('toMissing', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('gone'))),
      })
      .add('toNested', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('nested'))),
      })
      .add('toShape', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('shape'))),
      });
    const state = started(s);
    for (const id of ['toMissing', 'toNested', 'toShape'])
      expect(clickPrototype(state, s, id, 1)).toBe(state);
  });

  it('navigating to the screen already shown changes nothing', () => {
    const s = new ValueScene().add('home').add('self', {
      parentId: 'home',
      prototype: interactions(click(navigateTo('home'))),
    });
    const state = started(s);
    expect(clickPrototype(state, s, 'self', 1)).toBe(state);
  });

  it('back skips a screen in history that has since been deleted', () => {
    const s = new ValueScene()
      .add('a')
      .add('toB', {
        parentId: 'a',
        prototype: interactions(click(navigateTo('b'))),
      })
      .add('b')
      .add('toC', {
        parentId: 'b',
        prototype: interactions(click(navigateTo('c'))),
      })
      .add('c')
      .add('back', {
        parentId: 'c',
        prototype: interactions(click({ kind: 'back' })),
      });
    let state = started(s, 'a');
    state = clickPrototype(state, s, 'toB', 1);
    state = clickPrototype(state, s, 'toC', 2);
    s.remove('b').remove('toC');
    state = clickPrototype(state, s, 'back', 3);
    expect(state.screen.frameId).toBe('a');
    expect(state.history).toEqual([]);
  });

  it('restart returns to the flow start', () => {
    const s = scene();
    const detail = clickPrototype(started(s), s, 'button', 1);
    const restarted = restartPrototype(detail, s, 5)!;
    expect(restarted.screen.frameId).toBe('home');
    expect(restarted.history).toEqual([]);
  });
});

describe('instances', () => {
  it("runs an instance's own interactions, stored as its root override", () => {
    const s = new ValueScene()
      .add('home')
      .add('chip', {
        parentId: 'home',
        components: {
          instance: { componentSetId: 'set', variantId: 'v' },
          instanceOverrides: {
            properties: [
              {
                layerPath: [],
                property: {
                  kind: 'component-field',
                  component: 'prototype',
                  path: ['interactions'],
                },
                value: { kind: 'value', value: [click(navigateTo('next'))] },
              },
            ],
          },
        },
      })
      .add('next');
    expect(clickPrototype(started(s), s, 'chip', 0).screen.frameId).toBe(
      'next',
    );
  });
});

describe('overlays', () => {
  const scene = (closeOnOutsideClick = true) =>
    new ValueScene()
      .add('home')
      .add('menuButton', {
        parentId: 'home',
        prototype: interactions(
          click(openOverlay('menu', { closeOnOutsideClick })),
        ),
      })
      .add('menu', { width: 40, height: 40 })
      .add('menuItem', {
        parentId: 'menu',
        prototype: interactions(click(navigateTo('detail'))),
      })
      .add('closeButton', {
        parentId: 'menu',
        prototype: interactions(click({ kind: 'close-overlay' })),
      })
      .add('backButton', {
        parentId: 'menu',
        prototype: interactions(click({ kind: 'back' })),
      })
      .add('plain', { parentId: 'menu' })
      .add('detail');

  const opened = (s: ValueScene) =>
    clickPrototype(started(s), s, 'menuButton', 1);

  it('opens over the current screen without changing it', () => {
    const s = scene();
    const state = opened(s);
    expect(state.screen.frameId).toBe('home');
    expect(state.overlays.map((o) => o.frameId)).toEqual(['menu']);
  });

  it('close-overlay and back close the top overlay', () => {
    const s = scene();
    expect(clickPrototype(opened(s), s, 'closeButton', 2).overlays).toEqual([]);
    const backed = clickPrototype(opened(s), s, 'backButton', 2);
    expect(backed.overlays).toEqual([]);
    expect(backed.screen.frameId).toBe('home');
  });

  it('closes on an outside click only when it asks to', () => {
    const closing = scene(true);
    expect(clickPrototype(opened(closing), closing, null, 2).overlays).toEqual(
      [],
    );
    expect(
      clickPrototype(opened(closing), closing, 'menuButton', 2).overlays,
    ).toEqual([]);
    const modal = scene(false);
    const state = opened(modal);
    expect(clickPrototype(state, modal, null, 2)).toBe(state);
    // The screen under a modal overlay does not answer clicks either.
    expect(clickPrototype(state, modal, 'menuButton', 2)).toBe(state);
  });

  it('a click inside the overlay that does nothing keeps it open', () => {
    const s = scene();
    const state = opened(s);
    expect(clickPrototype(state, s, 'plain', 2)).toBe(state);
  });

  it('navigating from inside an overlay replaces the screen and closes overlays', () => {
    const s = scene();
    const state = clickPrototype(opened(s), s, 'menuItem', 2);
    expect(state.screen.frameId).toBe('detail');
    expect(state.overlays).toEqual([]);
    expect(state.history.map((entry) => entry.frameId)).toEqual(['home']);
  });

  it('does not open an overlay twice, the current screen, or a missing frame', () => {
    const s = scene()
      .add('again', {
        parentId: 'menu',
        prototype: interactions(click(openOverlay('menu'))),
      })
      .add('screenAsOverlay', {
        parentId: 'menu',
        prototype: interactions(click(openOverlay('home'))),
      })
      .add('missing', {
        parentId: 'menu',
        prototype: interactions(click(openOverlay('gone'))),
      });
    const state = opened(s);
    for (const id of ['again', 'screenAsOverlay', 'missing'])
      expect(clickPrototype(state, s, id, 2)).toBe(state);
  });

  it('an overlay whose frame is gone closes, and the screen answers clicks again', () => {
    const s = new ValueScene()
      .add('home')
      .add('menuButton', {
        parentId: 'home',
        prototype: interactions(
          click(openOverlay('menu', { closeOnOutsideClick: false })),
        ),
      })
      .add('next', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('detail'))),
      })
      .add('menu', {
        prototype: interactions(afterDelay(500, navigateTo('detail'))),
      })
      .add('detail');
    const state = opened(s);
    s.remove('menu');
    const closed = advancePrototype(state, s, 2);
    expect(closed.overlays).toEqual([]);
    expect(nextPrototypeWakeAt(closed)).toBeNull();
    expect(canGoBackPrototype(closed)).toBe(false);
    expect(clickPrototype(state, s, 'next', 2).screen.frameId).toBe('detail');
  });

  it('reports what a click would do, for the cursor', () => {
    const s = scene();
    const state = opened(s);
    expect(prototypeClickOutcome(state, s, 'closeButton')?.kind).toBe(
      'interaction',
    );
    expect(prototypeClickOutcome(state, s, null)).toEqual({
      kind: 'close-outside',
    });
    expect(prototypeClickOutcome(state, s, 'plain')).toBeNull();
  });
});

describe('after-delay', () => {
  it('fires once the screen holding it has been shown for its delay', () => {
    const s = new ValueScene()
      .add('splash', {
        prototype: interactions(afterDelay(1000, navigateTo('home'))),
      })
      .add('home');
    const state = started(s, 'splash');
    expect(nextPrototypeWakeAt(state)).toBe(1000);
    expect(advancePrototype(state, s, 999)).toBe(state);
    const fired = advancePrototype(state, s, 1000);
    expect(fired.screen.frameId).toBe('home');
    expect(fired.timers).toEqual([]);
    expect(nextPrototypeWakeAt(fired)).toBeNull();
  });

  it('arms interactions anywhere in the shown frame', () => {
    const s = new ValueScene()
      .add('splash')
      .add('group', { parentId: 'splash' })
      .add('deep', {
        type: 'rect',
        parentId: 'group',
        prototype: interactions(afterDelay(20, navigateTo('home'))),
      })
      .add('home');
    expect(advancePrototype(started(s, 'splash'), s, 20).screen.frameId).toBe(
      'home',
    );
  });

  it('arms nothing on a hidden layer or inside one', () => {
    const { appearance } = createTestNode('frame').components;
    const s = new ValueScene()
      .add('splash')
      .add('hidden', {
        parentId: 'splash',
        prototype: interactions(afterDelay(20, navigateTo('home'))),
        components: { appearance: { ...appearance, visible: false } },
      })
      .add('inside', {
        type: 'rect',
        parentId: 'hidden',
        prototype: interactions(afterDelay(20, navigateTo('home'))),
      })
      .add('home');
    expect(nextPrototypeWakeAt(started(s, 'splash'))).toBeNull();
  });

  it('is dropped when its screen is left before it fires', () => {
    const s = new ValueScene()
      .add('a', { prototype: interactions(afterDelay(1000, navigateTo('c'))) })
      .add('toB', {
        parentId: 'a',
        prototype: interactions(click(navigateTo('b'))),
      })
      .add('b')
      .add('c');
    const onB = clickPrototype(started(s, 'a'), s, 'toB', 10);
    expect(advancePrototype(onB, s, 5000).screen.frameId).toBe('b');
  });

  it('an overlay timer goes with its overlay', () => {
    const s = new ValueScene()
      .add('home')
      .add('open', {
        parentId: 'home',
        prototype: interactions(click(openOverlay('toast'))),
      })
      .add('toast', {
        prototype: interactions(afterDelay(100, { kind: 'close-overlay' })),
      });
    const shown = clickPrototype(started(s), s, 'open', 0);
    expect(shown.overlays).toHaveLength(1);
    expect(advancePrototype(shown, s, 100).overlays).toEqual([]);
  });

  it('a zero delay waits one frame, so a showing is on screen before it is replaced', () => {
    const s = new ValueScene()
      .add('splash', {
        prototype: interactions(afterDelay(0, navigateTo('home'))),
      })
      .add('home');
    const state = started(s, 'splash');
    expect(nextPrototypeWakeAt(state)).toBe(MIN_AFTER_DELAY_MS);
    expect(advancePrototype(state, s, 0)).toBe(state);
    expect(advancePrototype(state, s, MIN_AFTER_DELAY_MS).screen.frameId).toBe(
      'home',
    );
  });

  it('a cycle of zero delays advances one frame at a time, never within one instant', () => {
    const s = new ValueScene()
      .add('a', { prototype: interactions(afterDelay(0, navigateTo('b'))) })
      .add('b', { prototype: interactions(afterDelay(0, navigateTo('a'))) });
    let state = started(s, 'a');
    // Repeated advances at the same instant never fire anything.
    for (let i = 0; i < 5; i++)
      expect(advancePrototype(state, s, 0)).toBe(state);
    state = advancePrototype(state, s, MIN_AFTER_DELAY_MS);
    expect(state.screen.frameId).toBe('b');
    expect(state.timers).toHaveLength(1);
    expect(nextPrototypeWakeAt(state)).toBeGreaterThan(MIN_AFTER_DELAY_MS);
  });

  it('history is bounded: an auto-advancing carousel keeps only the newest screens', () => {
    const s = new ValueScene()
      .add('a', { prototype: interactions(afterDelay(100, navigateTo('b'))) })
      .add('b', { prototype: interactions(afterDelay(100, navigateTo('a'))) });
    let state = started(s, 'a');
    for (let t = 100; t <= 100 * (MAX_PROTOTYPE_HISTORY * 3); t += 100)
      state = advancePrototype(state, s, t);
    expect(state.history).toHaveLength(MAX_PROTOTYPE_HISTORY);
    // The newest entry is the screen just left.
    expect(state.history.at(-1)?.frameId).toBe(
      state.screen.frameId === 'a' ? 'b' : 'a',
    );
  });
});

describe('transitions', () => {
  it('a timed transition is active until its duration passes; instant is never active', () => {
    const s = new ValueScene()
      .add('home')
      .add('go', {
        parentId: 'home',
        prototype: interactions(
          click(
            navigateTo('next', {
              kind: 'push',
              direction: 'left',
              durationMs: 300,
              easing: 'linear',
            }),
          ),
        ),
      })
      .add('instant', {
        parentId: 'home',
        prototype: interactions(click(navigateTo('next'))),
      })
      .add('next');
    const pushed = clickPrototype(started(s), s, 'go', 100);
    expect(pushed.transition).toMatchObject({
      kind: 'push',
      direction: 'left',
      fromScreenId: 'home',
      startedAt: 100,
    });
    expect(nextPrototypeWakeAt(pushed)).toBe(400);
    expect(advancePrototype(pushed, s, 399).transition).not.toBeNull();
    expect(advancePrototype(pushed, s, 400).transition).toBeNull();
    expect(clickPrototype(started(s), s, 'instant', 1).transition).toBeNull();
  });

  it('a slide without a direction comes in from the right', () => {
    const s = new ValueScene()
      .add('home')
      .add('go', {
        parentId: 'home',
        prototype: interactions(
          click(
            navigateTo('next', {
              kind: 'slide-in',
              durationMs: 200,
              easing: 'linear',
            }),
          ),
        ),
      })
      .add('next');
    expect(clickPrototype(started(s), s, 'go', 0).transition?.direction).toBe(
      'right',
    );
  });
});

describe("the player's own Back", () => {
  const push = {
    kind: 'push',
    direction: 'left',
    durationMs: 300,
    easing: 'linear',
  } as const;
  const s = () =>
    new ValueScene()
      .add('a')
      .add('toB', {
        parentId: 'a',
        prototype: interactions(click(navigateTo('b', push))),
      })
      .add('b')
      .add('toC', {
        parentId: 'b',
        prototype: interactions(click(navigateTo('c'))),
      })
      .add('c')
      .add('sheet')
      .add('openSheet', {
        parentId: 'c',
        prototype: interactions(click(openOverlay('sheet'))),
      });

  it('closes the top overlay first, then walks back through the screens', () => {
    const scene = s();
    let state = started(scene, 'a');
    expect(canGoBackPrototype(state)).toBe(false);
    state = clickPrototype(state, scene, 'toB', 0);
    state = clickPrototype(state, scene, 'toC', 1000);
    state = clickPrototype(state, scene, 'openSheet', 1001);
    expect(canGoBackPrototype(state)).toBe(true);

    state = backPrototype(state, scene, 1002);
    expect(state.overlays).toEqual([]);
    expect(state.screen.frameId).toBe('c');
    state = backPrototype(state, scene, 1003);
    expect(state.screen.frameId).toBe('b');
    // c came in instantly, so going back from it is instant too.
    expect(state.transition).toBeNull();
    state = backPrototype(state, scene, 1004);
    expect(state.screen.frameId).toBe('a');
    expect(canGoBackPrototype(state)).toBe(false);
    const settled = advancePrototype(state, scene, 2000);
    expect(backPrototype(settled, scene, 2000)).toBe(settled);
  });

  it('replays, reversed, the transition that brought in the screen it leaves', () => {
    const scene = s();
    let state = clickPrototype(started(scene, 'a'), scene, 'toB', 0);
    state = advancePrototype(state, scene, 300);
    state = backPrototype(state, scene, 500);
    expect(state.transition).toMatchObject({
      kind: 'push',
      direction: 'left',
      fromScreenId: 'b',
      reverse: true,
      startedAt: 500,
      seq: state.screen.seq,
    });
  });

  it('remembers how each screen in history arrived, through a back and forward again', () => {
    const scene = s();
    let state = clickPrototype(started(scene, 'a'), scene, 'toB', 0);
    state = clickPrototype(state, scene, 'toC', 400);
    expect(state.history.map((entry) => entry.arrivedBy?.kind ?? null)).toEqual(
      [null, 'push'],
    );
    state = backPrototype(state, scene, 500);
    expect(state.arrivedBy).toMatchObject({ kind: 'push' });
  });
});
