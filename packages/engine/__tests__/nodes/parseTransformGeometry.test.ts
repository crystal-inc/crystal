import { describe, expect, it } from 'vitest';
import type { TransformComponent } from '../../src/nodes/types';
import { MAX_ABS_SKEW_DEG } from '../../src/geometry/affine';
import {
  parseFinitePoint,
  parseNodeTransformGeometry,
  parseTransformGeometry,
} from '../../src/nodes/parseTransformGeometry';

// Compile-time regression fixture: adding a required TransformComponent field
// must force the complete parser's field ledger to be updated.
const COMPLETE_TRANSFORM_FIELD_FIXTURE = {
  x: true,
  y: true,
  width: true,
  height: true,
  rotation: true,
} satisfies Record<
  Exclude<keyof TransformComponent, 'skew' | 'flipHorizontal'>,
  true
>;
void COMPLETE_TRANSFORM_FIELD_FIXTURE;

const COMPLETE_TRANSFORM = {
  x: 12,
  y: 34,
  width: 100,
  height: 80,
  rotation: 0,
};

function throwingGetter<T extends object>(value: T, field: keyof T): T {
  Object.defineProperty(value, field, {
    enumerable: true,
    get: () => {
      throw new Error(`cannot read ${String(field)}`);
    },
  });
  return value;
}

function throwingDescriptorProxy<T extends object>(value: T): T {
  return new Proxy(value, {
    getOwnPropertyDescriptor: () => {
      throw new Error('cannot inspect descriptor');
    },
  });
}

function throwingGetProxy<T extends object>(value: T): T {
  return new Proxy(value, {
    get: () => {
      throw new Error('cannot read value');
    },
  });
}

/** Call the parser once to verify that the hostile probe returns a typed error. */
function expectRejectedGeometry(read: () => unknown, label: string) {
  let result: unknown;
  try {
    result = read();
  } catch (error) {
    expect.soft({ error }, `${label} unexpectedly threw`).toBeUndefined();
    return;
  }
  expect.soft(result, label).toMatchObject({
    ok: false,
    error: { code: 'invalid-node-geometry' },
  });
}

describe('parseFinitePoint', () => {
  it('rejects invalid numbers and non-numbers in either coordinate', () => {
    const cases = [
      ['x', Number.NaN],
      ['x', Number.POSITIVE_INFINITY],
      ['x', Number.NEGATIVE_INFINITY],
      ['x', '12'],
      ['x', null],
      ['y', Number.NaN],
      ['y', Number.POSITIVE_INFINITY],
      ['y', Number.NEGATIVE_INFINITY],
      ['y', '34'],
      ['y', false],
    ] as const;
    for (const [field, value] of cases) {
      expect
        .soft(
          parseFinitePoint({ x: 12, y: 34, [field]: value }),
          `${field}=${String(value)} (${typeof value})`,
        )
        .toEqual({
          ok: false,
          error: {
            code: 'invalid-node-geometry',
            message: expect.any(String),
          },
        });
    }
  });

  it('reads each coordinate once and returns canonical own numeric fields', () => {
    let xReads = 0;
    let yReads = 0;
    const point = {};
    Object.defineProperties(point, {
      x: {
        enumerable: true,
        get: () => {
          xReads += 1;
          return xReads === 1 ? 12 : Number.NaN;
        },
      },
      y: {
        enumerable: true,
        get: () => {
          yReads += 1;
          return yReads === 1 ? 34 : Number.POSITIVE_INFINITY;
        },
      },
    });

    const result = parseFinitePoint(point);

    expect(result).toEqual({ ok: true, value: { x: 12, y: 34 } });
    expect(xReads).toBe(1);
    expect(yReads).toBe(1);
    if (result.ok) {
      expect(Object.keys(result.value)).toEqual(['x', 'y']);
      expect(Object.hasOwn(result.value, 'x')).toBe(true);
      expect(Object.hasOwn(result.value, 'y')).toBe(true);
    }
  });

  it('rejects the first invalid getter value after one read', () => {
    let reads = 0;
    const point = { y: 34 };
    Object.defineProperty(point, 'x', {
      enumerable: true,
      get: () => {
        reads += 1;
        return reads === 1 ? Number.NaN : 12;
      },
    });

    expect(parseFinitePoint(point)).toMatchObject({
      ok: false,
      error: { code: 'invalid-node-geometry' },
    });
    expect(reads).toBe(1);
  });

  it('rejects unreadable point data with structured geometry errors', () => {
    const cases = [
      ['throwing own getter', () => throwingGetter({ x: 12, y: 34 }, 'x')],
      [
        'throwing getOwnPropertyDescriptor trap',
        () => throwingDescriptorProxy({ x: 12, y: 34 }),
      ],
      ['throwing get trap', () => throwingGetProxy({ x: 12, y: 34 })],
    ] as const;
    for (const [label, makePoint] of cases) {
      expectRejectedGeometry(() => parseFinitePoint(makePoint()), label);
    }
  });
});

