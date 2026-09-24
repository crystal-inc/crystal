import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { permitsInstanceRootLayoutOverride } from '@repo/engine/operations';
import type { FlexLayout } from '@repo/engine/layout';
import type { PropertyTarget } from '@repo/engine/nodes';

const flex: FlexLayout = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 8 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
  strokesIncludedInLayout: true,
};

const node = createTestNode('frame', {
  children: { clipContent: false, flexLayout: flex },
});
const allowedTargets = [
  {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout', 'distribution', 'gap'],
  },
  {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout', 'counterAxis', 'gap'],
  },
  {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout', 'padding', 'top'],
  },
  {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout', 'padding', 'right'],
  },
  {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout', 'padding', 'bottom'],
  },
  {
    kind: 'component-field',
    component: 'children',
    path: ['flexLayout', 'padding', 'left'],
  },
] as const satisfies readonly PropertyTarget[];

it.prop([
  fc.constantFrom(...allowedTargets),
  fc.integer({ min: 0, max: 10_000 }),
])(
  'admits every finite instance-owned current spacing delta',
  (property, value) => {
    expect(
      permitsInstanceRootLayoutOverride(node, property, {
        kind: 'value',
        value,
      }),
    ).toBe(true);
  },
);

const sourceOwnedCases = [
  {
    property: {
      kind: 'component-field',
      component: 'children',
      path: ['flexLayout', 'direction'],
    },
    value: 'vertical',
  },
  {
    property: {
      kind: 'component-field',
      component: 'children',
      path: ['flexLayout', 'sizing', 'horizontal'],
    },
    value: 'hug',
  },
  {
    property: {
      kind: 'component-field',
      component: 'children',
      path: ['flexLayout', 'wrap'],
    },
    value: true,
  },
  {
    property: {
      kind: 'component-field',
      component: 'children',
      path: ['flexLayout', 'stacking'],
    },
    value: 'first-on-top',
  },
  {
    property: {
      kind: 'component-field',
      component: 'children',
      path: ['flexLayout', 'strokesIncludedInLayout'],
    },
    value: false,
  },
] as const satisfies readonly {
  readonly property: PropertyTarget;
  readonly value: unknown;
}[];

it.prop([fc.constantFrom(...sourceOwnedCases)])(
  'rejects every sampled source-owned current layout delta',
  ({ property, value }) => {
    expect(
      permitsInstanceRootLayoutOverride(node, property, {
        kind: 'value',
        value,
      }),
    ).toBe(false);
  },
);
