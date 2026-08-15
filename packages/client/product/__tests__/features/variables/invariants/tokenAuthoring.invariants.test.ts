/**
 * Invariants of the registry's NEUTRAL AUTHORING SCHEMA as the Tokens surfaces
 * read it.
 *
 * §10.5 makes both surfaces compose their value editors from that schema. These
 * properties pin that the derivation is TOTAL over the registry — every type is
 * authorable, every composite field gets a control, every field gets a label
 * that still identifies it — so a Token type added to the engine cannot land in
 * the product as an unrenderable hole.
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import {
  compositeFieldControl,
  compositeFieldLabel,
  compositeFieldsOf,
  defaultCompositeFieldSource,
  tokenTypeSummary,
} from '@/features/variables/shared/domain/tokenAuthoring';
import { REGISTRY_TOKEN_TYPES } from './_tokenTypeArbitraries';
import {
  camelCaseKeyArb,
  registryCompositeFieldArb,
  REGISTRY_COMPOSITE_FIELDS,
} from './_tokenAuthoringArbitraries';

const tokenTypeArb = () => fc.constantFrom(...REGISTRY_TOKEN_TYPES);

describe('tokenTypeSummary', () => {
  it.prop([tokenTypeArb()])(
    'answers for every registry type, with that type’s own summary',
    (type) => {
      expect(tokenTypeSummary(type).type).toBe(type);
    },
  );

  it('refuses a type the registry never declared', () => {
    expect(() =>
      tokenTypeSummary('notAType' as (typeof REGISTRY_TOKEN_TYPES)[number]),
    ).toThrow(/Unregistered Token type/);
  });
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
      const control = compositeFieldControl(field);
      if (!field.options) return;

      expect(control).toEqual({ kind: 'select', options: field.options });
    },
  );

  it('is exercised over a registry that actually declares composite fields', () => {
    // Guards the properties above against passing vacuously if the registry's
    // composite types ever lose their field declarations.
    expect(REGISTRY_COMPOSITE_FIELDS.length).toBeGreaterThan(0);
    expect(compositeFieldsOf('typography').length).toBeGreaterThan(0);
  });
});

describe('defaultCompositeFieldSource', () => {
  it.prop([registryCompositeFieldArb()])(
    'falls back to nothing for an optional field, so no phantom part is written',
    (field) => {
      if (field.required) return;

      expect(defaultCompositeFieldSource(field)).toBe('');
    },
  );

  it.prop([registryCompositeFieldArb()])(
    'falls back to a declared option for a required enumerated field',
    (field) => {
      const control = compositeFieldControl(field);
      if (!field.required || control.kind !== 'select') return;

      expect(control.options).toContain(defaultCompositeFieldSource(field));
    },
  );
});

describe('compositeFieldLabel', () => {
  it.prop([camelCaseKeyArb()])(
    'still identifies its key once spacing and case are normalized away',
    (key) => {
      const label = compositeFieldLabel(key);

      expect(label.replace(/\s+/g, '').toLowerCase()).toBe(key.toLowerCase());
    },
  );

  it.prop([camelCaseKeyArb()])('starts a label in upper case', (key) => {
    const label = compositeFieldLabel(key);

    expect(label[0]).toBe(key[0]?.toUpperCase());
  });

  /**
   * The load-bearing one for the surfaces: a designer looking for the
   * `paragraphIndent` field has to be able to find it by that name. A label
   * that drops or reorders part of the key — "Size" for `fontSize` — breaks
   * both the UI and every test that locates a field by its registry key.
   */
  it.prop([registryCompositeFieldArb()])(
    'keeps every registry composite field findable by its own key',
    (field) => {
      const label = compositeFieldLabel(field.key);

      expect(label.replace(/\s+/g, '').toLowerCase()).toBe(
        field.key.toLowerCase(),
      );
    },
  );

  it('gives each composite type a distinct label per field', () => {
    for (const summary of TOKEN_DOMAIN.types) {
      if (summary.value.kind !== 'composite') continue;
      const labels = summary.value.fields.map((field) =>
        compositeFieldLabel(field.key),
      );
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
});
