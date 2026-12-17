import { describe, expect, it } from 'vitest';
import {
  createPrototypeInteraction,
  DEFAULT_PROTOTYPE_TRANSITION,
  diagnosePrototypeInteraction,
  MAX_PROTOTYPE_DELAY_MS,
  MAX_PROTOTYPE_DURATION_MS,
  MAX_PROTOTYPE_FLOW_NAME_LENGTH,
  MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
  prototypeActionTarget,
  remapPrototypeTargets,
  repairPrototypeComponent,
  validatePrototypeComponent,
  type PrototypeComponent,
  type PrototypeInteraction,
} from '../../src/nodes/prototype';
import { cloneNode } from '../../src/nodes/clone';
import { createNode } from '../../src/nodes/factory';
import {
  canNodeTypeCarryComponent,
  NODE_TYPES,
} from '../../src/nodes/typeConfig';
import {
  componentFieldTarget,
  createInstanceNode,
  resolvePropertyAvailability,
} from '../../src/nodes';
import { nodeSceneTarget } from '../../src/scene';

const toHome: PrototypeInteraction = {
  id: 'a',
  trigger: { kind: 'click' },
  action: {
    kind: 'navigate',
    frameId: 'home',
    transition: {
      kind: 'slide-in',
      direction: 'left',
      durationMs: 300,
      easing: 'ease-out',
    },
  },
};
const sheet: PrototypeInteraction = {
  id: 'b',
  trigger: { kind: 'after-delay', delayMs: 1500 },
  action: {
    kind: 'open-overlay',
    frameId: 'sheet',
    position: 'bottom',
    closeOnOutsideClick: true,
    transition: DEFAULT_PROTOTYPE_TRANSITION,
  },
};
const back: PrototypeInteraction = {
  id: 'c',
  trigger: { kind: 'click' },
  action: { kind: 'back' },
};
const close: PrototypeInteraction = {
  id: 'd',
  trigger: { kind: 'click' },
  action: { kind: 'close-overlay' },
};

