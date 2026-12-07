import { describe, expect, it } from 'vitest';
import {
  canBindToken,
  type BindingTarget,
  type Token,
  TOKEN_DOMAIN,
  isPropertySourceTarget,
  preparePropertySource,
  propertyContractForBindingTarget,
  type PreparePropertySourceInput,
  type TokenPropertyTarget,
  type TokenType,
  type TokenValue,
  resolveFromContext,
  type ColorModifier,
} from '@repo/engine/tokens';
import { createTestNode } from '@repo/engine/testing';
const WIDTH_INPUT = {
  sceneTarget: { kind: 'node', nodeId: 'card' },
  bindingTarget: { kind: 'transform', field: 'width' },
  authoredSource: '{card.size}',
  tokenSnapshot: {
    values: new Map([['card.size', { type: 'sizing', source: '4rem' }]]),
    enabledPaths: new Set(['card.size']),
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
  [
    'layout.counterAxisSpacing',
    { kind: 'layout', field: 'counterAxisSpacing' },
  ],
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
  'strokeWidth',
  'fontSize',
  'letterSpacing',
  'fontWeight',
] as const satisfies readonly TokenType[];

describe('Auto Layout variable contracts', () => {
  it('binds counter-axis spacing and boolean effective visibility', () => {
    expect(
      propertyContractForBindingTarget({
        kind: 'layout',
        field: 'counterAxisSpacing',
      }),
    ).toMatchObject({
      property: 'layout.counterAxisSpacing',
      resolvedKind: 'number',
    });
    expect(
      canBindToken(
        {
          name: 'Visible',
          type: 'boolean',
          value: { type: 'boolean', source: 'true' },
        },
        { kind: 'appearance-visibility' },
      ),
    ).toBe(true);
  });
});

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
          canBindToken(
            { name: 'token', type, value: {} as Token['value'] },
            binding,
          ),
        ).toBe(advertised.includes(type));
      }
    }
  });
});

