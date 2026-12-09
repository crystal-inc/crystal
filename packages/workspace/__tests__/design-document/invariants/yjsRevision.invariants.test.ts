import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import * as Y from 'yjs';
import { createCacheScope, sha256 } from '@repo/shared';
import { createYjsRevision } from '../../../src/design-document/yjsRevision';

type Command =
  | { kind: 'set'; peer: 0 | 1; key: number; value: number }
  | { kind: 'delete'; peer: 0 | 1; key: number }
  | { kind: 'insert'; peer: 0 | 1; index: number; count: number }
  | { kind: 'remove'; peer: 0 | 1; index: number; count: number }
  | { kind: 'nested'; key: number }
  | { kind: 'churn' }
  | { kind: 'send'; from: 0 | 1 }
  | { kind: 'deliver'; pick: number }
  | { kind: 'read' };

const peer = fc.constantFrom<0 | 1>(0, 1);
const key = fc.integer({ min: 0, max: 7 });
const command: fc.Arbitrary<Command> = fc.oneof(
  fc.record({
    kind: fc.constant('set' as const),
    peer,
    key,
    value: fc.integer(),
  }),
  fc.record({ kind: fc.constant('delete' as const), peer, key }),
  fc.record({
    kind: fc.constant('insert' as const),
    peer,
    index: fc.nat(),
    count: fc.integer({ min: 1, max: 6 }),
  }),
  fc.record({
    kind: fc.constant('remove' as const),
    peer,
    index: fc.nat(),
    count: fc.integer({ min: 1, max: 4 }),
  }),
  fc.record({ kind: fc.constant('nested' as const), key }),
  fc.constant({ kind: 'churn' as const }),
  fc.record({ kind: fc.constant('send' as const), from: peer }),
  fc.record({ kind: fc.constant('deliver' as const), pick: fc.nat() }),
  fc.constant({ kind: 'read' as const }),
  fc.constant({ kind: 'read' as const }),
);

it.prop([fc.boolean(), fc.array(command, { minLength: 20, maxLength: 120 })], {
  numRuns: 150,
})(
  'equals the canonical snapshot digest through local, remote, out-of-order and observer writes',
  (gc, commands) => {
    const docs = [new Y.Doc({ gc }), new Y.Doc({ gc })] as const;
    const doc = docs[0];
    const scope = createCacheScope();
    const revision = createYjsRevision(doc, scope);
    const seen = new Map<string, string>();
    const check = () => {
      const bytes = Y.encodeSnapshot(Y.snapshot(doc));
      const value = revision.read();
      expect(value).toBe(sha256(bytes));
      // Two distinct states never share a revision.
      const encoded = bytes.join(',');
      expect(seen.get(value) ?? encoded).toBe(encoded);
      seen.set(value, encoded);
    };
    // An observer write lands in a queued transaction after its trigger.
    doc.getMap('m').observe((event) => {
      if (event.keysChanged.has('echo-source'))
        doc.getMap('m').set('echo', doc.getMap('m').get('echo-source'));
    });
    const sent: Uint8Array[] = [];
    const vectors = [
      Y.encodeStateVector(docs[1]),
      Y.encodeStateVector(docs[0]),
    ];
    try {
      for (const step of commands) {
        switch (step.kind) {
          case 'set':
            docs[step.peer].getMap('m').set(String(step.key), step.value);
            break;
          case 'delete':
            docs[step.peer].getMap('m').delete(String(step.key));
            break;
          case 'insert': {
            const list = docs[step.peer].getArray<number>('a');
            list.insert(
              step.index % (list.length + 1),
              Array.from({ length: step.count }, (_, i) => i),
            );
            break;
          }
          case 'remove': {
            const list = docs[step.peer].getArray<number>('a');
            if (!list.length) break;
            const index = step.index % list.length;
            list.delete(index, Math.min(step.count, list.length - index));
            break;
          }
          case 'nested':
            doc.transact(() => {
              doc.getMap('m').set('echo-source', step.key);
              doc.transact(() => doc.getMap('m').delete(String(step.key)));
              revision.read();
            });
            break;
          case 'churn':
            // Created and deleted before sending: a gc peer ships it as a deleted struct.
            docs[1].transact(() => {
              const tree = new Y.Map<number>();
              docs[1].getMap('m').set('tree', tree);
              tree.set('child', 1);
              docs[1].getMap('m').delete('tree');
            });
            break;
          case 'send':
            if (step.from === 1) {
              // Kept back and delivered in any order: Yjs holds gaps as pending structs.
              sent.push(Y.encodeStateAsUpdate(docs[1], vectors[0]));
              vectors[0] = Y.encodeStateVector(docs[1]);
            } else {
              Y.applyUpdate(docs[1], Y.encodeStateAsUpdate(doc, vectors[1]));
              vectors[1] = Y.encodeStateVector(doc);
            }
            break;
          case 'deliver':
            if (sent.length)
              Y.applyUpdate(doc, sent.splice(step.pick % sent.length, 1)[0]!);
            break;
          case 'read':
            check();
            break;
        }
      }
      for (const update of sent) Y.applyUpdate(doc, update);
      check();
    } finally {
      revision.dispose();
      scope.dispose();
      docs[0].destroy();
      docs[1].destroy();
    }
  },
);
