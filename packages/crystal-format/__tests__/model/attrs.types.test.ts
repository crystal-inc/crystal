import { expectTypeOf, it } from 'vitest';
import type { NodeComponents } from '@repo/engine/nodes';
import type { ATTR_SPECS } from '../../src/model/attrs';

type Covered = (typeof ATTR_SPECS)[number]['component'];

it('every NodeComponents key is covered by at least one attribute spec', () => {
  expectTypeOf<Exclude<keyof NodeComponents, Covered>>().toEqualTypeOf<never>();
});