describe('remaining atomic Property source contracts', () => {
  it('does not advertise the unsupported per-side border Color target', () => {
    const target = {
      kind: 'borderSide',
      side: 'top',
      aspect: 'color',
    } as const;

    expect(isPropertySourceTarget(target)).toBe(false);
    expect(
      canBindToken(
        {
          name: 'brand',
          type: 'color',
          value: { type: 'color', source: '#ff0000ff' },
        },
        target,
      ),
    ).toBe(false);
    expect(
      preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: 'card' },
        bindingTarget: target,
        authoredSource: '{brand}',
        tokenSnapshot: {
          values: new Map([['brand', { type: 'color', source: '#ff0000ff' }]]),
          enabledPaths: new Set(['brand']),
        },
        environment: { baseFontSize: 16 },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'incompatible-property' },
    });
  });

  const atomic = (
    bindingTarget: BindingTarget,
    authoredSource: string,
    values: PreparePropertySourceInput['tokenSnapshot']['values'],
    currentNode = createTestNode(
      bindingTarget.kind === 'text' ? 'text' : 'rect',
    ),
    modifier?: ColorModifier,
  ) =>
    preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: currentNode.id },
      bindingTarget,
      authoredSource,
      tokenSnapshot: { values, enabledPaths: new Set(values.keys()) },
      environment: { baseFontSize: 16 },
      currentNode,
      ...(modifier ? { modifier } : {}),
    });

  it('prepares exact Font family, Case and Decoration sources against one text node', () => {
    const cases = [
      [
        'fontFamily',
        { kind: 'text', field: 'fontFamily' },
        'family',
        { type: 'fontFamily', source: 'Inter' },
        'Inter',
      ],
      [
        'textCase',
        { kind: 'text', field: 'textCase' },
        'case',
        { type: 'textCase', source: 'upper' },
        'upper',
      ],
      [
        'textDecoration',
        { kind: 'text', field: 'textDecoration' },
        'decoration',
        { type: 'textDecoration', source: 'underline-strike' },
        'underline-strike',
      ],
    ] as const;
    const node = createTestNode('text');
    for (const [, bindingTarget, path, value, resolvedValue] of cases) {
      const result = atomic(
        bindingTarget as BindingTarget,
        `{${path}}`,
        new Map([[path, value]]),
        node,
      );

      expect(result, path).toMatchObject({
        ok: true,
        value: {
          resolvedValue,
          dependencies: [path],
          source: { source: `{${path}}` },
          intents: [{ kind: 'set-property' }, { kind: 'set-binding-source' }],
        },
      });
    }
  });

  it('applies token-owned Color modifiers through direct and alias references exactly once', () => {
    const values = new Map([
      [
        'base',
        {
          type: 'color' as const,
          source: '#336699ff',
          modifier: {
            type: 'lighten' as const,
            value: '0.1',
            space: 'lch' as const,
          },
        },
      ],
      ['alias', { type: 'color' as const, source: '{base}' }],
    ]);
    const context = new Map(
      [...values].map(([path, value]) => [
        path,
        { name: path, path, type: value.type, value },
      ]),
    );
    const expectedDirect = resolveFromContext('base', context);
    const expectedAlias = resolveFromContext('alias', context);

    const node = createTestNode('rect');
    const direct = atomic(
      { kind: 'fill', fillKey: 'fill-1', field: 'paint', itemIndex: 0 },
      '{base}',
      values,
      node,
    );
    const alias = atomic(
      { kind: 'fill', fillKey: 'fill-1', field: 'paint', itemIndex: 0 },
      '{alias}',
      values,
      node,
    );

    expect(expectedDirect).toEqual(expectedAlias);
    expect(direct.ok && direct.value.resolvedValue).toMatchObject({
      type: 'solid',
      color: expectedDirect.kind === 'Resolved' ? expectedDirect.value : {},
    });
    expect(alias.ok && alias.value.resolvedValue).toEqual(
      direct.ok ? direct.value.resolvedValue : null,
    );
  });

  it('composes a binding-owned modifier after the Token-owned modifier and preserves metadata', () => {
    const tokenModifier = {
      type: 'alpha',
      value: '0.4',
      space: 'srgb',
    } as const;
    const bindingModifier = {
      type: 'alpha',
      value: '0.7',
      space: 'srgb',
    } as const;
    const node = createTestNode('rect');
    node.components.strokes = {
      strokes: [
        {
          referenceId: 'stroke-1',
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: { kind: 'uniform', value: 1 },
          opacity: 1,
          position: 'center',
          visible: true,
        },
      ],
    };
    const result = atomic(
      { kind: 'stroke', strokeKey: 'stroke-1', field: 'paint', itemIndex: 0 },
      '{brand}',
      new Map([
        [
          'brand',
          { type: 'color', source: '#ff0000ff', modifier: tokenModifier },
        ],
      ]),
      node,
      bindingModifier,
    );

    expect(result).toMatchObject({
      ok: true,
      value: {
        resolvedValue: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.7 } },
        source: { source: '{brand}', modifier: bindingModifier },
      },
    });
  });

  it('refuses a previously compatible Property-owned opacity modifier in both refresh paths', () => {
    const modifier = {
      type: 'alpha',
      value: '{alpha}',
      space: 'srgb',
    } as const;
    const node = createTestNode('rect', {
      effects: {
        effects: [
          {
            referenceId: 'shadow',
            type: 'dropShadow',
            radius: 4,
            visible: true,
            color: { r: 1, g: 0, b: 0, a: 0.5 },
            offset: { x: 0, y: 2 },
            spread: 0,
          },
        ],
      },
      valueSources: {
        sources: {
          'effect:shadow:color': {
            source: '{effect}',
            subField: 'color',
            modifier,
          },
        },
      },
    });
    const values = new Map<string, TokenValue>([
      ['brand', { type: 'color', source: '#ff0000ff' }],
      ['alpha', { type: 'opacity', source: '0.5' }],
      [
        'effect',
        {
          type: 'effect',
          parts: {
            type: 'dropShadow',
            color: '{brand}',
            radius: '4',
            x: '0',
            y: '2',
            spread: '0',
          },
        },
      ],
    ]);

    const enabledPaths = new Set(values.keys());
    const kinds = ['atomic', 'composite'] as const;
    const refresh = (kind: 'atomic' | 'composite') =>
      preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: node.id },
        bindingTarget:
          kind === 'atomic'
            ? { kind: 'effect', effectKey: 'shadow', field: 'color' }
            : {
                kind: 'composite',
                property: 'effect.all',
                effectKey: 'shadow',
              },
        authoredSource: kind === 'atomic' ? '{brand}' : '{effect}',
        tokenSnapshot: { values, enabledPaths },
        environment: { baseFontSize: 16 },
        currentNode: node,
        ...(kind === 'atomic' ? { modifier } : { preserveOverrides: true }),
      });
    for (const kind of kinds) {
      expect(refresh(kind), kind).toMatchObject({ ok: true });
    }
    values.set('alpha', { type: 'sizing', source: '0.75' });
    for (const kind of kinds) {
      expect(refresh(kind), kind).toMatchObject({
        ok: false,
        error: { code: 'incompatible-type' },
      });
    }
  });

  it('resolves binding-owned modifier references without treating them as Color sources', () => {
    const node = createTestNode('rect');
    const modifier = {
      type: 'alpha' as const,
      value: '{brand.alpha}',
      space: 'srgb' as const,
    };
    const result = atomic(
      { kind: 'fill', fillKey: 'fill-1', field: 'paint', itemIndex: 0 },
      '{brand.color}',
      new Map([
        ['brand.color', { type: 'color', source: '#ff0000ff' }],
        ['brand.alpha', { type: 'opacity', source: '70%' }],
      ]),
      node,
      modifier,
    );

    expect(result).toMatchObject({
      ok: true,
      value: {
        dependencies: ['brand.color', 'brand.alpha'],
        resolvedValue: { type: 'solid', color: { a: 0.7 } },
        source: { source: '{brand.color}', modifier },
      },
    });
  });

  it('preserves compatible solid paint shape and rejects gradients, images, and blur color targets', () => {
    const solid = createTestNode('rect');
    solid.components.fills = {
      fills: [
        {
          referenceId: 'fill-1',
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          opacity: 0.5,
          visible: false,
          blendMode: 'multiply',
        },
      ],
    };
    const solidResult = atomic(
      { kind: 'fill', fillKey: 'fill-1', field: 'paint' },
      '#ff0000ff',
      new Map(),
      solid,
    );
    expect(solidResult.ok).toBe(true);
    if (!solidResult.ok) return;
    expect(solidResult.value.intents[0]).toMatchObject({
      kind: 'update-collection-item',
      changes: {
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      },
    });

    const gradient = structuredClone(solid);
    gradient.components.fills!.fills[0]!.paint = {
      type: 'linear-gradient',
      stops: [],
      angle: 0,
    };
    expect(
      atomic(
        { kind: 'fill', fillKey: 'fill-1', field: 'paint' },
        '#ff0000ff',
        new Map(),
        gradient,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'incompatible-target-shape' },
    });

    const image = structuredClone(solid);
    image.components.fills!.fills[0]!.paint = {
      type: 'image',
      imageHash: 'hash',
      scaleMode: 'fill',
    };
    expect(
      atomic(
        { kind: 'fill', fillKey: 'fill-1', field: 'paint' },
        '#ff0000ff',
        new Map(),
        image,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'incompatible-target-shape' },
    });

    const blur = createTestNode('rect');
    blur.components.effects = {
      effects: [
        {
          referenceId: 'blur-1',
          type: 'backgroundBlur',
          visible: true,
          radius: 8,
        },
      ],
    };
    expect(
      atomic(
        { kind: 'effect', effectKey: 'blur-1', field: 'color' },
        '#ff0000ff',
        new Map(),
        blur,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'incompatible-target-shape' },
    });
  });
});

