import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  TOKEN_DOMAIN,
  preparePropertySource,
  resolveTokenValue,
  type TokenValue,
  type Token,
} from '@repo/engine/tokens';

function fixture(source: string, referenceOnly = false) {
  const effect: TokenValue = {
    type: 'effect',
    parts: {
      type: 'dropShadow',
      color: '#ff0000ff',
      opacity: '{alpha}',
      x: '0',
      y: '2',
      radius: '4',
      spread: '0',
    },
  };
  const values = new Map<string, TokenValue>([
    ['effect', effect],
    ['alpha', { type: 'number', source }],
  ]);
  const context = new Map<string, Token>(
    [...values].map(([name, value]) => [
      name,
      { name, type: value.type, value },
    ]),
  );
  const node = createTestNode('rect');
  const apply = () =>
    preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: node.id },
      bindingTarget: { kind: 'composite', property: 'effect.all' },
      authoredSource: '{effect}',
      tokenSnapshot: {
        values,
        enabledPaths: new Set(referenceOnly ? ['effect'] : values.keys()),
      },
      environment: { baseFontSize: 16 },
      currentNode: node,
    });
  return { effect, values, context, apply };
}

describe('Effect opacity unit contract', () => {
  it.each(['0.5px', '0.05rem'])(
    'rejects reference amount %s during authoring, resolution and Apply',
    (source) => {
      const { effect, values, context, apply } = fixture(source);
      expect({
        authored: TOKEN_DOMAIN.prepare(
          { type: 'effect', value: effect },
          { values },
        ).ok,
        resolved: resolveTokenValue(effect, 'effect', context).kind,
        applied: apply().ok,
      }).toEqual({ authored: false, resolved: 'Invalid', applied: false });
    },
  );

  it('keeps reference-only ratio dependencies available to Token-owned opacity', () => {
    const { effect, values, context, apply } = fixture('25%', true);
    expect(
      TOKEN_DOMAIN.prepare({ type: 'effect', value: effect }, { values }).ok,
    ).toBe(true);
    expect(resolveTokenValue(effect, 'effect', context)).toMatchObject({
      kind: 'Resolved',
      value: { color: { a: 0.25 } },
    });
    expect(apply()).toMatchObject({
      ok: true,
      value: { resolvedValue: { color: { a: 0.25 } } },
    });
  });

  it.each(['alpha', 'lighten', 'darken', 'mix'] as const)(
    'rejects length units in a %s modifier reference',
    (type) => {
      const { context } = fixture('0.05rem');
      const modifier =
        type === 'mix'
          ? {
              type,
              value: '{alpha}',
              space: 'srgb' as const,
              color: '#0000ffff',
            }
          : { type, value: '{alpha}', space: 'srgb' as const };
      expect(
        resolveTokenValue(
          { type: 'color', source: '#ff0000ff', modifier },
          'color',
          context,
        ),
      ).toMatchObject({ kind: 'Invalid' });
    },
  );
});
