import { describe, expect, it } from 'vitest';
import {
  applyOps,
  CompactDocumentState,
  CompactSnapshotError,
  decodeSnapshot,
  ENTITY_KINDS,
  encodeSnapshot,
  openSnapshot,
  type DocumentOp,
  type JsonValue,
} from '../src';

const page = (id: string, index: string): DocumentOp => ({
  op: 'create',
  id,
  kind: 'page',
  props: { 'sys:placement': { parentId: null, index } },
});
const node = (
  id: string,
  parentId: string,
  onPage: boolean,
  props: Record<string, JsonValue> = {},
): DocumentOp => ({
  op: 'create',
  id,
  kind: 'node',
  props: {
    'sys:type': 'frame',
    'sys:placement': onPage
      ? { parentId, parentKind: 'page', index: 'a0' }
      : { parentId, index: 'a0' },
    ...props,
  },
});

function documentOf(ops: DocumentOp[]): CompactDocumentState {
  const state = new CompactDocumentState();
  const result = applyOps(state, { opId: 'o', baseSeq: 0, ops }, 1);
  if (result.status !== 'accepted')
    throw new Error(JSON.stringify(result.rejection));
  return state;
}

describe('CDS2 snapshot', () => {
  it('existing kinds keep their snapshot indices', () => {
    // The kind is encoded as its index in ENTITY_KINDS: new kinds append only.
    expect(ENTITY_KINDS.slice(0, 8)).toEqual([
      'node',
      'page',
      'pageGroup',
      'tokenSet',
      'token',
      'theme',
      'themeGroup',
      'meta',
    ]);
    expect(ENTITY_KINDS.indexOf('program')).toBe(8);
  });

  it('round-trips a program entity', () => {
    const state = documentOf([
      {
        op: 'create',
        id: 'g',
        kind: 'program',
        props: { name: 'Glow', role: 'effect', source: 'src', inputs: [] },
      },
    ]);
    const decoded = decodeSnapshot(encodeSnapshot(state));
    expect(decoded.get('program', 'g', 'source')).toBe('src');
  });

  it('implies a template default even when that default is null or false', () => {
    const ops: DocumentOp[] = [page('p', 'a0')];
    for (let i = 0; i < 5; i++)
      ops.push(
        node(`n${i}`, 'p', true, {
          'text:maxLines': null,
          'appearance:locked': false,
          'transform:x': i,
        }),
      );
    const state = documentOf(ops);
    const decoded = decodeSnapshot(encodeSnapshot(state));
    for (let i = 0; i < 5; i++) {
      expect(decoded.get('node', `n${i}`, 'text:maxLines')).toBeNull();
      expect(decoded.get('node', `n${i}`, 'appearance:locked')).toBe(false);
      expect(decoded.get('node', `n${i}`, 'transform:x')).toBe(i);
    }
  });

  it('decodes equal values to one shared object', () => {
    const layout = {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
    };
    const state = documentOf([
      page('p', 'a0'),
      node('a', 'p', true, { layoutChild: layout }),
      node('b', 'p', true, { layoutChild: { ...layout } }),
    ]);
    const decoded = decodeSnapshot(encodeSnapshot(state));
    expect(decoded.get('node', 'a', 'layoutChild')).toEqual(layout);
    expect(decoded.get('node', 'a', 'layoutChild')).toBe(
      decoded.get('node', 'b', 'layoutChild'),
    );
  });

  it('keeps each page in its own chunk, loadable without the others', () => {
    const state = documentOf([
      page('p1', 'a0'),
      page('p2', 'a1'),
      node('root1', 'p1', true),
      node('child1', 'root1', false),
      node('root2', 'p2', true),
    ]);
    state.mergeText('child1', new Uint8Array([1, 2, 3]), { seq: 1, op: 99 });
    const reader = openSnapshot(encodeSnapshot(state));
    expect(reader.pageIds).toEqual(['p1', 'p2']);
    expect([...reader.state.ids('page')]).toEqual(['p1', 'p2']);
    expect([...reader.state.ids('node')]).toEqual([]);
    reader.loadPage('p1');
    expect([...reader.state.ids('node')]).toEqual(['root1', 'child1']);
    expect(reader.state.textUpdates('child1')).toEqual([
      new Uint8Array([1, 2, 3]),
    ]);
    expect(reader.isLoaded('p2')).toBe(false);
    reader.loadAll();
    expect([...reader.state.ids('node')]).toEqual(['root1', 'child1', 'root2']);
  });

  it('refuses bytes that are not a snapshot', () => {
    expect(() =>
      decodeSnapshot(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    ).toThrow(CompactSnapshotError);
  });
});