describe('preparePropertySource', () => {
  it.each([
    [
      'missing-reference',
      '{missing}',
      { kind: 'transform', field: 'width' },
      new Map(),
    ],
    [
      'cycle',
      '{cycle.a}',
      { kind: 'transform', field: 'width' },
      new Map([
        ['cycle.a', { type: 'sizing', source: '{cycle.b}' }],
        ['cycle.b', { type: 'sizing', source: '{cycle.a}' }],
      ]),
    ],
    [
      'incompatible-type',
      '{brand}',
      { kind: 'transform', field: 'width' },
      new Map([['brand', { type: 'color', source: '#ff0000ff' }]]),
    ],
    [
      'unsupported-unit',
      '{angle}',
      { kind: 'transform', field: 'rotation' },
      new Map([['angle', { type: 'number', source: '2rem' }]]),
    ],
    [
      'missing-basis',
      '{size}',
      { kind: 'transform', field: 'width' },
      new Map([['size', { type: 'sizing', source: '50%' }]]),
    ],
    ['non-finite', '1 / 0', { kind: 'transform', field: 'width' }, new Map()],
    ['out-of-range', '2', { kind: 'appearance', field: 'opacity' }, new Map()],
  ] as const)(
    'maps %s to a stable Property error code',
    (code, authoredSource, bindingTarget, values) => {
      expect(
        preparePropertySource({
          ...WIDTH_INPUT,
          bindingTarget,
          authoredSource,
          tokenSnapshot: {
            values: values as ReadonlyMap<string, TokenValue>,
            enabledPaths: new Set(values.keys()),
          },
        }),
      ).toMatchObject({ ok: false, error: { code } });
    },
  );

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

  it('materializes literal Width sources and retains their exact authored units', () => {
    const tokenSnapshot: PreparePropertySourceInput['tokenSnapshot'] = {
      values: new Map(),
      enabledPaths: new Set(),
    };
    for (const [authoredSource, resolvedValue, source] of [
      ['12', 12, null],
      ['12px', 12, { source: '12px' }],
      ['2rem', 32, { source: '2rem' }],
      ['2em', 32, { source: '2em' }],
    ] as const) {
      const result = preparePropertySource({
        ...WIDTH_INPUT,
        authoredSource,
        tokenSnapshot,
      });

      expect(result.ok, authoredSource).toBe(true);
      if (!result.ok) throw new Error('Expected a Width plan');
      expect(result.value.resolvedValue).toBe(resolvedValue);
      expect(result.value.source).toEqual(source);
    }
  });

  it.each(['number', 'dimension'] as const)(
    'binds a direct %s Token to Width through the canonical plan',
    (type) => {
      const result = preparePropertySource({
        ...WIDTH_INPUT,
        authoredSource: `{card.${type}}`,
        tokenSnapshot: {
          values: new Map([[`card.${type}`, { type, source: '2rem' }]]),
          enabledPaths: new Set([`card.${type}`]),
        },
      });
      expect(result).toMatchObject({
        ok: true,
        value: { propertyTarget: 'geometry.width', resolvedValue: 32 },
      });
    },
  );

  it('rejects raw geometry percentages before producing edits', () => {
    const result = preparePropertySource({
      ...WIDTH_INPUT,
      authoredSource: '50%',
      tokenSnapshot: {
        values: new Map([['card.percent', { type: 'sizing', source: '50%' }]]),
        enabledPaths: new Set(['card.percent']),
      },
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'missing-basis', propertyTarget: 'geometry.width' },
    });
  });

  it('normalizes opacity percent to 0..1 and rejects values above its range', () => {
    const opacity = (authoredSource: string) =>
      preparePropertySource({
        ...WIDTH_INPUT,
        bindingTarget: { kind: 'appearance', field: 'opacity' },
        authoredSource,
        tokenSnapshot: { values: new Map(), enabledPaths: new Set() },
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
      tokenSnapshot: { values: new Map(), enabledPaths: new Set() },
    });
    const letterSpacing = preparePropertySource({
      ...WIDTH_INPUT,
      bindingTarget: { kind: 'text', field: 'letterSpacing' },
      authoredSource: '-5%',
      tokenSnapshot: { values: new Map(), enabledPaths: new Set() },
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
        tokenSnapshot: { values: new Map(), enabledPaths: new Set() },
      }),
    ).toMatchObject({ ok: false, error: { code: 'unsupported-unit' } });
    expect(
      preparePropertySource({
        ...WIDTH_INPUT,
        bindingTarget: { kind: 'cornerRadius', field: 'all' },
        authoredSource: '-1px',
        tokenSnapshot: { values: new Map(), enabledPaths: new Set() },
      }),
    ).toMatchObject({ ok: false, error: { code: 'out-of-range' } });
  });

  it('accepts a signed authored Auto Layout gap', () => {
    expect(
      preparePropertySource({
        ...WIDTH_INPUT,
        bindingTarget: { kind: 'layout', field: 'gap' },
        authoredSource: '-25px',
        tokenSnapshot: { values: new Map(), enabledPaths: new Set() },
      }),
    ).toMatchObject({ ok: true, value: { resolvedValue: -25 } });
  });

  it('uses the document base font size inside referenced arithmetic', () => {
    const result = preparePropertySource({
      ...WIDTH_INPUT,
      authoredSource: '{space.base} * 2',
      tokenSnapshot: {
        values: new Map([
          ['space.base', { type: 'dimension', source: '1rem' }],
        ]),
        enabledPaths: new Set(['space.base']),
      },
      environment: { baseFontSize: 20 },
    });

    expect(result).toMatchObject({
      ok: true,
      value: { resolvedValue: 40 },
    });
  });
});

