import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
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

const a = {
  id: 'a',
  kind: 'hover',
  title: 'A',
  enabled: true,
  css: '&{}',
} as const;
const b = { id: 'b', kind: 'press', title: 'B', enabled: true } as const;
const c = {
  id: 'c',
  kind: 'navigate',
  title: 'C',
  enabled: false,
  navigate: { frameId: 'f2' },
} as const;
const d = {
  id: 'd',
  kind: 'load',
  title: 'D',
  enabled: true,
  js: 'run()',
} as const;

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
  it('updates only the row or order keys involved in each settled edit', () => {
    const doc = new Y.Doc();
    try {
      const node = attachedNode(doc);
      writeBehaviorRows(node, [a, c]);
      expect(readBehaviorRows(node)).toEqual([a, c]);
      expect(node.get(BEHAVIOR_PRESENT)).toBe(true);
      expect(node.get(behaviorRowKey('a'))).toEqual({
        kind: 'hover',
        title: 'A',
        enabled: true,
        css: '&{}',
      });
      expect(typeof node.get(behaviorOrderKey('a'))).toBe('string');

      const a2 = { ...a, title: 'A2' };
      const edits = [
        ['edit content', [a2, c], [behaviorRowKey('a')]],
        [
          'insert between',
          [a2, b, c],
          [behaviorRowKey('b'), behaviorOrderKey('b')],
        ],
        ['unchanged', [a2, b, c], []],
        ['move to last', [b, c, a2], [behaviorOrderKey('a')]],
        ['remove', [b, c], [behaviorRowKey('a'), behaviorOrderKey('a')]],
      ] as const;
      const changed = observeKeys(node);
      for (const [label, entries, keys] of edits) {
        changed.clear();
        writeBehaviorRows(node, entries);
        expect.soft([...changed].sort(), label).toEqual([...keys].sort());
        expect.soft(readBehaviorRows(node), label).toEqual(entries);
      }
      expect(node.has(behaviorRowKey('a'))).toBe(false);
      expect(node.has(behaviorOrderKey('a'))).toBe(false);
    } finally {
      doc.destroy();
    }
  });

  it('writes detached rows and preserves canonical encoded IDs without aliasing the caller', () => {
    const doc = new Y.Doc();
    try {
      const detached = new Y.Map<unknown>();
      writeInitialBehaviorRows(detached, [a, b, c]);
      doc.getMap('nodes').set('initial', detached);
      expect(readBehaviorRows(detached)).toEqual([a, b, c]);
      expect(detached.get(BEHAVIOR_PRESENT)).toBe(true);

      const node = attachedNode(doc, 'encoded');
      const entry = { ...c, id: 'x:y/z', navigate: { frameId: 'f2' } };
      expect(behaviorRowKey(entry.id)).toBe('behavior:row:x%3Ay%2Fz');
      expect(behaviorOrderKey(entry.id)).toBe('behavior:order:x%3Ay%2Fz');
      writeBehaviorRows(node, [entry]);
      expect(readBehaviorRows(node)).toEqual([entry]);
      expect(node.get('behavior:row:x%3Ay%2Fz')).toEqual({
        kind: 'navigate',
        title: 'C',
        enabled: false,
        navigate: { frameId: 'f2' },
      });
      entry.navigate.frameId = 'mutated';
      expect(readBehaviorRows(node)).toEqual([{ ...c, id: 'x:y/z' }]);
    } finally {
      doc.destroy();
    }
  });

  it('merges concurrent edits to different entries and concurrent appends', () => {
    const left = new Y.Doc();
    const right = new Y.Doc();
    try {
      writeBehaviorRows(attachedNode(left), [a, b]);
      sync(left, right);

      const a2 = { ...a, title: 'A2' };
      const b2 = { ...b, title: 'B2' };
      writeBehaviorRows(nodeOf(left), [a2, b, c]);
      writeBehaviorRows(nodeOf(right), [a, b2, d]);
      sync(left, right);

      const leftRead = readBehaviorRows(nodeOf(left));
      expect(leftRead).toEqual(readBehaviorRows(nodeOf(right)));
      expect(leftRead.slice(0, 2)).toEqual([a2, b2]);
      expect(
        leftRead.slice(2).sort((x, y) => x.id.localeCompare(y.id)),
      ).toEqual([c, d]);
    } finally {
      left.destroy();
      right.destroy();
    }
  });

  it('reads past corrupted peer rows and removes them on the next write', () => {
    const doc = new Y.Doc();
    try {
      const node = attachedNode(doc);
      writeBehaviorRows(node, [a, b]);
      node.set(behaviorRowKey('bad'), { kind: 'explode' });
      node.set(behaviorOrderKey('bad'), 'a5');
      node.delete(behaviorOrderKey('a'));
      expect(readBehaviorRows(node)).toEqual([b, a]);

      node.set(behaviorRowKey('s'), 'not a row');
      node.set(behaviorRowKey('arr'), [1, 2]);
      node.set(behaviorOrderKey('ghost'), 'a0');
      expect(readBehaviorRows(node)).toEqual([b, a]);

      node.set('behavior:row:%61', {
        kind: 'press',
        title: 'dup',
        enabled: true,
      });
      node.set('behavior:order:%61', 'a0');
      node.set('behavior:row:%E0%A4%A', {
        kind: 'press',
        title: 'broken',
        enabled: true,
      });
      expect(readBehaviorRows(node)).toEqual([b, a]);

      writeBehaviorRows(node, [a, b]);
      expect(readBehaviorRows(node)).toEqual([a, b]);
      for (const key of [
        behaviorRowKey('bad'),
        behaviorOrderKey('bad'),
        behaviorRowKey('s'),
        behaviorRowKey('arr'),
        behaviorOrderKey('ghost'),
        'behavior:row:%61',
        'behavior:order:%61',
        'behavior:row:%E0%A4%A',
      ])
        expect.soft(node.has(key), key).toBe(false);

      const forged = attachedNode(doc, 'forged');
      forged.set(behaviorRowKey('real'), {
        ...b,
        id: 'forged',
        title: 'R',
      });
      expect(readBehaviorRows(forged)).toEqual([
        { ...b, id: 'real', title: 'R' },
      ]);
    } finally {
      doc.destroy();
    }
  });

  it('rejects invalid entries, duplicate IDs and invalid URI IDs before a document write', () => {
    const doc = new Y.Doc();
    try {
      const node = attachedNode(doc);
      const empty = Y.encodeStateAsUpdate(doc);
      expect(() =>
        writeBehaviorRows(node, [a, { ...b, kind: 'explode' } as never]),
      ).toThrow(/behavior/);
      expect(Y.encodeStateAsUpdate(doc)).toEqual(empty);
      expect(() => writeBehaviorRows(node, [a, { ...b, id: 'a' }])).toThrow(
        /duplicate/,
      );
      expect(Y.encodeStateAsUpdate(doc)).toEqual(empty);
      expect(node.size).toBe(0);

      writeBehaviorRows(node, [a, b]);
      const populated = Y.encodeStateAsUpdate(doc);
      const invalidId = { ...a, id: '\uD800' };
      expect(() => writeBehaviorRows(node, [invalidId])).toThrow(
        /behavior: invalid entry id/,
      );
      expect(Y.encodeStateAsUpdate(doc)).toEqual(populated);
      expect(readBehaviorRows(node)).toEqual([a, b]);

      const detachedDuplicate = new Y.Map<unknown>();
      expect(() =>
        writeInitialBehaviorRows(detachedDuplicate, [a, { ...b, id: 'a' }]),
      ).toThrow(/duplicate/);
      doc.getMap('nodes').set('duplicate', detachedDuplicate);
      expect(detachedDuplicate.size).toBe(0);

      const detachedInvalid = new Y.Map<unknown>();
      expect(() =>
        writeInitialBehaviorRows(detachedInvalid, [b, invalidId]),
      ).toThrow(/behavior: invalid entry id/);
      doc.getMap('nodes').set('encoding', detachedInvalid);
      expect(detachedInvalid.size).toBe(0);
    } finally {
      doc.destroy();
    }
  });

  it('clears rows, ordering and presence through both empty-list boundaries', () => {
    const doc = new Y.Doc();
    try {
      const node = attachedNode(doc);
      node.set('untouched', 'original');
      for (const clear of [
        clearBehaviorRows,
        (target: Y.Map<unknown>) => writeBehaviorRows(target, []),
      ]) {
        writeBehaviorRows(node, [a, b]);
        expect(readBehaviorRows(node)).toEqual([a, b]);
        clear(node);
        expect([...node.entries()]).toEqual([['untouched', 'original']]);
        expect(readBehaviorRows(node)).toEqual([]);
      }

      const detached = new Y.Map<unknown>();
      writeInitialBehaviorRows(detached, []);
      doc.getMap('nodes').set('empty', detached);
      expect(detached.size).toBe(0);
    } finally {
      doc.destroy();
    }
  });

  it('re-keys each malformed peer order independently before extending it again', () => {
    const doc = new Y.Doc();
    try {
      for (const [index, bad] of ['!!!', '', 'zzzz', 'a'].entries()) {
        const node = attachedNode(doc, `hostile-order-${index}`);
        writeBehaviorRows(node, [a]);
        node.set(behaviorOrderKey('a'), bad);
        writeBehaviorRows(node, [a, c]);
        expect.soft(readBehaviorRows(node), bad).toEqual([a, c]);
        expect.soft(node.get(behaviorOrderKey('a')), bad).not.toBe(bad);
        expect.soft(typeof node.get(behaviorOrderKey('c')), bad).toBe('string');
        writeBehaviorRows(node, [a, c, d]);
        expect.soft(readBehaviorRows(node), bad).toEqual([a, c, d]);
      }
    } finally {
      doc.destroy();
    }
  });
});
