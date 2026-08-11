import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  establishVariantIdentityFromNames,
  variantAxisId,
} from '../../../src/scene';
import type { VariantAxisId } from '../../../src/scene';

const axisValueArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,7}$/);

describe('component identity invariants', () => {
  it('establishes exhaustive coordinates whose identity survives presentation renames', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(axisValueArb, { minLength: 1, maxLength: 4 }),
        fc.uniqueArray(axisValueArb, { minLength: 1, maxLength: 4 }),
        (sizes, states) => {
          const variants = sizes.flatMap((size) =>
            states.map((state, index) => ({
              id: `variant-${size}-${state}-${index}`,
              name: `Size=${size}, State=${state}`,
            })),
          );
          const defaultVariantId = variants[0]!.id;
          const identity = establishVariantIdentityFromNames(
            variants,
            defaultVariantId,
            (name) => variantAxisId(`axis:${name}`),
          );

          expect(identity.axes.map(({ id }) => id)).toEqual([
            'axis:Size',
            'axis:State',
          ]);
          const declaredAxes = new Map(
            identity.axes.map((axis) => [axis.id, axis]),
          );
          for (const coordinates of Object.values(
            identity.coordinatesByVariantId,
          )) {
            expect(Object.keys(coordinates)).toEqual([
              'axis:Size',
              'axis:State',
            ]);
            for (const [axisId, value] of Object.entries(coordinates)) {
              expect(
                declaredAxes.get(axisId as VariantAxisId)?.values,
              ).toContain(value);
            }
          }
          for (const axis of identity.axes) {
            expect(axis.defaultValue).toBe(
              identity.coordinatesByVariantId[defaultVariantId]![axis.id],
            );
          }

          variants[0]!.name = 'Presentation only';
          expect(identity.axes.map(({ name }) => name)).toEqual([
            'Size',
            'State',
          ]);
          expect(identity.coordinatesByVariantId[defaultVariantId]).toEqual({
            'axis:Size': sizes[0],
            'axis:State': states[0],
          });
        },
      ),
      { numRuns: 100 },
    );
  });
});
