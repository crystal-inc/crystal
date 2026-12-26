import { expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  displacedWriteOf,
  noteDisplacedWrite,
  noteRestoredWrite,
  restoredWriteOf,
} from '../../src/crdt/restoredPropertyLineage';

/** The table bound documented by the module. */
const CAPACITY = 8192;

/** One map write per clock, in a document written by `client`. */
function writer(client: number, writes: number): Y.Item[] {
  const doc = new Y.Doc({ gc: false });
  doc.clientID = client;
  const map = doc.getMap<number>('map');
  const items: Y.Item[] = [];
  for (let index = 0; index < writes; index += 1) {
    map.set(`key-${index}`, index);
    items.push(map._map.get(`key-${index}`)!);
  }
  return items;
}

it('keeps writes of different clients at the same clock apart', () => {
  const doc = new Y.Doc();
  const [a0, a1] = writer(1, 2);
  const [b0, b1] = writer(2, 2);
  noteDisplacedWrite(doc, a1!, a0!);
  noteDisplacedWrite(doc, b1!, b0!);
  expect(displacedWriteOf(doc, a1)).toEqual(Y.createID(1, 0));
  expect(displacedWriteOf(doc, b1)).toEqual(Y.createID(2, 0));
  expect(displacedWriteOf(doc, a0)).toBeUndefined();
  noteRestoredWrite(doc, b1!, a0!.id);
  expect(restoredWriteOf(doc, b1!.id)).toEqual(Y.createID(1, 0));
  expect(restoredWriteOf(new Y.Doc(), b1!.id)).toBeUndefined();
});

it('forgets the oldest link first, and a renewed link keeps its place', () => {
  const doc = new Y.Doc();
  const items = writer(1, CAPACITY + 3);
  const target = items[0]!;
  for (let index = 1; index <= CAPACITY; index += 1)
    noteDisplacedWrite(doc, items[index]!, target);
  noteDisplacedWrite(doc, items[1]!, items[2]!);
  expect(displacedWriteOf(doc, items[1])).toEqual(items[2]!.id);
  noteDisplacedWrite(doc, items[CAPACITY + 1]!, target);
  expect(displacedWriteOf(doc, items[1])).toBeUndefined();
  expect(displacedWriteOf(doc, items[2])).toEqual(target.id);
  noteDisplacedWrite(doc, items[CAPACITY + 2]!, target);
  expect(displacedWriteOf(doc, items[2])).toBeUndefined();
  expect(displacedWriteOf(doc, items[CAPACITY + 2])).toEqual(target.id);
});
