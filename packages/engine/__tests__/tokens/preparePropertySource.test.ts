import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canBindVariable,
  type BindingTarget,
  type Variable,
} from '@repo/engine/variables';
import {
  TOKEN_DOMAIN,
  preparePropertySource,
  propertyContractForBindingTarget,
  type PreparePropertySourceInput,
  type TokenPropertyTarget,
  type TokenType,
} from '@repo/engine/tokens';

const WIDTH_INPUT = {
  sceneTarget: { kind: 'node', nodeId: 'card' },
  bindingTarget: { kind: 'transform', field: 'width' },
  authoredSource: '{card.size}',
  tokenSnapshot: {
    values: new Map([['card.size', { type: 'sizing', source: '4rem' }]]),
  },
  environment: { baseFontSize: 16 },
} as const satisfies PreparePropertySourceInput;

const NUMERIC_TARGETS = [
  ['geometry.x', { kind: 'transform', field: 'x' }],
  ['geometry.y', { kind: 'transform', field: 'y' }],
  ['geometry.width', { kind: 'transform', field: 'width' }],
  ['geometry.height', { kind: 'transform', field: 'height' }],
  ['geometry.rotation', { kind: 'transform', field: 'rotation' }],
  ['layout.minWidth', { kind: 'transform', field: 'minWidth' }],
  ['layout.maxWidth', { kind: 'transform', field: 'maxWidth' }],
  ['layout.minHeight', { kind: 'transform', field: 'minHeight' }],
  ['layout.maxHeight', { kind: 'transform', field: 'maxHeight' }],
  ['layout.gap', { kind: 'layout', field: 'gap' }],
  ['layout.paddingTop', { kind: 'layout', field: 'paddingTop' }],
  ['layout.paddingRight', { kind: 'layout', field: 'paddingRight' }],
  ['layout.paddingBottom', { kind: 'layout', field: 'paddingBottom' }],
  ['layout.paddingLeft', { kind: 'layout', field: 'paddingLeft' }],
  ['appearance.opacity', { kind: 'appearance', field: 'opacity' }],
  ['fill.opacity', { kind: 'fill', fillKey: 'fill-1', field: 'opacity' }],
  [
    'stroke.opacity',
    { kind: 'stroke', strokeKey: 'stroke-1', field: 'opacity' },
  ],
  ['stroke.width', { kind: 'stroke', strokeKey: 'stroke-1', field: 'width' }],
  ['effect.radius', { kind: 'effect', effectKey: 'effect-1', field: 'radius' }],
  ['effect.spread', { kind: 'effect', effectKey: 'effect-1', field: 'spread' }],
  [
    'effect.offsetX',
    { kind: 'effect', effectKey: 'effect-1', field: 'offsetX' },
  ],
  [
    'effect.offsetY',
    { kind: 'effect', effectKey: 'effect-1', field: 'offsetY' },
  ],
  ['cornerRadius.all', { kind: 'cornerRadius', field: 'all' }],
  ['cornerRadius.topLeft', { kind: 'cornerRadius', field: 'topLeft' }],
  ['cornerRadius.topRight', { kind: 'cornerRadius', field: 'topRight' }],
  ['cornerRadius.bottomRight', { kind: 'cornerRadius', field: 'bottomRight' }],
  ['cornerRadius.bottomLeft', { kind: 'cornerRadius', field: 'bottomLeft' }],
  ['text.fontWeight', { kind: 'text', field: 'fontWeight' }],
  ['text.fontSize', { kind: 'text', field: 'fontSize' }],
  ['text.lineHeight', { kind: 'text', field: 'lineHeight' }],
  ['text.letterSpacing', { kind: 'text', field: 'letterSpacing' }],
  ['text.paragraphSpacing', { kind: 'text', field: 'paragraphSpacing' }],
  ['text.paragraphIndent', { kind: 'text', field: 'paragraphIndent' }],
  ['border.width', { kind: 'borderSide', side: 'top', aspect: 'width' }],
] as const satisfies readonly (readonly [TokenPropertyTarget, BindingTarget])[];

const NUMERIC_TYPES = [
  'number',
  'dimension',
  'opacity',
  'sizing',
  'spacing',
  'borderRadius',
  'borderWidth',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent',
  'fontWeight',
] as const satisfies readonly TokenType[];

describe('numeric Property source contracts', () => {
  it('maps every executable numeric binding target to one registry Property contract', () => {
    for (const [property, binding] of NUMERIC_TARGETS) {
      expect(propertyContractForBindingTarget(binding)).toMatchObject({
        property,
        source: { kind: 'numeric' },
      });
    }
  });

  it('gives every advertised numeric appliesTo an executable numeric policy', () => {
    const advertisedProperties = new Set<string>();
    for (const summary of TOKEN_DOMAIN.types) {
      if (
        !NUMERIC_TYPES.includes(summary.type as (typeof NUMERIC_TYPES)[number])
      )
        continue;
      for (const property of summary.appliesTo) {
        advertisedProperties.add(property);
        expect(TOKEN_DOMAIN.forProperty(property)).toMatchObject({
          property,
          source: { kind: 'numeric' },
        });
      }
    }
    expect([...NUMERIC_TARGETS.map(([property]) => property)].sort()).toEqual(
      [...advertisedProperties].sort(),
    );
  });

  it('executes the registry compatibility result for every numeric Property and Token type', () => {
    for (const [property, binding] of NUMERIC_TARGETS) {
      const advertised = TOKEN_DOMAIN.forProperty(property)?.types ?? [];
      for (const { type } of TOKEN_DOMAIN.types) {
        expect(
          canBindVariable(
            { name: 'token', type, value: {} as Variable['value'] },
            binding,
          ),
        ).toBe(advertised.includes(type));
      }
    }
  });
});

