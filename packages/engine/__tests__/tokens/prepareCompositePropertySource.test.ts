import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { uniformValue } from '@repo/shared';
import {
  TOKEN_DOMAIN,
  preparePropertySource,
  type PreparePropertySourceInput,
} from '@repo/engine/tokens';

describe('preparePropertySource composite plans', () => {
  it('gives every advertised composite Property an executable source policy', () => {
    for (const property of [
      'text.typography',
      'effect.all',
      'border.all',
    ] as const) {
      expect(TOKEN_DOMAIN.forProperty(property)?.source).toMatchObject({
        kind: 'composite',
      });
    }
  });

  it('keeps missing-reference and cycle errors distinct on one Typography target', () => {
    const text = createTestNode('text');
    for (const [code, values] of [
      [
        'missing-reference',
        new Map([
          [
            'type.alias',
            { type: 'typography' as const, source: '{type.missing}' },
          ],
        ]),
      ],
      [
        'cycle',
        new Map([
          [
            'type.alias',
            { type: 'typography' as const, source: '{type.loop}' },
          ],
          [
            'type.loop',
            { type: 'typography' as const, source: '{type.alias}' },
          ],
        ]),
      ],
    ] as const) {
      expect(
        preparePropertySource({
          sceneTarget: { kind: 'node', nodeId: text.id },
          bindingTarget: { kind: 'composite', property: 'text.typography' },
          authoredSource: '{type.alias}',
          tokenSnapshot: { values, enabledPaths: new Set(values.keys()) },
          environment: { baseFontSize: 16 },
          currentNode: text,
        }),
        code,
      ).toMatchObject({ ok: false, error: { code } });
    }
  });

  it('allows reference-only dependencies inside token-owned Effect opacity', () => {
    const node = createTestNode('rect');
    expect(
      preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: node.id },
        bindingTarget: { kind: 'composite', property: 'effect.all' },
        authoredSource: '{effect}',
        tokenSnapshot: {
          values: new Map([
            [
              'effect',
              {
                type: 'effect',
                parts: {
                  type: 'dropShadow',
                  color: '#ff0000ff',
                  opacity: '{alpha}',
                  radius: '4',
                  x: '0',
                  y: '2',
                  spread: '0',
                },
              },
            ],
            ['alpha', { type: 'opacity', source: '25%' }],
          ]),
          enabledPaths: new Set(['effect']),
        },
        environment: { baseFontSize: 16 },
        currentNode: node,
      }),
    ).toMatchObject({
      ok: true,
      value: { resolvedValue: { color: { a: 0.25 } } },
    });
  });

  it('prepares one complete Typography plan with faithful units and authored optional fields only', () => {
    const text = createTestNode('text');
    text.id = 'headline';

    const result = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: text.id },
      bindingTarget: {
        kind: 'composite',
        property: 'text.typography',
      } as never,
      authoredSource: '{type.heading}',
      tokenSnapshot: {
        values: new Map([
          [
            'type.heading',
            {
              type: 'typography',
              parts: {
                fontFamily: 'Inter',
                fontSize: '1rem',
                fontWeight: '700',
                lineHeight: '125%',
                letterSpacing: '0.05em',
                paragraphIndent: '-0.5rem',
              },
            },
          ],
        ]),
        enabledPaths: new Set(['type.heading']),
      },
      environment: { baseFontSize: 20 },
      currentNode: text,
    } satisfies PreparePropertySourceInput);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.resolvedValue).toEqual({
      fontFamily: 'Inter',
      fontSize: 20,
      fontWeight: 700,
      lineHeight: { unit: 'percent', value: 125 },
      letterSpacing: { unit: 'px', value: 1 },
      paragraphIndent: -10,
    });
    expect(
      result.value.intents
        .filter((intent) => intent.kind === 'set-binding-source')
        .map(
          (intent) => intent.binding.kind === 'text' && intent.binding.field,
        ),
    ).toEqual([
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'letterSpacing',
      'paragraphIndent',
    ]);
  });

  it('prepares Border color, width, and style against one stable stroke identity', () => {
    const rect = createTestNode('rect', {
      strokes: {
        strokes: [
          {
            referenceId: 'outline',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
            weight: uniformValue(2),
            opacity: 0.8,
            position: 'inside',
            visible: true,
            dashPattern: [0, 4],
            dashCap: 'round',
          },
        ],
      },
    });
    const input = {
      sceneTarget: { kind: 'node', nodeId: rect.id },
      bindingTarget: { kind: 'composite', property: 'border.all' } as never,
      authoredSource: '{border.card}',
      tokenSnapshot: {
        values: new Map([
          [
            'border.card',
            {
              type: 'stroke',
              parts: { color: '#ff0000ff', width: '3px', style: 'solid' },
            },
          ],
        ]),
        enabledPaths: new Set(['border.card']),
      },
      environment: { baseFontSize: 16 },
      currentNode: rect,
    } satisfies PreparePropertySourceInput;
    const result = preparePropertySource(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.resolvedValue).toEqual({
      color: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      width: 3,
      style: 'solid',
    });
    expect(
      result.value.intents
        .filter((intent) => intent.kind === 'set-binding-source')
        .map((intent) =>
          intent.binding.kind === 'stroke' ? intent.binding.field : null,
        ),
    ).toEqual(['paint', 'width', 'style']);
    expect(result.value.intents).toContainEqual(
      expect.objectContaining({
        kind: 'update-collection-item',
        itemId: 'outline',
        changes: expect.objectContaining({ dashPattern: [], dashCap: 'butt' }),
      }),
    );
  });

  it('uses the same stable effect identity and part selectors via key or positional selection', () => {
    const rect = createTestNode('rect', {
      effects: {
        effects: [
          {
            referenceId: 'effect-existing',
            type: 'blur',
            radius: 4,
            visible: true,
          },
        ],
      },
    });
    const tokenSnapshot = {
      values: new Map([
        [
          'effect.card',
          {
            type: 'effect',
            parts: {
              type: 'innerShadow',
              color: '#ff000080',
              x: '1px',
              y: '2px',
              radius: '3px',
              spread: '-1px',
            },
          },
        ],
      ]),
      enabledPaths: new Set(['effect.card']),
    } satisfies PreparePropertySourceInput['tokenSnapshot'];
    for (const target of [{ effectKey: 'effect-existing' }, { itemIndex: 0 }]) {
      const result = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: rect.id },
        bindingTarget: { kind: 'composite', property: 'effect.all', ...target },
        authoredSource: '{effect.card}',
        tokenSnapshot,
        environment: { baseFontSize: 16 },
        currentNode: rect,
      });
      expect(result.ok, JSON.stringify(target)).toBe(true);
      if (!result.ok) throw new Error('Expected an Effect plan');
      expect(
        result.value.intents.find(
          (intent) => intent.kind === 'replace-collection',
        ),
      ).toMatchObject({
        items: [
          {
            referenceId: 'effect-existing',
            type: 'innerShadow',
            offset: { x: 1, y: 2 },
            radius: 3,
            spread: -1,
          },
        ],
      });
      expect(
        result.value.intents
          .filter((intent) => intent.kind === 'set-binding-source')
          .map((intent) => intent.source.subField),
      ).toEqual(['type', 'color', 'x', 'y', 'radius', 'spread']);
    }
  });

  it('rejects a broken required composite part before returning any plan', () => {
    const rect = createTestNode('rect');
    const result = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: rect.id },
      bindingTarget: { kind: 'composite', property: 'border.all' } as never,
      authoredSource: '{border.invalid}',
      tokenSnapshot: {
        values: new Map([
          [
            'border.invalid',
            {
              type: 'stroke',
              parts: { color: '{missing}', width: '2', style: 'dashed' },
            },
          ],
        ]),
        enabledPaths: new Set(['border.invalid']),
      },
      environment: { baseFontSize: 16 },
      currentNode: rect,
    } satisfies PreparePropertySourceInput);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'missing-reference', propertyTarget: 'border.all' },
    });
  });

  it('a Border refresh follows only the legs still bound to it, keeping an overridden one', () => {
    const rect = createTestNode('rect', {
      strokes: {
        strokes: [
          {
            referenceId: 'outline',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
            weight: uniformValue(2),
            opacity: 1,
            position: 'inside',
            visible: true,
          },
        ],
      },
    });
    rect.components.valueSources = {
      sources: {
        // The layer overrode the Border's color leg with its own Token.
        'stroke:outline:paint': { source: '{brand}' },
        'stroke:outline:width': { source: '{border.card}', subField: 'width' },
        'stroke:outline:style': { source: '{border.card}', subField: 'style' },
      },
    };
    const values = new Map([
      [
        'border.card',
        {
          type: 'stroke' as const,
          parts: { color: '#ff0000ff', width: '3px', style: 'solid' },
        },
      ],
      ['brand', { type: 'color' as const, source: '#00ff00ff' }],
    ]);
    const prepare = (preserveOverrides: boolean) =>
      preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: rect.id },
        bindingTarget: { kind: 'composite', property: 'border.all' } as never,
        authoredSource: '{border.card}',
        tokenSnapshot: { values, enabledPaths: new Set(values.keys()) },
        environment: { baseFontSize: 16 },
        currentNode: rect,
        preserveOverrides,
      });
    const touchesPaint = (result: ReturnType<typeof prepare>) =>
      result.ok &&
      result.value.intents.some(
        (intent) =>
          (intent.kind === 'update-collection-item' &&
            'paint' in intent.changes) ||
          (intent.kind === 'set-binding-source' &&
            intent.binding.kind === 'stroke' &&
            intent.binding.field === 'paint'),
      );
    const refresh = prepare(true);
    expect(refresh.ok).toBe(true);
    expect(touchesPaint(refresh)).toBe(false);
    expect(refresh.ok && refresh.value.resolvedValue).toEqual({
      width: 3,
      style: 'solid',
    });
    // An explicit apply still replaces the override.
    expect(touchesPaint(prepare(false))).toBe(true);
  });
});