describe('parseTransformGeometry', () => {
  it('rejects unreadable complete transforms with structured geometry errors', () => {
    const cases = [
      [
        'throwing own getter',
        () => throwingGetter({ ...COMPLETE_TRANSFORM }, 'width'),
      ],
      [
        'throwing getOwnPropertyDescriptor trap',
        () => throwingDescriptorProxy({ ...COMPLETE_TRANSFORM }),
      ],
      ['throwing get trap', () => throwingGetProxy({ ...COMPLETE_TRANSFORM })],
    ] as const;
    for (const [label, makeTransform] of cases) {
      expectRejectedGeometry(
        () => parseTransformGeometry(makeTransform(), 'complete'),
        label,
      );
    }
  });

  it('keeps insert-at-point parsing independent from complete-only fields', () => {
    const transform = throwingGetter(
      {
        ...COMPLETE_TRANSFORM,
        x: 12,
      },
      'x',
    );

    expect(parseTransformGeometry(transform, 'insert-at-point')).toEqual({
      ok: true,
      value: { width: 100, height: 80, rotation: 0 },
    });
    expect(parseTransformGeometry(transform, 'complete')).toMatchObject({
      ok: false,
      error: { code: 'invalid-node-geometry' },
    });
  });

  it('carries an optional skew through both modes', () => {
    const transform = { ...COMPLETE_TRANSFORM, skew: 30 };

    expect(parseTransformGeometry(transform, 'complete')).toEqual({
      ok: true,
      value: transform,
    });
    expect(parseTransformGeometry(transform, 'insert-at-point')).toEqual({
      ok: true,
      value: { width: 100, height: 80, rotation: 0, skew: 30 },
    });
  });

  it('rejects malformed authored skews and both signs of the singular boundary', () => {
    for (const skew of [
      '30',
      Number.NaN,
      Number.POSITIVE_INFINITY,
      undefined,
    ]) {
      expectRejectedGeometry(
        () =>
          parseTransformGeometry({ ...COMPLETE_TRANSFORM, skew }, 'complete'),
        `complete: ${String(skew)} (${typeof skew})`,
      );
    }
    const singularSkews = [
      MAX_ABS_SKEW_DEG,
      -MAX_ABS_SKEW_DEG,
      MAX_ABS_SKEW_DEG + 30,
      -(MAX_ABS_SKEW_DEG + 30),
    ];
    for (const skew of singularSkews) {
      const transform = { ...COMPLETE_TRANSFORM, skew };
      expectRejectedGeometry(
        () => parseTransformGeometry(transform, 'complete'),
        `complete: ${skew}`,
      );
      expectRejectedGeometry(
        () => parseTransformGeometry(transform, 'insert-at-point'),
        `insert-at-point: ${skew}`,
      );
    }
  });

  it('accepts a skew just inside the singular boundary', () => {
    const skew = MAX_ABS_SKEW_DEG - 0.001;

    expect(
      parseTransformGeometry({ ...COMPLETE_TRANSFORM, skew }, 'complete'),
    ).toEqual({
      ok: true,
      value: { ...COMPLETE_TRANSFORM, skew },
    });
  });

  it('inspects the optional skew descriptor exactly once', () => {
    let descriptorReads = 0;
    const transform = new Proxy(
      { ...COMPLETE_TRANSFORM, skew: 30 },
      {
        getOwnPropertyDescriptor: (target, field) => {
          if (field === 'skew') descriptorReads += 1;
          return Reflect.getOwnPropertyDescriptor(target, field);
        },
      },
    );

    expect(parseTransformGeometry(transform, 'complete')).toEqual({
      ok: true,
      value: { ...COMPLETE_TRANSFORM, skew: 30 },
    });
    expect(descriptorReads).toBe(1);
  });

  it('inspects the optional flip descriptor exactly once', () => {
    let descriptorReads = 0;
    const transform = new Proxy(
      { ...COMPLETE_TRANSFORM, flipHorizontal: true },
      {
        getOwnPropertyDescriptor: (target, field) => {
          if (field === 'flipHorizontal') descriptorReads += 1;
          return Reflect.getOwnPropertyDescriptor(target, field);
        },
      },
    );

    expect(parseTransformGeometry(transform, 'complete')).toEqual({
      ok: true,
      value: { ...COMPLETE_TRANSFORM, flipHorizontal: true },
    });
    expect(descriptorReads).toBe(1);
  });
});

