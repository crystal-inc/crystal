/**
 * Coming back to a pairing without retyping the code.
 *
 * The gate is the whole subject here. A WebSocket is not subject to same-origin
 * policy, so any page the user visits can knock on this port and a local process
 * that squats it first can impersonate Crystal — which makes the pairing code
 * the ONLY thing standing between a caller and the document. Every case below
 * exists to pin down what "we are sure enough to skip it" is allowed to mean.
 */

import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@glaze/universal-plugin';
import {
  clientMessage,
  encodeFrame,
  type HostMessage,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
} from '../../src/protocol';
import { createMemorySyncRecordStore, type SyncRecordStore } from '../../src/record';
import { createCanvasSyncSession, type CanvasSyncPairingStatus } from '../../src/session/canvasSyncSession';
import { confirmPending } from './_confirmAdoption';
import { documentNode, fakeDocument, type FakeDocument } from './_fakeDocument';

const HOST = { name: 'Crystal', version: '0.0.0' } as const;
const CLIENT_PAGE = 'client-page-1';
const ONE_PAGE: readonly ObservedPage[] = [{ pageKey: CLIENT_PAGE, name: 'Cover', index: 0 }];
const FIGMA_URL = 'https://www.figma.com/design/aBcD1234efGH/Marketing-site';
/**
 * A DIFFERENT Figma file, reported by the same plugin.
 *
 * The Figma client's `fileKey` is `figma.root.id`, which is `0:0` in every file
 * ever made, and the session token lives in the plugin's storage rather than in
 * the file — so "the next file the user opens the plugin in" presents exactly
 * the same internal key. Only the link tells the two apart.
 */
const OTHER_FIGMA_URL = 'https://www.figma.com/design/zZzZ9999zZzZ/Someone-elses-file';

const observed = (nodeKey: string): ObservedNode => ({
  nodeKey,
  pageKey: CLIENT_PAGE,
  kind: 'rect',
  parentKey: null,
  index: 0,
  properties: { name: nodeKey, x: 0, y: 0 },
});

function hero(): FakeDocument {
  return fakeDocument([documentNode('doc-a', { properties: { name: 'Hero', x: 0, y: 0 } })]);
}

function session(document = hero(), records: SyncRecordStore = createMemorySyncRecordStore()) {
  const announced: (readonly CanvasSyncPairingStatus[])[] = [];
  /**
   * Frames Crystal pushed — which now includes the whole answer to a first
   * pairing somebody here had to confirm.
   */
  const pushed: HostMessage[] = [];
  const sync = createCanvasSyncSession({
    document: document.port,
    host: HOST,
    registry: CAPABILITIES,
    capabilityHost: 'glaze',
    records,
    now: () => 100,
    send: (_connectionId, message) => {
      pushed.push(message);
    },
    onPairingsChanged: (pairings) => {
      announced.push(pairings);
    },
  });
  pushedBySession.set(sync, pushed);
  sync.open('c1', 'token-1');
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  return { sync, document, records, announced, pushed, settle };
}

type Sync = ReturnType<typeof session>['sync'];

/** Each session's pushed frames, so `pair` can read what a confirmation produced. */
const pushedBySession = new WeakMap<Sync, HostMessage[]>();

const hello = (sync: Sync, connectionId = 'c1', capabilityHost = 'figma'): Promise<readonly HostMessage[]> =>
  sync.receive(
    connectionId,
    encodeFrame(clientMessage('session.hello', 'h', { client: { name: 'probe', version: '1.0.0', capabilityHost } })),
  );

const pair = async (
  sync: Sync,
  options: {
    fileKey?: string;
    fileUrl?: string;
    adopt?: PageAdoption;
    connectionId?: string;
    capabilityHost?: string;
    nodes?: readonly ObservedNode[];
    greet?: boolean;
  } = {},
): Promise<readonly HostMessage[]> => {
  const connectionId = options.connectionId ?? 'c1';
  if (options.greet !== false) await hello(sync, connectionId, options.capabilityHost);
  // A link by default, because a pairing without one cannot be returned to and
  // almost every case below is about the return.
  const fileUrl = 'fileUrl' in options ? options.fileUrl : FIGMA_URL;
  const replies = await sync.receive(
    connectionId,
    encodeFrame(clientMessage('file.pair', 'p', {
      fileKey: options.fileKey ?? 'client-file',
      fileName: 'Cover',
      ...(fileUrl === undefined ? {} : { fileUrl }),
      adopt: options.adopt ?? 'client',
      pages: ONE_PAGE,
      nodes: options.nodes ?? [observed('n1')],
      dropped: [],
      unreadable: [],
    })),
  );
  // The default `adopt: 'client'` rebuilds a document that holds an element, so
  // it is now a question. Every case in this file is about RETURNING to a
  // pairing that exists, which means the pairing has to exist — so the question
  // is answered here, through the real `decideAdoption`.
  return confirmPending(sync, replies, pushedBySession.get(sync) ?? []);
};