describe('prototype component validation', () => {
  it('accepts a canonical component unchanged, as a fresh copy', () => {
    const value: PrototypeComponent = {
      interactions: [toHome, sheet, back, close],
      flowStart: { name: 'Onboarding' },
    };
    const result = repairPrototypeComponent(value);
    expect(result.repairs).toEqual([]);
    expect(result.component).toEqual(value);
    expect(result.component).not.toBe(value);
    expect(result.component!.interactions[0]).not.toBe(toHome);
  });

  it('reads an empty component as no component', () => {
    expect(validatePrototypeComponent({ interactions: [] })).toBeNull();
    expect(repairPrototypeComponent({ interactions: [] }).repairs).toEqual([]);
    expect(
      validatePrototypeComponent({
        interactions: [],
        flowStart: { name: 'Main' },
      }),
    ).toEqual({
      interactions: [],
      flowStart: { name: 'Main' },
    });
  });

  it.each([
    null,
    undefined,
    1,
    'x',
    [],
    new Map(),
    Object.create({ interactions: [] }),
  ])(
    'refuses a value that is not a plain object without throwing (%#)',
    (value) => {
      expect(repairPrototypeComponent(value)).toEqual({
        component: null,
        repairs: [{ field: 'component', message: 'not an object' }],
      });
    },
  );

  it('survives throwing getters and proxy traps', () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('untrusted');
        },
      },
    );
    expect(repairPrototypeComponent(hostile).component).toBeNull();
    const getter = Object.defineProperty({}, 'interactions', {
      enumerable: true,
      get() {
        throw new Error('untrusted');
      },
    });
    expect(repairPrototypeComponent(getter).component).toBeNull();
  });

  it.each<[string, unknown, RegExp]>([
    ['unknown key', { ...toHome, extra: 1 }, /unknown key "extra"/],
    ['missing id', { ...toHome, id: '' }, /id must be/],
    ['long id', { ...toHome, id: 'x'.repeat(257) }, /id must be/],
    ['bad trigger', { ...toHome, trigger: { kind: 'hover' } }, /trigger\.kind/],
    [
      'delay not a number',
      { ...toHome, trigger: { kind: 'after-delay', delayMs: Number.NaN } },
      /delayMs/,
    ],
    [
      'bad action',
      { ...toHome, action: { kind: 'scroll-to' } },
      /action\.kind/,
    ],
    [
      'empty target',
      { ...toHome, action: { ...toHome.action, frameId: '' } },
      /frameId/,
    ],
    [
      'bad transition kind',
      {
        ...toHome,
        action: {
          ...toHome.action,
          transition: { ...DEFAULT_PROTOTYPE_TRANSITION, kind: 'smart' },
        },
      },
      /transition\.kind/,
    ],
    [
      'bad easing',
      {
        ...toHome,
        action: {
          ...toHome.action,
          transition: { ...DEFAULT_PROTOTYPE_TRANSITION, easing: 'spring' },
        },
      },
      /easing/,
    ],
    [
      'bad position',
      { ...sheet, action: { ...sheet.action, position: 'left' } },
      /position/,
    ],
    [
      'missing outside-click',
      { ...sheet, action: { ...sheet.action, closeOnOutsideClick: 'yes' } },
      /closeOnOutsideClick/,
    ],
    [
      'extra key on back',
      { ...back, action: { kind: 'back', frameId: 'x' } },
      /unknown key "frameId"/,
    ],
  ])(
    'drops an interaction with %s, saying why',
    (_label, interaction, reason) => {
      const result = repairPrototypeComponent({
        interactions: [interaction, back],
      });
      expect(result.component).toEqual({ interactions: [back] });
      expect(result.repairs).toHaveLength(1);
      expect(result.repairs[0]).toMatchObject({
        field: 'interactions',
        index: 0,
        dropped: true,
      });
      expect(result.repairs[0]!.message).toMatch(reason);
      const diagnosed = diagnosePrototypeInteraction(interaction);
      expect(diagnosed.ok).toBe(false);
    },
  );

  it('clamps durations and delays into range, reporting each clamp', () => {
    const result = repairPrototypeComponent({
      interactions: [
        {
          ...toHome,
          action: {
            ...toHome.action,
            transition: { ...DEFAULT_PROTOTYPE_TRANSITION, durationMs: 99_999 },
          },
        },
        { ...sheet, trigger: { kind: 'after-delay', delayMs: -5 } },
      ],
    });
    expect(result.component!.interactions.map((i) => i.action)).toMatchObject([
      { transition: { durationMs: MAX_PROTOTYPE_DURATION_MS } },
      {},
    ]);
    expect(result.component!.interactions[1]!.trigger).toEqual({
      kind: 'after-delay',
      delayMs: 0,
    });
    expect(result.repairs.map((r) => [r.index, r.dropped ?? false])).toEqual([
      [0, false],
      [1, false],
    ]);
    expect(
      validatePrototypeComponent({
        interactions: [
          {
            ...sheet,
            trigger: {
              kind: 'after-delay',
              delayMs: MAX_PROTOTYPE_DELAY_MS + 1,
            },
          },
        ],
      })!.interactions[0]!.trigger,
    ).toEqual({ kind: 'after-delay', delayMs: MAX_PROTOTYPE_DELAY_MS });
  });

  it('keeps a direction only where the transition reads one', () => {
    const dissolve = {
      ...toHome,
      action: {
        ...toHome.action,
        transition: {
          kind: 'dissolve',
          direction: 'up',
          durationMs: 200,
          easing: 'linear',
        },
      },
    };
    const result = repairPrototypeComponent({ interactions: [dissolve] });
    expect(result.component!.interactions[0]!.action).toEqual({
      kind: 'navigate',
      frameId: 'home',
      transition: { kind: 'dissolve', durationMs: 200, easing: 'linear' },
    });
    expect(result.repairs).toHaveLength(1);
    // A slide without a direction is valid: the reader picks the default.
    const slide = {
      ...toHome,
      action: {
        ...toHome.action,
        transition: { kind: 'push', durationMs: 200, easing: 'linear' },
      },
    };
    expect(repairPrototypeComponent({ interactions: [slide] }).repairs).toEqual(
      [],
    );
  });

  it('drops a repeated id and everything past the cap', () => {
    const many = Array.from(
      { length: MAX_PROTOTYPE_INTERACTIONS_PER_NODE + 2 },
      (_, i) => ({ ...back, id: `i${i}` }),
    );
    const result = repairPrototypeComponent({
      interactions: [back, { ...close, id: 'c' }, ...many],
    });
    expect(result.component!.interactions).toHaveLength(
      MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
    );
    expect(result.component!.interactions[0]).toEqual(back);
    expect(result.repairs[0]).toMatchObject({
      index: 1,
      id: 'c',
      dropped: true,
      message: 'duplicate id "c"',
    });
    expect(result.repairs.filter((r) => r.dropped)).toHaveLength(4);
  });

  it('trims the flow name and drops an empty or long one', () => {
    expect(
      repairPrototypeComponent({
        interactions: [],
        flowStart: { name: '  Main  ' },
      }),
    ).toEqual({
      component: { interactions: [], flowStart: { name: 'Main' } },
      repairs: [{ field: 'flowStart', message: 'name was trimmed' }],
    });
    for (const name of [
      '   ',
      'x'.repeat(MAX_PROTOTYPE_FLOW_NAME_LENGTH + 1),
      3,
    ]) {
      const result = repairPrototypeComponent({
        interactions: [back],
        flowStart: { name },
      });
      expect(result.component).toEqual({ interactions: [back] });
      expect(result.repairs[0]).toMatchObject({
        field: 'flowStart',
        dropped: true,
      });
    }
  });

  it('reports unknown component keys and a missing interaction list', () => {
    const result = repairPrototypeComponent({
      flowStart: { name: 'Main' },
      extra: true,
    });
    expect(result.component).toEqual({
      interactions: [],
      flowStart: { name: 'Main' },
    });
    expect(result.repairs.map((r) => r.message)).toEqual([
      'unknown key "extra"',
      'interactions is missing',
    ]);
  });

  it('treats a key holding undefined as absent', () => {
    expect(
      repairPrototypeComponent({ interactions: [back], flowStart: undefined }),
    ).toEqual({
      component: { interactions: [back] },
      repairs: [],
    });
  });
});

