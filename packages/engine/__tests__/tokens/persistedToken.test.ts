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

function record(
  type: TokenType,
  value: unknown,
  attach = true,
): Y.Map<unknown> {
  const result = new Y.Map<unknown>();
  result.set('path', 'token.path');
  result.set('type', type);
  result.set('value', value);
  result.set('description', 'description');
  if (attach) {
    const doc = new Y.Doc();
    doc.getMap<Y.Map<unknown>>('records').set('record', result);
  }
  return result;
}

function decode(type: TokenType, value: unknown) {
  return decodePersistedTokenRecord(record(type, value), {
    setId: 'set',
    tokenId: 'var_id',
  });
}

describe('persisted token decoder', () => {
  it('rejects the removed legacy scopes field', () => {
    const yRecord = record('number', { type: 'number', source: '1' });
    yRecord.set('scopes', ['GAP']);
    expect(() =>
      decodePersistedTokenRecord(yRecord, {
        setId: 'set',
        tokenId: 'var_id',
      }),
    ).toThrow(PersistedTokenDecodeError);
  });

  it.each([
    ['NONE', 'GAP'],
    ['ALL_SCOPES', 'GAP'],
    ['NONE', 'ALL_SCOPES'],
  ])(
    'rejects exclusive general scope %s combined with %s',
    (general, other) => {
      const yRecord = record('number', { type: 'number', source: '1' });
      yRecord.set('scopes', [general, other]);
      expect(() =>
        decodePersistedTokenRecord(yRecord, {
          setId: 'set',
          tokenId: 'var_id',
        }),
      ).toThrow(PersistedTokenDecodeError);
    },
  );

  it.each(PRIMITIVE_TYPES)('accepts the declared primitive type %s', (type) => {
    const value = { type, source: 'literal' };
    expect(decode(type, value).value).toEqual(value);
  });

  it.each([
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
    ['border source', 'stroke', { type: 'stroke', source: '{border.base}' }],
    [
      'border parts',
      'stroke',
      {
        type: 'stroke',
        parts: { color: '#fff', width: '1', style: 'solid' },
      },
    ],
    ['shadow source', 'effect', { type: 'effect', source: '{shadow.base}' }],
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
  ] as const)('accepts %s', (_label, type, value) => {
    expect(decode(type, value).value).toEqual(value);
  });

  it('accepts every color modifier discriminant with exact fields', () => {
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
      expect(decode('color', value).value).toEqual(value);
    }
  });

  it.each([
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
    [
      'non-string scopes',
      'fontFamily',
      { type: 'fontFamily', source: 'x' },
      { scopes: ['ok', 1] },
    ],
  ] as const)('rejects %s', (_label, type, value, mutation) => {
    const yRecord = record(type, value);
    const options = { setId: 'set', tokenId: 'var_id' };
    if ('tokenId' in mutation) options.tokenId = mutation.tokenId;
    if ('path' in mutation) yRecord.set('path', mutation.path);
    if ('unknown' in mutation) yRecord.set('unknown', mutation.unknown);
    if ('scopes' in mutation) yRecord.set('scopes', mutation.scopes);
    expect(() => decodePersistedTokenRecord(yRecord, options)).toThrow(
      PersistedTokenDecodeError,
    );
  });

  it.each(['cyclic', 'shared', 'accessor', 'Yjs'] as const)(
    'rejects hostile %s values',
    (kind) => {
      let value: unknown;
      if (kind === 'cyclic') {
        const cyclic: Record<string, unknown> = {
          type: 'fontFamily',
          source: 'x',
        };
        cyclic.self = cyclic;
        value = cyclic;
      } else if (kind === 'shared') {
        const shared = { nested: true };
        value = { type: 'fontFamily', source: 'x', a: shared, b: shared };
      } else if (kind === 'accessor') {
        value = Object.defineProperty({ type: 'fontFamily' }, 'source', {
          get: () => 'x',
        });
      } else {
        value = new Y.Map<unknown>();
      }
      expect(() => decode('fontFamily', value)).toThrow(
        PersistedTokenDecodeError,
      );
    },
  );

  it('exposes a closed frozen typed decode failure without freezing caller input', () => {
    const callerValue = { type: 'fontFamily', source: 'x', unsupported: true };
    let caught: unknown;
    try {
      decode('fontFamily', callerValue);
    } catch (error) {
      caught = error;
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

  it('rejects sparse arrays instead of silently accepting missing scope entries', () => {
    const yRecord = record('fontFamily', { type: 'fontFamily', source: 'x' });
    yRecord.set('scopes', new Array<string>(1));

    expect(() =>
      decodePersistedTokenRecord(yRecord, {
        setId: 'set',
        tokenId: 'var_id',
      }),
    ).toThrow(PersistedTokenDecodeError);
  });

  it('rejects array accessors without invoking them', () => {
    let invocations = 0;
    const scopes: string[] = [];
    Object.defineProperty(scopes, '0', {
      configurable: true,
      enumerable: true,
      get: () => {
        invocations += 1;
        return 'ALL_FILLS';
      },
    });
    scopes.length = 1;
    const yRecord = record('fontFamily', { type: 'fontFamily', source: 'x' });
    yRecord.set('scopes', scopes);

    expect(() =>
      decodePersistedTokenRecord(yRecord, {
        setId: 'set',
        tokenId: 'var_id',
      }),
    ).toThrow(PersistedTokenDecodeError);
    expect(invocations).toBe(0);
  });

  it('makes TokenStore shadow rebuilding fail closed on malformed canonical tokens', () => {
    const doc = new Y.Doc();
    const set = new Y.Map<unknown>();
    set.set('sys:id', 'set');
    set.set('sys:name', 'Set');
    const tokens = new Y.Map<Y.Map<unknown>>();
    tokens.set(
      'var_id',
      record('effect', { type: 'effect', parts: null }, false),
    );
    set.set('tokens', tokens);
    doc.getMap<Y.Map<unknown>>('tokenSets').set('set', set);

    expect(() => rebuildSetShadow(set)).toThrow(PersistedTokenDecodeError);
  });
});