/**
 * A Property's unit and percentage rules are about the VALUE, so writing the
 * same value a longer way cannot change them.
 *
 * Every expression used to resolve to a unitless number, whatever went into
 * it, so appending `* 1` walked a source straight past both checks: Rotation
 * refused `1rem` and accepted `1rem * 1` as 16, and a Width that refused `50%`
 * for having no basis accepted `50% * 1` as 0.5 PIXELS. A rule with a two-
 * character bypass is not a rule, which is why these cases assert that the
 * long spelling and the short one reach the same verdict rather than merely
 * that the long one is refused.
 */
describe('a no-op arithmetic term cannot step around a Property policy', () => {
  const tokenSnapshot: PreparePropertySourceInput['tokenSnapshot'] = {
    values: new Map(),
    enabledPaths: new Set(),
  };
  const prepare = (bindingTarget: BindingTarget, authoredSource: string) =>
    preparePropertySource({
      ...WIDTH_INPUT,
      bindingTarget,
      authoredSource,
      tokenSnapshot,
    });

  const ROTATION = { kind: 'transform', field: 'rotation' } as const;
  const WIDTH = { kind: 'transform', field: 'width' } as const;
  const LINE_HEIGHT = { kind: 'text', field: 'lineHeight' } as const;

  it.each(['1rem', '16px', '50%'])(
    'refuses %s for Rotation however many no-ops are appended',
    (source) => {
      const bare = prepare(ROTATION, source);
      expect(bare).toMatchObject({
        ok: false,
        error: {
          code: 'unsupported-unit',
          propertyTarget: 'geometry.rotation',
        },
      });
      for (const spelling of [
        `${source} * 1`,
        `${source} + 0`,
        `${source} - 0`,
        `${source} * 1 * 1`,
      ]) {
        expect(prepare(ROTATION, spelling), spelling).toMatchObject({
          ok: false,
          error: { code: 'unsupported-unit' },
        });
      }
    },
  );

  it.each(['50% * 1', '50% + 0', '50% / 1', '50% * 1 + 0'])(
    'refuses %s for Width, exactly as it refuses a bare 50%',
    (authoredSource) => {
      expect(prepare(WIDTH, authoredSource)).toMatchObject({
        ok: false,
        error: { code: 'missing-basis', propertyTarget: 'geometry.width' },
      });
    },
  );

  it('reaches one line-height value for one authored intent', () => {
    // `1.2px` is not `120%`: one is a hair over a pixel, the other is a ratio
    // the renderer multiplies by the font size. The two spellings have to
    // arrive as the same tagged value, not merely both succeed.
    const bare = prepare(LINE_HEIGHT, '120%');
    const withNoOp = prepare(LINE_HEIGHT, '120% * 1');

    expect(bare).toMatchObject({
      ok: true,
      value: { resolvedValue: { unit: 'percent', value: 120 } },
    });
    expect(withNoOp).toMatchObject({
      ok: true,
      value: { resolvedValue: { unit: 'percent', value: 120 } },
    });
  });

  it('still lets a percentage compose with a length, and a length with a length', () => {
    // The rule is about the DIMENSION of the terms, not about refusing
    // arithmetic. A percent multiplied by a length is a length — that is the
    // whole reason a percent resolves as a ratio — and two lengths added are
    // still a length.
    expect(prepare(WIDTH, '50% * 20px')).toMatchObject({
      ok: true,
      value: { resolvedValue: 10 },
    });
    expect(prepare(WIDTH, '1rem + 8px')).toMatchObject({
      ok: true,
      value: { resolvedValue: 24 },
    });
    expect(prepare(ROTATION, '2 * 8')).toMatchObject({
      ok: true,
      value: { resolvedValue: 16 },
    });
  });

  it('reads a referenced Token as a term, not as a bare number', () => {
    // A reference is a term like any other: `{card.percent}` puts a percentage
    // into the expression whether or not the user typed a `%` themselves.
    const percentToken = {
      values: new Map<string, TokenValue>([
        ['card.percent', { type: 'sizing', source: '50%' }],
      ]),
      enabledPaths: new Set(['card.percent']),
    };
    const withPercentToken = (authoredSource: string) =>
      preparePropertySource({
        ...WIDTH_INPUT,
        authoredSource,
        tokenSnapshot: percentToken,
      });

    expect(withPercentToken('{card.percent}')).toMatchObject({
      ok: false,
      error: { code: 'missing-basis', propertyTarget: 'geometry.width' },
    });
    expect(withPercentToken('{card.percent} * 1')).toMatchObject({
      ok: false,
      error: { code: 'missing-basis' },
    });
    expect(withPercentToken('{card.percent} * 20px')).toMatchObject({
      ok: true,
      value: { resolvedValue: 10 },
    });
  });
});

