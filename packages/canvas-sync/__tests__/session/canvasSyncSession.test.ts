import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@crystal/universal-plugin';
import {
  clientMessage,
  encodeFrame,
  type HostMessage,
  type DroppedElement,
  type ObservedNode,
  type FileWriteBody,
  type ObservedPage,
  type PageAdoption,
  type UnreadableValue,
} from '../../src/protocol';
import type { SyncPropertyBag } from '../../src/properties';
import { createMemorySyncRecordStore } from '../../src/record';
import {
  createCanvasSyncSession,
  SYNC_UNDO_LABEL,
  type CanvasSyncPairingStatus,
  type CanvasSyncSession,
  type CanvasSyncSessionOptions,
} from '../../src/session/canvasSyncSession';
import { acknowledgeLastWrite, type HeldFile } from './_acknowledge';
import { confirmPending } from './_confirmAdoption';
import { documentNode, fakeDocument, type FakeDocument } from './_fakeDocument';

const HOST = { name: 'Crystal', version: '0.0.0' } as const;

/**
 * The client page every one-page case sits on.
 *
 * A pairing binds two FILES, so even a case about one page has to name it.
 * Naming it once keeps each test about what it is testing, and it is the
 * reduction that has to hold: a file with one page behaves as the one-page
 * pairing did.
 */
const CLIENT_PAGE = 'client-page-1';
const clientPage = (pageKey = CLIENT_PAGE, name = 'Cover', index = 0): ObservedPage => ({ pageKey, name, index });
const ONE_PAGE: readonly ObservedPage[] = [clientPage()];

function observed(
  nodeKey: string,
  options: {
    kind?: string;
    pageKey?: string;
    parentKey?: string | null;
    index?: number;
    properties?: SyncPropertyBag;
  } = {},
): ObservedNode {
  return {
    nodeKey,
    pageKey: options.pageKey ?? CLIENT_PAGE,
    kind: options.kind ?? 'rect',
    parentKey: options.parentKey ?? null,
    index: options.index ?? 0,
    properties: { name: nodeKey, x: 0, y: 0, ...options.properties },
  };
}

function hero(): FakeDocument {
  return fakeDocument([documentNode('doc-a', { properties: { name: 'Hero', x: 0, y: 0 } })]);
}

function session(
  document = hero(),
  now: () => number = () => 100,
  records = createMemorySyncRecordStore(),
) {
  /** Frames Crystal pushed without being asked — the reverse direction. */
  const pushed: { connectionId: string; message: HostMessage }[] = [];
  /** Pairing lists the session handed out unprompted — what the panel shows. */
  const announced: (readonly CanvasSyncPairingStatus[])[] = [];
  const sync = trackedSession({
    document: document.port,
    host: HOST,
    registry: CAPABILITIES,
    capabilityHost: 'crystal',
    records,
    now,
    send: (connectionId, message) => {
      pushed.push({ connectionId, message });
    },
    onPairingsChanged: (pairings) => {
      announced.push(pairings);
    },
  });
  sync.open('c1', 'token-1');

  const writes = (): FileWriteBody[] =>
    pushed.flatMap(({ message }) => (message.kind === 'file.write' ? [message.body] : []));

  /** The document's observer fires synchronously; the reconcile it starts does not. */
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };

  return { sync, document, records, pushed, announced, writes, settle };
}

type Sync = ReturnType<typeof session>['sync'];

/**
 * Each session's pushed frames, so `pair` can read what a CONFIRMATION produced.
 *
 * A first pairing that would remove content from the document is now held until
 * somebody in Crystal answers, and the frames its confirmation produces are
 * PUSHED — the `file.pair` they answer was replied to with `file.proposed` when
 * it arrived. Registering the log here rather than threading it through seventy
 * call sites keeps that one new step inside the one helper it belongs to.
 */
const pushedBySession = new WeakMap<CanvasSyncSession, HostMessage[]>();

/** A session whose pushed frames `pair` can find. Otherwise unchanged. */
function trackedSession(options: CanvasSyncSessionOptions): CanvasSyncSession {
  const log: HostMessage[] = [];
  const sync = createCanvasSyncSession({
    ...options,
    send: (connectionId, message) => {
      log.push(message);
      options.send(connectionId, message);
    },
  });
  pushedBySession.set(sync, log);
  return sync;
}

const hello = (sync: Sync, connectionId = 'c1', capabilityHost = 'figma'): Promise<readonly HostMessage[]> =>
  sync.receive(
    connectionId,
    encodeFrame(clientMessage('session.hello', 'h', { client: { name: 'probe', version: '1.0.0', capabilityHost } })),
  );

const pair = async (
  sync: Sync,
  nodes: readonly ObservedNode[],
  options: {
    adopt?: PageAdoption;
    connectionId?: string;
    fileKey?: string;
    pages?: readonly ObservedPage[];
    greet?: boolean;
    dropped?: readonly DroppedElement[];
    unreadable?: readonly UnreadableValue[];
  } = {},
): Promise<readonly HostMessage[]> => {
  const connectionId = options.connectionId ?? 'c1';
  if (options.greet !== false) await hello(sync, connectionId);
  const replies = await sync.receive(
    connectionId,
    encodeFrame(clientMessage('file.pair', 'p', {
      fileKey: options.fileKey ?? 'client-file',
      fileName: 'Cover',
      adopt: options.adopt ?? 'client',
      pages: options.pages ?? ONE_PAGE,
      nodes,
      dropped: options.dropped ?? [],
      unreadable: options.unreadable ?? [],
    })),
  );
  // Rebuilding a document that already holds something is now a QUESTION, and
  // the default `adopt: 'client'` asks it against `hero()`. Answering yes is
  // what every test here has always meant, so it is answered — through the real
  // `decideAdoption`, never around it. A pairing that needs no confirmation (an
  // empty document, or a merge) never reaches this.
  return confirmPending(sync, replies, pushedBySession.get(sync) ?? []);
};

/**
 * Every `page.write` in a list of frames.
 *
 * A write produced while ANSWERING a pair request comes back as part of that
 * answer rather than being pushed ahead of it — a client only knows it is paired
 * once `page.paired` has arrived, and a write that overtook it would be dropped.
 */
const writeBodies = (frames: readonly HostMessage[]): FileWriteBody[] =>
  frames.flatMap((message) => (message.kind === 'file.write' ? [message.body] : []));

/**
 * The client carries out the last write it was asked for, and says so.
 *
 * The session's harness keeps its frames as `{ connectionId, message }`, so this
 * unwraps them for the shared fake client. See `_acknowledge.ts` for why a suite
 * that never answers a write is a suite where nothing crosses twice.
 */
const acknowledge = (
  sync: Sync,
  pushed: readonly { readonly message: HostMessage }[],
  held: HeldFile = {},
): Promise<readonly HostMessage[]> =>
  acknowledgeLastWrite(
    sync,
    pushed.map(({ message }) => message),
    { pages: ONE_PAGE, ...held },
  );

/** Narrow a reply to the pairing body, so a test reads fields rather than casts. */
const pairedBody = (message: HostMessage | undefined) => {
  if (message?.kind !== 'file.paired') throw new Error(`expected file.paired, got ${String(message?.kind)}`);
  return message.body;
};

const state = (
  sync: Sync,
  nodes: readonly ObservedNode[],
  observedAt: number,
  connectionId = 'c1',
  pages: readonly ObservedPage[] = ONE_PAGE,
) =>
  sync.receive(
    connectionId,
    encodeFrame(clientMessage('file.state', 's', {
      fileKey: 'client-file',
      pages,
      observedAt,
      nodes,
      dropped: [],
    })),
  );

