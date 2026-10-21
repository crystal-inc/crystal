import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { BehaviorEntry } from '../../src/nodes/behavior';
import {
  clearBehaviorRows,
  readBehaviorRows,
  writeBehaviorRows,
  writeInitialBehaviorRows,
} from '../../src/scene/behaviorRows';
import {
  BEHAVIOR_PRESENT,
  behaviorOrderKey,
  behaviorRowKey,
} from '../../src/scene/keys';

const a = { id: 'a', kind: 'hover', title: 'A', enabled: true, css: '&{}' } as const;
const b = { id: 'b', kind: 'press', title: 'B', enabled: true } as const;
const c = {
  id: 'c',
  kind: 'navigate',
  title: 'C',
  enabled: false,
  navigate: { frameId: 'f2' },
} as const;
const d = { id: 'd', kind: 'load', title: 'D', enabled: true, js: 'run()' } as const;

function attachedNode(doc: Y.Doc, id = 'n'): Y.Map<unknown> {
  return doc.getMap('nodes').set(id, new Y.Map<unknown>());
}

function sync(left: Y.Doc, right: Y.Doc): void {
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left, Y.encodeStateVector(right)));
  Y.applyUpdate(left, Y.encodeStateAsUpdate(right, Y.encodeStateVector(left)));
}

function nodeOf(doc: Y.Doc, id = 'n'): Y.Map<unknown> {
  return doc.getMap('nodes').get(id) as Y.Map<unknown>;
}

function observeKeys(yNode: Y.Map<unknown>): Set<string> {
  const changed = new Set<string>();
  yNode.observe((e) => e.keysChanged.forEach((k) => changed.add(k)));
  return changed;
}