const askStatus = (
  sync: Sync,
  options: { fileKey?: string; fileUrl?: string | undefined; connectionId?: string } = {},
): Promise<readonly HostMessage[]> => {
  const fileUrl = 'fileUrl' in options ? options.fileUrl : FIGMA_URL;
  return sync.receive(
    options.connectionId ?? 'c1',
    encodeFrame(clientMessage('session.status', 'q', {
      fileKey: options.fileKey ?? 'client-file',
      ...(fileUrl === undefined ? {} : { fileUrl }),
    })),
  );
};

const reconnect = (
  sync: Sync,
  options: {
    fileKey?: string;
    fileUrl?: string | undefined;
    connectionId?: string;
    nodes?: readonly ObservedNode[];
  } = {},
): Promise<readonly HostMessage[]> => {
  const fileUrl = 'fileUrl' in options ? options.fileUrl : FIGMA_URL;
  return sync.receive(
    options.connectionId ?? 'c1',
    encodeFrame(clientMessage('session.reconnect', 'r', {
      fileKey: options.fileKey ?? 'client-file',
      ...(fileUrl === undefined ? {} : { fileUrl }),
      pages: ONE_PAGE,
      nodes: options.nodes ?? [observed('n1')],
      dropped: [],
      unreadable: [],
    })),
  );
};

/** Everything a restart keeps: the same document, the same records, a new session. */
const restart = (previous: ReturnType<typeof session>) => {
  previous.sync.dispose();
  return session(previous.document, previous.records);
};

describe('asking what is active without being paired', () => {
  it('answers an unpaired caller with one boolean and nothing else', async () => {
    // A hostile local page can send this frame too. So the answer names no
    // document, no file, no count and no destination — the caller learns only a
    // fact about a file key it had to present to ask.
    const { sync } = session();
    const [reply] = await askStatus(sync);

    expect(reply?.kind).toBe('session.active');
    expect(reply?.body).toEqual({ protocolVersion: 5, reconnectable: false });
    expect(Object.keys(reply?.body ?? {})).toEqual(['protocolVersion', 'reconnectable']);
  });

  it('answers before the client has said hello, because the answer needs no identity', async () => {
    const { sync } = session();
    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('session.status', 'q', { fileKey: 'x' })));

    expect(reply?.kind).toBe('session.active');
  });

  it('says yes once this exact file has a pairing, and no for any other file', async () => {
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    expect(await askStatus(sync)).toMatchObject([{ body: { reconnectable: true } }]);
    // A caller that guessed wrong learns nothing it did not bring — on either
    // half of the identity.
    expect(await askStatus(sync, { fileKey: 'some-other-file' })).toMatchObject([
      { body: { reconnectable: false } },
    ]);
    expect(await askStatus(sync, { fileUrl: OTHER_FIGMA_URL })).toMatchObject([
      { body: { reconnectable: false } },
    ]);
  });

  it('answers no to a caller that has not said who it is', async () => {
    // The permissive answer used to go to the caller that identified itself
    // LEAST: the destination check was skipped for a caller with no hello, so it
    // was told yes and then refused by `session.reconnect`. Two answers to one
    // question, and the wrong one first.
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    sync.open('c2', 'token-2');

    expect(await askStatus(sync, { connectionId: 'c2' })).toMatchObject([{ body: { reconnectable: false } }]);
  });

  it('reveals nothing about what is in the document, in either answer', async () => {
    const { sync, settle } = session();
    await pair(sync, { nodes: [observed('secret-mock-1'), observed('secret-mock-2')] });
    await settle();

    const [reply] = await askStatus(sync);
    const serialized = JSON.stringify(reply?.body);
    for (const leak of ['Crystal document', 'doc-file', 'Cover', 'client-file', 'secret-mock', 'figma']) {
      expect(serialized, leak).not.toContain(leak);
    }
  });
});