describe('createCanvasSyncSession', () => {
  it('answers hello with the session token the connection authenticated with', async () => {
    const { sync } = session();
    const [reply] = await hello(sync);

    expect(reply?.kind).toBe('session.welcome');
    expect(reply?.body).toMatchObject({ sessionToken: 'token-1', host: HOST });
  });

  it('refuses a frame from a connection the bridge never opened', async () => {
    const { sync } = session();
    const [reply] = await hello(sync, 'unknown');

    expect(reply?.kind).toBe('session.error');
  });

  it('refuses to pair before the client has said which host it is', async () => {
    // The boundary is the registry's answer for BOTH ends. Pairing without
    // knowing the far end would mean guessing what it can do.
    const { sync } = session();
    const [reply] = await pair(sync, [observed('n1')], { greet: false });

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NoClientIdentity' });
  });

  it('refuses to pair when Crystal has no document open', async () => {
    const document = fakeDocument([], null);
    const sync = trackedSession({
      document: document.port,
      host: HOST,
      registry: CAPABILITIES,
      capabilityHost: 'crystal',
      records: createMemorySyncRecordStore(),
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, []);

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NoDocument' });
  });
});

describe('the pairing bootstrap', () => {
  it('rebuilds the Crystal page from the client, binding each node as it builds it', async () => {
    const { sync, document } = session();
    const [reply] = await pair(sync, [
      observed('n1', { properties: { name: 'Frame 1' } }),
      observed('n2', { index: 1, properties: { name: 'Frame 1' } }),
    ]);

    expect(reply?.kind).toBe('file.paired');
    expect(reply?.body).toMatchObject({
      document: { id: 'doc-file', name: 'Crystal document' },
      mapped: 2,
      mappedPages: 1,
      rejected: [],
    });
    // The document that was there is gone; the two same-named client nodes have
    // one counterpart each, and neither was matched to anything.
    expect(document.nodes().map((node) => node.properties.name)).toEqual(['Frame 1', 'Frame 1']);
    expect(document.node('doc-a')).toBeUndefined();
    expect(document.commits).toHaveLength(1);
    expect(document.commits[0]?.label).toBe(SYNC_UNDO_LABEL);
  });

  it('rebuilds the client page from Crystal when Crystal is authoritative', async () => {
    const { sync, document } = session();
    const replies = await pair(sync, [observed('n1')], { adopt: 'document' });

    // Nothing was written to the document; the client is asked to build.
    expect(document.commits).toHaveLength(0);
    // AFTER the pairing answer, in the same batch of frames — never ahead of it.
    expect(replies.map((frame) => frame.kind)).toEqual(['file.paired', 'file.write']);
    expect(writeBodies(replies)).toHaveLength(1);
    // The client's own page is REMOVED and Crystal's is built beside it, which
    // is how a page's correspondence comes into existence: created, never
    // matched. The client's node needs no deletion of its own — the page it was
    // on takes it, exactly as a subtree's root takes its children.
    expect(writeBodies(replies)[0]?.pages.map((operation) => operation.kind)).toEqual([
      'create-page',
      'delete-page',
    ]);
    expect(writeBodies(replies)[0]?.operations.map((operation) => operation.kind)).toEqual(['create']);
  });

  it('binds a node the client created against the ref it was asked for', async () => {
    const { sync } = session();
    const replies = await pair(sync, [], { adopt: 'document' });
    const create = writeBodies(replies)[0]?.operations.find((operation) => operation.kind === 'create');
    expect(create?.kind).toBe('create');
    const ref = create?.kind === 'create' ? create.ref : '';

    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 300,
      applied: 1,
      created: [{ ref, nodeKey: 'figma-99' }],
      createdPages: [],
      rejected: [],
      rejectedPages: [],
      nodes: [observed('figma-99', { properties: { name: 'Hero', x: 0, y: 0 } })],
      dropped: [],
    })));

    // Bound by construction: the client says which node it built for our ref.
    expect(sync.pairings()[0]?.mappedNodes).toBe(1);
    // And it is the SAME node from now on — moving it moves the Crystal one.
    await state(sync, [observed('figma-99', { properties: { name: 'Hero', x: 40, y: 50 } })], 900);
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([]);
  });

  it('never looks at a name, so two same-named siblings pair without ambiguity', async () => {
    const { sync } = session();
    const [reply] = await pair(sync, [
      observed('n1', { properties: { name: 'Rectangle' } }),
      observed('n2', { index: 1, properties: { name: 'Rectangle' } }),
      observed('n3', { index: 2, properties: { name: 'Rectangle' } }),
    ]);

    expect(reply?.body).toMatchObject({ mapped: 3, rejected: [] });
  });
});

describe('what is cut is named', () => {
  it('names every client node it will not carry, and says so without a registry identifier', async () => {
    const { sync } = session();
    const [reply] = await pair(sync, [
      observed('n1'),
      observed('n2', { kind: 'polygon', index: 1, properties: { name: 'Squiggle' } }),
      observed('n3', { kind: 'BOOLEAN_OPERATION', index: 2, properties: { name: 'Cutout' } }),
    ]);

    expect(reply?.body).toMatchObject({
      rejected: [
        { nodeKey: 'n2', name: 'Squiggle', kind: 'polygon', reason: 'UnsupportedNodeKind' },
        { nodeKey: 'n3', name: 'Cutout', kind: 'BOOLEAN_OPERATION', reason: 'UnsupportedNodeKind' },
      ],
    });
    // The ELEMENT and the REASON are what a cut is named by, and both are above.
    // The registry capability that refused is not in the sentence: it is an
    // internal identifier, and this text reaches a designer's panel on both
    // sides. It stays on the verdict, which is where a developer reads it.
    expect(pairedBody(reply).rejected[0]?.detail).toBe('this pairing has no way to carry it');
    expect(pairedBody(reply).rejected[0]?.detail).not.toContain('node.create.polygon');
    // Named in the CLIENT's id space, so a designer can find the element.
    expect(sync.pairings()[0]?.rejected.map((entry) => entry.nodeKey)).toEqual(['n2', 'n3']);
  });

  it('names what it cut in the client\'s OWN id space, not an internal key', async () => {
    const { sync } = session();
    const [reply] = await pair(sync, [observed('figma:1:23', { kind: 'star' })]);
    expect(pairedBody(reply).rejected[0]?.nodeKey).toBe('figma:1:23');
  });

  it('names the properties this pairing cannot carry once, not per node', async () => {
    // A registry where figma cannot blend. The message says so exactly once.
    const document = hero();
    const narrowed = CAPABILITIES.map((row) =>
      row.method === 'node.blendMode' ? { ...row, hosts: { ...row.hosts, figma: 'unavailable' } } : row,
    );
    const sync = trackedSession({
      document: document.port,
      host: HOST,
      registry: narrowed,
      capabilityHost: 'crystal',
      records: createMemorySyncRecordStore(),
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'blendMode',
      detail: 'one of the two tools has no way to carry it',
    });
    // `isMask` is on that list for every pairing, because the registry refuses
    // it on every host — and saying so once is how a designer learns that a
    // mask will not travel BEFORE they wonder where it went.
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'isMask',
      detail: 'one of the two tools has no way to carry it',
    });
  });

  it('puts every designer-facing recorded cut on the pairing reply', async () => {
    const { sync } = session();
    const [reply] = await pair(sync, [observed('n1')]);

    expect(pairedBody(reply).cutProperties.map((entry) => entry.property)).toEqual(
      expect.arrayContaining([
        'variable collections', 'variable values', 'image bytes',
        'PNG export', 'JPEG export', 'SVG export', 'PDF export',
      ]),
    );
  });

  it('names the two component losses once, before anyone wonders where they went', async () => {
    // The design-system half of the same promise. An override the registry
    // cannot carry, and a rebinding no host can perform, are both stated at
    // pairing time — which is the only moment before a designer starts working
    // in a document that will quietly not carry them.
    const document = hero();
    const sync = trackedSession({
      document: document.port,
      host: HOST,
      registry: CAPABILITIES,
      capabilityHost: 'crystal',
      records: createMemorySyncRecordStore(),
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'instanceOverrides',
      detail: 'one of the two tools has no way to carry it',
    });
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'changing which component an instance points at',
      detail: 'one of the two tools has no way to carry it',
    });
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'componentPropertyDefs',
      detail: 'one of the two tools has no way to carry it',
    });
    // …and the two that DO cross are not on the list.
    const named = pairedBody(reply).cutProperties.map((entry) => entry.property);
    expect(named).not.toContain('variantProperties');
    expect(named).not.toContain('componentProperties');
  });

  it('names a structural ability the registry withholds, not only a property', async () => {
    // A pairing that cannot reparent is one where moving something into a frame
    // will not travel. A designer does not care that it is structure rather
    // than a property; saying nothing would be the silent loss either way.
    const document = hero();
    const narrowed = CAPABILITIES.map((row) =>
      row.method === 'node.reparent' ? { ...row, hosts: { ...row.hosts, figma: 'unavailable' } } : row,
    );
    const sync = trackedSession({
      document: document.port,
      host: HOST,
      registry: narrowed,
      capabilityHost: 'crystal',
      records: createMemorySyncRecordStore(),
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'reparenting and reordering',
      detail: 'one of the two tools has no way to carry it',
    });
  });

  it('carries nothing at all rather than guessing when the registry is empty', async () => {
    const document = hero();
    const sync = trackedSession({
      document: document.port,
      host: HOST,
      registry: [],
      capabilityHost: 'crystal',
      records: createMemorySyncRecordStore(),
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    // No ELEMENT crosses, and BOTH sides' nodes are named as cut — the client's
    // and Crystal's alike, because the boundary is about the pairing, not one
    // side.
    expect(reply?.body).toMatchObject({ mapped: 0 });
    expect(pairedBody(reply).rejected.map((entry) => entry.reason)).toEqual([
      'UnsupportedNodeKind',
      'UnsupportedNodeKind',
    ]);
    // The PAGES still carry, and that is not an oversight: a page is not a
    // registry capability. An empty registry says the two hosts can express no
    // VALUE, which is a different statement from "these two documents have no
    // pages" — so the page skeleton crosses and every element on it is cut and
    // named, which is exactly what the fidelity rule asks for.
    expect(document.commits).toHaveLength(1);
    expect(document.commits[0]?.operations).toEqual([]);
    expect(document.commits[0]?.pageOperations.map((operation) => operation.kind)).toEqual([
      'create-page',
      'delete-page',
    ]);
  });
});

