import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  decodePersistedTokenRecord,
  PersistedTokenDecodeError,
  type TokenValue,
  type TokenType,
} from '../../src/tokens';
import { rebuildSetShadow } from '../../src/tokens/shadow';

const PRIMITIVE_TYPES: readonly TokenType[] = [
  'color',
  'number',
  'dimension',
  'opacity',
  'sizing',
  'spacing',
  'borderRadius',
  'strokeWidth',
  'fontSize',
  'letterSpacing',
  'fontFamily',
  'fontWeight',
  'textCase',
  'textDecoration',
  'boolean',
];

function record(type: TokenType, value: unknown): Y.Map<unknown> {
  const result = new Y.Map<unknown>();
  result.set('path', 'token.path');
  result.set('type', type);
  result.set('value', value);
  result.set('description', 'description');
  return result;
}

function readRecords() {
  const doc = new Y.Doc();
  const records = doc.getMap<Y.Map<unknown>>('records');
  return {
    add(type: TokenType, value: unknown): Y.Map<unknown> {
      const row = record(type, value);
      records.set(String(records.size), row);
      return row;
    },
    close: () => doc.destroy(),
  };
}

function decode(record: Y.Map<unknown>, tokenId = 'var_id') {
  return decodePersistedTokenRecord(record, { setId: 'set', tokenId });
}

