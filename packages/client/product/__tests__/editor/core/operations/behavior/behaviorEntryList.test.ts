import { describe, expect, it } from 'vitest';
import {
  createBehaviorEntry,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  MAX_BEHAVIOR_TITLE_LENGTH,
} from '@repo/engine/nodes';
import {
  withBehaviorEntryAdded,
  withBehaviorEntryRemoved,
  withBehaviorEntryUpdated,
  withBehaviorParamValue,
} from '@/features/editor/core/operations/behavior/behaviorEntryList';

describe('behavior entry list edits', () => {
  it('adds at the end and refuses past the per-node limit', () => {
    const first = createBehaviorEntry({ kind: 'custom' });
    const second = createBehaviorEntry({ kind: 'hover' });
    expect(withBehaviorEntryAdded([first], second)).toEqual([first, second]);
    const full = Array.from({ length: MAX_BEHAVIOR_ENTRIES_PER_NODE }, () =>
      createBehaviorEntry({ kind: 'custom' }),
    );
    expect(
      withBehaviorEntryAdded(full, createBehaviorEntry({ kind: 'hover' })),
    ).toBeNull();
  });

  it('updates one entry and rejects a patch validateBehaviorEntry refuses', () => {
    const e = createBehaviorEntry({ kind: 'hover', title: 'Lift' });
    const other = createBehaviorEntry({ kind: 'press', title: 'Bounce' });
    const updated = withBehaviorEntryUpdated([e, other], e.id, {
      title: 'Lift 1.08',
    })!;
    expect(updated[0]!.title).toBe('Lift 1.08');
    expect(updated[1]).toBe(other);
    expect(
      withBehaviorEntryUpdated([e], e.id, {
        title: 'x'.repeat(MAX_BEHAVIOR_TITLE_LENGTH + 1),
      }),
    ).toBeNull();
    expect(withBehaviorEntryUpdated([e], 'missing', { title: 'y' })).toBeNull();
  });

  it('removes a field patched to undefined', () => {
    const e = createBehaviorEntry({ kind: 'hover', css: 'a {}' });
    const [next] = withBehaviorEntryUpdated([e], e.id, { css: undefined })!;
    expect(next).not.toHaveProperty('css');
  });

  it('removes by id and ignores an unknown id', () => {
    const a = createBehaviorEntry({ kind: 'hover' });
    const b = createBehaviorEntry({ kind: 'press' });
    expect(withBehaviorEntryRemoved([a, b], a.id)).toEqual([b]);
    expect(withBehaviorEntryRemoved([a, b], 'missing')).toEqual([a, b]);
  });

  it('sets a param value, clamping numbers and refusing values that do not fit', () => {
    const entry = createBehaviorEntry({
      kind: 'hover',
      params: [
        {
          key: 'lift',
          label: 'Lift',
          type: 'number',
          value: 4,
          min: 0,
          max: 24,
        },
        {
          key: 'easing',
          label: 'Easing',
          type: 'select',
          value: 'linear',
          options: ['linear', 'ease-out'],
        },
        { key: 'tint', label: 'Tint', type: 'color', value: '#000000' },
      ],
    });
    const value = (
      entries: ReturnType<typeof withBehaviorParamValue>,
      key: string,
    ) => entries?.[0]?.params?.find((param) => param.key === key)?.value;

    expect(
      value(withBehaviorParamValue([entry], entry.id, 'lift', 99), 'lift'),
    ).toBe(24);
    expect(
      value(
        withBehaviorParamValue([entry], entry.id, 'easing', 'ease-out'),
        'easing',
      ),
    ).toBe('ease-out');
    expect(
      withBehaviorParamValue([entry], entry.id, 'easing', 'spring'),
    ).toBeNull();
    expect(withBehaviorParamValue([entry], entry.id, 'tint', 'red')).toBeNull();
    expect(
      withBehaviorParamValue([entry], entry.id, 'lift', 'tall'),
    ).toBeNull();
    expect(withBehaviorParamValue([entry], entry.id, 'missing', 1)).toBeNull();
    expect(withBehaviorParamValue([entry], 'nope', 'lift', 1)).toBeNull();
  });
});
