import { expectTypeOf, test } from 'vitest';
import type { HostAdapter } from '../../src/backends/HostAdapter';
import type { Operation } from '../../src/ir/operation';

/**
 * Omission of any adapter member is a COMPILE error — the mega-generic totality
 * guarantee. An adapter type missing a required member is NOT assignable to the
 * full `HostAdapter` interface, so a new host that forgets a mutator or validator
 * fails to compile rather than silently shipping a gap. `.not.toExtend` is the
 * non-deprecated equivalent of `.not.toMatchTypeOf` in vitest 3.x.
 */

test('an adapter missing a mutator member does not satisfy HostAdapter', () => {
  expectTypeOf<Omit<HostAdapter<unknown>, 'setFills'>>().not.toExtend<HostAdapter<unknown>>();
});

test('an adapter missing a validator member does not satisfy HostAdapter', () => {
  expectTypeOf<Omit<HostAdapter<unknown>, 'assertFills'>>().not.toExtend<HostAdapter<unknown>>();
});

test('an adapter missing the corner validator does not satisfy HostAdapter', () => {
  expectTypeOf<Omit<HostAdapter<unknown>, 'assertCorner'>>().not.toExtend<HostAdapter<unknown>>();
});

/**
 * The op-dispatch is TOTAL over the `Operation` union. Adding a new `Operation`
 * kind makes this `satisfies` fail (the new key is missing from `_cover`) until
 * it is covered here — the compile-time twin of the engine's `never`-default
 * exhaustiveness in `applyOne` / `assertOne`.
 */
const _cover = {
  create: true,
  'place-node': true,
  'create-component': true,
  'create-component-set': true,
  'create-instance': true,
  group: true,
  ungroup: true,
  'set-scalar': true,
  'set-fills': true,
  'set-strokes': true,
  'set-effects': true,
  'set-text': true,
  'set-image-properties': true,
  'set-flex-layout': true,
  'set-flex-child': true,
  'create-variable-set': true,
  'create-variable': true,
  'set-private-plugin-data': true,
  'set-shared-plugin-data': true,
  'set-corner': true,
  'set-constraints': true,
  'set-layout-grids': true,
  'set-component-property': true,
  remove: true,
} satisfies Record<Operation['kind'], true>;

test('op-dispatch coverage table is total over the Operation union', () => {
  expectTypeOf(_cover).toBeObject();
});
