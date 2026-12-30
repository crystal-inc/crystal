/**
 * Property-based invariants for the VARIANT-axis component-property model (C1).
 *
 *  - I-CP1: `resolveVariantId` is a TOTAL function, for ANY axis-value combo
 *    (including combos that don't exist and bogus values) it returns a REAL
 *    variant id. This is the load-bearing guarantee the UI relies on.
 *  - I-CP2: boundary-established coordinates round-trip through
 *    `variantValuesFor` without consulting names at runtime.
 *  - I-CP3: every exact explicit coordinate combo resolves to its variant.
 *  - I-CP4: whatever variant an instance shows, choosing any value a variant has
 *    lands on a variant with that value: no menu entry leads nowhere.
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import type { BaseNode } from '../../../src/nodes/types';
import {
  variantValuesFor,
  resolveVariantId,
} from '../../../src/scene/componentProperties';
import {
  establishVariantIdentityFromNames,
  variantAxisId,
} from '../../../src/scene/componentIdentity';
import {
  readVariantProperties,
  resolveVariantForValue,
} from '../../../src/scene/variantProperties';

const AXIS_POOL = ['Size', 'State', 'Type', 'Theme', 'Kind'] as const;
const VALUE_POOL = [
  'Small',
  'Large',
  'Hover',
  'On',
  'Off',
  'Primary',
  'Ghost',
] as const;

interface AxisSpec {
  name: string;
  values: string[];
}

/** A component-set shape: distinct axes (each with distinct values) + a
 *  non-empty subset of the cartesian product of value combos as variants. */
const arbSet = fc
  .uniqueArray(fc.constantFrom(...AXIS_POOL), { minLength: 1, maxLength: 3 })
  .chain((axisNames) =>
    fc
      .tuple(
        ...axisNames.map((name) =>
          fc
            .uniqueArray(fc.constantFrom(...VALUE_POOL), {
              minLength: 1,
              maxLength: 3,
            })
            .map((values) => ({ name, values }) as AxisSpec),
        ),
      )
      .chain((axisSpec) => {
        // Full cartesian product of combos.
        let combos: Record<string, string>[] = [{}];
        for (const axis of axisSpec) {
          const next: Record<string, string>[] = [];
          for (const combo of combos) {
            for (const value of axis.values)
              next.push({ ...combo, [axis.name]: value });
          }
          combos = next;
        }
        return fc
          .subarray(combos, { minLength: 1 })
          .map((chosen) => ({ axisSpec, combos: chosen }));
      }),
  );

function buildVariants(combos: Record<string, string>[], axisSpec: AxisSpec[]) {
  const named = combos.map((combo, i) => ({
    id: `v${i}`,
    name: axisSpec.map((a) => `${a.name}=${combo[a.name]}`).join(', '),
  }));
  const identity = establishVariantIdentityFromNames(
    named,
    named[0]!.id,
    (name) => variantAxisId(`axis:${name}`),
  );
  const variants: BaseNode[] = named.map(({ id, name }) => ({
    id,
    type: 'frame' as const,
    name,
    parentId: 'set',
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal' as const,
      },
      componentVariant: {
        coordinates: identity.coordinatesByVariantId[id]!,
      },
    },
  }));
  return { variants, axes: identity.axes };
}

describe('component-properties invariants', () => {
  it.prop([arbSet])(
    'I-CP1: resolveVariantId always returns a real variant id for any combo',
    ({ axisSpec, combos }) => {
      const { variants, axes } = buildVariants(combos, axisSpec);
      const ids = new Set(variants.map((v) => v.id));
      const defaultVariantId = variants[0]!.id;

      // Desired values: for each axis, either a real value or a bogus one (to
      // force closest-match), OR omit the axis entirely (default fallback).
      const values: Record<string, string> = {};
      for (const axis of axisSpec) {
        const pick = combos[combos.length - 1]![axis.name] ?? axis.values[0]!;
        values[`axis:${axis.name}`] = `${pick}__maybe_bogus`;
      }
      // Also test with real values + partials by intersecting a few combos.
      const resolvedBogus = resolveVariantId(
        axes,
        values,
        variants,
        defaultVariantId,
      );
      expect(ids.has(resolvedBogus)).toBe(true);

      const resolvedEmpty = resolveVariantId(
        axes,
        {},
        variants,
        defaultVariantId,
      );
      expect(ids.has(resolvedEmpty)).toBe(true);

      // Real value for the first axis only (partial), bogus/absent for the rest.
      const partial: Record<string, string> = {
        [`axis:${axisSpec[0]!.name}`]: axisSpec[0]!.values[0]!,
      };
      const resolvedPartial = resolveVariantId(
        axes,
        partial,
        variants,
        defaultVariantId,
      );
      expect(ids.has(resolvedPartial)).toBe(true);
    },
  );

  it.prop([arbSet])(
    'I-CP2: established coordinates round-trip through variantValuesFor',
    ({ axisSpec, combos }) => {
      const { variants, axes } = buildVariants(combos, axisSpec);

      // Axis names are exactly the spec's axis names.
      expect(new Set(axes.map((a) => a.name))).toEqual(
        new Set(axisSpec.map((a) => a.name)),
      );

      for (let i = 0; i < variants.length; i++) {
        const coords = variantValuesFor(variants[i]!, axes);
        for (const def of axes) {
          expect(coords[def.id]).toBe(combos[i]![def.name]);
        }
      }
    },
  );

  it.prop([arbSet])(
    'I-CP3: an exact combo resolves back to the variant built from it',
    ({ axisSpec, combos }) => {
      const { variants, axes } = buildVariants(combos, axisSpec);

      combos.forEach((combo, i) => {
        const desired: Record<string, string> = {};
        for (const def of axes) desired[def.id] = combo[def.name]!;
        // Combos are unique in the subarray, so the exact coordinate set is
        // unique → resolveVariantId returns exactly this variant.
        expect(resolveVariantId(axes, desired, variants, variants[0]!.id)).toBe(
          variants[i]!.id,
        );
      });
    },
  );

  it.prop([arbSet])(
    'I-CP4: every value the properties offer can be chosen from every variant',
    ({ axisSpec, combos }) => {
      const { variants, axes } = buildVariants(combos, axisSpec);
      const defaultVariantId = variants[0]!.id;
      const read = readVariantProperties(axes, variants, defaultVariantId);

      for (const shown of variants)
        for (const axis of read.axes)
          for (const value of axis.values) {
            const id = resolveVariantForValue(
              read.axes,
              read.valuesOf(shown.id)!,
              { axisId: axis.id, value },
              variants,
              defaultVariantId,
            );
            expect(read.valuesOf(id)![axis.id]).toBe(value);
          }
    },
  );
});
