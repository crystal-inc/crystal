import * as Y from 'yjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

/** A log of many small updates, merged as bytes: its structs were never joined. */
function writtenInSmallSteps(steps: number): Uint8Array {
  const doc = new Y.Doc();
  const log: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => log.push(update));
  const items = doc.getArray<number>('items');
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  for (let step = 0; step < steps; step++) {
    // Two neighbours that join, then one that joins neither.
    items.push([step]);
    items.push([step]);
    nodes.set(`node-${step}`, new Y.Map([['x', step]]));
  }
  return Y.mergeUpdates(log);
}

describe('loading a document written in many small steps', () => {
  it('joins its structs in one pass over the store, not one splice per join', () => {
    const steps = 500;
    const update = writtenInSmallSteps(steps);
    const doc = new Y.Doc();
    const splice = vi.spyOn(Array.prototype, 'splice');

    Y.applyUpdate(doc, update);

    const structs = [...doc.store.clients.values()][0]!;
    const storeSplices = splice.mock.contexts.filter(
      (target) => target === structs,
    ).length;
    splice.mockRestore();
    expect(storeSplices).toBeLessThanOrEqual(1);
    // Every pair of pushes is one struct, beside the node and its value.
    expect(structs).toHaveLength(steps * 3);
    expect(doc.getArray('items').length).toBe(steps * 2);
    expect(doc.getMap('nodes').size).toBe(steps);
  });
});
