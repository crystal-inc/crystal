import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

const replica = (clientID: number) => {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  return doc;
};
const pages = (doc: Y.Doc) => doc.getMap<Y.Map<number>>('pages');
const everything = (doc: Y.Doc) => Y.encodeStateAsUpdate(doc);

describe('a page that keeps a deleted layer for undo', () => {
  it('takes the rest of a run whose beginning reached it already collected', () => {
    const writer = replica(1);
    const page = replica(2);
    const server = replica(3);
    pages(writer).set('layer', new Y.Map<number>());
    Y.applyUpdate(page, everything(writer));
    Y.applyUpdate(server, everything(writer));

    const undo = new Y.UndoManager(pages(page));
    pages(page).delete('layer');

    // The server collects the first position together with the layer.
    pages(writer).get('layer')!.set('x', 1);
    Y.applyUpdate(server, everything(writer));
    Y.applyUpdate(server, everything(page));
    Y.applyUpdate(page, everything(server));

    // The overwritten positions are one run by now, and the page has its start.
    pages(writer).get('layer')!.set('x', 2);
    pages(writer).get('layer')!.set('x', 3);
    Y.applyUpdate(page, everything(writer));
    Y.applyUpdate(server, everything(writer));

    expect(Y.encodeStateVector(page)).toEqual(Y.encodeStateVector(server));
    expect(page.store.pendingStructs).toBeNull();
    expect(pages(page).size).toBe(0);

    undo.undo();
    Y.applyUpdate(server, everything(page));
    Y.applyUpdate(writer, everything(server));
    expect(pages(page).has('layer')).toBe(true);
    expect(pages(writer).toJSON()).toEqual(pages(page).toJSON());
    expect(pages(server).toJSON()).toEqual(pages(page).toJSON());
  });
});
