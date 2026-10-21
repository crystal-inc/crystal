import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

/** Heap retained by one decoded document holding `entries` map values. */
function bytesPerEntry(entries: number): number {
  const source = new Y.Doc();
  source.transact(() => {
    for (let node = 0; node < entries / 10; node += 1) {
      const fields = new Y.Map<unknown>();
      source.getMap<Y.Map<unknown>>('nodes').set(`node-${node}`, fields);
      for (let field = 0; field < 10; field += 1)
        fields.set(`component:field-${field}`, node + field / 2);
    }
  });
  const update = Y.encodeStateAsUpdate(source);
  source.destroy();
  gc();
  gc();
  const before = process.memoryUsage().heapUsed;
  const loaded = new Y.Doc();
  Y.applyUpdate(loaded, update);
  gc();
  gc();
  const retained = process.memoryUsage().heapUsed - before;
  expect(loaded.getMap('nodes').size).toBe(entries / 10);
  loaded.destroy();
  return retained / entries;
}

describe('patched Yjs decoding', () => {
  // The patch sizes each decoded value array to its length and keeps one
  // string per distinct map key. Unpatched, every entry carried ~17 empty
  // array slots and its own copy of the key: ~500 B per entry here, ~360 B
  // patched. A document is a few dozen entries per node, so this is a quarter
  // of an opened document's memory.
  it('keeps a decoded map entry small', () => {
    expect(bytesPerEntry(20_000)).toBeLessThan(430);
  });
});
