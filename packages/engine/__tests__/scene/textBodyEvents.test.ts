import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  addTextBodyEvent,
  createTextBodyEventEffect,
  type TextBodyEventEffect,
} from '../../src/scene/textBodyEvents';

/** What reading every change of `doc`'s text says, one entry per transaction. */
function readChanges(doc: Y.Doc): TextBodyEventEffect[] {
  const read: TextBodyEventEffect[] = [];
  doc.getText('body').observeDeep((events) => {
    const effect = createTextBodyEventEffect();
    for (const event of events)
      addTextBodyEvent(effect, event as Y.YEvent<Y.AbstractType<unknown>>);
    read.push(effect);
  });
  return read;
}

function peers(): { mine: Y.Doc; theirs: Y.Doc } {
  const seed = new Y.Doc();
  seed.clientID = 99;
  seed.getText('body').insert(0, 'hello');
  const [mine, theirs] = [1, 2].map((clientID) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed));
    doc.clientID = clientID;
    return doc;
  });
  return { mine: mine!, theirs: theirs! };
}

const BOLD = { fontWeight: { value: 700, tokenRef: null } };

describe('reading what a change did to a text body', () => {
  it('writes nothing, also where two people gave the same words one format', () => {
    const { mine, theirs } = peers();
    mine.getText('body').format(0, 5, BOLD);
    theirs.getText('body').format(0, 5, BOLD);
    const unread = new Y.Doc();
    unread.getText('body');
    Y.applyUpdate(unread, Y.encodeStateAsUpdate(mine));

    readChanges(mine);
    for (const doc of [mine, unread])
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirs));

    expect(Y.encodeStateAsUpdate(mine)).toEqual(Y.encodeStateAsUpdate(unread));
  });

  it.each([
    [
      'a format set on words that stay',
      (text: Y.Text) => text.format(1, 2, BOLD),
      { content: false, formats: new Set(['fontWeight']) },
    ],
    [
      'typed words with a format of their own',
      (text: Y.Text) => text.insert(2, 'x', BOLD),
      { content: true, formats: new Set(['fontWeight']) },
    ],
    [
      'removed words',
      (text: Y.Text) => text.delete(1, 2),
      { content: true, formats: new Set() },
    ],
  ])('reports %s', (_, edit, expected) => {
    const { mine } = peers();
    const read = readChanges(mine);

    edit(mine.getText('body'));

    expect(read).toEqual([expected]);
  });
});
