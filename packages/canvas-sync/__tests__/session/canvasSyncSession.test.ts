import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@glaze/universal-plugin';
import {
  clientMessage,
  encodeFrame,
  type HostMessage,
  type DroppedElement,
  type ObservedNode,
  type PageAdoption,
  type PageWriteBody,
} from '../../src/protocol';
import type { SyncPropertyBag } from '../../src/properties';
import { createCanvasSyncSession, SYNC_UNDO_LABEL } from '../../src/session/canvasSyncSession';
import { documentNode, fakeDocument, type FakeDocument } from './_fakeDocument';

const HOST = { name: 'Crystal', version: '0.0.0' } as const;

function observed(
  nodeKey: string,
  options: { kind?: string; parentKey?: string | null; index?: number; properties?: SyncPropertyBag } = {},
): ObservedNode {
  return {
    nodeKey,
    kind: options.kind ?? 'rect',
    parentKey: options.parentKey ?? null,
    index: options.index ?? 0,
    properties: { name: nodeKey, x: 0, y: 0, ...options.properties },
  };
}

function hero(): FakeDocument {
  return fakeDocument([documentNode('doc-a', { properties: { name: 'Hero', x: 0, y: 0 } })]);
}

function session(document = hero(), now: () => number = () => 100) {
  /** Frames Crystal pushed without being asked — the reverse direction. */
  const pushed: { connectionId: string; message: HostMessage }[] = [];
  const sync = createCanvasSyncSession({
    document: document.port,
    host: HOST,
    registry: CAPABILITIES,
    capabilityHost: 'glaze',
    now,
    send: (connectionId, message) => {
      pushed.push({ connectionId, message });
    },
  });
  sync.open('c1', 'token-1');

  const writes = (): PageWriteBody[] =>
    pushed.flatMap(({ message }) => (message.kind === 'page.write' ? [message.body] : []));

  /** The document's observer fires synchronously; the reconcile it starts does not. */
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };

  return { sync, document, pushed, writes, settle };
}

type Sync = ReturnType<typeof session>['sync'];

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
    pageKey?: string;
    greet?: boolean;
    dropped?: readonly DroppedElement[];
  } = {},
): Promise<readonly HostMessage[]> => {
  const connectionId = options.connectionId ?? 'c1';
  if (options.greet !== false) await hello(sync, connectionId);
  return sync.receive(
    connectionId,
    encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: options.pageKey ?? 'client-page',
      pageName: 'Cover',
      adopt: options.adopt ?? 'client',
      nodes,
      dropped: options.dropped ?? [],
    })),
  );
};

/** Narrow a reply to the pairing body, so a test reads fields rather than casts. */
const pairedBody = (message: HostMessage | undefined) => {
  if (message?.kind !== 'page.paired') throw new Error(`expected page.paired, got ${String(message?.kind)}`);
  return message.body;
};

const state = (sync: Sync, nodes: readonly ObservedNode[], observedAt: number, connectionId = 'c1') =>
  sync.receive(
    connectionId,
    encodeFrame(clientMessage('page.state', 's', { pageKey: 'client-page', observedAt, nodes, dropped: [] })),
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

  it('refuses to pair when Crystal has no page open', async () => {
    const document = fakeDocument([], null);
    const sync = createCanvasSyncSession({
      document: document.port,
      host: HOST,
      registry: CAPABILITIES,
      capabilityHost: 'glaze',
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, []);

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NoDocumentPage' });
  });
});

