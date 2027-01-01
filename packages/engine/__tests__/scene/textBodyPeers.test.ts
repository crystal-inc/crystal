/**
 * Two people give the same words one format before either receives the other's.
 * Both formats have to stay in the body, or undoing one of them takes the
 * format off for both. Every store that holds bodies is a peer here, and so is
 * a released client, which deletes the format it finds repeated.
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CompactTextBodies } from '../../src/compact/CompactTextBodies';
import {
  createTextBodyCarrier,
  TEXT_BODY_FRAGMENT,
  textBodyStoreFor,
} from '../../src/scene/textBodyStore';

const WORDS = 'hello brave world';
/** What undo follows: a person's own edit, nothing Yjs does on its own. */
const EDIT = 'edit';
const BOLD = { fontWeight: { value: 700, tokenRef: null } };

interface Peer {
  /** The body document as this peer holds it. */
  readonly body: Y.Doc;
  receive(update: Uint8Array): void;
}

type OpenPeer = (clientID: number, seed: Uint8Array) => Peer;

const carrierStore: OpenPeer = (clientID, seed) => {
  const ydoc = new Y.Doc();
  ydoc.clientID = clientID;
  const carrier = new Y.Array<Uint8Array>();
  ydoc.getMap('nodes').set('text', carrier);
  carrier.push([seed]);
  return {
    body: textBodyStoreFor(ydoc).bodyDoc(carrier),
    receive: (update) => carrier.push([update]),
  };
};

const compactStore: OpenPeer = (clientID, seed) => {
  const bodies = new CompactTextBodies({
    clientID,
    bodyUpdates: () => [seed],
    recordBodyUpdate: () => {},
  });
  return {
    body: bodies.bodyDoc('text'),
    receive: (update) => bodies.integrate('text', update),
  };
};

/** 1.0.x: reads each event's delta, and lets Yjs clean formats up. */
const releasedClient: OpenPeer = (clientID, seed) => {
  const body = new Y.Doc({ gc: false });
  body.clientID = clientID;
  Y.applyUpdate(body, seed);
  body.getXmlFragment(TEXT_BODY_FRAGMENT).observeDeep((events) => {
    for (const event of events)
      if (event instanceof Y.YTextEvent) void event.delta;
  });
  return { body, receive: (update) => Y.applyUpdate(body, update) };
};

function seed(): Uint8Array {
  const carrier = createTextBodyCarrier(
    {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: WORDS }] },
      ],
    },
    99,
  );
  const holder = new Y.Doc();
  holder.getMap('nodes').set('text', carrier);
  return carrier.get(0);
}

function textOf(peer: Peer): Y.XmlText {
  const paragraph = peer.body.getXmlFragment(TEXT_BODY_FRAGMENT).get(0);
  return (paragraph as Y.XmlElement).get(0) as Y.XmlText;
}

/** Both send at once, as two open files do, until neither lacks anything. */
function sync(a: Peer, b: Peer): void {
  for (let round = 0; round < 3; round += 1) {
    const [fromA, fromB] = [a, b].map(({ body }) =>
      Y.encodeStateAsUpdate(body),
    );
    b.receive(fromA!);
    a.receive(fromB!);
  }
  expect(Y.encodeStateAsUpdate(a.body)).toEqual(Y.encodeStateAsUpdate(b.body));
}

function boldWords(peer: Peer): string {
  return textOf(peer)
    .toDelta()
    .filter((run: { attributes?: object }) => run.attributes)
    .map((run: { insert: string }) => run.insert)
    .join('');
}

const PLACES: [string, string][] = [
  ['the first word', 'hello'],
  ['a middle word', 'brave'],
  ['the last word', 'world'],
  ['the whole paragraph', WORDS],
];

function bothBold(
  open: [OpenPeer, OpenPeer],
  ids: [number, number],
  words: string,
) {
  const start = seed();
  const peers = open.map((openPeer, index) => openPeer(ids[index]!, start)) as [
    Peer,
    Peer,
  ];
  const undo = new Y.UndoManager(
    peers[0].body.getXmlFragment(TEXT_BODY_FRAGMENT),
    { doc: peers[0].body, trackedOrigins: new Set([EDIT]) },
  );
  for (const peer of peers)
    peer.body.transact(
      () => textOf(peer).format(WORDS.indexOf(words), words.length, BOLD),
      EDIT,
    );
  sync(...peers);
  return { peers, undo };
}

describe.each<[string, OpenPeer]>([
  ['the carrier store', carrierStore],
  ['the compact store', compactStore],
])('one format two people gave the same words, in %s', (_, open) => {
  describe.each<[string, [number, number]]>([
    ['lower', [1, 2]],
    ['higher', [2, 1]],
  ])('under the %s client id', (_order, ids) => {
    it.each(PLACES)(
      'outlives the undo of one of them on %s',
      (_place, words) => {
        const { peers, undo } = bothBold([open, open], ids, words);

        undo.undo();
        sync(...peers);

        expect(peers.map(boldWords)).toEqual([words, words]);
      },
    );

    it.each(PLACES)('stays beside a released client on %s', (_place, words) => {
      const { peers } = bothBold([open, releasedClient], ids, words);

      expect(peers.map(boldWords)).toEqual([words, words]);
    });
  });
});
