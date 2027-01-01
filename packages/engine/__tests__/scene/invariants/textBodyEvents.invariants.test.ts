import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import {
  addTextBodyEvent,
  createTextBodyEventEffect,
  type TextBodyEventEffect,
} from '../../../src/scene/textBodyEvents';

type Format = Record<string, { value: number } | null>;

type Edit =
  | { kind: 'insert'; at: number; words: string; format: Format }
  | { kind: 'delete'; at: number; length: number }
  | { kind: 'format'; at: number; length: number; format: Format };

const position = fc.nat({ max: 8 });
const format: fc.Arbitrary<Format> = fc.dictionary(
  fc.constantFrom('weight', 'size'),
  fc.constantFrom(null, { value: 1 }, { value: 2 }),
  { minKeys: 1, maxKeys: 2, noNullPrototype: true },
);
const edit: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant('insert' as const),
    at: position,
    words: fc.constantFrom('a', 'bc', 'def'),
    format,
  }),
  fc.record({
    kind: fc.constant('delete' as const),
    at: position,
    length: position,
  }),
  fc.record({
    kind: fc.constant('format' as const),
    at: position,
    length: position,
    format,
  }),
);
const step = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      peer: fc.constantFrom(0, 1),
      edits: fc.array(edit, { minLength: 1, maxLength: 3 }),
    }),
  },
  { weight: 1, arbitrary: fc.constant('sync' as const) },
);

function apply(text: Y.Text, edit: Edit): void {
  const at = Math.min(edit.at, text.length);
  if (edit.kind === 'insert') text.insert(at, edit.words, edit.format);
  else {
    const length = Math.min(edit.length, text.length - at);
    if (edit.kind === 'delete') text.delete(at, length);
    else text.format(at, length, edit.format);
  }
}

/** The delta Yjs gives. Reading it can write, so it is read on a copy. */
function effectOfDelta(
  before: Uint8Array,
  update: Uint8Array,
): TextBodyEventEffect {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, before);
  const effect = createTextBodyEventEffect();
  const readOnce = (event: Y.YTextEvent) => {
    text.unobserve(readOnce);
    for (const part of event.delta) {
      if (part.insert !== undefined || part.delete) effect.content = true;
      for (const key of Object.keys(part.attributes ?? {}))
        effect.formats.add(key);
    }
  };
  const text = copy.getText('body');
  text.observe(readOnce);
  Y.applyUpdate(copy, update);
  return effect;
}

/** A peer that checks the reading of every change it makes or receives. */
function checkedPeer(clientID: number): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  const before = new WeakMap<Y.Transaction, Uint8Array>();
  const read = new WeakMap<Y.Transaction, TextBodyEventEffect>();
  doc.on('beforeTransaction', (transaction: Y.Transaction) => {
    before.set(transaction, Y.encodeStateAsUpdate(doc));
  });
  doc.getText('body').observe((event) => {
    const effect = createTextBodyEventEffect();
    const stored = Y.encodeStateAsUpdate(doc);
    addTextBodyEvent(
      effect,
      event as unknown as Y.YEvent<Y.AbstractType<unknown>>,
    );
    expect(Y.encodeStateAsUpdate(doc)).toEqual(stored);
    read.set(event.transaction, effect);
  });
  doc.on(
    'update',
    (update: Uint8Array, _origin, _doc, transaction: Y.Transaction) => {
      const effect = read.get(transaction);
      if (effect)
        expect(effect).toEqual(effectOfDelta(before.get(transaction)!, update));
    },
  );
  return doc;
}

describe('reading what a change did to a text body', () => {
  it('says what the Yjs delta says, and writes nothing', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
        const peers = [checkedPeer(1), checkedPeer(2)];
        for (const next of steps) {
          if (next === 'sync') {
            const [a, b] = peers.map((doc) => Y.encodeStateAsUpdate(doc));
            Y.applyUpdate(peers[0]!, b!);
            Y.applyUpdate(peers[1]!, a!);
            continue;
          }
          const doc = peers[next.peer]!;
          doc.transact(() => {
            for (const one of next.edits) apply(doc.getText('body'), one);
          });
        }
      }),
      { numRuns: 500 },
    );
  });
});
