import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createTestNode } from '../../../src/testing';
import { preparePropertySource } from '../../../src/tokens/preparePropertySource';

it.prop([
  fc.integer({ min: 1, max: 200 }),
  fc.integer({ min: 1, max: 64 }),
  fc.constantFrom('rem', 'em'),
])(
  'uses the document base font size for every rem/em materialization',
  (amount, baseFontSize, unit) => {
    const result = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: 'card' },
      bindingTarget: { kind: 'transform', field: 'width' },
      authoredSource: `${amount}${unit}`,
      tokenSnapshot: { values: new Map() },
      environment: { baseFontSize },
    });

    expect(result).toMatchObject({
      ok: true,
      value: { resolvedValue: amount * baseFontSize },
    });
  },
);

it.prop([
  fc.integer({ min: 0, max: 100 }),
  fc.integer({ min: 0, max: 100 }),
])(
  'applies every Property Color alpha modifier exactly once after the Token modifier',
  (tokenPercent, propertyPercent) => {
    const node = createTestNode('rect');
    const tokenAlpha = tokenPercent / 100;
    const propertyAlpha = propertyPercent / 100;
    const modifier = {
      type: 'alpha' as const,
      value: String(propertyAlpha),
      space: 'srgb' as const,
    };
    const result = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: node.id },
      bindingTarget: {
        kind: 'fill',
        fillKey: 'fill-1',
        field: 'paint',
        itemIndex: 0,
      },
      authoredSource: '{alias}',
      tokenSnapshot: {
        values: new Map([
          [
            'base',
            {
              type: 'color',
              source: '#336699ff',
              modifier: {
                type: 'alpha',
                value: String(tokenAlpha),
                space: 'srgb',
              },
            },
          ],
          ['alias', { type: 'color', source: '{base}' }],
        ]),
      },
      environment: { baseFontSize: 16 },
      currentNode: node,
      modifier,
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        resolvedValue: {
          type: 'solid',
          color: { a: propertyAlpha },
        },
        source: { source: '{alias}', modifier },
      },
    });
  },
);