describe('carrying a change from the client', () => {
  it('applies a whole frame as ONE labeled undo entry', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1'), observed('n2', { index: 1 })]);
    document.commits.length = 0;

    const [reply] = await state(
      sync,
      [
        observed('n1', { properties: { x: 240, y: 120 } }),
        observed('n2', { index: 1, properties: { x: 10, y: 10 } }),
      ],
      500,
    );

    expect(reply?.kind).toBe('file.applied');
    expect(document.commits).toHaveLength(1);
    expect(document.commits[0]?.label).toBe(SYNC_UNDO_LABEL);
    expect(document.commits[0]?.operations).toHaveLength(2);
  });

  it('writes nothing when the client re-reports what we just wrote', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1')]);
    await state(sync, [observed('n1', { properties: { x: 240, y: 120 } })], 500);
    const before = document.commits.length;

    // Read back through a transform matrix, so not bit-identical.
    const [reply] = await state(sync, [observed('n1', { properties: { x: 239.999998, y: 120.000001 } })], 600);

    expect(reply?.body).toMatchObject({ applied: 0 });
    expect(document.commits).toHaveLength(before);
  });

  it('carries a node the client created, and one it deleted', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1')]);
    document.commits.length = 0;

    await state(sync, [observed('n1'), observed('n2', { kind: 'ellipse', index: 1 })], 500);
    expect(document.nodes()).toHaveLength(2);

    await state(sync, [observed('n2', { kind: 'ellipse' })], 600);
    expect(document.nodes()).toHaveLength(1);
    expect(document.nodes()[0]?.kind).toBe('ellipse');
  });

  it('handles one frame at a time, so an overlapping pair cannot both read the old state', async () => {
    const document = hero();
    // A slow write is what makes the overlap observable; a real document's
    // action queue is asynchronous for the same reason.
    const applyOperations = document.port.applyOperations.bind(document.port);
    const slowPort = {
      ...document.port,
      applyOperations: async (...args: Parameters<typeof applyOperations>) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return applyOperations(...args);
      },
    };
    const sync = trackedSession({
      document: slowPort,
      host: HOST,
      registry: CAPABILITIES,
      capabilityHost: 'crystal',
      records: createMemorySyncRecordStore(),
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');
    await pair(sync, [observed('n1')]);
    document.commits.length = 0;

    // The client reports the same move twice — a drag's trailing frame. The
    // second must see the first already applied.
    await Promise.all([
      state(sync, [observed('n1', { properties: { x: 10, y: 10 } })], 500),
      state(sync, [observed('n1', { properties: { x: 10, y: 10 } })], 600),
    ]);

    // One edit, one undo entry. Overlapping frames would both read the position
    // before either wrote it, and commit the same move twice.
    expect(document.commits).toHaveLength(1);
  });

  it('refuses page state before a pairing, and for the wrong page', async () => {
    const { sync } = session();
    const [beforePairing] = await state(sync, [], 1);
    expect(beforePairing?.body).toMatchObject({ code: 'NotPaired' });

    await pair(sync, [observed('n1')]);
    const [wrongFile] = await sync.receive('c1', encodeFrame(clientMessage('file.state', 's', {
      fileKey: 'another-file',
      pages: ONE_PAGE,
      observedAt: 1,
      nodes: [],
      dropped: [],
    })));
    expect(wrongFile?.body).toMatchObject({ code: 'FileMismatch' });
  });

  it('keeps the pairing across a disconnect and resumes it on the same session token', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1')]);
    const built = document.nodes()[0]!.id;

    sync.close('c1');
    expect(sync.pairings()).toEqual([expect.objectContaining({ connected: false, mappedNodes: 1 })]);

    // The client reopened, presented its stored token, and got a new connection.
    sync.open('c2', 'token-1');
    const [reply] = await state(sync, [observed('n1', { properties: { x: 12, y: 34 } })], 700, 'c2');

    expect(reply?.kind).toBe('file.applied');
    expect(document.node(built)?.properties).toMatchObject({ x: 12, y: 34 });
  });
});

describe('the reverse direction', () => {
  const paired = async () => {
    const harness = session();
    await pair(harness.sync, [observed('n1', { properties: { name: 'Hero', x: 0, y: 0 } })]);
    await harness.settle();
    const built = harness.document.nodes()[0]!.id;
    harness.document.commits.length = 0;
    return { ...harness, built };
  };

  it('sends a change made in Crystal to the paired client', async () => {
    const { document, writes, settle, built } = await paired();

    document.edit(built, { x: 240, y: 120 });
    await settle();

    expect(writes()).toEqual([
      { fileKey: 'client-file', phase: 'settle', pages: [], operations: [{ kind: 'update', nodeKey: 'n1', properties: { x: 240, y: 120 } }] },
    ]);
  });

  it('goes quiet once the client says it made the change', async () => {
    const { sync, document, writes, settle, built } = await paired();
    document.edit(built, { x: 240, y: 120 });
    await settle();

    const replies = await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 300,
      applied: 1,
      created: [],
      createdPages: [],
      rejected: [],
      rejectedPages: [],
      nodes: [observed('n1', { properties: { name: 'Hero', x: 240, y: 120 } })],
      dropped: [],
    })));
    await settle();

    // An acknowledgement of an acknowledgement is how a two-way channel talks
    // forever about nothing.
    expect(replies).toEqual([]);
    expect(writes()).toHaveLength(1);
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([]);
    expect(document.commits).toEqual([]);
  });

  it('is quiet when the client reports the write back with the host rounding it', async () => {
    const { sync, document, writes, settle, built } = await paired();
    document.edit(built, { x: 240, y: 120 });
    await settle();

    await state(sync, [observed('n1', { properties: { name: 'Hero', x: 239.999998, y: 120.000001 } })], 300);
    await settle();

    expect(writes()).toHaveLength(1);
    expect(document.commits).toEqual([]);
  });

  it('does not swallow a genuine client edit made while our write is in flight', async () => {
    const { sync, document, writes, settle, built } = await paired();

    // Crystal changes it. The frame is on the wire and unacknowledged.
    document.edit(built, { x: 240, y: 120 });
    await settle();
    expect(writes()).toHaveLength(1);

    // In that same moment the person drags it somewhere else on their side, and
    // their client reports where it now is. That is news, not an echo.
    const [reply] = await state(sync, [observed('n1', { properties: { name: 'Hero', x: 700, y: 700 } })], 900);
    await settle();

    expect(reply?.body).toMatchObject({ applied: 1 });
    expect(document.node(built)?.properties).toMatchObject({ x: 700, y: 700 });
  });

  it('holds a change made while the client was away, and sends it when it comes back', async () => {
    const { sync, document, writes, settle, built } = await paired();

    sync.close('c1');
    document.edit(built, { x: 55, y: 66 });
    await settle();

    expect(writes()).toEqual([]);
    expect(sync.pairings()[0]).toMatchObject({ connected: false });
    expect(sync.pairings()[0]?.pendingClientOperations).toHaveLength(1);

    // The client reopened on its stored token and reported the page it still
    // holds — the OLD position. Nothing was agreed while it was away, so this
    // must not read as a change back.
    sync.open('c2', 'token-1');
    await state(sync, [observed('n1', { properties: { name: 'Hero', x: 0, y: 0 } })], 900, 'c2');
    await settle();

    expect(writes()).toEqual([
      { fileKey: 'client-file', phase: 'settle', pages: [], operations: [{ kind: 'update', nodeKey: 'n1', properties: { x: 55, y: 66 } }] },
    ]);
    expect(document.node(built)?.properties).toMatchObject({ x: 55, y: 66 });
  });

  it('resolves a simultaneous edit as last write wins, without asking', async () => {
    const { sync, document, writes, settle, built } = await paired();

    // Crystal moved at 1000; the client moved at 900, before it.
    document.edit(built, { x: 10, y: 10 });
    await settle();
    const before = writes().length;

    await state(sync, [observed('n1', { properties: { name: 'Hero', x: 99, y: 99 } })], 90);
    await settle();

    // The later hand wins and the earlier one is told where the page really is.
    expect(document.node(built)?.properties).toMatchObject({ x: 10, y: 10 });
    expect(writes().slice(before)).toEqual([
      { fileKey: 'client-file', phase: 'settle', pages: [], operations: [{ kind: 'update', nodeKey: 'n1', properties: { x: 10, y: 10 } }] },
    ]);
  });

  it('lets the client win when the client moved later', async () => {
    const { sync, document, settle, built } = await paired();

    document.edit(built, { x: 10, y: 10 });
    await settle();
    await state(sync, [observed('n1', { properties: { name: 'Hero', x: 99, y: 99 } })], 2000);
    await settle();

    expect(document.node(built)?.properties).toMatchObject({ x: 99, y: 99 });
  });

  it('refuses a write report before a pairing, and for the wrong page', async () => {
    const { sync } = session();
    const [beforePairing] = await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 1,
      applied: 0,
      created: [],
      createdPages: [],
      rejected: [],
      rejectedPages: [],
      nodes: [],
      dropped: [],
    })));
    expect(beforePairing?.body).toMatchObject({ code: 'NotPaired' });

    await pair(sync, [observed('n1')]);
    const [wrongFile] = await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'another-file',
      pages: ONE_PAGE,
      observedAt: 1,
      applied: 0,
      created: [],
      createdPages: [],
      rejected: [],
      rejectedPages: [],
      nodes: [],
      dropped: [],
    })));
    expect(wrongFile?.body).toMatchObject({ code: 'FileMismatch' });
  });

  it('stops watching the document when it is disposed', async () => {
    const { sync, document, writes, settle, built } = await paired();
    expect(document.observerCount).toBe(1);

    sync.dispose();
    document.edit(built, { x: 1, y: 1 });
    await settle();

    expect(document.observerCount).toBe(0);
    expect(writes()).toEqual([]);
  });

  it('stops asking for a change the client says it cannot make, and keeps it visibly pending', async () => {
    const { sync, document, writes, settle, built } = await paired();
    document.edit(built, { x: 240, y: 120 });
    await settle();
    expect(writes()).toHaveLength(1);

    // The client tried and its document refused — a locked node, a page that
    // closed. Its page therefore still reports the OLD position, which
    // reconciles to the very operation it just turned down.
    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 300,
      applied: 0,
      created: [],
      createdPages: [],
      rejected: [{ nodeKey: 'n1', name: 'Hero', kind: 'rect', reason: 'WriteRefused', detail: 'locked' }],
      rejectedPages: [],
      nodes: [observed('n1', { properties: { name: 'Hero', x: 0, y: 0 } })],
      dropped: [],
    })));
    await settle();

    // Asking again would earn the same refusal, and the two would talk forever.
    expect(writes()).toHaveLength(1);
    // And the two pages are NOT equal, which the product can say out loud.
    expect(sync.pairings()[0]?.pendingClientOperations).toHaveLength(1);
  });

  it('asks once more when a fresh hand moves the page', async () => {
    const { sync, document, writes, settle, built } = await paired();
    document.edit(built, { x: 240, y: 120 });
    await settle();
    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 300,
      applied: 0,
      created: [],
      createdPages: [],
      rejected: [{ nodeKey: 'n1', name: 'Hero', kind: 'rect', reason: 'WriteRefused', detail: 'locked' }],
      rejectedPages: [],
      nodes: [observed('n1', { properties: { name: 'Hero', x: 0, y: 0 } })],
      dropped: [],
    })));
    await settle();
    expect(writes()).toHaveLength(1);

    // Whatever stopped the client may be over by now, and a person has just
    // acted again — that is worth one more attempt, not a permanent giving up.
    document.edit(built, { x: 500, y: 500 });
    await settle();

    expect(writes()).toHaveLength(2);
    expect(writes()[1]?.operations).toEqual([
      { kind: 'update', nodeKey: 'n1', properties: { x: 500, y: 500 } },
    ]);
  });

  it('watches the new page and lets the old one go when a client re-pairs', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1')]);
    await pair(sync, [observed('n1')]);

    expect(document.observerCount).toBe(1);
  });
});

