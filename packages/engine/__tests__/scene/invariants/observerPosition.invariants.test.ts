import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { expect } from 'vitest';
import * as Y from 'yjs';
import { scanEvents } from '../../../src/scene/observerBatch';

const write = fc.record({
  nested: fc.boolean(),
  key: fc.constantFrom(
    'transform:x',
    'transform:y',
    'transform:width',
    'sys:name',
  ),
  value: fc.integer(),
});

it.prop([fc.array(write, { minLength: 1, maxLength: 30 })], { numRuns: 500 })(
  'precision reflects every net transform key and stays false after a nested transform edit',
  (writes) => {
    const doc = new Y.Doc();
    try {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const node = new Y.Map<unknown>();
      const nested = new Y.Map<unknown>();
      doc.transact(() => {
        nodes.set('shape', node);
        node.set('transform:extra', nested);
        node.set('transform:x', 0);
        node.set('transform:y', 0);
        node.set('transform:width', 100);
      });
      let batches = 0;
      nodes.observeDeep((events) => {
        let touchedTransform = false;
        let precise = true;
        for (const event of events) {
          if (event.target === nested) {
            touchedTransform = true;
            precise = false;
          } else if (event.target === node) {
            for (const key of event.keys.keys()) {
              if (!key.startsWith('transform:')) continue;
              touchedTransform = true;
              if (key !== 'transform:x' && key !== 'transform:y')
                precise = false;
            }
          }
        }
        const batch = scanEvents(events, nodes, new Map());
        expect(batch.nodeChanges.get('shape')?.positionOnly !== undefined).toBe(
          touchedTransform,
        );
        expect(batch.nodeChanges.get('shape')?.positionOnly).toBe(
          touchedTransform ? precise : undefined,
        );
        batches++;
      });
      doc.transact(() => {
        for (const write of writes)
          (write.nested ? nested : node).set(write.key, write.value);
      });
      expect(batches).toBe(1);
    } finally {
      doc.destroy();
    }
  },
);
