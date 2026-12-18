import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import {
  flattenSelect,
  findSelectPath,
  type SelectNode,
} from '../../src/inputs/Select/types';

const NESTED: SelectNode[] = [
  { value: 'g', label: 'global' },
  {
    label: 'primitives',
    options: [
      { value: 'd', label: 'dupa' },
      { label: 'deep', options: [{ value: 'x', label: 'leaf' }] },
    ],
  },
];

describe('flattenSelect', () => {
  it('emits group headers inline (non-navigable) and numbers only leaves', () => {
    const { items, leafValues, leafLabels } = flattenSelect(NESTED);
    expect(
      items.map(
        (i) =>
          `${i.kind}:${i.depth}:${i.kind === 'option' ? i.value : i.kind === 'group' ? i.label : i.kind === 'note' ? i.text : 'separator'}`,
      ),
    ).toEqual([
      'option:0:g',
      'group:0:primitives',
      'option:1:d',
      'group:1:deep',
      'option:2:x',
    ]);
    // navIndex ↔ leafValues/leafLabels round-trip
    expect(leafValues).toEqual(['g', 'd', 'x']);
    expect(leafLabels).toEqual(['global', 'dupa', 'leaf']);
  });

  it('flat options produce depth-0 leaves only', () => {
    const { items, leafValues } = flattenSelect([
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ]);
    expect(items.every((i) => i.kind === 'option' && i.depth === 0)).toBe(true);
    expect(leafValues).toEqual(['a', 'b']);
  });

  it('preserves the icon and accent of a nested option', () => {
    const icon = createElement('svg');
    const accent = 'var(--agent-full-access)';
    const { items } = flattenSelect([
      {
        label: 'Modes',
        options: [{ value: 'full', label: 'Full access', icon, accent }],
      },
    ]);

    expect(items[1]).toMatchObject({ kind: 'option', icon, accent });
  });

  it('a group note renders under its header and is never navigable', () => {
    const { items, leafValues, leafLabels } = flattenSelect([
      { label: 'Local', note: 'Needs the desktop app', options: [] },
      { label: 'Cloud', options: [{ value: 'c', label: 'C' }] },
    ]);
    expect(items.map((i) => i.kind)).toEqual([
      'group',
      'note',
      'group',
      'option',
    ]);
    expect(items[1]).toMatchObject({
      kind: 'note',
      text: 'Needs the desktop app',
      depth: 1,
    });
    expect(leafValues).toEqual(['c']);
    expect(leafLabels).toEqual(['C']);
  });

  it('empty options → empty', () => {
    expect(flattenSelect([])).toEqual({
      items: [],
      leafValues: [],
      leafLabels: [],
    });
  });

  it('keeps unlabelled group notes out of navigation and nested selection labels', () => {
    const options: SelectNode[] = [
      {
        note: 'Needs the desktop app',
        options: [
          { label: 'Claude', options: [{ value: 'c', label: 'Sonnet' }] },
        ],
      },
    ];
    const { items, leafValues, leafLabels } = flattenSelect(options);
    expect(items.map((item) => [item.kind, item.depth])).toEqual([
      ['note', 0],
      ['group', 0],
      ['option', 1],
    ]);
    expect(leafValues).toEqual(['c']);
    expect(leafLabels).toEqual(['Sonnet']);
    expect(findSelectPath(options, 'c')).toBe('Claude/Sonnet');
  });
});

describe('findSelectPath', () => {
  it('joins ancestor group labels with the leaf, "/"-separated', () => {
    expect(findSelectPath(NESTED, 'x')).toBe('primitives/deep/leaf');
    expect(findSelectPath(NESTED, 'd')).toBe('primitives/dupa');
    expect(findSelectPath(NESTED, 'g')).toBe('global'); // flat leaf → no prefix
  });

  it('returns undefined for a value not in the tree', () => {
    expect(findSelectPath(NESTED, 'nope')).toBeUndefined();
  });
});