describe('a client that pairs again is resuming, not starting over', () => {
  it('does not rebuild either page when the same session re-pairs the same page', async () => {
    const { sync, document, writes } = session();
    await pair(sync, [observed('n1', { properties: { name: 'Hero' } })]);
    const built = document.nodes()[0]!.id;
    document.commits.length = 0;

    // A person did some work in Crystal while the plugin was closed.
    document.edit(built, { name: 'Hero, reworked' });

    // The plugin reopened on its stored token and paired again, reporting the
    // page as it last knew it. Adoption here would delete the rework.
    sync.close('c1');
    sync.open('c2', 'token-1');
    const [reply] = await pair(sync, [observed('n1', { properties: { name: 'Hero' } })], {
      connectionId: 'c2',
      greet: false,
    });

    expect(reply?.kind).toBe('file.paired');
    expect(document.nodes()).toHaveLength(1);
    expect(document.node(built)).toBeDefined();
    // Nothing was rebuilt; the rework is carried OUT to the client instead.
    expect(document.commits.filter((commit) => commit.operations.some((operation) => operation.kind === 'create'))).toEqual([]);
    expect(writes().at(-1)?.operations).toEqual([
      { kind: 'update', nodeKey: 'n1', properties: { name: 'Hero, reworked' } },
    ]);
  });

  it('adopts again when the client pairs a DIFFERENT file', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1', { properties: { name: 'Hero' } })]);
    const first = document.nodes()[0]!.id;

    await pair(sync, [observed('m1', { properties: { name: 'Other' } })], { fileKey: 'another-file', greet: false });

    // A different file is a different pairing, and the first meeting of two
    // files is the one moment adoption is for.
    expect(document.node(first)).toBeUndefined();
    expect(document.nodes().map((node) => node.properties.name)).toEqual(['Other']);
  });
});

describe('what the CLIENT could not read is reported in the client\'s own words', () => {
  const gradient = {
    nodeKey: 'fig-9',
    kind: 'RECTANGLE',
    name: 'Sunset',
    reason: 'UnsupportedNodeKind' as const,
    detail: 'this gradient has no neutral reading',
  };

  it('repeats the reason the client gave rather than deriving one', async () => {
    const { sync } = session();
    const [reply] = await pair(sync, [observed('n1')], { dropped: [gradient] });

    // Re-deriving would say "node.create.RECTANGLE is not a capability this
    // build carries" — which is false, and about the wrong thing.
    expect(pairedBody(reply).rejected).toContainEqual(gradient);
    expect(sync.pairings()[0]?.rejected).toContainEqual(gradient);
  });

  it('keeps saying so on every later report, and stops when the client can read it again', async () => {
    const { sync } = session();
    await pair(sync, [observed('n1')], { dropped: [gradient] });
    expect(sync.pairings()[0]?.rejected).toHaveLength(1);

    await sync.receive('c1', encodeFrame(clientMessage('file.state', 's', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 900,
      nodes: [observed('n1')],
      dropped: [],
    })));

    expect(sync.pairings()[0]?.rejected).toEqual([]);
  });
});

describe('a value the client could not read costs that value, not its element', () => {
  /** figma's default blend mode on every frame and group — no neutral reading. */
  const passThrough: UnreadableValue = {
    nodeKey: 'fig-1',
    kind: 'FRAME',
    name: 'Frame 1',
    property: 'blendMode',
    detail: 'Capability "node.blendMode" is unavailable on host "figma": figma blend mode "LINEAR_BURN" has no neutral reading',
  };

  it('carries the element, and its children, and names the value it left out', async () => {
    const { sync } = session();

    const [reply] = await pair(
      sync,
      [observed('fig-1', { kind: 'frame' }), observed('fig-2', { parentKey: 'fig-1' })],
      { unreadable: [passThrough] },
    );

    expect(reply?.kind).toBe('file.paired');
    // Both elements crossed. Before this, the frame was dropped for its blend
    // mode and the rectangle went with it for the ordinary containment reason,
    // so a page of one frame and one rectangle synced NOTHING.
    expect(pairedBody(reply).mapped).toBe(2);
    expect(pairedBody(reply).rejected).toEqual([]);
    // And the loss is stated — element, property and reason together.
    expect(sync.pairings()[0]?.unreadableValues).toEqual([passThrough]);
  });

  it('says it apart from the elements it cut and apart from what the pairing never carries', async () => {
    // Three different facts, and folding any two together says something false:
    // this element DID cross (so it is not `rejected`), and its blend mode
    // crosses on every other element (so it is not `cutProperties`).
    const { sync } = session();
    await pair(sync, [observed('fig-1', { kind: 'frame' })], { unreadable: [passThrough] });

    const pairing = sync.pairings()[0];
    expect(pairing?.rejected).toEqual([]);
    expect(pairing?.cutProperties.map((cut) => cut.property)).not.toContain('blendMode');
    expect(pairing?.unreadableValues).toEqual([passThrough]);
  });

  it('stops saying so once the client can read the value again', async () => {
    const { sync } = session();
    await pair(sync, [observed('fig-1', { kind: 'frame' })], { unreadable: [passThrough] });
    expect(sync.pairings()[0]?.unreadableValues).toHaveLength(1);

    // The designer set the frame's blend mode to something with a neutral
    // reading. The next report simply does not name it.
    await sync.receive('c1', encodeFrame(clientMessage('file.state', 's', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 900,
      nodes: [observed('fig-1', { kind: 'frame' })],
      dropped: [],
      unreadable: [],
    })));

    expect(sync.pairings()[0]?.unreadableValues).toEqual([]);
  });

  it('reads a client that says nothing about unreadable values as having none', async () => {
    // Older artifact, same session. It reports no such list because it had none
    // to report — it dropped those elements instead.
    const { sync } = session();
    await pair(sync, [observed('fig-1', { kind: 'frame' })]);

    expect(sync.pairings()[0]?.unreadableValues).toEqual([]);
  });
});

describe("what CRYSTAL could not read is named too, and costs one node", () => {
  /**
   * Pair, then make the Crystal counterpart unreadable.
   *
   * The adoption pass builds the document's node FROM the client's, so the id
   * to refuse is the one that pass created — not the seed's, which adoption
   * removed.
   */
  const paired = async () => {
    const harness = session();
    await pair(harness.sync, [observed('n1')]);
    const nodeId = harness.document.nodes()[0]!.id;
    return { ...harness, nodeId };
  };

  it('cuts the node it cannot describe and reports it, instead of stopping the pairing', async () => {
    const { sync, document, nodeId } = await paired();
    expect(sync.pairings()[0]?.rejected).toEqual([]);

    // Somebody paints an angular gradient onto the Crystal node. The read
    // refuses it; before this channel existed the refusal escaped `readPage`,
    // was swallowed two frames up, and sync stopped in BOTH directions with
    // nothing on screen to say so.
    document.refuseToRead(nodeId, 'neutral paint has no angular-gradient representation');
    await state(sync, [observed('n1')], 1_500);

    expect(sync.pairings()[0]?.rejected).toEqual([
      {
        // Named in the CLIENT's own id space, so a designer looking at the
        // plugin can find the element being talked about.
        nodeKey: 'n1',
        name: 'n1',
        kind: 'rect',
        reason: 'UnreadableProperty',
        detail: 'neutral paint has no angular-gradient representation',
      },
    ]);
  });

  it('does not ask the client to delete its perfectly good copy', async () => {
    const { sync, document, writes, nodeId } = await paired();

    document.refuseToRead(nodeId, 'no neutral reading');
    await state(sync, [observed('n1')], 1_500);

    expect(writes()).toEqual([]);
  });

  it('keeps the correspondence, so the node is not duplicated when it reads again', async () => {
    const { sync, document, writes, nodeId } = await paired();

    document.refuseToRead(nodeId, 'no neutral reading');
    await state(sync, [observed('n1')], 1_500);
    document.refuseToRead(nodeId, null);
    await state(sync, [observed('n1')], 2_000);

    expect(sync.pairings()[0]?.rejected).toEqual([]);
    expect(sync.pairings()[0]?.mappedNodes).toBe(1);
    expect(writes()).toEqual([]);
  });

  it('reports the same refusal to the client on the reply it answers', async () => {
    const { sync, document, nodeId } = await paired();
    document.refuseToRead(nodeId, 'no neutral reading');

    const [reply] = await state(sync, [observed('n1')], 1_500);

    expect(reply?.kind).toBe('file.applied');
    expect(reply?.kind === 'file.applied' ? reply.body.rejected : []).toHaveLength(1);
  });
});