describe('typography refresh', () => {
  const values = new Map<string, TokenValue>([
    ['font', { type: 'fontFamily', source: 'Inter' }],
    ['size', { type: 'fontSize', source: '20' }],
    ['weight', { type: 'fontWeight', source: '500' }],
    ['strong', { type: 'fontWeight', source: '700' }],
    ['leading', { type: 'lineHeight', source: '140%' }],
    ['tracking', { type: 'letterSpacing', source: '0%' }],
    [
      'type',
      {
        type: 'typography',
        parts: {
          fontFamily: '{font}',
          fontSize: '{size}',
          fontWeight: '{weight}',
          lineHeight: '{leading}',
          letterSpacing: '{tracking}',
        },
      },
    ],
  ]);
  const prepare = (preserveOverrides: boolean) => {
    const node = createTestNode('text');
    node.components.valueSources = {
      sources: {
        'text:fontFamily': { source: '{type}', subField: 'fontFamily' },
        'text:fontSize': { source: '{type}', subField: 'fontSize' },
        'text:lineHeight': { source: '{type}', subField: 'lineHeight' },
        'text:letterSpacing': { source: '{type}', subField: 'letterSpacing' },
        // The layer overrode one leg of the composite with its own Token.
        'text:fontWeight': { source: '{strong}' },
      },
    };
    return preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: node.id },
      bindingTarget: { kind: 'composite', property: 'text.typography' },
      authoredSource: '{type}',
      tokenSnapshot: { values, enabledPaths: new Set(values.keys()) },
      environment: { baseFontSize: 16 },
      currentNode: node,
      preserveOverrides,
    });
  };
  const touchesWeight = (result: ReturnType<typeof prepare>) =>
    result.ok &&
    result.value.intents.some((intent) =>
      JSON.stringify(intent).includes('fontWeight'),
    );

  it('follows only the legs still bound to the composite, keeping an overridden one', () => {
    const result = prepare(true);
    expect(result).toMatchObject({
      ok: true,
      value: { resolvedValue: { fontFamily: 'Inter', fontSize: 20 } },
    });
    expect(
      result.ok && 'fontWeight' in (result.value.resolvedValue as object),
    ).toBe(false);
    expect(touchesWeight(result)).toBe(false);
  });

  it('an explicit apply still replaces the override', () => {
    expect(touchesWeight(prepare(false))).toBe(true);
  });
});
