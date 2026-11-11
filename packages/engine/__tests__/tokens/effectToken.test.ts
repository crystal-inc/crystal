import { describe, expect, it } from 'vitest';
import type { BuiltinEffect } from '@repo/paint';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  TOKEN_DOMAIN,
  preparePropertySource,
  resolveTokenValue,
  nodeAcceptsCompositePropertySource,
  type TokenValue,
} from '../../src/tokens';
import {
  serializeTokenValue,
  parseTokenValue,
} from '../../src/tokens/serialization/valueCodec';
import { resolveAndWriteSource } from '../../src/tokens/binding/writeBack';

describe('Effect tokens', () => {
  it.each([undefined, '20%'])(
    'inherits referenced Color modifiers unless opacity %s overrides them',
    (opacity) => {
      const value: TokenValue = {
        type: 'effect',
        parts: {
          type: 'dropShadow',
          color: '{ink.alias}',
          x: '0',
          y: '4',
          radius: '8',
          spread: '0',
          ...(opacity === undefined ? {} : { opacity }),
        },
      };
      const values = new Map<string, TokenValue>([
        [
          'ink',
          {
            type: 'color',
            source: '#ff0000ff',
            modifier: { type: 'alpha', value: '25%', space: 'srgb' },
          },
        ],
        ['ink.alias', { type: 'color', source: '{ink}' }],
      ]);
      const context = new Map(
        [...values].map(([name, tokenValue]) => [
          name,
          { name, type: tokenValue.type, value: tokenValue },
        ]),
      );
      expect(resolveTokenValue(value, 'effect', context)).toMatchObject({
        kind: 'Resolved',
        value: { color: { r: 1, g: 0, b: 0, a: opacity ? 0.2 : 0.25 } },
      });
      context.set('effects.card', {
        name: 'effects.card',
        type: 'effect',
        value,
      });
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('rect', {
        effects: {
          effects: [
            {
              referenceId: 'shadow',
              type: 'dropShadow',
              radius: 8,
              color: { r: 1, g: 0, b: 0, a: 0.8 },
              visible: true,
            },
          ],
        },
      });
      graph.addNode(node);
      expect(
        resolveAndWriteSource(
          graph,
          node.id,
          { kind: 'effect', effectKey: 'shadow', field: 'color' },
          '{effects.card}',
          context,
          16,
          undefined,
          'color',
        ),
      ).toBe(true);
      expect(
        (
          graph.getNode(node.id)?.components.effects?.effects[0] as
            | BuiltinEffect
            | undefined
        )?.color,
      ).toMatchObject({ r: 1, g: 0, b: 0, a: opacity ? 0.2 : 0.25 });
    },
  );

  it.each([undefined, '20%', '{alpha.soft}'])(
    'inherits color alpha unless opacity %s overrides it',
    (opacity) => {
      const value = {
        type: 'effect' as const,
        parts: {
          type: 'dropShadow' as const,
          color: '{ink}',
          x: '0',
          y: '4',
          radius: '8',
          spread: '0',
          ...(opacity === undefined ? {} : { opacity }),
        },
      };
      const values = new Map<string, TokenValue>([
        ['ink', { type: 'color', source: '#ff000080' }],
        ['alpha.soft', { type: 'opacity', source: '0.2' }],
        ['effects.card', value],
      ]);
      expect(
        TOKEN_DOMAIN.prepare({ type: 'effect', value }, { values }).ok,
      ).toBe(true);
      expect(
        parseTokenValue(serializeTokenValue(value, 'effect'), 'effect'),
      ).toEqual(value);
      const alpha = opacity === undefined ? 128 / 255 : 0.2;
      expect(
        resolveTokenValue(
          value,
          'effect',
          new Map(
            [...values].map(([name, tokenValue]) => [
              name,
              { name, type: tokenValue.type, value: tokenValue },
            ]),
          ),
        ),
      ).toMatchObject({
        kind: 'Resolved',
        value: { color: { r: 1, g: 0, b: 0, a: alpha } },
      });
      const node = createTestNode('rect', {
        effects: {
          effects: [
            {
              referenceId: 'shadow',
              type: 'dropShadow',
              radius: 0,
              visible: true,
            },
          ],
        },
      });
      const result = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: node.id },
        bindingTarget: {
          kind: 'composite',
          property: 'effect.all',
          effectKey: 'shadow',
        },
        authoredSource: '{effects.card}',
        tokenSnapshot: { values, enabledPaths: new Set(values.keys()) },
        environment: { baseFontSize: 16 },
        currentNode: node,
      });
      expect(result.ok).toBe(true);
      if (result.ok)
        expect(
          result.value.intents.find((i) => i.kind === 'replace-collection'),
        ).toMatchObject({
          items: [{ color: { r: 1, g: 0, b: 0, a: alpha } }],
        });
    },
  );

  it.each(['number', 'dimension', 'spacing'] as const)(
    'authors and applies a Blur radius referencing a %s token',
    (type) => {
      const value: TokenValue = {
        type: 'effect',
        parts: { type: 'blur', radius: '{radius.base}' },
      };
      const values = new Map<string, TokenValue>([
        ['radius.base', { type, source: '12' }],
        ['effects.blur', value],
      ]);
      expect(
        TOKEN_DOMAIN.prepare({ type: 'effect', value }, { values }).ok,
      ).toBe(true);
      const node = createTestNode('rect', {
        effects: {
          effects: [{ type: 'blur', radius: 0, visible: true }],
        },
      });
      const result = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: node.id },
        bindingTarget: { kind: 'composite', property: 'effect.all' },
        authoredSource: '{effects.blur}',
        tokenSnapshot: { values, enabledPaths: new Set(values.keys()) },
        environment: { baseFontSize: 16 },
        currentNode: node,
      });
      expect(result.ok).toBe(true);
      if (result.ok)
        expect(
          result.value.intents.find(
            (intent) => intent.kind === 'replace-collection',
          ),
        ).toMatchObject({ items: [{ type: 'blur', radius: 12 }] });
    },
  );

  it.each(['blur', 'backgroundBlur'] as const)(
    'resolves and serializes %s without shadow-only parts',
    (type) => {
      const value: TokenValue = {
        type: 'effect',
        parts: { type, radius: '12px' },
      };
      expect(resolveTokenValue(value, 'effect', new Map())).toMatchObject({
        kind: 'Resolved',
        value: { type, radius: 12 },
      });
      const wire = serializeTokenValue(value, 'effect');
      expect(wire).toEqual({ type, radius: '12px' });
      expect(parseTokenValue(wire, 'effect')).toEqual(value);
    },
  );

  it('applies one effect to its stable target without replacing siblings', () => {
    const rect = createTestNode('rect', {
      valueSources: {
        sources: {
          'effect:first:radius': { source: '{old.radius}' },
          'effect:second:color': { source: '{old.color}' },
          'effect:second:offsetX': { source: '{old.offset}' },
        },
      },
      effects: {
        effects: [
          { referenceId: 'first', type: 'blur', radius: 3, visible: true },
          {
            referenceId: 'second',
            type: 'dropShadow',
            radius: 4,
            visible: false,
            color: { r: 1, g: 0, b: 0, a: 1 },
            offset: { x: 1, y: 2 },
            spread: 5,
          },
        ],
      },
    });
    const value: TokenValue = {
      type: 'effect',
      parts: { type: 'backgroundBlur', radius: '8' },
    };
    const result = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: rect.id },
      bindingTarget: {
        kind: 'composite',
        property: 'effect.all',
        effectKey: 'second',
      },
      authoredSource: '{effects.glass}',
      tokenSnapshot: {
        values: new Map([['effects.glass', value]]),
        enabledPaths: new Set(['effects.glass']),
      },
      environment: { baseFontSize: 16 },
      currentNode: rect,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const replacement = result.value.intents.find(
      (intent) => intent.kind === 'replace-collection',
    );
    expect(replacement).toMatchObject({
      items: [
        rect.components.effects!.effects[0],
        {
          referenceId: 'second',
          type: 'backgroundBlur',
          radius: 8,
          visible: false,
        },
      ],
    });
    expect(
      result.value.intents
        .filter((intent) => intent.kind === 'clear-binding')
        .map((intent) => intent.binding),
    ).toEqual([
      { kind: 'effect', effectKey: 'second', field: 'color' },
      { kind: 'effect', effectKey: 'second', field: 'offsetX' },
    ]);
    if (replacement?.kind === 'replace-collection') {
      expect(replacement.items[1]).not.toHaveProperty('color');
      expect(replacement.items[1]).not.toHaveProperty('offset');
    }
  });

  it('addresses an unstamped item by its index and assigns the requested stable key', () => {
    const rect = createTestNode('rect', {
      effects: {
        effects: [
          { referenceId: 'keep', type: 'blur', radius: 1, visible: true },
          { type: 'blur', radius: 2, visible: true },
        ],
      },
    });
    const target = {
      kind: 'composite' as const,
      property: 'effect.all' as const,
      effectKey: 'generated-key',
      itemIndex: 1,
    };
    expect(nodeAcceptsCompositePropertySource(rect, target)).toBe(true);
    const value: TokenValue = {
      type: 'effect',
      parts: { type: 'blur', radius: '9' },
    };
    const result = preparePropertySource({
      sceneTarget: { kind: 'node', nodeId: rect.id },
      bindingTarget: target,
      authoredSource: '{effect}',
      tokenSnapshot: {
        values: new Map([['effect', value]]),
        enabledPaths: new Set(['effect']),
      },
      environment: { baseFontSize: 16 },
      currentNode: rect,
    });
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(
        result.value.intents.find(
          (intent) => intent.kind === 'replace-collection',
        ),
      ).toMatchObject({
        items: [
          rect.components.effects!.effects[0],
          { referenceId: 'generated-key', radius: 9 },
        ],
      });
    expect(
      nodeAcceptsCompositePropertySource(rect, { ...target, itemIndex: 0 }),
    ).toBe(false);
  });

  it('advertises one effect with all four effect kinds', () => {
    expect(
      TOKEN_DOMAIN.types.find((type) => String(type.type) === 'effect')?.value,
    ).toMatchObject({
      cardinality: 'one',
      fields: expect.arrayContaining([
        expect.objectContaining({
          key: 'type',
          options: ['dropShadow', 'innerShadow', 'blur', 'backgroundBlur'],
        }),
      ]),
    });
  });

  it.each(['literal', 'atomic'] as const)(
    'preserves a %s field override during refresh and restores it on explicit reset',
    (kind) => {
      const rect = createTestNode('rect', {
        effects: {
          effects: [
            { referenceId: 'effect', type: 'blur', radius: 42, visible: true },
          ],
        },
        valueSources: {
          sources: {
            'effect:effect:type': {
              source: '{effects.card}',
              subField: 'type',
            },
            ...(kind === 'atomic'
              ? { 'effect:effect:radius': { source: '{radii.custom}' } }
              : {}),
          },
        },
      });
      const value: TokenValue = {
        type: 'effect',
        parts: { type: 'blur', radius: '8' },
      };
      const input = {
        sceneTarget: { kind: 'node' as const, nodeId: rect.id },
        bindingTarget: {
          kind: 'composite' as const,
          property: 'effect.all' as const,
          effectKey: 'effect',
        },
        authoredSource: '{effects.card}',
        tokenSnapshot: {
          values: new Map([['effects.card', value]]),
          enabledPaths: new Set(['effects.card']),
        },
        environment: { baseFontSize: 16 },
        currentNode: rect,
      };
      const refreshed = preparePropertySource({
        ...input,
        preserveOverrides: true,
      });
      expect(refreshed.ok).toBe(true);
      if (refreshed.ok) {
        expect(
          refreshed.value.intents.find(
            (intent) => intent.kind === 'replace-collection',
          ),
        ).toMatchObject({ items: [{ radius: 42 }] });
        expect(
          refreshed.value.intents.filter(
            (intent) => intent.kind === 'clear-binding',
          ),
        ).toEqual([]);
        expect(
          refreshed.value.intents
            .filter((intent) => intent.kind === 'set-binding-source')
            .map((intent) => intent.source.subField),
        ).toEqual(['type']);
      }
      const reset = preparePropertySource(input);
      expect(reset.ok).toBe(true);
      if (reset.ok)
        expect(
          reset.value.intents.find(
            (intent) => intent.kind === 'replace-collection',
          ),
        ).toMatchObject({ items: [{ radius: 8 }] });
    },
  );
});
