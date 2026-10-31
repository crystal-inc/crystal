/**
 * Invariants of the registry's NEUTRAL AUTHORING SCHEMA as the Tokens surfaces
 * read it.
 *
 * Both Tokens surfaces compose their value editors from that schema. These
 * properties pin that the derivation is TOTAL over the registry — every type is
 * authorable, every composite field gets a control, every field gets a label
 * that still identifies it — so a Token type added to the engine cannot land in
 * the product as an unrenderable hole.
 */
import { describe, expect, test } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import {
  compositeFieldControl,
  compositeFieldLabel,
  defaultCompositeFieldSource,
  tokenTypeSummary,
} from '@/features/tokens/shared/domain/tokenAuthoring';
import { REGISTRY_TOKEN_TYPES } from './_tokenTypeArbitraries';
import {
  camelCaseKeyArb,
  registryCompositeFieldArb,
} from './_tokenAuthoringArbitraries';

const tokenTypeArb = () => fc.constantFrom(...REGISTRY_TOKEN_TYPES);

describe('tokenTypeSummary', () => {
  it.prop([tokenTypeArb()])(
    'answers for every registry type, with that type’s own summary',
    (type) => {
      expect(tokenTypeSummary(type).type).toBe(type);
    },
  );
});

describe('compositeFieldControl', () => {
  it.prop([registryCompositeFieldArb()])(
    'chooses a control for every field the registry declares',
    (field) => {
      const control = compositeFieldControl(field);

      expect(
        ['select', 'color', 'number', 'text', 'toggle'].includes(control.kind),
      ).toBe(true);
      if (control.kind === 'select') {
        expect(control.options.length).toBeGreaterThan(0);
      }
    },
  );

  it.prop([registryCompositeFieldArb()])(
    'offers exactly the options a field declares, when it declares any',
    (field) => {
      fc.pre(field.options !== undefined);

      expect(compositeFieldControl(field)).toEqual({
        kind: 'select',
        options: field.options,
      });
    },
  );
});

describe('defaultCompositeFieldSource', () => {
  it.prop([registryCompositeFieldArb()])(
    'falls back to nothing for an optional field, so no phantom part is written',
    (field) => {
      fc.pre(!field.required);

      expect(defaultCompositeFieldSource(field)).toBe('');
    },
  );

  it.prop([registryCompositeFieldArb()])(
    'falls back to a declared option for a required enumerated field',
    (field) => {
      const control = compositeFieldControl(field);
      fc.pre(field.required && control.kind === 'select');
      if (control.kind !== 'select') throw new Error('unreachable');

      expect(control.options).toContain(defaultCompositeFieldSource(field));
    },
  );
});

describe('compositeFieldLabel', () => {
  it.prop([camelCaseKeyArb()])(
    'still identifies its key once spacing and case are normalized away',
    (key) => {
      fc.pre(key !== 'radius');
      const label = compositeFieldLabel(key);

      expect(label.replace(/\s+/g, '').toLowerCase()).toBe(key.toLowerCase());
    },
  );

  it.prop([camelCaseKeyArb()])('starts a label in upper case', (key) => {
    fc.pre(key !== 'radius');
    const label = compositeFieldLabel(key);

    expect(label[0]).toBe(key[0]?.toUpperCase());
  });

  /**
   * The load-bearing one for the surfaces: a designer looking for the
   * `paragraphIndent` field has to be able to find it by that name. A label
   * that drops or reorders part of the key — "Size" for `fontSize` — breaks
   * both the UI and every test that locates a field by its registry key.
   * Effect radius uses the same designer-facing "Blur" label as Properties.
   */
  it.prop([registryCompositeFieldArb()])(
    'keeps fields without an explicit label findable by their own key',
    (field) => {
      fc.pre(field.key !== 'radius');
      const label = compositeFieldLabel(field.key);

      expect(label.replace(/\s+/g, '').toLowerCase()).toBe(
        field.key.toLowerCase(),
      );
    },
  );

  test('labels effect radius as Blur, matching Properties', () => {
    expect(compositeFieldLabel('radius')).toBe('Blur');
  });
});
