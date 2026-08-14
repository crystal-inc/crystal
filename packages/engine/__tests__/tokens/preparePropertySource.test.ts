import { describe, expect, it } from 'vitest';
import {
  preparePropertySource,
  type PreparePropertySourceInput,
} from '@repo/engine/tokens';

const WIDTH_INPUT = {
  sceneTarget: { kind: 'node', nodeId: 'card' },
  propertyTarget: 'geometry.width',
  authoredSource: '{card.size}',
  tokenSnapshot: {
    values: new Map([['card.size', { type: 'sizing', source: '4rem' }]]),
  },
  environment: { baseFontSize: 16 },
} as const satisfies PreparePropertySourceInput;

describe('preparePropertySource', () => {
  it('prepares one canonical materialized Width plan without mutation', () => {
    expect(preparePropertySource(WIDTH_INPUT)).toEqual({
      ok: true,
      value: {
        propertyTarget: 'geometry.width',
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
    'materializes authored Sizing source %s for Width',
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

      expect(result).toEqual({
        ok: false,
        error: {
          code: 'missing-percentage-basis',
          propertyTarget: 'geometry.width',
          message:
            "Raw percentages have no geometry basis for 'geometry.width'",
        },
      });
    },
  );
});