describe('pausing and resuming', () => {
  it('reports a pairing a designer can act on: connected, paused, and how far behind it is', async () => {
    const { sync } = session();
    await pair(sync, [observed('n1')]);
    await Promise.resolve();

    const [pairing] = sync.pairings();
    expect(pairing?.pairingId).toBe('doc-file figma');
    expect(pairing?.target).toBe('figma');
    expect(pairing?.sessionToken).toBe('token-1');
    expect(pairing?.connected).toBe(true);
    expect(pairing?.paused).toBe(false);
  });

  it('stops sending to the client, however many times the page moves', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1')]);
    await settle();
    const before = writes().length;
    const built = document.nodes()[0]!.id;

    sync.pause('doc-file figma');
    document.edit(built, { x: 10 });
    document.edit(built, { x: 20 });
    document.edit(built, { x: 30 });
    await settle();

    expect(writes()).toHaveLength(before);
  });

  it('stops applying to the document, however many times the client reports', async () => {
    const { sync, document, settle } = session();
    await pair(sync, [observed('n1')]);
    await settle();
    document.commits.length = 0;

    sync.pause('doc-file figma');
    await state(sync, [observed('n1', { properties: { x: 10 } })], 900);
    await state(sync, [observed('n1', { properties: { x: 20 } })], 901);
    await settle();

    expect(document.commits).toEqual([]);
  });

  it('tells the client it is paused, on every reply rather than once', async () => {
    const { sync, settle } = session();
    await pair(sync, [observed('n1')]);
    await settle();

    const [running] = await state(sync, [observed('n1')], 900);
    expect(running?.body).toMatchObject({ paused: false });

    sync.pause('doc-file figma');
    const [first] = await state(sync, [observed('n1')], 901);
    const [second] = await state(sync, [observed('n1')], 902);

    expect(first?.body).toMatchObject({ paused: true });
    expect(second?.body).toMatchObject({ paused: true });
  });

  it('resumes by reconciling where the page IS, not by replaying how it got there', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1')]);
    await settle();
    const before = writes().length;
    const built = document.nodes()[0]!.id;

    sync.pause('doc-file figma');
    document.edit(built, { x: 10 });
    document.edit(built, { x: 20 });
    document.edit(built, { x: 30 });
    await settle();

    await sync.resume('doc-file figma');
    await settle();

    // Three edits during the pause, ONE operation after it, carrying where the
    // node ended up. A queue would have sent three, in the order they happened,
    // the first two of them describing a page that no longer exists.
    const sent = writes().slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.operations).toEqual([
      { kind: 'update', nodeKey: 'n1', properties: { x: 30 } },
    ]);
  });

  it('resumes the other direction the same way — one commit, at the client’s final state', async () => {
    const { sync, document, settle } = session();
    await pair(sync, [observed('n1')]);
    await settle();
    const built = document.nodes()[0]!.id;
    document.commits.length = 0;

    sync.pause('doc-file figma');
    await state(sync, [observed('n1', { properties: { x: 10 } })], 900);
    await state(sync, [observed('n1', { properties: { x: 20 } })], 901);
    await state(sync, [observed('n1', { properties: { x: 30 } })], 902);
    await settle();

    await sync.resume('doc-file figma');
    await settle();

    expect(document.commits).toHaveLength(1);
    expect(document.commits[0]?.operations).toEqual([
      { kind: 'update', nodeId: built, properties: { x: 30 } },
    ]);
  });

  it('carries a pause into the record, so reopening does not quietly start syncing again', async () => {
    const { sync, records } = session();
    await pair(sync, [observed('n1')]);
    await Promise.resolve();

    sync.pause('doc-file figma');

    const stored = records.read().get('doc-file figma') as { paused: boolean };
    expect(stored.paused).toBe(true);
  });
});

describe('a cut computed mid-session is PUSHED, not waited for', () => {
  it('hands out the pairing list the moment a node is cut, with nobody asking', async () => {
    const { sync, announced } = session();
    await pair(sync, [observed('n1')]);
    const before = announced.length;

    // Something the registry has no way to create turns up on the paired page.
    await state(sync, [observed('n1'), observed('n2', { kind: 'polygon', index: 1 })], 1_500);

    expect(announced.length).toBeGreaterThan(before);
    const latest = announced[announced.length - 1]!;
    expect(latest[0]?.rejected.map((entry) => [entry.name, entry.reason])).toEqual([
      ['n2', 'UnsupportedNodeKind'],
    ]);
  });

  it('says so when a pairing is paused, resumed and unpaired, without a poll', async () => {
    const { sync, announced } = session();
    await pair(sync, [observed('n1')]);
    const pairingId = sync.pairings()[0]!.pairingId;

    announced.length = 0;
    sync.pause(pairingId);
    expect(announced[announced.length - 1]?.[0]?.paused).toBe(true);

    announced.length = 0;
    await sync.resume(pairingId);
    expect(announced[announced.length - 1]?.[0]?.paused).toBe(false);

    announced.length = 0;
    sync.unpair(pairingId);
    expect(announced[announced.length - 1]).toEqual([]);
  });

  it('is the same list `pairings()` would have answered with', async () => {
    // One snapshot builder, so what is pushed and what is polled cannot drift.
    const { sync, announced } = session();
    await pair(sync, [observed('n1')]);

    expect(announced[announced.length - 1]).toEqual(sync.pairings());
  });
});

describe('unpairing', () => {
  it('forgets the correspondence, the record, and the page it was watching', async () => {
    const { sync, document, records } = session();
    await pair(sync, [observed('n1')]);
    await Promise.resolve();
    expect(document.observerCount).toBe(1);

    sync.unpair('doc-file figma');

    expect(sync.pairings()).toEqual([]);
    expect(records.read().size).toBe(0);
    expect(document.observerCount).toBe(0);
  });

  it('leaves the client to find out on its next frame', async () => {
    const { sync } = session();
    await pair(sync, [observed('n1')]);
    await Promise.resolve();

    sync.unpair('doc-file figma');
    const [reply] = await state(sync, [observed('n1')], 900);

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NotPaired' });
  });
});

describe('what a pairing remembers about each node', () => {
  it('records every carried node against the destination, by name', async () => {
    const { sync, document, records, settle } = session();
    await pair(sync, [observed('n1')]);
    await settle();
    const built = document.nodes()[0]!.id;

    const stored = records.read().get('doc-file figma') as {
      target: string;
      nodes: Record<string, { isSynchronized: Record<string, boolean>; syncedAt: number }>;
    };
    expect(stored.target).toBe('figma');
    expect(stored.nodes[built]?.isSynchronized).toEqual({ figma: true });
    expect(stored.nodes[built]?.syncedAt).toBe(100);
  });

  it('says a node is behind while its change has not reached the client, and caught up when it has', async () => {
    const { sync, document, records, settle } = session();
    await pair(sync, [observed('n1')]);
    await settle();
    const built = document.nodes()[0]!.id;
    expect(sync.pairings()[0]?.unsynchronizedNodes).toBe(0);

    // The client is away, so the move cannot land — which is exactly what the
    // record is for: it names what still needs attention.
    sync.close('c1');
    document.edit(built, { x: 40 });
    await settle();

    expect(sync.pairings()[0]?.unsynchronizedNodes).toBe(1);
    expect(sync.pairings()[0]?.synchronizedAt).toBeNull();
    const behind = records.read().get('doc-file figma') as {
      nodes: Record<string, { isSynchronized: Record<string, boolean> }>;
    };
    expect(behind.nodes[built]?.isSynchronized).toEqual({ figma: false });

    // It comes back, agrees, and the record catches up — derived from state,
    // never from a queue that was drained.
    sync.open('c2', 'token-1');
    await state(sync, [observed('n1', { properties: { x: 40 } })], 950, 'c2');
    await settle();

    expect(sync.pairings()[0]?.unsynchronizedNodes).toBe(0);
    expect(sync.pairings()[0]?.synchronizedAt).toBe(100);
  });
});

