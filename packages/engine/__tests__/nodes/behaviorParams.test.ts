import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  MAX_BEHAVIOR_DESCRIPTION_LENGTH,
  MAX_BEHAVIOR_PARAMS,
  behaviorParamCssValue,
  behaviorParamValues,
  cloneNode,
  createBehaviorEntry,
  repairBehaviorEntry,
  validateBehaviorEntry,
  validateBehaviorParam,
  type BehaviorEntry,
  type BehaviorParam,
} from '../../src/nodes';
import {
  readBehaviorRows,
  writeBehaviorRows,
} from '../../src/scene/behaviorRows';
import { createTestNode } from '../../src/testing';

const lift = {
  key: 'lift',
  label: 'Lift',
  type: 'number',
  value: 2,
  unit: 'px',
  min: 0,
  max: 16,
  step: 1,
} as const;
const tint = {
  key: 'tint',
  label: 'Tint',
  type: 'color',
  value: '#FF8800',
} as const;
const easing = {
  key: 'easing',
  label: 'Easing',
  type: 'select',
  value: 'cubic-bezier(0.2, 0, 0, 1)',
  options: ['ease-out', 'cubic-bezier(0.2, 0, 0, 1)'],
} as const;
const glow = {
  key: 'glow',
  label: 'Glow',
  type: 'toggle',
  value: true,
} as const;

const base = { id: 'e1', kind: 'hover', title: 'Lift', enabled: true } as const;

describe('behavior description and params', () => {
  it('accepts a description and all four param types unchanged', () => {
    const input = {
      ...base,
      description: 'Card lifts slightly on hover',
      params: [lift, tint, easing, glow],
    };
    const repaired = repairBehaviorEntry(input);
    expect(repaired?.entry).toEqual(input);
    expect(repaired?.repairs).toEqual([]);
    expect(repaired?.entry.params?.[2]).not.toBe(easing);
  });

  it('trims the description and drops a blank or overlong one, keeping the entry', () => {
    expect(
      validateBehaviorEntry({ ...base, description: '  Lifts  ' })?.description,
    ).toBe('Lifts');
    const blank = repairBehaviorEntry({ ...base, description: '   ' });
    expect(blank?.entry).toEqual(base);
    expect(blank?.repairs).toHaveLength(1);
    const long = repairBehaviorEntry({
      ...base,
      description: 'x'.repeat(MAX_BEHAVIOR_DESCRIPTION_LENGTH + 1),
    });
    expect(long?.entry).toEqual(base);
    expect(validateBehaviorEntry({ ...base, description: 42 })).toEqual(base);
  });

  it('drops each invalid param on its own and reports it', () => {
    const repaired = repairBehaviorEntry({
      ...base,
      params: [
        lift,
        { ...tint, key: 'Tint' }, // key not a slug
        { ...glow, value: 'yes' }, // toggle not boolean
        { ...easing, value: 'linear' }, // not an option
        { ...tint, key: 'tint2', value: 'red' }, // not hex
        { ...lift, key: 'odd', unit: 'em' }, // unknown unit
        { ...lift, key: 'flip', min: 5, max: 1 }, // min > max
        { ...lift, key: 'zero', step: 0 }, // step not positive
        { ...lift, key: 'nan', value: Number.NaN },
        { ...glow, key: 'extra', foo: 1 }, // unknown field
        { ...easing, key: 'open', options: ['ease(', 'x'], value: 'x' }, // unbalanced
      ],
    });
    expect(repaired?.entry.params).toEqual([lift]);
    expect(repaired?.repairs.map((r) => r.index)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(repaired?.repairs.every((r) => r.field === 'params')).toBe(true);
  });

  it('clamps a number into its range and reports the clamp', () => {
    const repaired = repairBehaviorEntry({
      ...base,
      params: [{ ...lift, value: 40 }],
    });
    expect(repaired?.entry.params).toEqual([{ ...lift, value: 16 }]);
    expect(repaired?.repairs).toEqual([
      expect.objectContaining({ field: 'params', index: 0, key: 'lift' }),
    ]);
    const below = validateBehaviorParam({ ...lift, value: -3 });
    expect(below).toEqual({
      ok: true,
      param: { ...lift, value: 0 },
      clamped: true,
    });
  });

  it('keeps keys unique (first wins) and caps the count', () => {
    const many = Array.from({ length: MAX_BEHAVIOR_PARAMS + 2 }, (_, i) => ({
      ...glow,
      key: `p${i}`,
    }));
    const repaired = repairBehaviorEntry({
      ...base,
      params: [glow, { ...glow, value: false }, ...many],
    });
    const params = repaired!.entry.params!;
    expect(params).toHaveLength(MAX_BEHAVIOR_PARAMS);
    expect(params[0]).toEqual(glow);
    expect(new Set(params.map((p) => p.key)).size).toBe(params.length);
  });

  it('drops a non-array params field without dropping the entry', () => {
    const repaired = repairBehaviorEntry({ ...base, params: { lift } });
    expect(repaired?.entry).toEqual(base);
    expect(repaired?.repairs).toHaveLength(1);
  });

  it('formats CSS values and typed script values per type', () => {
    const params: BehaviorParam[] = [
      lift,
      tint,
      easing,
      glow,
      { ...glow, key: 'off', value: false },
    ];
    expect(params.map(behaviorParamCssValue)).toEqual([
      '2px',
      '#FF8800',
      'cubic-bezier(0.2, 0, 0, 1)',
      '1',
      '0',
    ]);
    expect(behaviorParamValues(params)).toEqual({
      lift: 2,
      tint: '#FF8800',
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
      glow: true,
      off: false,
    });
  });

  it('createBehaviorEntry and cloneNode copy params deeply', () => {
    const entry = createBehaviorEntry({
      kind: 'hover',
      description: 'D',
      params: [easing],
    });
    expect(entry.description).toBe('D');
    expect(entry.params).toEqual([easing]);
    const node = createTestNode('frame', { behavior: { entries: [entry] } });
    const copy = cloneNode(node, 'independent').components.behavior!
      .entries[0]!;
    expect(copy.params).toEqual([easing]);
    expect(copy.params).not.toBe(entry.params);
    const option = copy.params![0] as typeof easing;
    expect(option.options).not.toBe(
      (entry.params![0] as typeof easing).options,
    );
  });

  it('round-trips an entry with params through the Yjs keyed rows', () => {
    const doc = new Y.Doc();
    const yNode = doc.getMap('nodes').set('n', new Y.Map<unknown>());
    const entry: BehaviorEntry = {
      ...base,
      description: 'Lifts',
      params: [lift, tint, easing, glow],
    };
    writeBehaviorRows(yNode, [entry]);
    expect(readBehaviorRows(yNode)).toEqual([entry]);

    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const remote = other.getMap('nodes').get('n') as Y.Map<unknown>;
    expect(readBehaviorRows(remote)).toEqual([entry]);

    // A param edit rewrites only that entry's row.
    const edited = {
      ...entry,
      params: [{ ...lift, value: 6 }, tint, easing, glow],
    };
    writeBehaviorRows(yNode, [edited]);
    expect(readBehaviorRows(yNode)[0]!.params![0]).toEqual({
      ...lift,
      value: 6,
    });
  });
});