describe('behavior keyed rows', () => {
  let doc: Y.Doc;
  let yNode: Y.Map<unknown>;

  beforeEach(() => {
    doc = new Y.Doc();
    yNode = attachedNode(doc);
  });

  it('round-trips entries in order with the documented key shape', () => {
    writeBehaviorRows(yNode, [a, b]);
    expect(readBehaviorRows(yNode)).toEqual([a, b]);
    expect(yNode.get(BEHAVIOR_PRESENT)).toBe(true);
    expect(yNode.get(behaviorRowKey('a'))).toEqual({
      kind: 'hover',
      title: 'A',
      enabled: true,
      css: '&{}',
    });
    expect(typeof yNode.get(behaviorOrderKey('a'))).toBe('string');
  });

  it('encodes entry ids into the key', () => {
    expect(behaviorRowKey('x:y/z')).toBe('behavior:row:x%3Ay%2Fz');
    expect(behaviorOrderKey('x:y/z')).toBe('behavior:order:x%3Ay%2Fz');
    const odd = { ...b, id: 'x:y/z' };
    writeBehaviorRows(yNode, [odd]);
    expect(readBehaviorRows(yNode)).toEqual([odd]);
  });

  it('writes the initial set into a detached map', () => {
    const detached = new Y.Map<unknown>();
    writeInitialBehaviorRows(detached, [a, b, c]);
    doc.getMap('nodes').set('m', detached);
    expect(readBehaviorRows(detached)).toEqual([a, b, c]);
    expect(detached.get(BEHAVIOR_PRESENT)).toBe(true);
  });

  it('does not alias the caller objects', () => {
    const entry = { ...c, navigate: { frameId: 'f2' } };
    writeBehaviorRows(yNode, [entry]);
    entry.navigate.frameId = 'mutated';
    expect(readBehaviorRows(yNode)).toEqual([c]);
  });

  it('edits one entry without touching the others', () => {
    writeBehaviorRows(yNode, [a, b]);
    const changed = observeKeys(yNode);
    writeBehaviorRows(yNode, [{ ...a, title: 'A2' }, b]);
    expect([...changed]).toEqual([behaviorRowKey('a')]);
  });

  it('writes nothing when the list is unchanged', () => {
    writeBehaviorRows(yNode, [a, b, c]);
    const changed = observeKeys(yNode);
    writeBehaviorRows(yNode, [a, b, c]);
    expect([...changed]).toEqual([]);
  });

  it('moves one entry by rewriting only its order key', () => {
    writeBehaviorRows(yNode, [a, b, c]);
    const changed = observeKeys(yNode);
    writeBehaviorRows(yNode, [b, c, a]);
    expect(readBehaviorRows(yNode).map((e) => e.id)).toEqual(['b', 'c', 'a']);
    expect([...changed]).toEqual([behaviorOrderKey('a')]);
  });

  it('inserts between existing entries by writing only the new keys', () => {
    writeBehaviorRows(yNode, [a, c]);
    const changed = observeKeys(yNode);
    writeBehaviorRows(yNode, [a, b, c]);
    expect(readBehaviorRows(yNode).map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect([...changed].sort()).toEqual(
      [behaviorOrderKey('b'), behaviorRowKey('b')].sort(),
    );
  });

  it('removes a dropped entry with both of its keys', () => {
    writeBehaviorRows(yNode, [a, b]);
    writeBehaviorRows(yNode, [b]);
    expect(yNode.has(behaviorRowKey('a'))).toBe(false);
    expect(yNode.has(behaviorOrderKey('a'))).toBe(false);
    expect(readBehaviorRows(yNode)).toEqual([b]);
  });

  it('merges concurrent edits to different entries and concurrent appends', () => {
    const left = new Y.Doc();
    const right = new Y.Doc();
    writeBehaviorRows(attachedNode(left), [a, b]);
    sync(left, right);

    const a2 = { ...a, title: 'A2' };
    const b2 = { ...b, title: 'B2' };
    writeBehaviorRows(nodeOf(left), [a2, b, c]);
    writeBehaviorRows(nodeOf(right), [a, b2, d]);
    sync(left, right);

    const leftRead = readBehaviorRows(nodeOf(left));
    const rightRead = readBehaviorRows(nodeOf(right));
    expect(leftRead).toEqual(rightRead);
    expect(leftRead.slice(0, 2)).toEqual([a2, b2]);
    expect(leftRead.slice(2).map((e) => e.id).sort()).toEqual(['c', 'd']);
  });

  it('skips a malformed row written by another client and sorts a row without order last', () => {
    writeBehaviorRows(yNode, [a, b]);
    yNode.set(behaviorRowKey('bad'), { kind: 'explode' });
    yNode.delete(behaviorOrderKey('a'));
    expect(readBehaviorRows(yNode).map((e) => e.id)).toEqual(['b', 'a']);
  });

  it('skips non-object rows and orders without a row', () => {
    writeBehaviorRows(yNode, [a]);
    yNode.set(behaviorRowKey('s'), 'not a row');
    yNode.set(behaviorRowKey('arr'), [1, 2]);
    yNode.set(behaviorOrderKey('ghost'), 'a0');
    expect(readBehaviorRows(yNode)).toEqual([a]);
  });

  it('takes the entry id from the key, not from the row', () => {
    yNode.set(behaviorRowKey('real'), { id: 'forged', kind: 'press', title: 'R', enabled: true });
    expect(readBehaviorRows(yNode).map((e) => e.id)).toEqual(['real']);
  });

  it('removes malformed rows that are not in the written list', () => {
    writeBehaviorRows(yNode, [a]);
    yNode.set(behaviorRowKey('bad'), { kind: 'explode' });
    yNode.set(behaviorOrderKey('bad'), 'a5');
    writeBehaviorRows(yNode, [a, b]);
    expect(yNode.has(behaviorRowKey('bad'))).toBe(false);
    expect(yNode.has(behaviorOrderKey('bad'))).toBe(false);
  });

  it('refuses an invalid entry or a duplicate id before writing anything', () => {
    expect(() => writeBehaviorRows(yNode, [a, { ...b, kind: 'explode' } as never])).toThrow(
      /behavior/,
    );
    expect(() => writeBehaviorRows(yNode, [a, { ...b, id: 'a' }])).toThrow(/duplicate/);
    expect(yNode.size).toBe(0);
    const detached = new Y.Map<unknown>();
    expect(() => writeInitialBehaviorRows(detached, [a, { ...b, id: 'a' }])).toThrow(/duplicate/);
  });

  it('clears every behavior key', () => {
    writeBehaviorRows(yNode, [a, b]);
    clearBehaviorRows(yNode);
    expect([...yNode.keys()].filter((k) => k.startsWith('behavior:'))).toEqual([]);
    expect(readBehaviorRows(yNode)).toEqual([] as BehaviorEntry[]);
  });
});

describe('behavior keyed rows — empty list', () => {
  it('writing an empty list leaves no behavior keys', () => {
    const doc = new Y.Doc();
    const yNode = attachedNode(doc);
    writeBehaviorRows(yNode, [a]);
    writeBehaviorRows(yNode, []);
    expect([...yNode.keys()].filter((k) => k.startsWith('behavior:'))).toEqual([]);
    const detached = new Y.Map<unknown>();
    writeInitialBehaviorRows(detached, []);
    doc.getMap('nodes').set('m', detached);
    expect(detached.size).toBe(0);
  });
});

describe('behavior keyed rows — hostile stored state', () => {
  it.each(['!!!', '', 'zzzz', 'a'])(
    're-keys a peer order key %j that is not a valid fractional index',
    (bad) => {
      const doc = new Y.Doc();
      const yNode = attachedNode(doc);
      writeBehaviorRows(yNode, [a]);
      yNode.set(behaviorOrderKey('a'), bad);
      writeBehaviorRows(yNode, [a, c]);
      expect(readBehaviorRows(yNode).map((e) => e.id)).toEqual(['a', 'c']);
      expect(yNode.get(behaviorOrderKey('a'))).not.toBe(bad);
      expect(typeof yNode.get(behaviorOrderKey('c'))).toBe('string');
      writeBehaviorRows(yNode, [a, c, d]);
      expect(readBehaviorRows(yNode).map((e) => e.id)).toEqual(['a', 'c', 'd']);
    },
  );

  it('refuses an id that cannot be URI-encoded before writing anything', () => {
    const doc = new Y.Doc();
    const yNode = attachedNode(doc);
    writeBehaviorRows(yNode, [a, b]);
    const before = new Map(yNode.entries());
    expect(() => writeBehaviorRows(yNode, [{ ...a, id: '\uD800' }])).toThrow(/behavior: invalid entry id/);
    expect(new Map(yNode.entries())).toEqual(before);
    expect(readBehaviorRows(yNode)).toEqual([a, b]);

    const detached = new Y.Map<unknown>();
    expect(() => writeInitialBehaviorRows(detached, [b, { ...a, id: '\uD800' }])).toThrow(
      /behavior: invalid entry id/,
    );
    doc.getMap('nodes').set('m', detached);
    expect(detached.size).toBe(0);
  });

  it('ignores non-canonically encoded keys and removes them on write', () => {
    const doc = new Y.Doc();
    const yNode = attachedNode(doc);
    writeBehaviorRows(yNode, [a]);
    yNode.set('behavior:row:%61', { kind: 'press', title: 'dup', enabled: true });
    yNode.set('behavior:order:%61', 'a0');
    yNode.set('behavior:row:%E0%A4%A', { kind: 'press', title: 'broken', enabled: true });
    expect(readBehaviorRows(yNode)).toEqual([a]);
    writeBehaviorRows(yNode, [a, b]);
    expect(yNode.has('behavior:row:%61')).toBe(false);
    expect(yNode.has('behavior:order:%61')).toBe(false);
    expect(yNode.has('behavior:row:%E0%A4%A')).toBe(false);
    expect(readBehaviorRows(yNode)).toEqual([a, b]);
  });
});