describe('a pairing that outlives the application', () => {
  /** Everything a restart keeps: the same document, the same records, a new session. */
  const restart = (document: FakeDocument, records: ReturnType<typeof createMemorySyncRecordStore>) => ({
    ...session(document, () => 200, records),
    /** The frames the reconnecting pair request answered with, in order. */
    reconnected: [] as readonly HostMessage[],
  });

  it('comes back paired, with the correspondence it had, without adopting anything', async () => {
    const first = session();
    await pair(first.sync, [observed('n1'), observed('n2', { index: 1 })]);
    await first.settle();
    const built = first.document.nodes().length;
    expect(first.sync.pairings()[0]?.mappedNodes).toBe(2);

    first.sync.dispose();
    const second = restart(first.document, first.records);
    // The first session's own adoption commit is history; what matters is
    // whether reopening produces a NEW one.
    second.document.commits.length = 0;

    // Restored BEFORE the client comes back: the designer sees the pairing, and
    // can unpair it, without Figma being open.
    expect(second.sync.pairings()[0]).toMatchObject({
      pairingId: 'doc-file figma',
      fileKey: 'client-file',
      fileName: 'Cover',
      connected: false,
      sessionToken: null,
    });

    // A fresh connection and a fresh token — the credential did not survive, and
    // deliberately so. The pairing did.
    second.sync.open('c9', 'token-9');
    await hello(second.sync, 'c9');
    await second.sync.receive('c9', encodeFrame(clientMessage('file.pair', 'p2', {
      fileKey: 'client-file',
      fileName: 'Cover',
      pages: ONE_PAGE,
      // The client cannot know it is resuming, so it asks for adoption again.
      // Honouring that would rebuild a file that did not need rebuilding.
      adopt: 'client',
      nodes: [observed('n1'), observed('n2', { index: 1 })],
      dropped: [],
    })));
    await second.settle();

    expect(second.document.nodes()).toHaveLength(built);
    expect(second.sync.pairings()[0]?.mappedNodes).toBe(2);
    expect(second.document.commits).toEqual([]);
  });

  /** Reconnect after a restart: a fresh connection, a fresh token, the same page. */
  const reconnect = async (
    second: ReturnType<typeof session> & { reconnected: readonly HostMessage[] },
    nodes: readonly ObservedNode[],
  ): Promise<void> => {
    second.sync.open('c9', 'token-9');
    await hello(second.sync, 'c9');
    second.reconnected = await second.sync.receive('c9', encodeFrame(clientMessage('file.pair', 'p2', {
      fileKey: 'client-file',
      fileName: 'Cover',
      pages: ONE_PAGE,
      adopt: 'client',
      nodes,
      dropped: [],
    })));
    await second.settle();
  };

  it('lets the client\'s edit made while Crystal was closed land in the document', async () => {
    const first = session();
    await pair(first.sync, [observed('n1')]);
    await first.settle();
    const built = first.document.nodes()[0]!.id;
    // The record says the two sides agreed about this node when Crystal closed.
    expect(first.sync.pairings()[0]?.unsynchronizedNodes).toBe(0);
    first.sync.dispose();

    const second = restart(first.document, first.records);
    await reconnect(second, [observed('n1', { properties: { x: 77 } })]);

    // So the difference can only be the client's doing, and it crosses. No clock
    // was consulted: neither side can say when its page last moved before
    // anyone was listening.
    expect(second.document.node(built)?.properties.x).toBe(77);
  });

  it('lets Crystal\'s edit made while the client was away survive the restart and cross', async () => {
    const first = session();
    await pair(first.sync, [observed('n1')]);
    await first.settle();
    const built = first.document.nodes()[0]!.id;

    // Crystal is edited with nothing connected, so the change is outstanding —
    // and the record says so.
    first.sync.close('c1');
    first.document.edit(built, { x: 55 });
    await first.settle();
    expect(first.sync.pairings()[0]?.unsynchronizedNodes).toBe(1);
    first.sync.dispose();

    const second = restart(first.document, first.records);
    // The client comes back reporting the page as it was BEFORE Crystal's edit,
    // which is exactly what it still holds.
    await reconnect(second, [observed('n1')]);

    // Crystal's edit is not read as the client having moved it back.
    expect(second.document.node(built)?.properties.x).toBe(55);
    expect(second.reconnected.map((frame) => frame.kind)).toEqual(['file.paired', 'file.write']);
    expect(writeBodies(second.reconnected)[0]?.operations).toEqual([
      { kind: 'update', nodeKey: 'n1', properties: { x: 55 } },
    ]);
  });

  it('does not reconcile a restored pairing until its client comes back', async () => {
    const first = session();
    await pair(first.sync, [observed('n1')]);
    await first.settle();
    const built = first.document.nodes()[0]!.id;
    first.sync.dispose();

    const second = restart(first.document, first.records);
    second.document.commits.length = 0;
    // A person edits the Crystal page with nothing connected. Reading the
    // absent client as an EMPTY page would answer this by deleting the node.
    second.document.edit(built, { x: 12 });
    await second.settle();

    expect(second.document.commits).toEqual([]);
    expect(second.document.node(built)).toBeDefined();
    expect(second.writes()).toEqual([]);
  });

  it('comes back paused when it was paused', async () => {
    const first = session();
    await pair(first.sync, [observed('n1')]);
    await first.settle();
    first.sync.pause('doc-file figma');
    first.sync.dispose();

    const second = restart(first.document, first.records);

    expect(second.sync.pairings()[0]?.paused).toBe(true);
  });

  it('ignores a record it cannot read rather than refusing to open', async () => {
    const records = createMemorySyncRecordStore();
    records.write('doc-file figma', { version: 99, from: 'a later build' });

    const { sync } = session(hero(), () => 100, records);

    expect(sync.pairings()).toEqual([]);
  });
});

describe('one client, two Crystal pages', () => {
  it('leaves the token with the pairing that has it, so a report reaches the right page', async () => {
    // The designer pairs a client page, then switches Crystal to another page
    // and pairs the same client page again. Both pairings are real and both are
    // kept — but only ONE of them is the one this connection is talking to.
    const document = fakeDocument([documentNode('doc-a', { properties: { name: 'Hero', x: 0, y: 0 } })]);
    const { sync, settle } = session(document);
    await pair(sync, [observed('n1')]);
    await settle();

    document.setFile({ id: 'doc-page-2', name: 'Page 2' });
    await pair(sync, [observed('n1')], { greet: false });
    await settle();

    const [first, second] = sync.pairings();
    expect(sync.pairings()).toHaveLength(2);
    expect(first?.sessionToken).toBeNull();
    expect(first?.connected).toBe(false);
    expect(second?.sessionToken).toBe('token-1');
    expect(second?.connected).toBe(true);

    // And the client's next report lands on the page it is actually paired
    // with, rather than on whichever pairing was created first.
    document.commits.length = 0;
    await state(sync, [observed('n1', { properties: { x: 88 } })], 900);
    await settle();

    expect(document.commits).toHaveLength(1);
    expect(document.nodes().find((node) => node.properties.x === 88)).toBeDefined();
  });
});

describe('what the record costs to keep', () => {
  /** A store that remembers how often it was asked to write. */
  const countingStore = () => {
    const inner = createMemorySyncRecordStore();
    const writes: unknown[] = [];
    return {
      writes,
      store: {
        read: () => inner.read(),
        write: (key: string, value: unknown) => {
          writes.push(value);
          inner.write(key, value);
        },
        forget: (key: string) => inner.forget(key),
      },
    };
  };

  it('writes nothing when a pass says nothing new', async () => {
    // A document keeps its history, so a record written per pass would grow the
    // file for as long as anyone was editing.
    const counting = countingStore();
    const { sync, settle } = session(hero(), () => 100, counting.store);
    await pair(sync, [observed('n1')]);
    await settle();
    const after = counting.writes.length;

    // The client reports the same page three more times, and pausing twice is
    // still one pause.
    await state(sync, [observed('n1')], 900);
    await state(sync, [observed('n1')], 901);
    await state(sync, [observed('n1')], 902);
    await settle();
    expect(counting.writes.length).toBe(after);

    sync.pause('doc-file figma');
    const paused = counting.writes.length;
    sync.pause('doc-file figma');
    expect(counting.writes.length).toBe(paused);
  });

  it('does not drag the whole record along behind a clock that only moved a moment', async () => {
    // The change time is exact in memory, where it settles simultaneous edits.
    // What is WRITTEN is only ever read after a restart, so it is written
    // coarsely — otherwise one number would put the mapping and every node's
    // state into the document once per edit.
    const counting = countingStore();
    let clock = 100;
    const { sync, document, settle } = session(hero(), () => clock, counting.store);
    await pair(sync, [observed('n1')]);
    await settle();
    sync.close('c1');
    const built = document.nodes()[0]!.id;
    // One edit with nobody connected, so the node's own record settles.
    document.edit(built, { x: 1 });
    await settle();
    const after = counting.writes.length;

    clock = 300;
    document.edit(built, { x: 1 });
    await settle();
    expect(counting.writes.length).toBe(after);

    // A restart's worth of drift IS worth writing down.
    clock = 5_000;
    document.edit(built, { x: 1 });
    await settle();
    expect(counting.writes.length).toBeGreaterThan(after);
  });
});

describe('two clients pairing at the same moment', () => {
  it('gives each answer only the writes meant for it', async () => {
    // Two destinations, one Crystal page, two connections. Different session
    // tokens mean different queues, so the two pairing passes genuinely
    // interleave across the await that writes to the document — and a write
    // produced during one must not leave on the other's connection.
    const document = fakeDocument([
      documentNode('doc-a', { properties: { name: 'Hero', x: 0, y: 0 } }),
      documentNode('doc-b', { index: 1, properties: { name: 'Badge', x: 9, y: 9 } }),
    ]);
    const applyOperations = document.port.applyOperations.bind(document.port);
    const slowPort = {
      ...document.port,
      applyOperations: async (...args: Parameters<typeof applyOperations>) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return applyOperations(...args);
      },
    };
    const sent: { connectionId: string; message: HostMessage }[] = [];
    const sync = trackedSession({
      document: slowPort,
      host: HOST,
      registry: CAPABILITIES,
      capabilityHost: 'crystal',
      records: createMemorySyncRecordStore(),
      now: () => 100,
      send: (connectionId, message) => {
        sent.push({ connectionId, message });
      },
    });
    sync.open('c1', 'token-1');
    sync.open('c2', 'token-2');
    await hello(sync, 'c1', 'figma');
    await hello(sync, 'c2', 'penpot');

    // The first client is rebuilt FROM Crystal, so its pass produces writes and
    // nothing to apply here. The second MERGES, so its pass creates the client's
    // element in this document and waits — which is precisely the gap the first
    // one's answer is assembled across.
    //
    // A merge rather than `adopt: 'client'`, which is what this used to ask for:
    // rebuilding a document that holds two elements is now a question put to a
    // person here, so it would not have written anything at all and the gap this
    // test needs would never have opened. A merge writes to the document without
    // taking anything away from it, which is exactly the property that lets it
    // proceed unasked — and it is the same await.
    const both = await Promise.all([
      sync.receive('c1', encodeFrame(clientMessage('file.pair', 'p1', {
        fileKey: 'client-file-1',
        fileName: 'Cover',
        pages: ONE_PAGE,
        adopt: 'document',
        nodes: [observed('fig-1')],
        dropped: [],
      }))),
      sync.receive('c2', encodeFrame(clientMessage('file.pair', 'p2', {
        fileKey: 'client-file-2',
        fileName: 'Cover',
        pages: ONE_PAGE,
        adopt: 'merge',
        nodes: [observed('pen-1')],
        dropped: [],
      }))),
    ]);

    // The first answer really did carry its own writes, or this proves nothing:
    // with one shared slot instead of one per pairing, they are lost to the
    // second pass that started while this answer was being assembled.
    expect(both[0]?.filter((frame) => frame.kind === 'file.write')).not.toHaveLength(0);

    // Two pairings, one per destination, each answered on its own connection.
    expect(sync.pairings().map((pairing) => pairing.target).sort()).toEqual(['figma', 'penpot']);
    for (const replies of both) {
      const paired = replies.filter((frame) => frame.kind === 'file.paired');
      expect(paired).toHaveLength(1);
    }

    // Whatever went out unprompted names the page of the connection it went on
    // — never the other pairing's.
    const fileOf: Record<string, string> = { c1: 'client-file-1', c2: 'client-file-2' };
    for (const { connectionId, message } of sent) {
      if (message.kind !== 'file.write') continue;
      expect(message.body.fileKey).toBe(fileOf[connectionId]);
    }
    for (const [index, replies] of both.entries()) {
      const connection = index === 0 ? 'c1' : 'c2';
      for (const frame of replies) {
        if (frame.kind !== 'file.write') continue;
        expect(frame.body.fileKey).toBe(fileOf[connection]);
      }
    }
  });
});

