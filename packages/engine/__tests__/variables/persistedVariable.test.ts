import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  decodePersistedVariableRecord,
  PersistedVariableDecodeError,
  isScopeApplicableToType,
  type AnyVariableValue,
  type VariableType,
} from '../../src/variables';
import { rebuildSetShadow } from '../../src/variables/shadow';

const PRIMITIVE_TYPES: readonly VariableType[] = [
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
];

const ALL_VARIABLE_TYPES: readonly VariableType[] = [
  ...PRIMITIVE_TYPES,
  'typography',
  'boxShadow',
  'border',
];

function record(type: VariableType, value: unknown, attach = true): Y.Map<unknown> {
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

function decode(type: VariableType, value: unknown) {
  return decodePersistedVariableRecord(record(type, value), {
    setId: 'set',
    variableId: 'var_id',
  });
}

describe('persisted variable decoder', () => {
  it('implements the declared semantic scope contract', () => {
    expect(isScopeApplicableToType('PARAGRAPH_INDENT', 'paragraphIndent')).toBe(true);
    expect(isScopeApplicableToType('ALL_STROKES', 'color')).toBe(true);
    for (const type of ALL_VARIABLE_TYPES) {
      expect(isScopeApplicableToType('NONE', type), `${type} NONE`).toBe(true);
      expect(isScopeApplicableToType('ALL_SCOPES', type), `${type} ALL_SCOPES`).toBe(true);
    }
  });

  it('rejects the removed legacy scopes field', () => {
    const yRecord = record('number', { type: 'number', source: '1' });
    yRecord.set('scopes', ['GAP']);
    expect(() =>
      decodePersistedVariableRecord(yRecord, {
        setId: 'set',
        variableId: 'var_id',
      }),
    ).toThrow(PersistedVariableDecodeError);
  });

  it.each([
    ['NONE', 'GAP'],
    ['ALL_SCOPES', 'GAP'],
    ['NONE', 'ALL_SCOPES'],
  ])('rejects exclusive general scope %s combined with %s', (general, other) => {
    const yRecord = record('number', { type: 'number', source: '1' });
    yRecord.set('scopes', [general, other]);
    expect(() =>
      decodePersistedVariableRecord(yRecord, {
        setId: 'set',
        variableId: 'var_id',
      }),
    ).toThrow(PersistedVariableDecodeError);
  });

  it.each(PRIMITIVE_TYPES)('accepts the declared primitive type %s', (type) => {
    const value = { type, source: type === 'boolean' ? 'true' : 'literal' };
    expect(decode(type, value).value).toEqual(value);
  });

  it.each([
    ['typography source', 'typography', { type: 'typography', source: '{type.base}' }],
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
    ['border source', 'border', { type: 'border', source: '{border.base}' }],
    [
      'border parts',
      'border',
      {
        type: 'border',
        parts: { color: '#fff', width: '1', style: 'solid' },
      },
    ],
    ['boxShadow source', 'boxShadow', { type: 'boxShadow', source: '{shadow.base}' }],
    [
      'boxShadow object parts',
      'boxShadow',
      {
        type: 'boxShadow',
        parts: {
          type: 'dropShadow',
          color: '#000',
          x: '0',
          y: '1',
          blur: '2',
          spread: '0',
        },
      },
    ],
    [
      'boxShadow array parts',
      'boxShadow',
      {
        type: 'boxShadow',
        parts: [
          {
            type: 'innerShadow',
            color: '#000',
            x: '0',
            y: '1',
            blur: '2',
            spread: '0',
            blendMode: 'multiply',
          },
        ],
      },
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
      const value: AnyVariableValue = {
        type: 'color',
        source: '#000',
        modifier,
      };
      expect(decode('color', value).value).toEqual(value);
    }
  });

  it.each([
    ['empty id', 'string', { type: 'string', source: 'x' }, { variableId: '' }],
    ['non-string path', 'string', { type: 'string', source: 'x' }, { path: 1 }],
    ['unknown record field', 'string', { type: 'string', source: 'x' }, { unknown: true }],
    ['null composite parts', 'boxShadow', { type: 'boxShadow', parts: null }, {}],
    ['unknown value field', 'string', { type: 'string', source: 'x', extra: true }, {}],
    ['wrong primitive source', 'string', { type: 'string', source: 1 }, {}],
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
      'boxShadow',
      {
        type: 'boxShadow',
        parts: {
          type: 'glow',
          color: '#000',
          x: '0',
          y: '0',
          blur: '0',
          spread: '0',
        },
      },
      {},
    ],
    ['non-string scopes', 'string', { type: 'string', source: 'x' }, { scopes: ['ok', 1] }],
  ] as const)('rejects %s', (_label, type, value, mutation) => {
    const yRecord = record(type, value);
    const options = { setId: 'set', variableId: 'var_id' };
    if ('variableId' in mutation) options.variableId = mutation.variableId;
    if ('path' in mutation) yRecord.set('path', mutation.path);
    if ('unknown' in mutation) yRecord.set('unknown', mutation.unknown);
    if ('scopes' in mutation) yRecord.set('scopes', mutation.scopes);
    expect(() => decodePersistedVariableRecord(yRecord, options)).toThrow(
      PersistedVariableDecodeError,
    );
  });

  it.each(['cyclic', 'shared', 'accessor', 'Yjs'] as const)('rejects hostile %s values', (kind) => {
    let value: unknown;
    if (kind === 'cyclic') {
      const cyclic: Record<string, unknown> = { type: 'string', source: 'x' };
      cyclic.self = cyclic;
      value = cyclic;
    } else if (kind === 'shared') {
      const shared = { nested: true };
      value = { type: 'string', source: 'x', a: shared, b: shared };
    } else if (kind === 'accessor') {
      value = Object.defineProperty({ type: 'string' }, 'source', {
        get: () => 'x',
      });
    } else {
      value = new Y.Map<unknown>();
    }
    expect(() => decode('string', value)).toThrow(PersistedVariableDecodeError);
  });

  it('exposes a closed frozen typed decode failure without freezing caller input', () => {
    const callerValue = { type: 'string', source: 'x', unsupported: true };
    let caught: unknown;
    try {
      decode('string', callerValue);
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({
      name: 'PersistedVariableDecodeError',
      code: 'InvalidPersistedVariable',
      failure: {
        reason: 'InvalidPersistedVariable',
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
    const yRecord = record('string', { type: 'string', source: 'x' });
    yRecord.set('scopes', new Array<string>(1));

    expect(() =>
      decodePersistedVariableRecord(yRecord, {
        setId: 'set',
        variableId: 'var_id',
      }),
    ).toThrow(PersistedVariableDecodeError);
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
    const yRecord = record('string', { type: 'string', source: 'x' });
    yRecord.set('scopes', scopes);

    expect(() =>
      decodePersistedVariableRecord(yRecord, {
        setId: 'set',
        variableId: 'var_id',
      }),
    ).toThrow(PersistedVariableDecodeError);
    expect(invocations).toBe(0);
  });

  it('makes VariableStore shadow rebuilding fail closed on malformed canonical tokens', () => {
    const doc = new Y.Doc();
    const set = new Y.Map<unknown>();
    set.set('sys:id', 'set');
    set.set('sys:name', 'Set');
    const tokens = new Y.Map<Y.Map<unknown>>();
    tokens.set('var_id', record('boxShadow', { type: 'boxShadow', parts: null }, false));
    set.set('tokens', tokens);
    doc.getMap<Y.Map<unknown>>('tokenSets').set('set', set);

    expect(() => rebuildSetShadow(set)).toThrow(PersistedVariableDecodeError);
  });
});
