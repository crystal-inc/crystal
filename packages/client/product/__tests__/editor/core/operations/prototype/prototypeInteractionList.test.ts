import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROTOTYPE_DIRECTION,
  DEFAULT_PROTOTYPE_TRANSITION,
  MAX_PROTOTYPE_DELAY_MS,
  MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
  type PrototypeAction,
} from '@repo/engine/nodes';
import {
  createNavigateInteraction,
  normalizePrototypeTransition,
  normalizePrototypeTrigger,
  prototypeActionOfKind,
  prototypeFlowStart,
  prototypeTriggerOfKind,
  withPrototypeInteractionAdded,
  withPrototypeInteractionUpdated,
} from '@/features/editor/core/operations/prototype/prototypeInteractionList';

const slide = {
  kind: 'slide-in',
  direction: 'up',
  durationMs: 400,
  easing: 'linear',
} as const;
const navigate: PrototypeAction = {
  kind: 'navigate',
  frameId: 'a',
  transition: slide,
};

describe('prototypeActionOfKind', () => {
  it('keeps the frame and the transition across navigate and open overlay', () => {
    expect(prototypeActionOfKind('open-overlay', navigate, 'b')).toEqual({
      kind: 'open-overlay',
      frameId: 'a',
      transition: slide,
      position: 'center',
      closeOnOutsideClick: true,
    });
  });

  it('drops them for back and close overlay, and takes the fallback frame back', () => {
    const back = prototypeActionOfKind('back', navigate, 'b')!;
    expect(back).toEqual({ kind: 'back' });
    expect(prototypeActionOfKind('navigate', back, 'b')).toEqual({
      kind: 'navigate',
      frameId: 'b',
      transition: DEFAULT_PROTOTYPE_TRANSITION,
    });
    expect(prototypeActionOfKind('navigate', back, null)).toBeNull();
  });
});

describe('prototypeTriggerOfKind', () => {
  it('starts a delay the reader can see, and leaves a chosen one alone', () => {
    const click = { kind: 'click' } as const;
    const delay = prototypeTriggerOfKind('after-delay', click);
    expect(delay).toEqual({ kind: 'after-delay', delayMs: 800 });
    const chosen = { kind: 'after-delay', delayMs: 1200 } as const;
    expect(prototypeTriggerOfKind('after-delay', chosen)).toBe(chosen);
    expect(prototypeTriggerOfKind('click', chosen)).toEqual(click);
  });
});

describe('interaction list', () => {
  it('stops adding at the per-node maximum', () => {
    const full = Array.from(
      { length: MAX_PROTOTYPE_INTERACTIONS_PER_NODE },
      () => createNavigateInteraction('a'),
    );
    expect(
      withPrototypeInteractionAdded(full, createNavigateInteraction('a')),
    ).toBeNull();
  });

  it('clamps a delay and drops a direction that means nothing', () => {
    expect(
      normalizePrototypeTrigger({ kind: 'after-delay', delayMs: -5 }),
    ).toEqual({
      kind: 'after-delay',
      delayMs: 0,
    });
    expect(
      normalizePrototypeTrigger({ kind: 'after-delay', delayMs: 1e9 }),
    ).toEqual({
      kind: 'after-delay',
      delayMs: MAX_PROTOTYPE_DELAY_MS,
    });
    const interaction = createNavigateInteraction('a');
    const [updated] = withPrototypeInteractionUpdated(
      [interaction],
      interaction.id,
      {
        action: { ...navigate, transition: { ...slide, kind: 'dissolve' } },
      },
    )!;
    expect(updated!.action).toMatchObject({
      transition: { kind: 'dissolve', durationMs: 400, easing: 'linear' },
    });
    expect(
      'direction' in (updated!.action as { transition: object }).transition,
    ).toBe(false);
  });

  it('gives a directionless slide the one default direction the player uses', () => {
    expect(DEFAULT_PROTOTYPE_DIRECTION).toBe('right');
    expect(
      normalizePrototypeTransition({
        kind: 'push',
        durationMs: 300,
        easing: 'linear',
      }),
    ).toMatchObject({ direction: DEFAULT_PROTOTYPE_DIRECTION });
  });

  it('trims and caps a flow name, refusing a blank one', () => {
    expect(prototypeFlowStart('  Main ')).toEqual({ name: 'Main' });
    expect(prototypeFlowStart('x'.repeat(200))!.name).toHaveLength(80);
    expect(prototypeFlowStart('   ')).toBeNull();
  });
});
