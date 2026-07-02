import { describe, expect, it } from 'vitest';
import { buildSetsTree, buildSetSelectTree } from '@/features/variables/shared/setsTree';

describe('buildSetsTree', () => {
  it('flat sets stay at root level', () => {
    const tree = buildSetsTree([
      { id: 'a', name: 'colors' },
      { id: 'b', name: 'spacing' },
    ]);
    expect(tree).toEqual([
      { kind: 'leaf', setId: 'a', label: 'colors', level: 0, parentPath: '' },
      { kind: 'leaf', setId: 'b', label: 'spacing', level: 0, parentPath: '' },
    ]);
  });

  it('nested sets produce synthetic folder + leaves', () => {
    const tree = buildSetsTree([
      { id: 'a', name: 'colors/light' },
      { id: 'b', name: 'colors/dark' },
    ]);
    expect(tree).toEqual([
      { kind: 'folder', path: 'colors', label: 'colors', level: 0 },
      { kind: 'leaf', setId: 'a', label: 'light', level: 1, parentPath: 'colors' },
      { kind: 'leaf', setId: 'b', label: 'dark', level: 1, parentPath: 'colors' },
    ]);
  });

  it('mixed root + nested preserves insertion order', () => {
    const tree = buildSetsTree([
      { id: 'a', name: 'primitives' },
      { id: 'b', name: 'colors/light' },
      { id: 'c', name: 'colors/dark' },
      { id: 'd', name: 'spacing' },
    ]);
    expect(tree.map((n) => n.kind === 'leaf' ? `leaf:${n.setId}` : `folder:${n.path}`)).toEqual([
      'leaf:a',
      'folder:colors',
      'leaf:b',
      'leaf:c',
      'leaf:d',
    ]);
  });

  it('deep nesting creates folders at each level', () => {
    const tree = buildSetsTree([{ id: 'x', name: 'a/b/c' }]);
    expect(tree).toEqual([
      { kind: 'folder', path: 'a', label: 'a', level: 0 },
      { kind: 'folder', path: 'a/b', label: 'b', level: 1 },
      { kind: 'leaf', setId: 'x', label: 'c', level: 2, parentPath: 'a/b' },
    ]);
  });

  it('shared folder is only emitted once across siblings', () => {
    const tree = buildSetsTree([
      { id: 'a', name: 'ui/buttons/primary' },
      { id: 'b', name: 'ui/buttons/secondary' },
      { id: 'c', name: 'ui/inputs/text' },
    ]);
    const folders = tree.filter((n) => n.kind === 'folder').map((n) => (n as { path: string }).path);
    expect(folders).toEqual(['ui', 'ui/buttons', 'ui/inputs']);
  });

  it('leaf with explicit parent-as-set: both a set named "colors" and "colors/light"', () => {
    // When a set literally named "colors" exists AND "colors/light" also
    // exists, the literal "colors" becomes a leaf at level 0; then the folder
    // synthetic for "colors/light" wraps the deeper leaf. No duplicate folder.
    const tree = buildSetsTree([
      { id: 'a', name: 'colors' },
      { id: 'b', name: 'colors/light' },
    ]);
    expect(tree).toEqual([
      { kind: 'leaf', setId: 'a', label: 'colors', level: 0, parentPath: '' },
      { kind: 'folder', path: 'colors', label: 'colors', level: 0 },
      { kind: 'leaf', setId: 'b', label: 'light', level: 1, parentPath: 'colors' },
    ]);
  });

  it('empty input returns empty array', () => {
    expect(buildSetsTree([])).toEqual([]);
  });
});

describe('buildSetSelectTree', () => {
  it('flat sets stay as root leaves', () => {
    expect(
      buildSetSelectTree([
        { id: 'a', name: 'global' },
        { id: 'b', name: 'spacing' },
      ]),
    ).toEqual([
      { value: 'a', label: 'global' },
      { value: 'b', label: 'spacing' },
    ]);
  });

  it('a slashed set nests under a group; remainder is the leaf label', () => {
    expect(
      buildSetSelectTree([
        { id: 'a', name: 'global' },
        { id: 'b', name: 'primitives/dupa' },
      ]),
    ).toEqual([
      { value: 'a', label: 'global' },
      { label: 'primitives', options: [{ value: 'b', label: 'dupa' }] },
    ]);
  });

  it('siblings share one group; several prefixes yield several groups', () => {
    expect(
      buildSetSelectTree([
        { id: 'a', name: 'primitives/one' },
        { id: 'b', name: 'primitives/two' },
        { id: 'c', name: 'semantic/three' },
      ]),
    ).toEqual([
      {
        label: 'primitives',
        options: [
          { value: 'a', label: 'one' },
          { value: 'b', label: 'two' },
        ],
      },
      { label: 'semantic', options: [{ value: 'c', label: 'three' }] },
    ]);
  });

  it('deep path nests all the way: abc/def/ghi/jkl → abc > def > ghi > leaf jkl', () => {
    expect(buildSetSelectTree([{ id: 'z', name: 'abc/def/ghi/jkl' }])).toEqual([
      {
        label: 'abc',
        options: [
          {
            label: 'def',
            options: [{ label: 'ghi', options: [{ value: 'z', label: 'jkl' }] }],
          },
        ],
      },
    ]);
  });

  it('a set literally named like a folder becomes a sibling leaf of that group', () => {
    expect(
      buildSetSelectTree([
        { id: 'a', name: 'colors' },
        { id: 'b', name: 'colors/light' },
      ]),
    ).toEqual([
      { value: 'a', label: 'colors' },
      { label: 'colors', options: [{ value: 'b', label: 'light' }] },
    ]);
  });

  it('empty input returns empty array', () => {
    expect(buildSetSelectTree([])).toEqual([]);
  });
});
