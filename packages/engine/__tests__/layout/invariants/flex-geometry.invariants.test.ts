import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  DEFAULT_FLEX_LAYOUT,
  canonicalizeFlexState,
  resolveFlexLayout,
  type AuthoredFlexState,
  type FlexGeometry,
} from '../../../src/layout';

function stateWithGeometry(geometry: FlexGeometry): AuthoredFlexState {
  return {
    container: {
      ...DEFAULT_FLEX_LAYOUT,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      geometry: { x: 0, y: 0, width: 100, height: 100 },
    },
    items: [
      {
        id: 'child',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry,
      },
    ],
    provenance: { surface: 'test', revision: 'optional-geometry' },
  };
}

it.prop([
  fc.option(fc.constantFrom(-180, -45, -0, 0, 90, Number.NaN), {
    nil: undefined,
  }),
  fc.option(fc.constantFrom(-15, -0, 0, 15), { nil: undefined }),
  fc.option(fc.boolean(), { nil: undefined }),
])(
  'preserves optional transform fields through canonicalization and placement',
  (rotation, skew, flipHorizontal) => {
    const geometry = {
      x: 0,
      y: 0,
      width: 10,
      height: 20,
      rotation,
      skew,
      flipHorizontal,
    };
    const canonical = canonicalizeFlexState(stateWithGeometry(geometry));
    const resolution = resolveFlexLayout(canonical.state);
    expect(resolution.diagnostics).toEqual([]);
    const placed = resolution.items.get('child')!;
    for (const key of ['rotation', 'skew', 'flipHorizontal'] as const) {
      expect(Object.hasOwn(canonical.state.items[0]!.geometry, key)).toBe(
        geometry[key] !== undefined,
      );
      expect(Object.hasOwn(placed, key)).toBe(geometry[key] !== undefined);
      expect(placed[key]).toBe(canonical.state.items[0]!.geometry[key]);
    }
  },
);

it('canonicalizes changing optional getters in field order', () => {
  const reads: string[] = [];
  const geometry: FlexGeometry = { x: 0, y: 0, width: 10, height: 20 };
  Object.defineProperties(geometry, {
    rotation: {
      get() {
        reads.push('rotation');
        return reads.length === 1 ? 0 : undefined;
      },
    },
    skew: {
      get() {
        reads.push('skew');
        return undefined;
      },
    },
    flipHorizontal: {
      get() {
        reads.push('flipHorizontal');
        return false;
      },
    },
  });
  const result = canonicalizeFlexState(stateWithGeometry(geometry));
  expect(reads).toEqual([
    'rotation',
    'rotation',
    'skew',
    'flipHorizontal',
    'flipHorizontal',
  ]);
  expect(Object.keys(result.state.items[0]!.geometry)).toEqual([
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'flipHorizontal',
  ]);
  expect(result.diagnostics).toEqual([
    { code: 'invalid-value', path: 'items[0].geometry.rotation' },
  ]);
});

it('keeps a present optional field when a later placement read returns undefined', () => {
  const canonical = canonicalizeFlexState(
    stateWithGeometry({ x: 0, y: 0, width: 10, height: 20 }),
  ).state;
  const geometry: FlexGeometry = { x: 0, y: 0, width: 10, height: 20 };
  let rotationReads = 0;
  let flipReads = 0;
  Object.defineProperties(geometry, {
    rotation: {
      get() {
        rotationReads += 1;
        return rotationReads <= 2 || rotationReads % 2 === 1 ? 0 : undefined;
      },
    },
    flipHorizontal: {
      get() {
        flipReads += 1;
        return false;
      },
    },
  });
  const resolution = resolveFlexLayout({
    ...canonical,
    items: [{ ...canonical.items[0]!, geometry }],
  });
  expect(resolution.diagnostics).toEqual([]);
  expect(Object.keys(resolution.items.get('child')!)).toEqual([
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'flipHorizontal',
  ]);
  expect(resolution.items.get('child')!.rotation).toBeUndefined();
  expect(rotationReads).toBe(8);
  expect(flipReads).toBe(8);
});

it('defines optional transform fields without invoking an inherited setter', () => {
  const authored = stateWithGeometry({
    x: 0,
    y: 0,
    width: 10,
    height: 20,
    rotation: 0,
    flipHorizontal: false,
  });
  const previous = Object.getOwnPropertyDescriptor(
    Object.prototype,
    'rotation',
  );
  try {
    Object.defineProperty(Object.prototype, 'rotation', {
      configurable: true,
      get() {
        return undefined;
      },
      set() {
        throw new Error('Inherited transform setter must not run');
      },
    });
    const canonical = canonicalizeFlexState(authored);
    const resolution = resolveFlexLayout(canonical.state);
    expect(resolution.diagnostics).toEqual([]);
    expect(resolution.items.get('child')).toMatchObject({
      rotation: 0,
      flipHorizontal: false,
    });
    expect(Object.hasOwn(resolution.items.get('child')!, 'rotation')).toBe(
      true,
    );
  } finally {
    if (previous) Object.defineProperty(Object.prototype, 'rotation', previous);
    else Reflect.deleteProperty(Object.prototype, 'rotation');
  }
});
