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

  // The length a value array is sized by comes from the update itself.
  it.each([2 ** 32, 30_000_000])(
    'refuses a value count of %i the update cannot hold without reserving it',
    (count) => {
      const source = new Y.Doc();
      source.getMap('m').set('k', 'v');
      const update = Y.encodeStateAsUpdate(source);
      source.destroy();
      // ContentAny: count 1, then the string 'v' (type 119, length 1, 'v').
      const at = update.findIndex(
        (_, i) =>
          update[i] === 1 &&
          update[i + 1] === 119 &&
          update[i + 2] === 1 &&
          update[i + 3] === 118,
      );
      expect(at).toBeGreaterThan(0);
      const varUint: number[] = [];
      for (let rest = count; ; rest = Math.floor(rest / 128)) {
        if (rest < 128) {
          varUint.push(rest);
          break;
        }
        varUint.push((rest % 128) | 128);
      }
      const forged = new Uint8Array([
        ...update.slice(0, at),
        ...varUint,
        ...update.slice(at + 1),
      ]);
      gc();
      const before = process.memoryUsage().heapUsed;
      let peak = before;
      const target = new Y.Doc();
      let failure: unknown;
      try {
        Y.applyUpdate(target, forged);
      } catch (error) {
        failure = error;
        peak = process.memoryUsage().heapUsed;
      } finally {
        target.destroy();
      }
      // Malformed input fails as a truncated update does, not as an array size.
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(RangeError);
      expect(peak - before).toBeLessThan(16 * 1024 * 1024);
    },
  );
});
