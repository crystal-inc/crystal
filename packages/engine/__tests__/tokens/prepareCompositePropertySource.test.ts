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
      'effect.boxShadow',
      'border.all',
    ] as const) {
      expect(TOKEN_DOMAIN.forProperty(property)?.source).toMatchObject({
        kind: 'composite',
      });
    }
  });

  it.each([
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
        ['type.alias', { type: 'typography' as const, source: '{type.loop}' }],
        ['type.loop', { type: 'typography' as const, source: '{type.alias}' }],
      ]),
    ],
  ] as const)(
    'preserves the structured %s error for composite aliases',
    (code, values) => {
      const text = createTestNode('text');
      expect(
        preparePropertySource({
          sceneTarget: { kind: 'node', nodeId: text.id },
          bindingTarget: { kind: 'composite', property: 'text.typography' },
          authoredSource: '{type.alias}',
          tokenSnapshot: { values, enabledPaths: new Set(values.keys()) },
          environment: { baseFontSize: 16 },
          currentNode: text,
        }),
      ).toMatchObject({ ok: false, error: { code } });
    },
  );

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
              type: 'border',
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

  it('prepares every authored Box Shadow in order with type and optional blend mode', () => {
    const rect = createTestNode('rect', {
      effects: {
        effects: [
          {
            referenceId: 'shadow-existing',
            type: 'dropShadow',
            color: { r: 0, g: 0, b: 0, a: 0.2 },
            offset: { x: 0, y: 2 },
            radius: 4,
            spread: 0,
            visible: true,
          },
        ],
      },
    });
    const input = {
      sceneTarget: { kind: 'node', nodeId: rect.id },
      bindingTarget: {
        kind: 'composite',
        property: 'effect.boxShadow',
      } as never,
      authoredSource: '{shadow.card}',
      tokenSnapshot: {
        values: new Map([
          [
            'shadow.card',
            {
              type: 'boxShadow',
              parts: [
                {
                  type: 'innerShadow' as const,
                  color: '#ff000080',
                  x: '1px',
                  y: '2px',
                  blur: '3px',
                  spread: '-1px',
                  blendMode: 'multiply',
                },
                {
                  type: 'dropShadow' as const,
                  color: '#0000ffff',
                  x: '4px',
                  y: '5px',
                  blur: '6px',
                  spread: '0',
                },
              ],
            },
          ],
        ]),
        enabledPaths: new Set(['shadow.card']),
      },
      environment: { baseFontSize: 16 },
      currentNode: rect,
    } satisfies PreparePropertySourceInput;
    const result = preparePropertySource(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const replace = result.value.intents.find(
      (intent) => intent.kind === 'replace-collection',
    );
    expect(replace).toMatchObject({
      kind: 'replace-collection',
      collection: 'effects',
      items: [
        {
          referenceId: 'shadow-existing',
          type: 'innerShadow',
          offset: { x: 1, y: 2 },
          radius: 3,
          spread: -1,
          blendMode: 'multiply',
        },
        {
          type: 'dropShadow',
          offset: { x: 4, y: 5 },
          radius: 6,
          spread: 0,
        },
      ],
    });
    if (replace?.kind !== 'replace-collection') return;
    expect(replace.items[1]?.referenceId).toBeTruthy();
    expect(replace.items[1]?.referenceId).not.toBe('shadow-existing');
    const replay = preparePropertySource(input);
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(
        replay.value.intents.find(
          (intent) => intent.kind === 'replace-collection',
        ),
      ).toMatchObject({
        items: [
          { referenceId: 'shadow-existing' },
          { referenceId: replace.items[1]?.referenceId },
        ],
      });
    }
    const selectors = result.value.intents
      .filter((intent) => intent.kind === 'set-binding-source')
      .map((intent) => intent.source.subField);
    expect(selectors).toEqual([
      '0.type',
      '0.color',
      '0.x',
      '0.y',
      '0.blur',
      '0.spread',
      '0.blendMode',
      '1.type',
      '1.color',
      '1.x',
      '1.y',
      '1.blur',
      '1.spread',
    ]);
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
              type: 'border',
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
});
