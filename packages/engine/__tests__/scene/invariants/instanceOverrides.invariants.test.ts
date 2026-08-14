import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { InstancePropertyOverride } from '../../../src/scene';
import {
  componentLayerId,
  isComponentLayerPathPrefix,
  normalizeInstancePropertyOverrides,
  normalizedInstanceOverridesHash,
} from '../../../src/scene';

const segment = fc
  .string({ minLength: 1, maxLength: 12 })
  .map(componentLayerId);
const path = fc.array(segment, { maxLength: 5 });
const override = fc
  .tuple(path, fc.string({ maxLength: 30 }))
  .map(
    ([layerPath, value]) =>
      ({
        layerPath,
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value },
      }) as const satisfies InstancePropertyOverride,
  );

describe('instance override storage invariants', () => {
  it(
    'normalization is an idempotent JSON round-trip with a stable hash',
    () => {
      fc.assert(
        fc.property(fc.array(override, { maxLength: 40 }), (input) => {
          const normalized = normalizeInstancePropertyOverrides(input);
          const roundTripped = normalizeInstancePropertyOverrides(
            JSON.parse(
              JSON.stringify(normalized),
            ) as InstancePropertyOverride[],
          );

          expect(roundTripped).toEqual(normalized);
          expect(normalizeInstancePropertyOverrides(normalized)).toEqual(
            normalized,
          );
          expect(normalizedInstanceOverridesHash(roundTripped)).toBe(
            normalizedInstanceOverridesHash(normalized),
          );
        }),
      );
    },
  );

  it(
    'path-prefix matching is segment-exact and agrees with concatenation',
    () => {
      fc.assert(
        fc.property(path, path, (prefix, suffix) => {
          const full = [...prefix, ...suffix];
          expect(isComponentLayerPathPrefix(prefix, full)).toBe(true);
          if (suffix.length > 0) {
            expect(isComponentLayerPathPrefix(full, prefix)).toBe(false);
          }
        }),
      );
    },
  );
});
