/**
 * Coming back to a pairing without retyping the code.
 *
 * The gate is the whole subject here. A WebSocket is not subject to same-origin
 * policy, so any page the user visits can knock on this port and a local process
 * that squats it first can impersonate Crystal — which makes the pairing code
 * the ONLY thing standing between a caller and the document.
 *
 * What replaced it is a PRESS. Every field the old automatic gate turned on was
 * supplied by the caller — the file key it named, the link it presented, the
 * destination it declared — and the one that could actually tell two files apart
 * needs a Figma capability the public Community build cannot have. A person
 * pressing a button is not a fact a caller supplies, and it works on every
 * build. So the cases below come in two halves: which questions Crystal is
 * willing to PUT, and what happens when nobody, or somebody, answers.
 */

import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@crystal/universal-plugin';
import {
  clientMessage,
  encodeFrame,
  LOCAL_API_PROTOCOL_VERSION,
  type HostMessage,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
} from '../../src/protocol';
import { createMemorySyncRecordStore, type SyncRecordStore } from '../../src/record';
import {
  createCanvasSyncSession,
  type CanvasSyncPairingStatus,
  type CanvasSyncReturnRequest,
} from '../../src/session/canvasSyncSession';
import { confirmPending } from './_confirmAdoption';
import { pressReturn } from './_confirmReturn';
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
  /** Every push of the return questions, so a case can assert they are PUSHED. */
  const announcedReturns: (readonly CanvasSyncReturnRequest[])[] = [];
  /**
   * Frames Crystal pushed — which now includes the whole answer to a first
   * pairing somebody here had to confirm, and to a return somebody pressed.
   */
  const pushed: HostMessage[] = [];
  const sync = createCanvasSyncSession({
    document: document.port,
    host: HOST,
    registry: CAPABILITIES,
    capabilityHost: 'crystal',
    records,
    now: () => 100,
    send: (_connectionId, message) => {
      pushed.push(message);
    },
    onPairingsChanged: (pairings) => {
      announced.push(pairings);
    },
    onReturnRequested: (requests) => {
      announcedReturns.push(requests);
    },
  });
  pushedBySession.set(sync, pushed);
  sync.open('c1', 'token-1');
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  return { sync, document, records, announced, announcedReturns, pushed, settle };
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

/**
 * ASK to return. This binds nothing on its own any more — the reply is
 * `session.returning` and the question waits on a person here.
 */