describe('parseNodeTransformGeometry', () => {
  it('captures node/components/transform once and returns canonical overrides', () => {
    let nodeReads = 0;
    let componentsReads = 0;
    let transformReads = 0;
    const components = { opacity: { opacity: 0.5 } };
    Object.defineProperty(components, 'transform', {
      enumerable: true,
      get: () => {
        transformReads += 1;
        return COMPLETE_TRANSFORM;
      },
    });
    const node = { type: 'rect', name: 'Box' };
    Object.defineProperty(node, 'components', {
      enumerable: true,
      get: () => {
        componentsReads += 1;
        return components;
      },
    });
    const input = {};
    Object.defineProperty(input, 'node', {
      enumerable: true,
      get: () => {
        nodeReads += 1;
        return node;
      },
    });

    const result = parseNodeTransformGeometry(input, 'complete');

    expect(nodeReads).toBe(1);
    expect(componentsReads).toBe(1);
    expect(transformReads).toBe(1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.node).toBe(node);
      expect(result.value.components).toBe(components);
      expect(result.value.componentOverrides).toEqual({
        opacity: { opacity: 0.5 },
      });
      expect(result.value.transform).toEqual(COMPLETE_TRANSFORM);
    }
  });

  it('rejects unreadable node and component geometry at their real boundary', () => {
    const cases = [
      [
        'throwing components.transform getter',
        () => {
          const components = {};
          Object.defineProperty(components, 'transform', {
            enumerable: true,
            get: () => {
              throw new Error('cannot read transform');
            },
          });
          return { node: { components } };
        },
      ],
      [
        'throwing node descriptor trap',
        () => ({
          node: new Proxy(
            { components: { transform: COMPLETE_TRANSFORM } },
            {
              getOwnPropertyDescriptor: () => {
                throw new Error('cannot inspect node');
              },
            },
          ),
        }),
      ],
      [
        'throwing node get trap',
        () => ({
          node: new Proxy(
            { components: { transform: COMPLETE_TRANSFORM } },
            {
              get: () => {
                throw new Error('cannot read node');
              },
            },
          ),
        }),
      ],
      [
        'throwing components descriptor trap',
        () => ({
          node: {
            components: new Proxy(
              { transform: COMPLETE_TRANSFORM },
              {
                getOwnPropertyDescriptor: () => {
                  throw new Error('cannot inspect components');
                },
              },
            ),
          },
        }),
      ],
      [
        'throwing components get trap',
        () => ({
          node: {
            components: new Proxy(
              { transform: COMPLETE_TRANSFORM },
              {
                get: () => {
                  throw new Error('cannot read components');
                },
              },
            ),
          },
        }),
      ],
    ] as const;
    for (const [label, makeInput] of cases) {
      expectRejectedGeometry(
        () => parseNodeTransformGeometry(makeInput(), 'complete'),
        label,
      );
    }
  });

  it('does not convert a non-geometry component getter failure into invalid geometry', () => {
    const components = { transform: COMPLETE_TRANSFORM };
    Object.defineProperty(components, 'fills', {
      enumerable: true,
      get: () => {
        throw new Error('cannot read fills');
      },
    });

    expect(() =>
      parseNodeTransformGeometry(
        { node: { type: 'rect', components } },
        'complete',
      ),
    ).toThrow('cannot read fills');
  });
});
