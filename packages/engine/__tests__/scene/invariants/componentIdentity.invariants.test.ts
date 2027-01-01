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

  it('keeps variants apart whose names spell different values, however few they spell', () => {
    const spelledArb = fc.record(
      {
        Size: fc.constantFrom('Small', 'Large'),
        State: fc.constantFrom('Hover', 'Pressed'),
        Tone: fc.constantFrom('Warm', 'Cold'),
      },
      { requiredKeys: [] },
    );
    const nameOf = (spelled: Partial<Record<string, string>>) =>
      Object.entries(spelled)
        .map(([name, value]) => `${name}=${value}`)
        .join(', ') || 'Plain';
    fc.assert(
      fc.property(
        fc.uniqueArray(spelledArb, { selector: nameOf, minLength: 1 }),
        fc.constantFrom('Small', 'Large'),
        (others, size) => {
          // The default variant names only its size, as a first variant does.
          const names = [
            ...new Set([`Size=${size}`, ...others.map(nameOf)]),
          ].filter((name) => name.includes('Size=') || name === 'Plain');
          const { coordinatesByVariantId } = establishVariantIdentityFromNames(
            names.map((name) => ({ id: name, name })),
            names[0]!,
            (name) => variantAxisId(`axis:${name}`),
          );
          const combinations = Object.values(coordinatesByVariantId).map(
            (coordinates) => JSON.stringify(Object.entries(coordinates).sort()),
          );
          expect(new Set(combinations).size).toBe(names.length);
        },
      ),
      { numRuns: 200 },
    );
  });
});
