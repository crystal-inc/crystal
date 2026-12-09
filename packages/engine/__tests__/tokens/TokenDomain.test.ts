import { describe, expect, it } from 'vitest';
import {
  TOKEN_DOMAIN,
  type TokenType,
  type TokenTypeSummary,
  type TokenPropertyTarget,
} from '@repo/engine/tokens';

const EXPECTED_TYPES = [
  'color',
  'number',
  'dimension',
  'opacity',
  'sizing',
  'spacing',
  'borderRadius',
  'strokeWidth',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'fontFamily',
  'fontWeight',
  'textCase',
  'textDecoration',
  'boolean',
  'typography',
  'effect',
  'stroke',
] as const satisfies readonly TokenType[];

describe('TokenDomain', () => {
  it('exposes the complete concrete catalog once in stable product order', () => {
    expect(TOKEN_DOMAIN.types.map(({ type }) => type)).toEqual(EXPECTED_TYPES);
    expect(new Set(TOKEN_DOMAIN.types.map(({ type }) => type)).size).toBe(19);
    expect(TOKEN_DOMAIN.types.every(({ label }) => label.length > 0)).toBe(
      true,
    );
  });

  it('exposes boolean variables for effective visibility bindings', () => {
    expect(TOKEN_DOMAIN.create('boolean')).toEqual({
      type: 'boolean',
      value: { type: 'boolean', source: 'false' },
      complete: true,
    });
    expect(TOKEN_DOMAIN.forProperty('appearance.visible')).toMatchObject({
      resolvedKind: 'boolean',
      types: ['boolean'],
    });
  });

  it('creates a complete draft from the registry default and prepares it', () => {
    const draft = TOKEN_DOMAIN.create('sizing');

    expect(draft).toEqual({
      type: 'sizing',
      value: { type: 'sizing', source: '0' },
      complete: true,
    });
    expect(TOKEN_DOMAIN.prepare(draft, {})).toEqual({
      ok: true,
      value: { type: 'sizing', value: { type: 'sizing', source: '0' } },
    });
  });

  it('returns a structured error for an invalid authored value', () => {
    expect(
      TOKEN_DOMAIN.prepare(
        { type: 'opacity', value: { type: 'opacity', source: 'not-a-number' } },
        {},
      ),
    ).toEqual({
      ok: false,
      error: {
        code: 'invalid-source',
        type: 'opacity',
        message: "Invalid authored value for Token type 'opacity'",
      },
    });

    expect(
      TOKEN_DOMAIN.prepare(
        { type: 'textCase', value: { type: 'textCase', source: 'sideways' } },
        {},
      ).ok,
    ).toBe(false);
  });

  it('uses the supplied resolution context to validate references', () => {
    const referenced = {
      type: 'sizing' as const,
      value: { type: 'sizing' as const, source: '{size.base}' },
    };
    expect(TOKEN_DOMAIN.prepare(referenced, {}).ok).toBe(false);
    expect(
      TOKEN_DOMAIN.prepare(referenced, {
        values: new Map([
          ['size.base', { type: 'sizing' as const, source: '24px' }],
        ]),
      }).ok,
    ).toBe(true);

    expect(
      TOKEN_DOMAIN.prepare(
        {
          type: 'number',
          value: { type: 'number', source: '100 / ({scale} - 1)' },
        },
        {
          values: new Map([
            ['scale', { type: 'number' as const, source: '2' }],
          ]),
        },
      ).ok,
    ).toBe(true);

    expect(
      TOKEN_DOMAIN.prepare(
        { type: 'number', value: { type: 'number', source: '{scale} + 1' } },
        {
          values: new Map([
            ['scale', { type: 'fontFamily' as const, source: '2' }],
          ]),
        },
      ).ok,
    ).toBe(false);

    expect(
      TOKEN_DOMAIN.prepare(
        { type: 'number', value: { type: 'number', source: '{alias}' } },
        {
          values: new Map([
            ['alias', { type: 'number' as const, source: '{raw}' }],
            ['raw', { type: 'fontFamily' as const, source: '2' }],
          ]),
        },
      ).ok,
    ).toBe(false);

    expect(
      TOKEN_DOMAIN.prepare(
        {
          type: 'textCase',
          value: { type: 'textCase', source: '{choice}' },
        },
        {
          values: new Map([
            ['choice', { type: 'fontFamily' as const, source: 'sideways' }],
          ]),
        },
      ).ok,
    ).toBe(false);

    expect(
      TOKEN_DOMAIN.prepare(
        {
          type: 'typography',
          value: {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontSize: '16',
              fontWeight: '400',
              lineHeight: '24',
              letterSpacing: '0',
              textCase: '{choice}',
            },
          },
        },
        {
          values: new Map([
            ['choice', { type: 'fontFamily' as const, source: 'sideways' }],
          ]),
        },
      ).ok,
    ).toBe(false);

    expect(
      TOKEN_DOMAIN.prepare(
        { type: 'opacity', value: { type: 'opacity', source: '{size}' } },
        {
          values: new Map([
            ['size', { type: 'sizing' as const, source: '10px' }],
          ]),
        },
      ).ok,
    ).toBe(false);
  });

  it('creates a line-height scale for text without exposing it as a geometry size', () => {
    const draft = TOKEN_DOMAIN.create('lineHeight');
    expect(draft).toEqual({
      type: 'lineHeight',
      value: { type: 'lineHeight', source: '150%' },
      complete: true,
    });
    expect(TOKEN_DOMAIN.prepare(draft, {})).toMatchObject({ ok: true });
    expect(TOKEN_DOMAIN.forProperty('text.lineHeight')?.types).toEqual([
      'number',
      'dimension',
      'lineHeight',
    ]);
    expect(TOKEN_DOMAIN.forProperty('geometry.height')?.types).toEqual([
      'number',
      'dimension',
      'sizing',
    ]);
  });

  it('derives Property compatibility from appliesTo', () => {
    expect(TOKEN_DOMAIN.forProperty('geometry.width')?.types).toEqual([
      'number',
      'dimension',
      'sizing',
    ]);
    // `text.content` still has an executable source policy — a literal is
    // authorable — but no Token type applies to it since `string` left the
    // model, so the reference lane is empty rather than absent.
    expect(TOKEN_DOMAIN.forProperty('text.content')?.types).toEqual([]);
    expect(TOKEN_DOMAIN.forProperty('appearance.visible')?.types).toEqual([
      'boolean',
    ]);
    expect(
      TOKEN_DOMAIN.forProperty('unknown.property' as TokenPropertyTarget),
    ).toBeNull();
  });

  it('provides renderer-neutral schemas composed from existing input kinds', () => {
    const byType = new Map<TokenType, TokenTypeSummary>(
      TOKEN_DOMAIN.types.map((summary) => [summary.type, summary]),
    );

    expect(byType.get('color')?.authoring).toEqual({
      kind: 'color',
      functions: ['reference', 'color-modifier'],
    });
    expect(byType.get('sizing')?.authoring).toMatchObject({
      kind: 'number-source',
      units: ['unitless', 'px', 'rem', 'em', '%'],
    });
    expect(byType.get('textCase')?.authoring).toEqual({
      kind: 'select',
      options: ['none', 'upper', 'lower', 'title', 'small-caps'],
      functions: ['reference'],
    });
    expect(byType.get('typography')?.authoring).toMatchObject({
      kind: 'fields',
      cardinality: 'one',
    });

    const visit = (value: unknown): void => {
      expect(typeof value).not.toBe('function');
      if (Array.isArray(value)) {
        value.forEach(visit);
      } else if (value && typeof value === 'object') {
        Object.values(value).forEach(visit);
      }
    };
    TOKEN_DOMAIN.types.forEach(visit);
  });
});
