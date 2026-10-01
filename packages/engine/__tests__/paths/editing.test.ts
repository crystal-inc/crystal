import { describe, expect, it } from 'vitest';
import { editPathSubPaths } from '../../src/paths/editing';
import type { SubPath } from '../../src/nodes';

const source = (): SubPath[] => [
  {
    closed: false,
    vertices: [
      { x: 1, y: 2, handleIn: null, handleOut: null, vertexType: 'straight' },
      {
        x: 10,
        y: 20,
        handleIn: { x: -5, y: 0 },
        handleOut: { x: 5, y: 0 },
        vertexType: 'mirrored',
      },
    ],
  },
  {
    closed: true,
    vertices: [
      { x: 30, y: 40, handleIn: null, handleOut: null, vertexType: 'straight' },
    ],
  },
];

describe('editPathSubPaths', () => {
  it('shares untouched subpaths while editing a vertex from the panel', () => {
    const before = source();
    const after = editPathSubPaths(before, {
      kind: 'set-vertex',
      at: { subPathIndex: 0, vertexIndex: 0 },
      changes: { x: 7, vertexType: 'asymmetric' },
    });
    expect(after[0]!.vertices[0]).toEqual({
      x: 7,
      y: 2,
      handleIn: { x: -30, y: 0 },
      handleOut: { x: 30, y: 0 },
      vertexType: 'asymmetric',
    });
    expect(after[0]!.vertices[1]).toBe(before[0]!.vertices[1]);
    expect(after[1]).toBe(before[1]);
    expect(before[0]!.vertices[0]!.x).toBe(1);
  });

  it('uses the same handle and vertex-type semantics for canvas edits', () => {
    const before = source();
    const moved = editPathSubPaths(before, {
      kind: 'translate-handle',
      at: { subPathIndex: 0, vertexIndex: 1 },
      handle: 'out',
      dx: 2,
      dy: 3,
    });
    expect(moved[0]!.vertices[1]!.handleOut).toEqual({ x: 7, y: 3 });
    expect(moved[0]!.vertices[1]!.handleIn).toEqual({ x: -7, y: -3 });
    const straight = editPathSubPaths(moved, {
      kind: 'toggle-vertex-type',
      at: { subPathIndex: 0, vertexIndex: 1 },
    });
    expect(straight[0]!.vertices[1]).toMatchObject({
      vertexType: 'straight',
      handleIn: null,
      handleOut: null,
    });
    expect(before[0]!.vertices[1]!.handleOut).toEqual({ x: 5, y: 0 });
  });

  it('translates multiple selected vertices and removes empty subpaths', () => {
    const before = source();
    const selected = [
      { subPathIndex: 0, vertexIndex: 1 },
      { subPathIndex: 1, vertexIndex: 0 },
    ];
    const moved = editPathSubPaths(before, {
      kind: 'translate-vertices',
      vertices: selected,
      dx: -4,
      dy: 6,
    });
    expect(moved[0]!.vertices[0]).toBe(before[0]!.vertices[0]);
    expect(moved[0]!.vertices[1]).toMatchObject({ x: 6, y: 26 });
    expect(moved[1]!.vertices[0]).toMatchObject({ x: 26, y: 46 });
    const removed = editPathSubPaths(before, {
      kind: 'remove-vertices',
      vertices: selected,
    });
    expect(removed).toHaveLength(1);
    expect(removed[0]!.vertices).toHaveLength(1);
    expect(before).toHaveLength(2);
  });

  it('moves every vertex of one subpath without touching the other subpath', () => {
    const before = source();
    const after = editPathSubPaths(before, {
      kind: 'translate-vertices',
      vertices: [
        { subPathIndex: 0, vertexIndex: 0 },
        { subPathIndex: 0, vertexIndex: 1 },
      ],
      dx: 4,
      dy: -3,
    });
    expect(after[0]!.vertices.map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 5, y: -1 },
      { x: 14, y: 17 },
    ]);
    expect(after[0]!.vertices[1]!.handleOut).toBe(
      before[0]!.vertices[1]!.handleOut,
    );
    expect(after[1]).toBe(before[1]);
    expect(before[0]!.vertices[0]).toMatchObject({ x: 1, y: 2 });
  });
});