describe('preparePropertySource', () => {
  it('prepares one canonical materialized Width plan without mutation', () => {
    expect(preparePropertySource(WIDTH_INPUT)).toEqual({
      ok: true,
      value: {
        propertyTarget: 'geometry.width',
        bindingTarget: { kind: 'transform', field: 'width' },
        authoredSource: '{card.size}',
        dependencies: ['card.size'],
        resolvedValue: 64,
        source: { source: '{card.size}' },
        intents: [
          {
            kind: 'set-property',
            target: { kind: 'node', nodeId: 'card' },
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['width'],
            },
            value: 64,
          },
          {
            kind: 'set-binding-source',
            target: { kind: 'node', nodeId: 'card' },
            binding: { kind: 'transform', field: 'width' },
            source: { source: '{card.size}' },
          },
        ],
      },
    });
  });

  it.each([
    ['12', 12, null],
    ['12px', 12, { source: '12px' }],
    ['2rem', 32, { source: '2rem' }],
    ['2em', 32, { source: '2em' }],
  ] as const)(
    'materializes authored source %s for Width',
    (authoredSource, resolvedValue, source) => {
      const result = preparePropertySource({
        ...WIDTH_INPUT,
        authoredSource,
        tokenSnapshot: { values: new Map() },
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.resolvedValue).toBe(resolvedValue);
      expect(result.value.source).toEqual(source);
    },
  );

  it.each(['number', 'dimension'] as const)(
    'binds a direct %s Token to Width through the canonical plan',
    (type) => {
      const result = preparePropertySource({
        ...WIDTH_INPUT,
        authoredSource: `{card.${type}}`,
        tokenSnapshot: {
          values: new Map([[`card.${type}`, { type, source: '2rem' }]]),
        },
      });
      expect(result).toMatchObject({
        ok: true,
        value: { propertyTarget: 'geometry.width', resolvedValue: 32 },
      });
    },
  );

  it.each(['50%', '{card.percent}'])(
    'rejects raw geometry percentage %s before producing edits',
    (authoredSource) => {
      const result = preparePropertySource({
        ...WIDTH_INPUT,
        authoredSource,
        tokenSnapshot: {
          values: new Map([
            ['card.percent', { type: 'sizing', source: '50%' }],
          ]),
        },
      });

      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'missing-percentage-basis',
          propertyTarget: 'geometry.width',
        },
      });
    },
  );

  it('normalizes opacity percent to 0..1 and rejects values above its range', () => {
    const opacity = (authoredSource: string) =>
      preparePropertySource({
        ...WIDTH_INPUT,
        bindingTarget: { kind: 'appearance', field: 'opacity' },
        authoredSource,
        tokenSnapshot: { values: new Map() },
      });

    expect(opacity('50%')).toMatchObject({
      ok: true,
      value: { propertyTarget: 'appearance.opacity', resolvedValue: 0.5 },
    });
    expect(opacity('150%')).toMatchObject({
      ok: false,
      error: { code: 'out-of-range', propertyTarget: 'appearance.opacity' },
    });
  });

  it('preserves text percentage shapes only where the Property declares a basis', () => {
    const lineHeight = preparePropertySource({
      ...WIDTH_INPUT,
      bindingTarget: { kind: 'text', field: 'lineHeight' },
      authoredSource: '120%',
      tokenSnapshot: { values: new Map() },
    });
    const letterSpacing = preparePropertySource({
      ...WIDTH_INPUT,
      bindingTarget: { kind: 'text', field: 'letterSpacing' },
      authoredSource: '-5%',
      tokenSnapshot: { values: new Map() },
    });

    expect(lineHeight).toMatchObject({
      ok: true,
      value: { resolvedValue: { unit: 'percent', value: 120 } },
    });
    expect(letterSpacing).toMatchObject({
      ok: true,
      value: { resolvedValue: { unit: 'percent', value: -5 } },
    });
  });

  it('rejects target-incompatible units and negative constrained values', () => {
    expect(
      preparePropertySource({
        ...WIDTH_INPUT,
        bindingTarget: { kind: 'transform', field: 'rotation' },
        authoredSource: '2rem',
        tokenSnapshot: { values: new Map() },
      }),
    ).toMatchObject({ ok: false, error: { code: 'unsupported-unit' } });
    expect(
      preparePropertySource({
        ...WIDTH_INPUT,
        bindingTarget: { kind: 'cornerRadius', field: 'all' },
        authoredSource: '-1px',
        tokenSnapshot: { values: new Map() },
      }),
    ).toMatchObject({ ok: false, error: { code: 'out-of-range' } });
  });

  it('uses the document base font size for every rem/em materialization', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 200 }),
        fc.integer({ min: 1, max: 64 }),
        fc.constantFrom('rem', 'em'),
        (amount, baseFontSize, unit) => {
          const result = preparePropertySource({
            ...WIDTH_INPUT,
            authoredSource: `${amount}${unit}`,
            tokenSnapshot: { values: new Map() },
            environment: { baseFontSize },
          });
          expect(result).toMatchObject({
            ok: true,
            value: { resolvedValue: amount * baseFontSize },
          });
        },
      ),
    );
  });

  it('uses the document base font size inside referenced arithmetic', () => {
    const result = preparePropertySource({
      ...WIDTH_INPUT,
      authoredSource: '{space.base} * 2',
      tokenSnapshot: {
        values: new Map([
          ['space.base', { type: 'dimension', source: '1rem' }],
        ]),
      },
      environment: { baseFontSize: 20 },
    });

    expect(result).toMatchObject({
      ok: true,
      value: { resolvedValue: 40 },
    });
  });
});