describe('persisted token decoder', () => {
  it('rejects a retired scopes field at the record boundary', () => {
    const records = readRecords();
    try {
      const row = records.add('number', { type: 'number', source: '1' });
      row.set('scopes', ['GAP']);
      expect(() => decode(row)).toThrow(
        expect.objectContaining({
          code: 'InvalidPersistedToken',
          failure: {
            reason: 'InvalidPersistedToken',
            detail: 'unsupported record field',
          },
        }),
      );
    } finally {
      records.close();
    }
  });

  it('accepts each declared primitive without changing its authored text', () => {
    const records = readRecords();
    try {
      for (const type of PRIMITIVE_TYPES) {
        const value = { type, source: 'literal' };
        expect(decode(records.add(type, value)).value, type).toEqual(value);
      }
    } finally {
      records.close();
    }
  });

  it('accepts referenced and authored Typography, Border, Shadow and Blur values', () => {
    const records = readRecords();
    try {
      const cases = [
        [
          'typography source',
          'typography',
          { type: 'typography', source: '{type.base}' },
        ],
        [
          'typography parts',
          'typography',
          {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontSize: '16',
              fontWeight: '500',
              lineHeight: '24',
              letterSpacing: '0',
              paragraphSpacing: '8',
              paragraphIndent: '2',
              textCase: 'none',
              textDecoration: 'underline',
            },
          },
        ],
        [
          'border source',
          'stroke',
          { type: 'stroke', source: '{border.base}' },
        ],
        [
          'border parts',
          'stroke',
          {
            type: 'stroke',
            parts: { color: '#fff', width: '1', style: 'solid' },
          },
        ],
        [
          'shadow source',
          'effect',
          { type: 'effect', source: '{shadow.base}' },
        ],
        [
          'shadow object parts',
          'effect',
          {
            type: 'effect',
            parts: {
              type: 'dropShadow',
              color: '#000',
              x: '0',
              y: '1',
              radius: '2',
              spread: '0',
            },
          },
        ],
        [
          'blur effect',
          'effect',
          { type: 'effect', parts: { type: 'blur', radius: '12' } },
        ],
      ] as const;
      for (const [label, type, value] of cases) {
        expect(decode(records.add(type, value)).value, label).toEqual(value);
      }
    } finally {
      records.close();
    }
  });

  it('accepts every color modifier discriminant with exact fields', () => {
    const records = readRecords();
    try {
      for (const modifier of [
        { type: 'lighten', value: '0.1', space: 'srgb' },
        { type: 'darken', value: '0.1', space: 'hsl' },
        { type: 'alpha', value: '0.5', space: 'lch' },
        { type: 'mix', value: '0.5', space: 'p3', color: '#fff' },
      ] as const) {
        const value: TokenValue = {
          type: 'color',
          source: '#000',
          modifier,
        };
        expect(decode(records.add('color', value)).value).toEqual(value);
      }
    } finally {
      records.close();
    }
  });

  it('rejects malformed record identity, value shapes and modifier fields for each input', () => {
    const records = readRecords();
    try {
      const cases = [
        [
          'empty id',
          'fontFamily',
          { type: 'fontFamily', source: 'x' },
          { tokenId: '' },
        ],
        [
          'non-string path',
          'fontFamily',
          { type: 'fontFamily', source: 'x' },
          { path: 1 },
        ],
        [
          'unknown record field',
          'fontFamily',
          { type: 'fontFamily', source: 'x' },
          { unknown: true },
        ],
        ['null composite parts', 'effect', { type: 'effect', parts: null }, {}],
        [
          'unknown value field',
          'fontFamily',
          { type: 'fontFamily', source: 'x', extra: true },
          {},
        ],
        [
          'wrong primitive source',
          'fontFamily',
          { type: 'fontFamily', source: 1 },
          {},
        ],
        [
          'wrong modifier type',
          'color',
          {
            type: 'color',
            source: '#000',
            modifier: { type: 'rotate', value: '1', space: 'srgb' },
          },
          {},
        ],
        [
          'wrong modifier space',
          'color',
          {
            type: 'color',
            source: '#000',
            modifier: { type: 'alpha', value: '1', space: 'xyz' },
          },
          {},
        ],
        [
          'missing mix color',
          'color',
          {
            type: 'color',
            source: '#000',
            modifier: { type: 'mix', value: '1', space: 'srgb' },
          },
          {},
        ],
        [
          'unknown typography part',
          'typography',
          {
            type: 'typography',
            parts: { fontSize: '12', unknown: 'x' },
          },
          {},
        ],
        [
          'invalid shadow part',
          'effect',
          {
            type: 'effect',
            parts: {
              type: 'glow',
              color: '#000',
              x: '0',
              y: '0',
              radius: '0',
              spread: '0',
            },
          },
          {},
        ],
      ] as const;
      for (const [label, type, value, mutation] of cases) {
        const row = records.add(type, value);
        if ('path' in mutation) row.set('path', mutation.path);
        if ('unknown' in mutation) row.set('unknown', mutation.unknown);
        const tokenId = 'tokenId' in mutation ? mutation.tokenId : undefined;
        expect(() => decode(row, tokenId), label).toThrow(
          PersistedTokenDecodeError,
        );
      }
    } finally {
      records.close();
    }
  });

  it('rejects malformed, hidden, and accessor values without invoking getters', () => {
    const records = readRecords();
    const shared = { nested: true };
    const cyclic: Record<string, unknown> = {
      type: 'fontFamily',
      source: 'x',
    };
    cyclic.self = cyclic;
    let fieldReads = 0;
    const fieldAccessor = Object.defineProperty(
      { type: 'fontFamily' },
      'source',
      {
        enumerable: true,
        get: () => {
          fieldReads += 1;
          return 'x';
        },
      },
    );
    const hiddenField = Object.defineProperty(
      { type: 'fontFamily', source: 'x' },
      'metadata',
      { enumerable: false, value: 'hidden' },
    );
    let arrayReads = 0;
    const arrayAccessor: string[] = [];
    Object.defineProperty(arrayAccessor, '0', {
      enumerable: true,
      get: () => {
        arrayReads += 1;
        return 'x';
      },
    });
    const nestedValue = (data: unknown) => ({
      type: 'fontFamily',
      source: 'x',
      data,
    });
    const cases = [
      ['cyclic value', cyclic, 'shared or cyclic value'],
      [
        'shared value',
        { ...nestedValue(shared), other: shared },
        'shared or cyclic value',
      ],
      [
        'object accessor',
        fieldAccessor,
        'unsupported accessor or hidden property',
      ],
      [
        'hidden data property',
        hiddenField,
        'unsupported accessor or hidden property',
      ],
      ['nested Yjs value', new Y.Map<unknown>(), 'attached Yjs value'],
      ['sparse array', nestedValue(new Array<string>(1)), 'sparse array'],
      [
        'array accessor',
        nestedValue(arrayAccessor),
        'unsupported accessor or hidden property',
      ],
    ] as const;
    try {
      for (const [label, value, detail] of cases) {
        const row = records.add('fontFamily', value);
        expect(() => decode(row), label).toThrow(
          expect.objectContaining({
            code: 'InvalidPersistedToken',
            failure: { reason: 'InvalidPersistedToken', detail },
          }),
        );
      }
      expect(fieldReads).toBe(0);
      expect(arrayReads).toBe(0);
    } finally {
      records.close();
    }
  });

  it('exposes a closed frozen typed decode failure without freezing caller input', () => {
    const callerValue = { type: 'fontFamily', source: 'x', unsupported: true };
    const records = readRecords();
    let caught: unknown;
    try {
      decode(records.add('fontFamily', callerValue));
    } catch (error) {
      caught = error;
    } finally {
      records.close();
    }

    expect(caught).toMatchObject({
      name: 'PersistedTokenDecodeError',
      code: 'InvalidPersistedToken',
      failure: {
        reason: 'InvalidPersistedToken',
        detail: 'unknown value field',
      },
    });
    const typed = caught as Error & { failure: object };
    expect(typed.cause).toBe(typed.failure);
    expect(Object.isFrozen(typed.failure)).toBe(true);
    expect(Object.isFrozen(callerValue)).toBe(false);
    callerValue.source = 'caller-can-still-edit';
  });

  it('makes TokenStore shadow rebuilding fail closed on malformed canonical tokens', () => {
    const doc = new Y.Doc();
    const set = new Y.Map<unknown>();
    set.set('sys:id', 'set');
    set.set('sys:name', 'Set');
    const tokens = new Y.Map<Y.Map<unknown>>();
    tokens.set('var_id', record('effect', { type: 'effect', parts: null }));
    set.set('tokens', tokens);
    doc.getMap<Y.Map<unknown>>('tokenSets').set('set', set);

    expect(() => rebuildSetShadow(set)).toThrow(PersistedTokenDecodeError);
  });
});