const ask = (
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

/**
 * Ask AND press yes, which is what a return looks like end to end.
 *
 * Through the real `decideReturn`, so a case that used this and passed is a case
 * that went through the press rather than around it.
 */
const reconnect = async (
  sync: Sync,
  options: Parameters<typeof ask>[1] = {},
): Promise<readonly HostMessage[]> =>
  pressReturn(sync, await ask(sync, options), pushedBySession.get(sync) ?? []);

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
    expect(reply?.body).toEqual({ protocolVersion: LOCAL_API_PROTOCOL_VERSION, reconnectable: false });
    expect(Object.keys(reply?.body ?? {})).toEqual(['protocolVersion', 'reconnectable']);
  });

  it('stays one boolean now that Crystal names the pairing to a person', async () => {
    // The press did not widen the answer, and the criterion says so explicitly.
    // Crystal tells the PERSON which file and which document — see the press's
    // own suite — and tells this caller a fact about a file key it presented.
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    const [reply] = await askStatus(sync);

    expect(reply?.body).toEqual({ protocolVersion: LOCAL_API_PROTOCOL_VERSION, reconnectable: true });
  });

  it('never puts a question on a designer’s screen, however often it is asked', async () => {
    // Only `session.reconnect` creates one. Otherwise anything on this machine
    // that got through the bridge could fill the panel by polling.
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    for (let attempt = 0; attempt < 5; attempt += 1) await askStatus(sync);

    expect(sync.returnRequests()).toEqual([]);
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

describe('coming back to a pairing is one press in Crystal', () => {
  it('asks first, and rebinds only once somebody has pressed', async () => {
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
    // The ask binds nothing. What comes back says the question is up.
    const [asked] = await ask(second.sync);
    expect(asked?.kind).toBe('session.returning');
    expect(second.sync.pairings()[0]).toMatchObject({ connected: false, sessionToken: null });

    const [reply] = await pressReturn(second.sync, [asked!], second.pushed);
    await second.settle();

    expect(reply?.kind).toBe('file.paired');
    expect(second.sync.pairings()[0]).toMatchObject({ mappedNodes: carried, connected: true, sessionToken: 'token-1' });
    // Nothing was adopted: a return cannot rebuild one side from the other,
    // because the frame that returns has no field to ask for it.
    expect(second.document.commits).toEqual([]);
    // And the question is consumed by being answered.
    expect(second.sync.returnRequests()).toEqual([]);
  });

  it('binds nothing at all while nobody answers', async () => {
    // THE criterion. A client presenting a stored token, with everything else in
    // its favour, and no person pressing anything: the pairing must stay exactly
    // as it was, and the client must not be on it.
    const first = session();
    await pair(first.sync, { nodes: [observed('n1')] });
    await first.settle();

    const second = restart(first);
    second.document.commits.length = 0;
    await hello(second.sync);

    // Asking five times is still nobody answering.
    for (let attempt = 0; attempt < 5; attempt += 1) await ask(second.sync);
    await second.settle();

    expect(second.sync.pairings()[0]).toMatchObject({ connected: false, sessionToken: null });
    expect(second.document.commits).toEqual([]);
    // Nothing was pushed to the client either — not a write, not a pairing.
    expect(second.pushed).toEqual([]);
    // And the five asks left ONE question, not five.
    expect(second.sync.returnRequests()).toHaveLength(1);
  });

  it('refuses a caller with no stored prior pairing', async () => {
    // THE criterion. Without this condition, "connect without a code when we are
    // sure" means any local caller connects without a code — the first one to
    // ask would simply be believed.
    const { sync, document } = session();
    await hello(sync);

    const [reply] = await ask(sync);

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    // And it created nothing on the way to refusing — including a question that
    // would have put a press about a pairing nobody made on a designer's screen.
    expect(sync.pairings()).toEqual([]);
    expect(sync.returnRequests()).toEqual([]);
    expect(document.commits).toEqual([]);
  });

  it('refuses ANOTHER file reported by the same plugin, which is the whole point', async () => {
    // A CONTRADICTION, which is the one thing an address is still used for.
    // `fileKey` is `figma.root.id`, which is `0:0` in every Figma file, and the
    // session token lives in the plugin rather than in the file — so the next
    // file the user opens the plugin in arrives with the same internal key, the
    // same token and the same destination. When it can also say WHERE it lives
    // and that is somewhere else, the question is not worth putting: it would be
    // a press about a file the person is not being shown.
    const { sync, document, settle } = session();
    await pair(sync, { fileUrl: FIGMA_URL });
    await settle();
    const carried = sync.pairings()[0]?.mappedNodes;
    document.commits.length = 0;

    expect(await askStatus(sync, { fileUrl: OTHER_FIGMA_URL })).toMatchObject([
      { body: { reconnectable: false } },
    ]);
    const [reply] = await ask(sync, { fileUrl: OTHER_FIGMA_URL, nodes: [observed('from-the-other-file')] });
    await settle();

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    // Nothing of the other file reached this document, the pairing did not move
    // to it, and no press was offered that could have moved it.
    expect(document.commits).toEqual([]);
    expect(sync.returnRequests()).toEqual([]);
    expect(sync.pairings()[0]?.mappedNodes).toBe(carried);
    expect(sync.pairings()[0]?.fileLink?.webUrl).toBe(FIGMA_URL);
  });

  it('asks anyway when the client cannot say which file it is', async () => {
    // THE ticket. Figma hands a plugin `figma.fileKey` only under
    // `enablePrivatePluginApi`, which the public Community artifact cannot ask
    // for — so a gate requiring an address was a gate that was off everywhere
    // the plugin will actually be installed. Silence is not evidence; a link
    // that says something ELSE is, and that case is the one above.
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    expect(await askStatus(sync, { fileUrl: undefined })).toMatchObject([{ body: { reconnectable: true } }]);
    const [reply] = await ask(sync, { fileUrl: undefined });

    expect(reply?.kind).toBe('session.returning');
    expect(sync.returnRequests()[0]).toMatchObject({ fileName: 'Cover' });
  });

  it('asks for a pairing that never learned where its own file is', async () => {
    // The mirror of the case above: neither side has an address, which is the
    // ordinary state of a Community-built pairing. It still gets home.
    const { sync, settle } = session();
    await pair(sync, { fileUrl: undefined });
    await settle();
    expect(sync.pairings()[0]?.fileLink).toBeNull();

    expect(await askStatus(sync, { fileUrl: undefined })).toMatchObject([{ body: { reconnectable: true } }]);
    const replies = await reconnect(sync, { fileUrl: undefined });

    expect(replies[0]?.kind).toBe('file.paired');
    expect(sync.pairings()[0]).toMatchObject({ connected: true, sessionToken: 'token-1' });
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
    const [reply] = await ask(sync, { connectionId: 'c2' });

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(sync.returnRequests()).toEqual([]);
    expect(sync.pairings()[0]?.sessionToken).toBe('token-1');
  });

  it('refuses a caller naming a file no pairing was ever made with', async () => {
    const { sync, settle } = session();
    await pair(sync);
    await settle();

    const [reply] = await ask(sync, { fileKey: 'a-file-nobody-paired' });

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(sync.pairings()[0]?.fileKey).toBe('client-file');
  });

  it('names the pairing being offered rather than suppressing the offer at two', async () => {
    // The old gate refused outright once a second pairing existed, because "which
    // one did you mean" would have been answered by something the caller
    // supplied. That was right for an automatic bind and is wrong for a
    // question: a pairing is keyed by its document AND its destination, so a
    // caller that has said which tool it speaks for names exactly one — and the
    // person is then shown which.
    const { sync, settle } = session();
    await pair(sync);
    await settle();
    // A second pairing on the same document, to a different destination.
    sync.open('c2', 'token-2');
    await pair(sync, { connectionId: 'c2', capabilityHost: 'penpot', fileKey: 'other-file', fileUrl: undefined });
    await settle();
    expect(sync.pairings()).toHaveLength(2);

    expect(await askStatus(sync)).toMatchObject([{ body: { reconnectable: true } }]);
    const [reply] = await ask(sync);

    expect(reply?.kind).toBe('session.returning');
    // ONE question, and it says which pairing it is about.
    expect(sync.returnRequests()).toHaveLength(1);
    expect(sync.returnRequests()[0]).toMatchObject({ target: 'figma', fileName: 'Cover' });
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
    const [reply] = await ask(sync, { connectionId: 'c2' });

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(sync.returnRequests()).toEqual([]);
  });

  it('refuses a caller that has not said hello', async () => {
    const first = session();
    await pair(first.sync);
    await first.settle();
    const second = restart(first);

    const [reply] = await ask(second.sync);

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
    const [reply] = await ask(second.sync);

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(second.sync.returnRequests()).toEqual([]);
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

    const [reply] = await ask(second.sync);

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
    expect(sync.returnRequests()).toEqual([]);
    expect(document.commits).toEqual([]);
  });
});

describe('the second door: `file.pair` into a pairing that already exists', () => {
  // `handlePair` resumes when the client names the file the pairing was made
  // with — and for the Figma client that name is `figma.root.id`, `0:0` in every
  // file ever made, so EVERY figma file matches. A press that locked one door of
  // a room with two would be worth nothing.

  it('refuses a stored token, and points it at the question instead', async () => {
    const first = session();
    await pair(first.sync, { nodes: [observed('n1')] });
    await first.settle();

    const second = restart(first);
    second.document.commits.length = 0;
    // The client comes back the way a returning plugin does: the shell says this
    // connection presented a STORED TOKEN rather than a fresh code.
    second.sync.open('c1', 'token-1', true);

    const [reply] = await pair(second.sync);

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(second.sync.pairings()[0]).toMatchObject({ connected: false, sessionToken: null });
    expect(second.document.commits).toEqual([]);
  });

  it('lets a fresh CODE through, because somebody in Crystal read it out', async () => {
    // Not a hole. The code was shown by Crystal and typed by a person, which is
    // the same human decision the press is — taken earlier and at more cost.
    // Asking again after six typed characters would be asking one question
    // twice.
    const first = session();
    await pair(first.sync, { nodes: [observed('n1')] });
    await first.settle();

    const second = restart(first);
    second.sync.open('c1', 'token-1', false);

    const [reply] = await pair(second.sync);
    await second.settle();

    expect(reply?.kind).toBe('file.paired');
    expect(second.sync.pairings()[0]).toMatchObject({ connected: true });
  });

  it('refuses a CONTRADICTING address rather than resuming it or replacing the pairing', async () => {
    // The worst of the three, and reachable by the shipped development build: a
    // client in file B, told the return is off because its address contradicts,
    // presses Connect — and used to be merged into file A's correspondence,
    // taking A's stored link with it. Refused rather than allowed to fall
    // through to a first pairing, because falling through would replace the
    // pairing and forget its record.
    const { sync, document, settle } = session();
    await pair(sync, { fileUrl: FIGMA_URL });
    await settle();
    const carried = sync.pairings()[0]?.mappedNodes;
    document.commits.length = 0;

    const [reply] = await pair(sync, {
      fileUrl: OTHER_FIGMA_URL,
      nodes: [observed('from-the-other-file')],
      greet: false,
    });
    await settle();

    expect(reply?.body).toMatchObject({ code: 'FileMismatch' });
    // Nothing of the other file reached this document, the pairing is intact,
    // and its way back still points at the file it was made with.
    expect(document.commits).toEqual([]);
    expect(sync.pairings()).toHaveLength(1);
    expect(sync.pairings()[0]?.mappedNodes).toBe(carried);
    expect(sync.pairings()[0]?.fileLink?.webUrl).toBe(FIGMA_URL);
  });

  it('makes a decline worth something', async () => {
    // A person presses "Not now" and the client immediately takes the other
    // door. Without the rule above, the refusal bought nothing at all.
    const first = session();
    await pair(first.sync, { nodes: [observed('n1')] });
    await first.settle();

    const second = restart(first);
    second.sync.open('c1', 'token-1', true);
    await hello(second.sync);
    await ask(second.sync);
    await second.sync.decideReturn(second.sync.returnRequests()[0]?.requestId ?? '', false);

    const [reply] = await pair(second.sync, { greet: false });

    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
    expect(second.sync.pairings()[0]).toMatchObject({ connected: false, sessionToken: null });
  });
});

describe('the press that lets a file back in', () => {
  /**
   * A pairing that exists with its client gone, and a fresh connection saying
   * hello — which is the shape every one of these cases is about.
   *
   * Through a RESTART rather than by closing the connection, because that is the
   * state a returning client actually finds: the bridge forgets every session
   * token when it stops, so the pairing comes back from the document holding no
   * token at all. A pairing that merely lost its socket keeps its token, and a
   * case asserting "nothing was bound" against one of those would be asserting
   * about a binding that predates the press.
   */
  const returning = async (): Promise<ReturnType<typeof session>> => {
    const first = session();
    await pair(first.sync);
    await first.settle();
    const second = restart(first);
    second.document.commits.length = 0;
    second.pushed.length = 0;
    await hello(second.sync);
    return second;
  };

  it('names the file and the document before anything binds', async () => {
    // A question that said only "a client wants to reconnect" would be a yes/no
    // about nothing. The names are the pairing's own, not the caller's: what a
    // person is shown must not be a claim the caller made.
    const { sync, announcedReturns } = await returning();

    await ask(sync);

    expect(sync.returnRequests()).toHaveLength(1);
    expect(sync.returnRequests()[0]).toMatchObject({
      target: 'figma',
      fileName: 'Cover',
      documentName: 'Crystal document',
      refusal: null,
    });
    // Pushed rather than waited for. Nothing in Crystal prompts a designer to
    // press Refresh while a file sits waiting on them.
    expect(announcedReturns.at(-1)).toHaveLength(1);
  });

  it('binds nothing when the press says no, and says so to the client', async () => {
    const { sync, document, settle, pushed } = await returning();

    await ask(sync);
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', false);
    await settle();

    expect(pushed.map((frame) => frame.kind)).toEqual(['session.error']);
    expect(pushed[0]?.body).toMatchObject({ code: 'ReturnDeclined' });
    expect(sync.returnRequests()).toEqual([]);
    // Nothing was bound and neither file was touched.
    expect(sync.pairings()[0]).toMatchObject({ connected: false, sessionToken: null });
    expect(document.commits).toEqual([]);
  });

  it('replaces the standing question when the same file asks again', async () => {
    // A second frame carries a fresher reading of the client's file, so acting
    // on the older question would reconcile against a state nobody is in.
    const { sync } = await returning();

    await ask(sync);
    const first = sync.returnRequests()[0]?.requestId;
    await ask(sync);

    expect(sync.returnRequests()).toHaveLength(1);
    expect(sync.returnRequests()[0]?.requestId).not.toBe(first);
  });

  it('finds nothing on a second press of the same question', async () => {
    const { sync } = await returning();
    await ask(sync);
    const requestId = sync.returnRequests()[0]?.requestId ?? '';

    await sync.decideReturn(requestId, true);
    // A stale press. Answering a question nobody is asking is not an error a
    // person should be shown, and it must not run the resume a second time.
    await expect(sync.decideReturn(requestId, true)).resolves.toBeUndefined();

    expect(sync.returnRequests()).toEqual([]);
  });

  it('says why a press did nothing when the pairing went while the question was up', async () => {
    // The never-silent rule, applied to the one press this feature has. The
    // question STAYS with its reason, because nothing was written.
    const { sync } = await returning();
    await ask(sync);
    const requestId = sync.returnRequests()[0]?.requestId ?? '';

    sync.unpair(sync.pairings()[0]?.pairingId ?? '');

    // Unpairing takes the question with it — a press that rebound what a person
    // deliberately let go would be the worst kind of stale button.
    expect(sync.returnRequests()).toEqual([]);
    await sync.decideReturn(requestId, true);
    expect(sync.pairings()).toEqual([]);
  });

  it('says why a press did nothing when the document was closed under it', async () => {
    const { sync, document, pushed } = await returning();
    await ask(sync);

    document.setFile(null);
    pushed.length = 0;
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', true);

    // Still asking, and now saying why the last press had no effect.
    expect(sync.returnRequests()).toHaveLength(1);
    expect(sync.returnRequests()[0]?.refusal).toContain('no longer the one that is open');
    expect(sync.pairings()[0]).toMatchObject({ sessionToken: null });
    // And the CLIENT was told, in Crystal's own words. Without this it sits on
    // "waiting for somebody in Crystal" with no timeout and no other exit, while
    // a person here reads a sentence it cannot see — the never-silent rule
    // failing on the one screen where somebody is deciding.
    expect(pushed.map((frame) => frame.kind)).toEqual(['session.error']);
    expect(pushed[0]?.body).toMatchObject({
      code: 'NotReconnectable',
      message: sync.returnRequests()[0]?.refusal,
    });
  });

  it('carries nothing to a client nobody has let back in', async () => {
    // The press has to hold in the OTHER direction too, and the case that shows
    // it is the WARM one: the plugin was closed and reopened while Crystal kept
    // running, so the pairing still holds its token AND its memory of the
    // client's file, and the transport rebinds the connection before the client
    // has said a word. Nothing else in the early-out stops it — which is why
    // this case is built by dropping the socket rather than by restarting, where
    // `clientState === null` would refuse the carry for a different reason and
    // this test would pass without the rule it is about.
    const { sync, document, pushed, settle } = session();
    await pair(sync, { nodes: [observed('n1')] });
    await settle();
    expect(sync.pairings()[0]).toMatchObject({ connected: true });

    // The socket drops and comes back on the stored token.
    sync.close('c1');
    sync.open('c1', 'token-1', true);
    await hello(sync);
    await ask(sync);
    expect(sync.returnRequests()).toHaveLength(1);
    // The transport has it back — which is exactly the danger.
    expect(sync.pairings()[0]).toMatchObject({ connected: true, sessionToken: 'token-1' });
    pushed.length = 0;

    // A person draws something in Crystal while the question stands. On the page
    // the PAIRING built, not the one this document started with — adopting the
    // client removed that one, and a node on a page nobody holds is dropped from
    // the read, which would make this pass for the wrong reason.
    const pageId = document.pages()[0]?.id ?? '';
    document.add({
      ...documentNode('doc-while-waiting', { properties: { name: 'Drawn', x: 5, y: 5 } }),
      pageId,
    });
    await settle();

    expect(pushed).toEqual([]);

    // And the moment somebody presses, it catches up in one pass.
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', true);
    await settle();

    expect(pushed.map((frame) => frame.kind)).toContain('file.write');
  });

  it('forgets the question when the connection that asked goes', async () => {
    // A question about a client on the other end of THIS connection. Once it is
    // gone there is nobody to bind, and the file state the resume would
    // reconcile against is a snapshot of a file nobody is watching.
    const { sync, announcedReturns } = await returning();
    await ask(sync);
    expect(sync.returnRequests()).toHaveLength(1);

    sync.close('c1');

    expect(sync.returnRequests()).toEqual([]);
    expect(announcedReturns.at(-1)).toEqual([]);
  });

  it('forgets the question when the bridge stops', async () => {
    const { sync } = await returning();
    await ask(sync);

    sync.dispose();

    expect(sync.returnRequests()).toEqual([]);
  });

  // "drops the question when the client takes the ordinary route instead" was
  // here. It was built on `returning()`, which restarts — and a restarted
  // pairing has `clientState === null`, so everything downstream of the question
  // was refused for a reason that had nothing to do with the rule the case was
  // named for. It is rebuilt warm, together with its missing half (a REFUSED
  // `file.pair` must leave the question standing), in "the press gates the
  // CARRY" below.
});

describe('the press gates the CARRY, not a question’s lifetime', () => {
  /**
   * The WARM return, with the client not having said a word yet.
   *
   * This is CRY-174's own headline scenario and the one every case here needs:
   * Crystal never stopped, so the bridge still holds the session token, and the
   * plugin was merely closed and reopened. `close` does not clear the pairing's
   * token and `open` re-attaches the socket to it, so by the time the client
   * sends anything at all the pairing is CONNECTED and still remembers the
   * client's whole file.
   *
   * Deliberately not built on `returning()`, which restarts. A restart leaves
   * `clientState === null`, and the carry is then refused by an early-out that
   * has nothing to do with the press — so a case built that way passes whether
   * or not the rule it is named for exists. Every case below asserts against
   * content: nodes in the document, or a frame on the wire.
   */
  const warmReturn = async (): Promise<ReturnType<typeof session>> => {
    const started = session();
    await pair(started.sync, { nodes: [observed('n1')] });
    await started.settle();
    expect(started.sync.pairings()[0]).toMatchObject({ connected: true });

    started.sync.close('c1');
    started.sync.open('c1', 'token-1', true);
    await hello(started.sync);
    // The transport has it back, with its memory of the client's file intact —
    // which is exactly the danger, and what makes these cases mean something.
    expect(started.sync.pairings()[0]).toMatchObject({ connected: true, sessionToken: 'token-1' });
    started.document.commits.length = 0;
    started.pushed.length = 0;
    return started;
  };

  /**
   * A pairing on a connection that redeemed a CODE, carrying normally.
   *
   * The other half of the press condition needs this rather than a warm return:
   * a connection that never dropped is never in `resumedConnections`, so the
   * only thing that can make it unconfirmed is a return question standing about
   * its pairing. It also keeps everything a drop would have thrown away —
   * outstanding writes above all.
   */
  const codedPairing = async (): Promise<ReturnType<typeof session>> => {
    const started = session();
    await pair(started.sync, { nodes: [observed('n1')] });
    await started.settle();
    started.document.commits.length = 0;
    started.pushed.length = 0;
    return started;
  };

  /** A client reporting its whole file, which is what applies it to the document. */
  const report = (
    sync: Sync,
    nodes: readonly ObservedNode[],
    options: { connectionId?: string } = {},
  ): Promise<readonly HostMessage[]> =>
    sync.receive(
      options.connectionId ?? 'c1',
      encodeFrame(clientMessage('file.state', 's', {
        fileKey: 'client-file',
        observedAt: 3_000,
        pages: ONE_PAGE,
        nodes,
        dropped: [],
        unreadable: [],
      })),
    );

  it('applies nothing a resumed client reports before anybody has pressed', async () => {
    // Reproduction (a). The client reconnects on its stored token and simply
    // starts reporting. `handleState` used to find the pairing by token, check
    // only `fileKey` — `0:0` in every Figma file — and apply the lot.
    const { sync, document, settle } = await warmReturn();

    const [reply] = await report(sync, [observed('n1'), observed('brought-along')]);
    await settle();

    // The DOCUMENT is the assertion, and it comes first deliberately: what makes
    // this a defect is content arriving, not a frame having the wrong kind. The
    // element the client brought with it is not here and nothing was committed.
    expect(document.nodes().map((node) => node.properties.name)).toEqual(['n1']);
    expect(document.commits).toEqual([]);
    // And the client was told, so it is not left reporting into silence for the
    // life of the pairing believing it is synchronised.
    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('pushes nothing at a resumed client that has said nothing at all', async () => {
    // Reproduction (b), and the case a rule reading only the standing questions
    // cannot see: a client that never asks creates no question, so every
    // early-out was false and this document's every edit went out to a socket
    // nobody had let back in.
    const { sync, document, pushed, settle } = await warmReturn();

    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('drawn-while-unconfirmed', { properties: { name: 'Drawn', x: 5, y: 5 } }), pageId });
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).toEqual([]);

    // And the moment somebody presses, it catches up in one pass — the rule is a
    // gate, not a wall.
    await ask(sync);
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', true);
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).not.toEqual([]);
  });

  it('stays shut after the client sends a file.pair that is refused', async () => {
    // Reproduction (c). `handlePair` used to drop every standing question about
    // the pairing at its very first line — thirty-nine lines before the gate that
    // refuses it. So a client could raise a question, have its `file.pair`
    // turned away, and find the carry running anyway: the refusal cost it
    // nothing and cost the person their press.
    const { sync, document, pushed, settle } = await warmReturn();

    await ask(sync);
    expect(sync.returnRequests()).toHaveLength(1);
    const [refused] = await pair(sync, { greet: false });

    // The CARRY is the assertion, in both directions, and it comes before the
    // bookkeeping: what the defect cost was content moving, not a count.
    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('drawn-after-refusal', { properties: { name: 'Drawn', x: 5, y: 5 } }), pageId });
    await settle();
    await report(sync, [observed('n1'), observed('brought-along')]);
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).toEqual([]);
    expect(document.nodes().map((node) => node.properties.name)).toEqual(['n1', 'Drawn']);
    expect(refused?.kind).toBe('session.error');
    expect(refused?.body).toMatchObject({ code: 'NotReconnectable' });
    // And the question a person was about to answer is still there to answer —
    // the refusal cost the caller something rather than costing them their press.
    expect(sync.returnRequests()).toHaveLength(1);
  });

  it('shuts again when the socket returns after a pairing somebody DID press for', async () => {
    // The gate is per CONNECTION, and this is why. A pairing confirmed once is
    // not confirmed for ever: the socket it was confirmed on is gone, and the
    // one that came back is a new caller presenting a stored token. A guard that
    // remembered "this pairing was confirmed" would open on the first press and
    // never close again.
    const { sync, document, pushed, settle } = await warmReturn();
    await ask(sync);
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', true);
    await settle();
    pushed.length = 0;

    // Away and back a second time, on the same stored token.
    sync.close('c1');
    sync.open('c1', 'token-1', true);
    await hello(sync);

    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('drawn-after-second-return', { properties: { name: 'Again', x: 9, y: 9 } }), pageId });
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).toEqual([]);
  });

  it('carries again for a client that redeemed a code rather than a stored token', async () => {
    // The rule must not cost the ordinary route anything. A connection the shell
    // opened WITHOUT `resumed` redeemed a pairing code, which is the same human
    // decision the press is, taken earlier and at more cost — so it carries
    // immediately and nobody is asked twice.
    const { sync, document, pushed, settle } = await warmReturn();

    sync.close('c1');
    sync.open('c2', 'token-1');
    await hello(sync, 'c2');
    await pair(sync, { connectionId: 'c2', greet: false });
    await settle();
    pushed.length = 0;

    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('drawn-after-code', { properties: { name: 'Coded', x: 3, y: 3 } }), pageId });
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).not.toEqual([]);
  });

  it('drops the question only when the client’s ordinary route actually pairs', async () => {
    // The rebuild of the case that used to sit here. It asserted that a
    // `file.pair` drops a standing question, on a session built by `returning()`
    // — a restart, where `clientState === null` refuses the carry for an
    // unrelated reason, so the case passed without ever testing the rule it
    // names. Built warm instead, and stated as the pair it actually is: the
    // question goes when the frame PAIRS, and stays when the frame is refused.
    const { sync, document, pushed, settle } = await warmReturn();
    // A connection that redeemed a code, so the `file.pair` below genuinely
    // resumes rather than being turned away.
    sync.close('c1');
    sync.open('c2', 'token-1');
    await hello(sync, 'c2');
    await ask(sync, { connectionId: 'c2' });
    expect(sync.returnRequests()).toHaveLength(1);

    const [reply] = await pair(sync, { connectionId: 'c2', greet: false });
    await settle();

    expect(reply?.kind).toBe('file.paired');
    expect(sync.returnRequests()).toEqual([]);
    // Paired for real, which is what makes the question moot rather than lost:
    // the carry is running, and the client's state was never null here.
    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('drawn-after-ordinary-route', { properties: { name: 'Ordinary', x: 7, y: 7 } }), pageId });
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).not.toEqual([]);
  });

  it('keeps the record when a client varies the one string it chose', async () => {
    // The pairing's stored correspondence is the thing nothing can re-derive,
    // and `makePairing` calls `records.forget` on the pairing it replaces. The
    // route there is `fileKey`, which is `0:0` in every Figma file and therefore
    // a string a caller may vary freely — and with a mode that takes nothing
    // from the open document, the consent gate used to see no loss and raise no
    // question. So the record went with nobody asked.
    const { sync, records, settle } = await warmReturn();
    sync.close('c1');
    sync.open('c2', 'token-1');
    await hello(sync, 'c2');
    const before = records.read().get('doc-file figma');
    expect(before).toBeDefined();

    // Sent raw rather than through `pair`, which answers a held question the way
    // a person would. The whole assertion here is what happens while NOBODY has.
    const [reply] = await sync.receive('c2', encodeFrame(clientMessage('file.pair', 'p', {
      fileKey: 'a-key-the-caller-picked',
      fileName: 'Cover',
      fileUrl: FIGMA_URL,
      // A mode that takes nothing from the open document, so the consent gate
      // saw no loss to report and raised no question.
      adopt: 'document',
      pages: ONE_PAGE,
      nodes: [observed('n1')],
      dropped: [],
      unreadable: [],
    })));
    await settle();

    // THE RECORD is the assertion, and it comes first: the correspondence is the
    // thing that cannot be re-derived, and losing it is the harm. Every page key
    // in it was minted while this pairing built the page, and nothing but
    // adopting a side again could ever put them back.
    expect(records.read().get('doc-file figma')).toEqual(before);
    // Asked, not done — which is what kept it. Nothing is created until somebody
    // answers, so declining leaves the pairing exactly as it was.
    expect(reply?.kind).toBe('file.proposed');
    expect(sync.proposals()).toHaveLength(1);
  });

  /**
   * A client reporting a write it carried out — which carries its whole file
   * too, and so reaches the document by exactly the route `file.state` does.
   *
   * `writeId` is deliberately absent on most of the cases below. It is optional
   * on the wire and an unknown one discharges nothing, so naming one would
   * suggest the frame is an ANSWER to something when the whole point is that it
   * need not be: a caller can send this cold and have its file applied.
   */
  const written = (
    sync: Sync,
    nodes: readonly ObservedNode[],
    options: { connectionId?: string; created?: readonly { ref: string; nodeKey: string }[] } = {},
  ): Promise<readonly HostMessage[]> =>
    sync.receive(
      options.connectionId ?? 'c1',
      encodeFrame(clientMessage('file.written', 'w', {
        fileKey: 'client-file',
        observedAt: 3_000,
        applied: nodes.length,
        pages: ONE_PAGE,
        nodes,
        created: options.created ?? [],
        createdPages: [],
        rejected: [],
        rejectedPages: [],
        dropped: [],
      })),
    );

  it('applies nothing a resumed client reports through file.written either', async () => {
    // Route 1. `file.written` is `file.state` wearing a different name: its body
    // carries `pages` and `nodes` — the client's whole file, after applying —
    // and the handler used to set `clientState` and reconcile straight off it.
    // The gate there was not merely unchecked but UNREACHABLE, because the
    // handler was never handed the connection id it would have had to ask
    // about; that is why closing the sibling route left this one open.
    const { sync, document, settle } = await warmReturn();

    const [reply] = await written(sync, [observed('n1'), observed('brought-along')]);
    await settle();

    // The DOCUMENT first, and by name: what makes this a defect is the client's
    // element arriving in a document nobody let it near, not a frame having the
    // wrong kind. A boolean here would have passed on the broken code.
    expect(document.nodes().map((node) => node.properties.name)).toEqual(['n1']);
    expect(document.commits).toEqual([]);
    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NotReconnectable' });
  });

  it('does not let a file.written release a write this document was holding', async () => {
    // The outbound half of route 1, and the reason refusing the frame at the top
    // of the handler is not the same rule as refusing the carry. An edit made
    // while the socket was unconfirmed pushes nothing — that much CRY-188 fixed.
    // But `handleWritten` recorded `clientState` from the returning client's own
    // report, and `clientState` being non-null is one of the conditions the
    // outbound path turns on, so one frame from a caller nobody had let in
    // released the document's pending write and sent it.
    const { sync, document, pushed, settle } = await warmReturn();

    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('secret', { properties: { name: 'SECRET', x: 5, y: 5 } }), pageId });
    await settle();
    expect(pushed.filter((frame) => frame.kind === 'file.write')).toEqual([]);

    await written(sync, [observed('n1')]);
    await settle();

    // Still nothing on the wire. The assertion is the frames rather than a flag,
    // because what the defect cost was this document's content going out.
    expect(pushed.filter((frame) => frame.kind === 'file.write')).toEqual([]);

    // And a gate, not a wall: the moment somebody presses, the held edit goes.
    await ask(sync);
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', true);
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).not.toEqual([]);
  });

  it('carries nothing when a person presses Resume on a socket nobody let back in', async () => {
    // Route 2, and the only one reachable with an honest client and no crafted
    // frame at all. `resume` ran a full pass with no gate of its own, so pausing
    // and resuming was a way to carry across a pairing the person had never
    // confirmed since the socket returned.
    //
    // Resume is a press about the PAUSE. It answers "may this pairing start
    // moving again", and the press this gate wants answers "is the client on the
    // other end of this socket the one you paired with". Letting one stand for
    // the other is how the defect got here.
    const { sync, document, pushed, settle } = await warmReturn();
    const pairingId = sync.pairings()[0]?.pairingId ?? '';
    sync.pause(pairingId);

    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('secret', { properties: { name: 'SECRET', x: 5, y: 5 } }), pageId });
    await settle();

    await sync.resume(pairingId);
    await settle();

    expect(pushed.filter((frame) => frame.kind === 'file.write')).toEqual([]);

    // Once the press that Resume is not has actually been given, the same
    // element crosses — so what stopped it was the missing confirmation and not
    // some second thing the pause left behind.
    await ask(sync);
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', true);
    await settle();

    const carried = pushed
      .filter((frame) => frame.kind === 'file.write')
      .flatMap((frame) => (frame.body as { operations?: readonly { kind: string }[] }).operations ?? []);
    expect(carried.some((operation) => operation.kind === 'create')).toBe(true);
  });

  it('does not take a file.written from a client whose return is still being decided', async () => {
    // Why the refusal sits at the TOP of `handleWritten` and not merely at the
    // funnel. Everything between the two is the pairing learning things from the
    // frame — the keys the client says it created, the writes it says it
    // carried out, and its whole file as the new mirror of the far side — and
    // none of that is the carry, so the carry gate downstream cannot see it and
    // cannot undo it. It is still there after the question is answered.
    //
    // Reached through the OTHER half of the press condition, deliberately. This
    // connection redeemed a code and is carrying happily; what makes it
    // unconfirmed is that its client has asked to return and nobody has decided
    // yet. Nothing dropped, so — unlike a socket that went away — the write
    // Crystal has outstanding is still outstanding, and a ref the pairing really
    // did ask for is there to be answered dishonestly.
    const { sync, document, pushed, settle } = await codedPairing();
    const pageId = document.pages()[0]?.id ?? '';
    document.add({ ...documentNode('drawn', { properties: { name: 'DRAWN', x: 5, y: 5 } }), pageId });
    await settle();
    const asked = pushed
      .filter((frame) => frame.kind === 'file.write')
      .flatMap((frame) => (frame.body as { operations?: readonly { kind: string; ref?: string }[] }).operations ?? [])
      .find((operation) => operation.kind === 'create');
    expect(asked?.ref).toBeDefined();

    await ask(sync);
    expect(sync.returnRequests()).toHaveLength(1);

    // The answer nobody asked this caller for: our ref, bound to a key it chose,
    // and a file that claims to hold it.
    await written(sync, [observed('n1'), observed('IMPOSTOR')], {
      created: [{ ref: asked?.ref ?? '', nodeKey: 'IMPOSTOR' }],
    });
    await settle();

    // Declined — which is what makes this about the frame rather than about the
    // question. The question goes, this connection was never a resumed one, and
    // the carry runs again immediately. Anything the frame managed to write into
    // the pairing is now live.
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', false);
    document.edit(document.nodes().find((node) => node.properties.name === 'DRAWN')?.id ?? '', { x: 240 });
    await settle();

    // The DOCUMENT, by name. Without the refusal the element Crystal drew comes
    // back renamed to the one the caller invented — its correspondence repointed
    // at a key of the caller's choosing, and the caller's description of it
    // adopted as the truth about what the far side holds.
    expect(document.nodes().map((node) => node.properties.name)).toEqual(['n1', 'DRAWN']);
    // And the correspondence is still the one this pairing built.
    expect(sync.pairings()[0]?.mappedNodes).toBe(1);
  });

  it('says so on the one surface a person reads, rather than reporting a press that did nothing', async () => {
    // The never-silent half of route 2. A person presses Resume, the pause is
    // genuinely over, and still nothing crosses — so the panel must not fall
    // through to "connected". `awaitingPress` is the session's own answer to the
    // question the carry turns on, reported rather than left to a surface to
    // re-derive from the standing questions: a client that came back and said
    // nothing raises no question at all, which is exactly this state.
    const { sync, settle } = await warmReturn();
    const pairingId = sync.pairings()[0]?.pairingId ?? '';

    expect(sync.pairings()[0]).toMatchObject({ connected: true, awaitingPress: true });

    sync.pause(pairingId);
    await sync.resume(pairingId);
    await settle();

    expect(sync.pairings()[0]).toMatchObject({ paused: false, awaitingPress: true });

    await ask(sync);
    await sync.decideReturn(sync.returnRequests()[0]?.requestId ?? '', true);
    await settle();

    expect(sync.pairings()[0]).toMatchObject({ awaitingPress: false });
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
