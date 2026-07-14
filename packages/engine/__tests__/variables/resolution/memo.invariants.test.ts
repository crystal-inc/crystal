import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveFromContext } from '../../../src/variables/resolution';
import type {
  AnyVariableValue,
  Variable,
  VariableType,
} from '../../../src/variables/types';

const ALL_VARIABLE_TYPES: readonly VariableType[] = [
  'color',
  'number',
  'boolean',
  'string',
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
  'fontFamily',
  'fontWeight',
  'textCase',
  'textDecoration',
  'asset',
  'other',
  'typography',
  'boxShadow',
  'border',
];

function literalVariable(type: VariableType): Variable {
  switch (type) {
    case 'color':
      return {
        name: type,
        type,
        value: { type, source: '#336699' },
      };
    case 'boolean':
      return { name: type, type, value: { type, source: 'true' } };
    case 'string':
      return { name: type, type, value: { type, source: 'hello' } };
    case 'fontFamily':
      return { name: type, type, value: { type, source: 'Inter' } };
    case 'fontWeight':
      return { name: type, type, value: { type, source: '700' } };
    case 'textCase':
      return { name: type, type, value: { type, source: 'upper' } };
    case 'textDecoration':
      return { name: type, type, value: { type, source: 'underline' } };
    case 'asset':
      return { name: type, type, value: { type, source: 'asset-id' } };
    case 'other':
      return { name: type, type, value: { type, source: 'other' } };
    case 'typography':
      return {
        name: type,
        type,
        value: {
          type,
          parts: {
            fontFamily: 'Inter',
            fontSize: '16',
            fontWeight: '400',
            lineHeight: '24',
            letterSpacing: '0',
          },
        },
      };
    case 'boxShadow':
      return {
        name: type,
        type,
        value: {
          type,
          parts: {
            type: 'dropShadow',
            color: '#00000040',
            x: '0',
            y: '4',
            blur: '8',
            spread: '0',
          },
        },
      };
    case 'border':
      return {
        name: type,
        type,
        value: {
          type,
          parts: { color: '#000000', width: '1', style: 'solid' },
        },
      };
    default:
      return { name: type, type, value: { type, source: '12' } };
  }
}

function aliasVariable(type: VariableType): Variable {
  return {
    name: `alias-${type}`,
    type,
    value: { type, source: '{base}' } as AnyVariableValue,
  };
}

function resolvePair(
  referencedType: VariableType,
  aliasType: VariableType,
  memoized: boolean,
) {
  const context = new Map<string, Variable>([
    ['base', literalVariable(referencedType)],
    ['alias', aliasVariable(aliasType)],
  ]);
  if (!memoized) return resolveFromContext('alias', context);
  const memo = new Map();
  resolveFromContext('base', context, undefined, memo);
  return resolveFromContext('alias', context, undefined, memo);
}

describe('variable resolution memo equivalence', () => {
  it('memoized and unmemoized resolution agree for every variable-type pair', () => {
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...ALL_VARIABLE_TYPES], {
          minLength: ALL_VARIABLE_TYPES.length,
          maxLength: ALL_VARIABLE_TYPES.length,
        }),
        (types) => {
          for (const referencedType of types) {
            for (const aliasType of types) {
              expect(
                resolvePair(referencedType, aliasType, true),
                `${referencedType} -> ${aliasType}`,
              ).toEqual(resolvePair(referencedType, aliasType, false));
            }
          }
        },
      ),
      { numRuns: 3 },
    );
  });

  it.each([
    ['string', 'number'],
    ['color', 'string'],
    ['fontWeight', 'number'],
  ] as const)('rejects incompatible %s -> %s references', (source, target) => {
    expect(resolvePair(source, target, false)).toBeUndefined();
    expect(resolvePair(source, target, true)).toBeUndefined();
  });

  it.each([
    ['number', 'spacing'],
    ['dimension', 'fontSize'],
    ['opacity', 'number'],
  ] as const)(
    'allows numeric hierarchy reference %s -> %s',
    (source, target) => {
      expect(resolvePair(source, target, false)).toBe(12);
      expect(resolvePair(source, target, true)).toBe(12);
    },
  );
});