describe('prototype helpers', () => {
  it('mints an interaction with a fresh id and nothing shared', () => {
    const transition = { ...DEFAULT_PROTOTYPE_TRANSITION };
    const a = createPrototypeInteraction({
      trigger: { kind: 'click' },
      action: { kind: 'navigate', frameId: 'f', transition },
    });
    const b = createPrototypeInteraction({
      trigger: { kind: 'click' },
      action: { kind: 'back' },
    });
    expect(a.id).not.toBe(b.id);
    expect(a.action).toEqual({ kind: 'navigate', frameId: 'f', transition });
    expect((a.action as { transition: unknown }).transition).not.toBe(
      transition,
    );
    expect(validatePrototypeComponent({ interactions: [a, b] })).toEqual({
      interactions: [a, b],
    });
  });

  it('names the target of the actions that open a screen', () => {
    expect(
      [toHome, sheet, back, close].map((i) => prototypeActionTarget(i.action)),
    ).toEqual(['home', 'sheet', null, null]);
  });

  it('remaps only the targets it is told about and keeps identity otherwise', () => {
    const component: PrototypeComponent = {
      interactions: [toHome, sheet, back],
    };
    expect(remapPrototypeTargets(component, () => undefined)).toBe(component);
    const remapped = remapPrototypeTargets(component, (id) =>
      id === 'home' ? 'home-copy' : undefined,
    );
    expect(
      remapped.interactions.map((i) => prototypeActionTarget(i.action)),
    ).toEqual(['home-copy', 'sheet', null]);
    expect(remapped.interactions[1]).toBe(sheet);
    expect(component.interactions[0]).toBe(toHome);
  });

  it('gives every cloned interaction a fresh id and shares nothing with the source', () => {
    const source = createNode('rect', {
      prototype: { interactions: [toHome, back], flowStart: { name: 'Main' } },
    });
    for (const mode of ['independent', 'variant'] as const) {
      const copy = cloneNode(source, mode).components.prototype!;
      expect(copy.flowStart).toEqual({ name: 'Main' });
      expect(copy.interactions.map((i) => i.id)).not.toContain('a');
      expect(copy.interactions.map((i) => i.action)).toEqual([
        toHome.action,
        back.action,
      ]);
      expect(copy.interactions[0]!.action).not.toBe(toHome.action);
    }
    expect(
      cloneNode(createNode('rect'), 'independent').components,
    ).not.toHaveProperty('prototype');
  });
});

describe('prototype component registration', () => {
  it('lets every node type but slice carry a prototype', () => {
    for (const type of NODE_TYPES) {
      expect(canNodeTypeCarryComponent(type, 'prototype')).toBe(
        type !== 'slice',
      );
    }
  });

  it('is edited through a property target, read-only on instance layers', () => {
    const target = componentFieldTarget('prototype', ['interactions']);
    const rect = createNode('rect');
    expect(
      resolvePropertyAvailability({
        property: target,
        targets: [{ node: rect, target: nodeSceneTarget(rect.id) }],
      }),
    ).toEqual({ supported: true, decision: { enabled: true } });
    const slice = createNode('slice');
    expect(
      resolvePropertyAvailability({
        property: target,
        targets: [{ node: slice, target: nodeSceneTarget(slice.id) }],
      }).supported,
    ).toBe(false);
    const layer = {
      node: createNode('rect'),
      target: { kind: 'instance-layer', instanceId: 'i', layerPath: [] },
    } as const;
    expect(
      resolvePropertyAvailability({ property: target, targets: [layer] }),
    ).toEqual({
      supported: true,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    });
    const root = createInstanceNode({
      transform: rect.components.transform,
      componentSetId: 's',
      variantId: 'v',
    });
    expect(
      resolvePropertyAvailability({
        property: componentFieldTarget('prototype', ['flowStart']),
        targets: [{ node: root, target: nodeSceneTarget(root.id) }],
      }).supported,
    ).toBe(true);
  });
});