describe('the pairing bootstrap', () => {
  it('rebuilds the Crystal page from the client, binding each node as it builds it', async () => {
    const { sync, document } = session();
    const [reply] = await pair(sync, [
      observed('n1', { properties: { name: 'Frame 1' } }),
      observed('n2', { index: 1, properties: { name: 'Frame 1' } }),
    ]);

    expect(reply?.kind).toBe('page.paired');
    expect(reply?.body).toMatchObject({ documentPage: { id: 'doc-page', name: 'Page 1' }, mapped: 2, rejected: [] });
    // The document that was there is gone; the two same-named client nodes have
    // one counterpart each, and neither was matched to anything.
    expect(document.nodes().map((node) => node.properties.name)).toEqual(['Frame 1', 'Frame 1']);
    expect(document.node('doc-a')).toBeUndefined();
    expect(document.commits).toHaveLength(1);
    expect(document.commits[0]?.label).toBe(SYNC_UNDO_LABEL);
  });

  it('rebuilds the client page from Crystal when Crystal is authoritative', async () => {
    const { sync, document, writes } = session();
    await pair(sync, [observed('n1')], { adopt: 'document' });

    // Nothing was written to the document; the client is asked to build.
    expect(document.commits).toHaveLength(0);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.operations.map((operation) => operation.kind)).toEqual(['create', 'delete']);
  });

  it('binds a node the client created against the ref it was asked for', async () => {
    const { sync, writes } = session();
    await pair(sync, [], { adopt: 'document' });
    const create = writes()[0]?.operations.find((operation) => operation.kind === 'create');
    expect(create?.kind).toBe('create');
    const ref = create?.kind === 'create' ? create.ref : '';

    await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 300,
      applied: 1,
      created: [{ ref, nodeKey: 'figma-99' }],
      rejected: [],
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
  it('names every client node it will not carry, and the registry capability that refused', async () => {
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
    expect(pairedBody(reply).rejected[0]?.detail).toContain('node.create.polygon');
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
    const sync = createCanvasSyncSession({
      document: document.port,
      host: HOST,
      registry: narrowed,
      capabilityHost: 'glaze',
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'blendMode',
      detail: 'node.blendMode is unavailable on figma',
    });
    // `isMask` is on that list for every pairing, because the registry refuses
    // it on every host — and saying so once is how a designer learns that a
    // mask will not travel BEFORE they wonder where it went.
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'isMask',
      detail: 'node.isMask is unavailable on glaze',
    });
  });

  it('names the two component losses once, before anyone wonders where they went', async () => {
    // The design-system half of the same promise. An override the registry
    // cannot carry, and a rebinding no host can perform, are both stated at
    // pairing time — which is the only moment before a designer starts working
    // in a document that will quietly not carry them.
    const document = hero();
    const sync = createCanvasSyncSession({
      document: document.port,
      host: HOST,
      registry: CAPABILITIES,
      capabilityHost: 'glaze',
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'instanceOverrides',
      detail: 'node.instanceOverrides is unavailable on glaze',
    });
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'changing which component an instance points at',
      detail: 'node.instanceSwap is unavailable on glaze',
    });
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'componentPropertyDefs',
      detail: 'node.componentPropertyDefs is unavailable on glaze',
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
    const sync = createCanvasSyncSession({
      document: document.port,
      host: HOST,
      registry: narrowed,
      capabilityHost: 'glaze',
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    expect(pairedBody(reply).cutProperties).toContainEqual({
      property: 'reparenting and reordering',
      detail: 'node.reparent is unavailable on figma',
    });
  });

  it('carries nothing at all rather than guessing when the registry is empty', async () => {
    const document = hero();
    const sync = createCanvasSyncSession({
      document: document.port,
      host: HOST,
      registry: [],
      capabilityHost: 'glaze',
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await pair(sync, [observed('n1')]);
    // Nothing crosses, and BOTH sides' nodes are named as cut — the client's and
    // Crystal's alike, because the boundary is about the pairing, not one side.
    expect(reply?.body).toMatchObject({ mapped: 0 });
    expect(pairedBody(reply).rejected.map((entry) => entry.reason)).toEqual([
      'UnsupportedNodeKind',
      'UnsupportedNodeKind',
    ]);
    expect(document.commits).toHaveLength(0);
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

    expect(reply?.kind).toBe('page.applied');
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
    const sync = createCanvasSyncSession({
      document: slowPort,
      host: HOST,
      registry: CAPABILITIES,
      capabilityHost: 'glaze',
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
    const [wrongPage] = await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'other-page',
      observedAt: 1,
      nodes: [],
      dropped: [],
    })));
    expect(wrongPage?.body).toMatchObject({ code: 'PageMismatch' });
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

    expect(reply?.kind).toBe('page.applied');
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
      { pageKey: 'client-page', operations: [{ kind: 'update', nodeKey: 'n1', properties: { x: 240, y: 120 } }] },
    ]);
  });

  it('goes quiet once the client says it made the change', async () => {
    const { sync, document, writes, settle, built } = await paired();
    document.edit(built, { x: 240, y: 120 });
    await settle();

    const replies = await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 300,
      applied: 1,
      created: [],
      rejected: [],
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
      { pageKey: 'client-page', operations: [{ kind: 'update', nodeKey: 'n1', properties: { x: 55, y: 66 } }] },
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
      { pageKey: 'client-page', operations: [{ kind: 'update', nodeKey: 'n1', properties: { x: 10, y: 10 } }] },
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
    const [beforePairing] = await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 1,
      applied: 0,
      created: [],
      rejected: [],
      nodes: [],
      dropped: [],
    })));
    expect(beforePairing?.body).toMatchObject({ code: 'NotPaired' });

    await pair(sync, [observed('n1')]);
    const [wrongPage] = await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'other-page',
      observedAt: 1,
      applied: 0,
      created: [],
      rejected: [],
      nodes: [],
      dropped: [],
    })));
    expect(wrongPage?.body).toMatchObject({ code: 'PageMismatch' });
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
    await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 300,
      applied: 0,
      created: [],
      rejected: [{ nodeKey: 'n1', name: 'Hero', kind: 'rect', reason: 'WriteRefused', detail: 'locked' }],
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
    await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 300,
      applied: 0,
      created: [],
      rejected: [{ nodeKey: 'n1', name: 'Hero', kind: 'rect', reason: 'WriteRefused', detail: 'locked' }],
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

    expect(reply?.kind).toBe('page.paired');
    expect(document.nodes()).toHaveLength(1);
    expect(document.node(built)).toBeDefined();
    // Nothing was rebuilt; the rework is carried OUT to the client instead.
    expect(document.commits.filter((commit) => commit.operations.some((operation) => operation.kind === 'create'))).toEqual([]);
    expect(writes().at(-1)?.operations).toEqual([
      { kind: 'update', nodeKey: 'n1', properties: { name: 'Hero, reworked' } },
    ]);
  });

  it('adopts again when the client pairs a DIFFERENT page', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1', { properties: { name: 'Hero' } })]);
    const first = document.nodes()[0]!.id;

    await pair(sync, [observed('m1', { properties: { name: 'Other' } })], { pageKey: 'another-page', greet: false });

    // A different page is a different pairing, and the first meeting of two
    // pages is the one moment adoption is for.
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

    await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 900,
      nodes: [observed('n1')],
      dropped: [],
    })));

    expect(sync.pairings()[0]?.rejected).toEqual([]);
  });
});