describe('returning to a pairing without a code', () => {
  it('rebinds the pairing this file already had, and rebuilds nothing', async () => {
    const first = session();
    await pair(first.sync, { nodes: [observed('n1')] });
    await first.settle();
    const carried = first.sync.pairings()[0]?.mappedNodes;

    // The restart is the case this exists for: the bridge forgets every session
    // token when it stops, so the pairing comes back from the DOCUMENT and its
    // client has to say who it is all over again.
    const second = restart(first);
    second.document.commits.length = 0;
    await hello(second.sync);

    expect(await askStatus(second.sync)).toMatchObject([{ body: { reconnectable: true } }]);
    const [reply] = await reconnect(second.sync);
    await second.settle();

    expect(reply?.kind).toBe('file.paired');
    expect(second.sync.pairings()[0]).toMatchObject({ mappedNodes: carried, connected: true, sessionToken: 'token-1' });
    // Nothing was adopted: a return cannot rebuild one side from the other,
    // because the frame that returns has no field to ask for it.
    expect(second.document.commits).toEqual([]);
  });

  it('refuses a caller with no stored prior pairing', async () => {
    // THE criterion. Without this condition, "connect without a code when we are
    // sure" means any local caller connects without a code — the first one to
    // ask would simply be believed.
    const { sync, document } = session();
    await hello(sync);

    const [reply] = await reconnect(sync);

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    // And it created nothing on the way to refusing.
    expect(sync.pairings()).toEqual([]);
    expect(document.commits).toEqual([]);
  });

  it('refuses ANOTHER file reported by the same plugin, which is the whole point', async () => {
    // THE defect this condition exists for. `fileKey` is `figma.root.id`, which
    // is `0:0` in every Figma file, and the session token lives in the plugin
    // rather than in the file — so the next file the user opens the plugin in
    // arrives with the same internal key, the same token and the same
    // destination. Without an ADDRESS in the gate it would be merged into a
    // document nobody paired it with, in both directions, with no code and no
    // question.
    const { sync, document, settle } = session();
    await pair(sync, { fileUrl: FIGMA_URL });
    await settle();
    const carried = sync.pairings()[0]?.mappedNodes;
    document.commits.length = 0;

    expect(await askStatus(sync, { fileUrl: OTHER_FIGMA_URL })).toMatchObject([
      { body: { reconnectable: false } },
    ]);
    const [reply] = await reconnect(sync, { fileUrl: OTHER_FIGMA_URL, nodes: [observed('from-the-other-file')] });
    await settle();

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    // Nothing of the other file reached this document, and the pairing did not
    // move to it.
    expect(document.commits).toEqual([]);
    expect(sync.pairings()[0]?.mappedNodes).toBe(carried);
    expect(sync.pairings()[0]?.fileLink?.webUrl).toBe(FIGMA_URL);
  });

  it('refuses a caller that cannot say which file it is', async () => {
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    expect(await askStatus(sync, { fileUrl: undefined })).toMatchObject([{ body: { reconnectable: false } }]);
    expect((await reconnect(sync, { fileUrl: undefined }))[0]?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('refuses a pairing that never learned where its own file is', async () => {
    // The consequence, stated rather than softened: the capability that lets
    // Crystal offer to reopen a file is the same one that lets that file return
    // without a code. A client whose host will not tell it either way types six
    // characters, exactly as it does today.
    const { sync, settle } = session();
    await pair(sync, { fileUrl: undefined });
    await settle();

    expect(await askStatus(sync)).toMatchObject([{ body: { reconnectable: false } }]);
    expect((await reconnect(sync))[0]?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('refuses a caller while another client is on that pairing', async () => {
    // A pairing somebody is currently on is not one to return to. `file.pair`
    // takes it over because a person typed a code; nothing here did, so a second
    // caller holding the same stored token — which lives in the plugin rather
    // than in the file — would silently unpair the first.
    const { sync, settle } = session();
    await pair(sync);
    await settle();
    expect(sync.pairings()[0]?.connected).toBe(true);

    sync.open('c2', 'token-2');
    await hello(sync, 'c2');
    const [reply] = await reconnect(sync, { connectionId: 'c2' });

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(sync.pairings()[0]?.sessionToken).toBe('token-1');
  });

  it('refuses a caller naming a file no pairing was ever made with', async () => {
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    const [reply] = await reconnect(sync, { fileKey: 'a-file-nobody-paired' });

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(sync.pairings()[0]?.fileKey).toBe('client-file');
  });

  it('refuses while more than one pairing is active, even for a file that has one', async () => {
    // With two, "which one did you mean" is answered by a file key the caller
    // supplied — and a caller that can supply one is a caller that could pick
    // between them. One is the case where there is nothing to get wrong.
    const { sync, settle } = session();
    await pair(sync);
    await settle();
    // A second pairing on the same document, to a different destination.
    sync.open('c2', 'token-2');
    await pair(sync, { connectionId: 'c2', capabilityHost: 'penpot', fileKey: 'other-file' });
    await settle();
    expect(sync.pairings()).toHaveLength(2);

    expect(await askStatus(sync)).toMatchObject([{ body: { reconnectable: false } }]);
    const [reply] = await reconnect(sync);
    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('refuses a client speaking for a different destination than the pairing carries to', async () => {
    // The boundary was derived from the destination the pairing declared.
    // Letting another tool inherit it would hand it a correspondence built for
    // somebody else's file.
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    sync.open('c2', 'token-2');
    await hello(sync, 'c2', 'penpot');
    const [reply] = await reconnect(sync, { connectionId: 'c2' });

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('refuses a caller that has not said hello', async () => {
    const first = session();
    await pair(first.sync);
    await first.settle();
    const second = restart(first);

    const [reply] = await reconnect(second.sync);

    expect(reply?.body).toMatchObject({ code: 'NoClientIdentity' });
  });

  it('refuses a pairing restored from a record that names another document', async () => {
    // A Crystal document duplicated from another carries the original's record.
    // `file.pair` files that under a key it will not find and asks the person;
    // this must do the same rather than binding a pairing nobody made here.
    const first = session();
    await pair(first.sync);
    await first.settle();
    const second = restart(first);
    second.document.setFile({ id: 'a-copy-of-that-document', name: 'Crystal document (copy)' });
    await hello(second.sync);

    expect(await askStatus(second.sync)).toMatchObject([{ body: { reconnectable: false } }]);
    const [reply] = await reconnect(second.sync);

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('refuses with the same words when Crystal has no document open', async () => {
    // Deliberately NOT its own code. `NoDocument` would tell an unpaired caller
    // something about Crystal it cannot otherwise learn, and it would tell it
    // nothing it could act on differently: either way the route in is a code.
    const first = session();
    await pair(first.sync);
    await first.settle();
    const second = restart(first);
    await hello(second.sync);
    second.document.setFile(null);

    const [reply] = await reconnect(second.sync);

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('cannot create a pairing however many times it is asked', async () => {
    // The one destructive thing a pairing can do — rebuilding one file from the
    // other — is reachable only from the frame a person answered a question to
    // send. This one is not a way in, at any rate.
    const { sync, document } = session();
    await hello(sync);
    for (let attempt = 0; attempt < 5; attempt += 1) await reconnect(sync);

    expect(sync.pairings()).toEqual([]);
    expect(document.commits).toEqual([]);
  });
});

describe('a destination named off the prototype chain', () => {
  // `capabilityHost` is a string a CLIENT chose, and `target` in a stored record
  // is a string a COLLABORATOR could have written. Both reach the link table.
  // This package's contract is that a bad value is refused as data — a throw out
  // of `receive`, or out of `pairings()`, is the panel gone.
  const HOSTILE = ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__'];

  it('pairs without throwing, and offers no link', async () => {
    for (const capabilityHost of HOSTILE) {
      const { sync, settle } = session();
      const replies = await pair(sync, { capabilityHost, fileUrl: FIGMA_URL });
      await settle();

      expect(replies[0]?.kind, capabilityHost).toBe('file.paired');
      expect(sync.pairings()[0]?.fileLink, capabilityHost).toBeNull();
    }
  });

  it('restores a record naming one, and the panel can still be drawn', async () => {
    const records = createMemorySyncRecordStore();
    records.write('doc-file toString', {
      version: 2,
      documentId: 'doc-file',
      target: 'toString',
      fileKey: 'client-file',
      fileName: 'Cover',
      fileUrl: FIGMA_URL,
      paused: false,
      documentChangedAt: 1,
      clientOfSync: {},
      documentOfSync: {},
      clientPageOfSync: {},
      documentPageOfSync: {},
      nodes: {},
    });

    const { sync } = session(hero(), records);

    expect(() => sync.pairings()).not.toThrow();
    expect(sync.pairings()[0]?.fileLink).toBeNull();
  });
});

describe('the way back to the paired file', () => {
  it('remembers a link the client named, rebuilt rather than taken as sent', async () => {
    const { sync, settle } = session();
    await pair(sync, { fileUrl: `${FIGMA_URL}?node-id=1%3A2` });
    await settle();

    expect(sync.pairings()[0]?.fileLink).toEqual({
      target: 'figma',
      key: 'aBcD1234efGH',
      desktopUrl: 'figma://design/aBcD1234efGH/Marketing-site',
      webUrl: FIGMA_URL,
    });
  });

  it('offers nothing when the client could not say where its file lives', async () => {
    // The ordinary case: Figma hands a plugin its file key only under
    // `enablePrivatePluginApi`. A pairing with no link must offer no button.
    const { sync, settle } = session();
    await pair(sync, { fileUrl: undefined });
    await settle();

    expect(sync.pairings()[0]?.fileLink).toBeNull();
  });

  it('never lets a client choose what a button opens', async () => {
    const { sync, settle } = session();
    await pair(sync, { fileUrl: 'javascript:alert(1)' });
    await settle();

    expect(sync.pairings()[0]?.fileLink).toBeNull();
  });

  it('carries the link across a restart, in the record', async () => {
    const first = session();
    await pair(first.sync, { fileUrl: FIGMA_URL });
    await first.settle();
    expect(first.records.read().get('doc-file figma')).toMatchObject({ fileUrl: FIGMA_URL });

    const second = restart(first);

    expect(second.sync.pairings()[0]?.fileLink?.webUrl).toBe(FIGMA_URL);
  });

  it('takes a link the returning client knows and the first one did not', async () => {
    const first = session();
    await pair(first.sync, { fileUrl: undefined });
    await first.settle();
    expect(first.sync.pairings()[0]?.fileLink).toBeNull();

    await pair(first.sync, { fileUrl: FIGMA_URL });
    await first.settle();

    expect(first.sync.pairings()[0]?.fileLink?.webUrl).toBe(FIGMA_URL);
  });

  it('forgets the link when the pairing is unpaired', async () => {
    // Unpairing forgets the correspondence deliberately, and a way back to the
    // file must not outlive it — that is a pairing surviving itself in the one
    // way a designer would notice.
    const { sync, settle } = session();
    await pair(sync, { fileUrl: FIGMA_URL });
    await settle();
    const pairingId = sync.pairings()[0]?.pairingId ?? '';

    sync.unpair(pairingId);

    expect(sync.pairings()).toEqual([]);
    expect(JSON.stringify(sync.pairings())).not.toContain('aBcD1234efGH');
    // And a caller asking about that file is told what it would have been told
    // before the pairing ever existed.
    expect(await askStatus(sync)).toMatchObject([{ body: { reconnectable: false } }]);
  });

  it('stays unpaired when a pass was already in flight', async () => {
    // A person edits the canvas and then presses Unpair. The edit queued a
    // reconcile that captured the pairing, and that pass ends in `persist` —
    // which would put the whole record back, link and all, after `unpair` had
    // deleted it. A restart would then find a pairing the designer ended.
    const first = session();
    await pair(first.sync, { fileUrl: FIGMA_URL });
    await first.settle();

    first.document.add(documentNode('doc-late', { properties: { name: 'Late', x: 1, y: 1 } }));
    first.sync.unpair(first.sync.pairings()[0]?.pairingId ?? '');
    await first.settle();

    expect([...first.records.read().values()]).toEqual([]);
    expect(restart(first).sync.pairings()).toEqual([]);
  });

  it('leaves nothing in the store for a restart to find after unpairing', async () => {
    const first = session();
    await pair(first.sync, { fileUrl: FIGMA_URL });
    await first.settle();
    first.sync.unpair(first.sync.pairings()[0]?.pairingId ?? '');

    expect(JSON.stringify([...first.records.read().values()])).not.toContain('aBcD1234efGH');

    const second = restart(first);
    expect(second.sync.pairings()).toEqual([]);
  });
});