describe('a pairing binds two FILES, and pages carry like anything else', () => {
  const TWO_PAGES: readonly ObservedPage[] = [clientPage(), clientPage('client-page-2', 'Settings', 1)];

  it('carries content on every page, not only on the one anybody is looking at', async () => {
    const { sync, document } = session(fakeDocument([]));
    await pair(sync, [observed('n1'), observed('n2', { pageKey: 'client-page-2' })], { pages: TWO_PAGES });

    // Two pages built, and one node on each. Nothing here asked which page was
    // "current" — a pairing binds the file.
    expect(document.pages().map((page) => page.name)).toEqual(['Cover', 'Settings']);
    const byPage = new Map(document.pages().map((page) => [page.id, page.name]));
    expect(document.nodes().map((node) => byPage.get(node.pageId))).toEqual(['Cover', 'Settings']);
    expect(sync.pairings()[0]?.mappedPages).toBe(2);
  });

  it('carries a page the client made after pairing, and the content on it', async () => {
    const { sync, document } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);
    const pagesBefore = document.pages().length;

    await state(sync, [observed('n1'), observed('n2', { pageKey: 'client-page-2' })], 2_000, 'c1', TWO_PAGES);

    expect(document.pages()).toHaveLength(pagesBefore + 1);
    expect(document.pages().map((page) => page.name)).toEqual(['Cover', 'Settings']);
    expect(document.nodes()).toHaveLength(2);
  });

  it('carries a page the client removed, and its content goes with it', async () => {
    const { sync, document } = session(fakeDocument([]));
    await pair(sync, [observed('n1'), observed('n2', { pageKey: 'client-page-2' })], { pages: TWO_PAGES });
    expect(document.nodes()).toHaveLength(2);

    await state(sync, [observed('n1')], 2_000, 'c1', [clientPage()]);

    expect(document.pages().map((page) => page.name)).toEqual(['Cover']);
    expect(document.nodes()).toHaveLength(1);
    // One deletion, not one per node: every host takes a page's content with it.
    const last = document.commits[document.commits.length - 1];
    expect(last?.pageOperations.map((operation) => operation.kind)).toEqual(['delete-page']);
  });

  it('carries a rename and a reorder', async () => {
    const { sync, document } = session(fakeDocument([]));
    await pair(sync, [], { pages: TWO_PAGES });

    await state(sync, [], 2_000, 'c1', [
      clientPage('client-page-2', 'Settings', 0),
      clientPage(CLIENT_PAGE, 'Landing', 1),
    ]);

    expect(document.pages().map((page) => page.name)).toEqual(['Settings', 'Landing']);
  });

  it('carries a page Crystal made to the client, and the correspondence comes from the reply', async () => {
    const { sync, document, writes, settle } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);

    document.addPage('doc-page-new', 'Explorations');
    await settle();

    const pages = writes().flatMap((body) => body.pages);
    expect(pages.map((operation) => operation.kind)).toEqual(['create-page']);
    const create = pages[0];
    expect(create?.kind === 'create-page' && create.name).toBe('Explorations');
    // Not carried as "in sync" until the client says what it called the page it
    // made — inferring it from the name or the order would be the guess page
    // identity exists to avoid.
    expect(sync.pairings()[0]?.mappedPages).toBe(1);
  });

  it('binds a page the client created against the ref it was asked for', async () => {
    const { sync, document, writes, settle } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);
    document.addPage('doc-page-new', 'Explorations');
    await settle();

    const create = writes().flatMap((body) => body.pages).find((operation) => operation.kind === 'create-page');
    const ref = create?.kind === 'create-page' ? create.ref : '';

    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: [clientPage(), clientPage('client-page-9', 'Explorations', 1)],
      observedAt: 3_000,
      applied: 1,
      created: [],
      createdPages: [{ ref, pageKey: 'client-page-9' }],
      rejected: [],
      rejectedPages: [],
      nodes: [observed('n1')],
      dropped: [],
    })));

    expect(sync.pairings()[0]?.mappedPages).toBe(2);
  });

  it('cuts a page the client says it cannot make, and everything that was on it', async () => {
    const { sync, document, writes, settle } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);
    document.addPage('doc-page-new', 'Explorations');
    document.add(documentNode('doc-hero', { pageId: 'doc-page-new', properties: { name: 'Hero' } }));
    await settle();

    const create = writes().flatMap((body) => body.pages).find((operation) => operation.kind === 'create-page');
    const ref = create?.kind === 'create-page' ? create.ref : '';

    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 3_000,
      applied: 0,
      created: [],
      createdPages: [],
      rejected: [],
      rejectedPages: [
        {
          pageKey: ref,
          name: 'Explorations',
          reason: 'PageLimitReached',
          detail: 'this file is capped at 3 pages on its current plan',
        },
      ],
      nodes: [observed('n1')],
      dropped: [],
    })));

    const cut = sync.pairings()[0]!.rejected;
    // The page is named, with the client's own reason — and so is the element
    // that was on it, which is what makes dropping its content a CUT rather
    // than a silence.
    expect(cut.map((entry) => [entry.kind, entry.name, entry.reason])).toEqual([
      ['page', 'Explorations', 'UnavailablePage'],
      ['rect', 'Hero', 'UnavailablePage'],
    ]);
    expect(cut[0]?.detail).toContain('capped at 3 pages');
    expect(cut[1]?.detail).toContain('Explorations');
  });

  it('never lays two files\' identically named pages over each other', async () => {
    // The criterion that decides whether this ships, asked where the KEYS are
    // minted rather than where they are already given. `reconcile.test.ts` works
    // in sync-key space with both sides pre-keyed, which proves the reconciler
    // does not match on names — but the risk lives HERE, in the session, where a
    // client page id and a document page id are turned into one key.
    const document = fakeDocument(
      [
        documentNode('doc-token', { pageId: 'doc-1', properties: { name: 'Design system token' } }),
        documentNode('doc-icon', { pageId: 'doc-2', properties: { name: 'Design system icon' } }),
      ],
      { id: 'doc-file', name: 'Crystal document' },
      [
        { id: 'doc-1', name: 'Page 1', index: 0 },
        { id: 'doc-2', name: 'Page 2', index: 1 },
      ],
    );
    const { sync, settle } = session(document);

    await pair(
      sync,
      [
        observed('fig-hero', { pageKey: 'fig-1', properties: { name: 'Marketing hero' } }),
        observed('fig-cta', { pageKey: 'fig-2', properties: { name: 'Marketing CTA' } }),
      ],
      {
        adopt: 'client',
        pages: [
          { pageKey: 'fig-1', name: 'Page 1', index: 0 },
          { pageKey: 'fig-2', name: 'Page 2', index: 1 },
        ],
      },
    );
    await settle();

    // Two pages on each side, all four called `Page 1` or `Page 2`. If ANYTHING
    // matched on the name, the marketing work would be sitting on the page that
    // held the design system.
    expect(document.pages()).toHaveLength(2);
    expect(document.pages().map((page) => page.id)).not.toContain('doc-1');
    expect(document.pages().map((page) => page.id)).not.toContain('doc-2');
    expect(document.nodes().map((node) => node.properties.name)).toEqual([
      'Marketing hero',
      'Marketing CTA',
    ]);
    // And each landed on the page BUILT for it, not on the one sharing its name.
    const byPage = new Map(document.pages().map((page) => [page.id, page.name]));
    expect(document.nodes().map((node) => [byPage.get(node.pageId), node.properties.name])).toEqual([
      ['Page 1', 'Marketing hero'],
      ['Page 2', 'Marketing CTA'],
    ]);
    expect(sync.pairings()[0]?.mappedPages).toBe(2);
  });

  it('refuses a page correspondence the client was never asked for', async () => {
    // A `ref` IS a sync key. A client reporting one nobody sent it could point
    // an existing page's key — and everything on that page — at a different
    // page. The bridge's security rests on tokens rather than on this, but a
    // mis-bound page is the asymmetry this whole ticket is about.
    const { sync } = session(fakeDocument([]));
    await pair(sync, [observed('n1'), observed('n2', { pageKey: 'client-page-2' })], { pages: TWO_PAGES });
    expect(sync.pairings()[0]?.mappedPages).toBe(2);

    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: TWO_PAGES,
      observedAt: 3_000,
      applied: 0,
      created: [],
      // A ref this pairing never issued, aimed at a page it already carries.
      createdPages: [{ ref: 'sk-999', pageKey: CLIENT_PAGE }],
      rejected: [],
      rejectedPages: [],
      nodes: [observed('n1'), observed('n2', { pageKey: 'client-page-2' })],
      dropped: [],
    })));

    // Both pages still carry, and neither key moved.
    expect(sync.pairings()[0]?.mappedPages).toBe(2);
  });

  it('refuses a NODE correspondence the client was never asked for', async () => {
    // The sibling of the case above, and the one that was missing. A `ref` is a
    // sync key: a client naming one this pairing never sent is not reporting a
    // correspondence, it is claiming one — and the bind would repoint that key
    // at whatever node the client picked, strand the real node's entry where
    // `prune` can no longer reach it, and write the result into the stored
    // record, where it outlives a restart.
    const { sync, records } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);

    const mappingNow = (): Record<string, string> =>
      (records.read().get('doc-file figma') as { clientOfSync: Record<string, string> }).clientOfSync;
    const before = mappingNow();
    // The key this pairing genuinely carries `n1` under — read back out of the
    // record rather than guessed, so the case is aimed at a live correspondence
    // rather than at a name that happens to be free.
    const live = Object.entries(before).find(([, clientKey]) => clientKey === 'n1')?.[0];
    expect(live).toBeDefined();

    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 3_000,
      applied: 0,
      // A ref this pairing never issued a create for, aimed at the key it
      // already carries a real node under.
      created: [{ ref: live!, nodeKey: 'a-node-the-client-picked' }],
      createdPages: [],
      rejected: [],
      rejectedPages: [],
      nodes: [observed('n1')],
      dropped: [],
    })));

    // The key still names the node it always named, and the record says so.
    expect(mappingNow()).toEqual(before);
    expect(mappingNow()[live!]).toBe('n1');
    expect(Object.values(mappingNow())).not.toContain('a-node-the-client-picked');
  });

  it('goes on addressing the real node after a claim tried to repoint its key', async () => {
    // What the repoint above COSTS, rather than that it was refused. A sync key
    // is what every outbound operation is translated through, so a key pointing
    // at whatever the client named means the next edit a designer makes in
    // Crystal is delivered to a node they never touched — and the one they did
    // touch stops hearing about them entirely.
    const { sync, document, writes, settle } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);
    const adopted = document.nodes()[0];
    expect(adopted).toBeDefined();

    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 3_000,
      applied: 0,
      created: [{ ref: 'sk-2', nodeKey: 'a-node-the-client-picked' }],
      createdPages: [],
      rejected: [],
      rejectedPages: [],
      nodes: [observed('n1')],
      dropped: [],
    })));

    // A person moves it in Crystal.
    document.edit(adopted!.id, { x: 240 });
    await settle();

    const updates = writes()
      .flatMap((body) => body.operations)
      .flatMap((operation) => (operation.kind === 'update' ? [operation.nodeKey] : []));
    expect(updates).toContain('n1');
    expect(updates).not.toContain('a-node-the-client-picked');
  });

  it('refuses a key already spoken for, even when the ref was genuinely asked for', async () => {
    // The two cases above turn on the REF being one this pairing never sent. This
    // one is reached through a ref it really did send — a create it is waiting on
    // — answered with the KEY of a node it already carries. Both halves of the
    // claim have to be checked, because only one of them was ours: the ref check
    // cannot see this at all.
    //
    // What it would cost is the same repoint: two sync keys naming one client
    // node, `prune` unable to reach the stranded one, and every edit to the new
    // element delivered to the old one.
    const { sync, document, writes, settle } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);
    const adopted = document.nodes()[0];
    expect(adopted).toBeDefined();

    // Crystal draws something, so the client is genuinely asked to create it.
    document.add({ ...documentNode('doc-new', { properties: { name: 'Drawn', x: 5, y: 5 } }), pageId: adopted!.pageId });
    await settle();
    const asked = writes()
      .flatMap((body) => body.operations)
      .flatMap((operation) => (operation.kind === 'create' ? [operation.ref] : []));
    expect(asked).toHaveLength(1);

    // The client answers that outstanding ref with the key of the node it
    // already holds a correspondence for.
    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      pages: ONE_PAGE,
      observedAt: 3_000,
      applied: 1,
      created: [{ ref: asked[0]!, nodeKey: 'n1' }],
      createdPages: [],
      rejected: [],
      rejectedPages: [],
      nodes: [observed('n1')],
      dropped: [],
    })));

    // A person now moves the element the client claimed. Under the collision it
    // is addressed as `n1` — an edit to one element landing on another — and the
    // element the designer actually touched is the one that never hears about it.
    document.edit('doc-new', { x: 240 });
    await settle();

    const moved = writes()
      .flatMap((body) => body.operations)
      .flatMap((operation) => (operation.kind === 'update' ? [{ nodeKey: operation.nodeKey, properties: operation.properties }] : []));
    expect(moved.filter((update) => update.nodeKey === 'n1' && update.properties.x === 240)).toEqual([]);
  });

  it('does NOT cut a page the client still holds and merely could not CHANGE', async () => {
    // A refused DELETE, RENAME or MOVE is nothing like a refused CREATE: the
    // page is right there on both sides and one change to it did not land.
    // Cutting its content for that would destroy the pairing's grip on a whole
    // page over a rename, which is worse than the loss it was reporting.
    const { sync, document } = session(fakeDocument([]));
    await pair(sync, [observed('n1'), observed('n2', { pageKey: 'client-page-2' })], { pages: TWO_PAGES });
    expect(document.nodes()).toHaveLength(2);

    await sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
      fileKey: 'client-file',
      // Still holding BOTH pages — which is what says this was not a create.
      pages: TWO_PAGES,
      observedAt: 3_000,
      applied: 0,
      created: [],
      createdPages: [],
      rejected: [],
      rejectedPages: [
        {
          pageKey: 'client-page-2',
          name: 'Settings',
          reason: 'WriteRefused',
          detail: 'a figma file must keep at least one page',
        },
      ],
      nodes: [observed('n1'), observed('n2', { pageKey: 'client-page-2' })],
      dropped: [],
    })));

    const pairing = sync.pairings()[0]!;
    // Nothing cut — the page and its element still cross.
    expect(pairing.rejected).toEqual([]);
    expect(pairing.mappedPages).toBe(2);
    // And the refusal is still SAID, through the channel a refused node write
    // uses, so a designer reads one list of "asked for, refused over there".
    expect(pairing.writeRefusals.map((entry) => [entry.kind, entry.name, entry.reason])).toEqual([
      ['page', 'Settings', 'WriteRefused'],
    ]);
  });

  it('stops asking for a page the client refused, until something else moves', async () => {
    const { sync, document, writes, settle } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);
    document.addPage('doc-page-new', 'Explorations');
    await settle();
    const create = writes().flatMap((body) => body.pages).find((operation) => operation.kind === 'create-page');
    const ref = create?.kind === 'create-page' ? create.ref : '';

    const refuse = () =>
      sync.receive('c1', encodeFrame(clientMessage('file.written', 'w', {
        fileKey: 'client-file',
        pages: ONE_PAGE,
        observedAt: 3_000,
        applied: 0,
        created: [],
        createdPages: [],
        rejected: [],
        rejectedPages: [{ pageKey: ref, name: 'Explorations', reason: 'PageLimitReached', detail: 'no room' }],
        nodes: [observed('n1')],
        dropped: [],
      })));

    await refuse();
    const asked = writes().flatMap((body) => body.pages).length;
    await state(sync, [observed('n1')], 4_000);
    await settle();

    // Asked again exactly once, because the client reporting of its own accord
    // is a fresh event — and not on every pass for ever, which is how a pairing
    // stops going quiet.
    expect(writes().flatMap((body) => body.pages).length).toBe(asked + 1);
  });

  it('remembers the page correspondence across a restart, and does not rebuild', async () => {
    const first = session(fakeDocument([]));
    await pair(first.sync, [observed('n1'), observed('n2', { pageKey: 'client-page-2' })], { pages: TWO_PAGES });
    await first.settle();
    expect(first.sync.pairings()[0]?.mappedPages).toBe(2);

    first.sync.dispose();
    const second = session(first.document, () => 200, first.records);
    second.document.commits.length = 0;

    second.sync.open('c9', 'token-9');
    await hello(second.sync, 'c9');
    await second.sync.receive('c9', encodeFrame(clientMessage('file.pair', 'p2', {
      fileKey: 'client-file',
      fileName: 'Cover',
      pages: TWO_PAGES,
      // The client cannot know it is resuming, so it asks for adoption again.
      adopt: 'client',
      nodes: [observed('n1'), observed('n2', { pageKey: 'client-page-2' })],
      dropped: [],
    })));
    await second.settle();

    // Both pages were recognised, so nothing was rebuilt — which is the whole
    // reason the page mapping is in the record. Without it every page on both
    // sides would look new to the other and the pairing would duplicate the lot.
    expect(second.sync.pairings()[0]?.mappedPages).toBe(2);
    expect(second.document.pages()).toHaveLength(2);
    expect(second.document.nodes()).toHaveLength(2);
    for (const commit of second.document.commits) {
      expect(commit.pageOperations).toEqual([]);
      expect(commit.operations).toEqual([]);
    }
  });

  it('hears a page made after the pairing started, because it watches the document', async () => {
    // A port that subscribed once per page at pairing time would go deaf to
    // every page created afterwards — which is exactly what this ticket carries.
    const { sync, document, pushed, writes, settle } = session(fakeDocument([]));
    await pair(sync, [observed('n1')]);
    document.addPage('doc-page-new', 'Explorations');
    await settle();
    // The client makes the page and says which write it is answering. Until it
    // does, that page has no key on the client's side at all: content put on it
    // has nowhere to land, and the create the session is waiting on is
    // deliberately not asked for a second time. This step used to be missing,
    // and the case passed anyway because a document change erased the wait.
    await acknowledge(sync, pushed, { nodes: [observed('n1')] });
    await settle();
    const before = writes().length;

    document.add(documentNode('doc-later', { pageId: 'doc-page-new', properties: { name: 'Later' } }));
    await settle();

    expect(writes().length).toBeGreaterThan(before);
  });
});
