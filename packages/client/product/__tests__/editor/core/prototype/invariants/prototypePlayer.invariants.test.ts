import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  advancePrototype,
  clickPrototype,
  MAX_PROTOTYPE_HISTORY,
  startPrototype,
  type PrototypePlayerState,
} from '@/features/editor/core/prototype/prototypePlayer';
import type { PrototypeInteraction } from '@repo/engine/nodes';
import { isPrototypeScreen } from '@/features/editor/core/prototype/prototypeTypes';
import { ValueScene } from '../_prototypeScene';

/**
 * Random pages of screens (each with a few interactive children) and random
 * click / time sequences: whatever happens, the player's history, overlay
 * stack, transition and timers stay consistent with each other and with the
 * page.
 */

const SCREENS = ['s0', 's1', 's2', 's3'];
const TARGETS = [...SCREENS, 'missing', 's0-child0'];

const transition = fc.record({
  kind: fc.constantFrom('instant', 'dissolve', 'slide-in', 'push' as const),
  direction: fc.option(
    fc.constantFrom('left', 'right', 'up', 'down' as const),
    {
      nil: undefined,
    },
  ),
  durationMs: fc.integer({ min: 0, max: 500 }),
  easing: fc.constantFrom(
    'linear',
    'ease-in',
    'ease-out',
    'ease-in-out' as const,
  ),
});

const action: fc.Arbitrary<PrototypeInteraction['action']> = fc.oneof(
  fc.record({
    kind: fc.constant('navigate' as const),
    frameId: fc.constantFrom(...TARGETS),
    transition,
  }),
  fc.constant({ kind: 'back' as const }),
  fc.record({
    kind: fc.constant('open-overlay' as const),
    frameId: fc.constantFrom(...TARGETS),
    position: fc.constantFrom('center', 'top', 'bottom' as const),
    closeOnOutsideClick: fc.boolean(),
    transition,
  }),
  fc.constant({ kind: 'close-overlay' as const }),
);

const interaction: fc.Arbitrary<PrototypeInteraction> = fc.record({
  id: fc.uuid(),
  trigger: fc.oneof(
    fc.constant({ kind: 'click' as const }),
    fc.record({
      kind: fc.constant('after-delay' as const),
      delayMs: fc.integer({ min: 0, max: 2000 }),
    }),
  ),
  action,
});

const nodeInteractions = fc.array(interaction, { maxLength: 3 });

const page = fc.record({
  screens: fc.array(nodeInteractions, { minLength: 4, maxLength: 4 }),
  children: fc.array(fc.array(nodeInteractions, { maxLength: 2 }), {
    minLength: 4,
    maxLength: 4,
  }),
});

type Step =
  | {
      readonly kind: 'click';
      readonly target: string | null;
      readonly dt: number;
    }
  | { readonly kind: 'wait'; readonly dt: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    kind: fc.constant('click' as const),
    target: fc.option(
      fc.constantFrom(
        ...SCREENS,
        ...SCREENS.flatMap((s) => [`${s}-child0`, `${s}-child1`]),
      ),
      { nil: null },
    ),
    dt: fc.integer({ min: 0, max: 400 }),
  }),
  fc.record({
    kind: fc.constant('wait' as const),
    dt: fc.integer({ min: 0, max: 3000 }),
  }),
);

function build(spec: {
  screens: PrototypeInteraction[][];
  children: PrototypeInteraction[][][];
}): ValueScene {
  const scene = new ValueScene();
  SCREENS.forEach((id, i) => {
    scene.add(id, {
      prototype: spec.screens[i]!.length
        ? { interactions: spec.screens[i]! }
        : undefined,
    });
    spec.children[i]!.forEach((list, c) =>
      scene.add(`${id}-child${c}`, {
        type: 'rect',
        parentId: id,
        prototype: list.length ? { interactions: list } : undefined,
      }),
    );
  });
  return scene;
}

function checkConsistent(state: PrototypePlayerState, scene: ValueScene) {
  expect(isPrototypeScreen(scene.getNode(state.screen.frameId))).toBe(true);
  const overlayIds = state.overlays.map((overlay) => overlay.frameId);
  expect(new Set(overlayIds).size).toBe(overlayIds.length);
  expect(overlayIds).not.toContain(state.screen.frameId);
  for (const id of overlayIds)
    expect(isPrototypeScreen(scene.getNode(id))).toBe(true);
  for (const entry of state.history) expect(SCREENS).toContain(entry.frameId);
  expect(state.history.length).toBeLessThanOrEqual(MAX_PROTOTYPE_HISTORY);

  const live = new Set([state.screen.seq, ...state.overlays.map((o) => o.seq)]);
  expect(live.size).toBe(1 + state.overlays.length);
  for (const seq of live) expect(seq).toBeLessThan(state.nextSeq);
  for (const timer of state.timers) expect(live.has(timer.ownerSeq)).toBe(true);
  if (state.transition) {
    expect(live.has(state.transition.seq)).toBe(true);
    expect(state.transition.durationMs).toBeGreaterThan(0);
    if (state.transition.target === 'screen')
      expect(state.transition.seq).toBe(state.screen.seq);
  }
}

it.prop([page, fc.array(step, { maxLength: 40 })], { numRuns: 300 })(
  'history, overlays, transition and timers stay consistent',
  (spec, steps) => {
    const scene = build(spec);
    let now = 0;
    let state = startPrototype(scene, 's0', now)!;
    checkConsistent(state, scene);
    for (const s of steps) {
      now += s.dt;
      const before = state;
      state =
        s.kind === 'click'
          ? clickPrototype(state, scene, s.target, now)
          : advancePrototype(state, scene, now);
      checkConsistent(state, scene);
      // One input moves history by at most one screen in either direction,
      // unless due timers fired along the way.
      if (s.kind === 'click' && before.timers.every((t) => t.dueAt > now))
        expect(
          Math.abs(state.history.length - before.history.length),
        ).toBeLessThanOrEqual(1);
      // Settling is idempotent: once nothing is due, advancing to the same
      // instant again changes nothing. (A zero-delay cycle that hit the
      // per-advance firing cap is still due, by design.)
      if (state.timers.every((t) => t.dueAt > now))
        expect(advancePrototype(state, scene, now)).toBe(state);
    }
  },
);
