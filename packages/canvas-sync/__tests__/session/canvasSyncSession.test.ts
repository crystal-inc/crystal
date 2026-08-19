import { describe, expect, it } from 'vitest';
import {
  clientMessage,
  encodeFrame,
  type HostMessage,
  type ObservedNode,
  type PageWriteBody,
} from '../../src/protocol';
import { createCanvasSyncSession, SYNC_UNDO_LABEL } from '../../src/session/canvasSyncSession';
import { fakeDocument, type FakeDocument } from './_fakeDocument';

const HOST = { name: 'Crystal', version: '0.0.0' } as const;

function observed(nodeKey: string, name: string, x: number, y: number, kind = 'rectangle'): ObservedNode {
  return { nodeKey, kind, name, x, y };
}

function hero(): FakeDocument {
  return fakeDocument([{ id: 'doc-a', kind: 'rectangle', name: 'Hero', x: 0, y: 0 }]);
}

function session(document = hero(), now: () => number = () => 100) {
  /** Frames Crystal pushed without being asked — the reverse direction. */
  const pushed: { connectionId: string; message: HostMessage }[] = [];
  const sync = createCanvasSyncSession({
    document: document.port,
    host: HOST,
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

const pair = (
  sync: ReturnType<typeof session>['sync'],
  nodes: readonly ObservedNode[],
  connectionId = 'c1',
): Promise<readonly HostMessage[]> =>
  sync.receive(
    connectionId,
    encodeFrame(clientMessage('page.pair', 'p', { pageKey: 'client-page', pageName: 'Cover', nodes })),
  );

describe('createCanvasSyncSession', () => {
  it('answers hello with the session token the connection authenticated with', async () => {
    const { sync } = session();
    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('session.hello', 'h', {
      client: { name: 'probe', version: '1.0.0' },
    })));

    expect(reply?.kind).toBe('session.welcome');
    expect(reply?.body).toMatchObject({ sessionToken: 'token-1', host: HOST });
  });

  it('refuses a frame from a connection the bridge never opened', async () => {
    const { sync } = session();
    const [reply] = await sync.receive('unknown', encodeFrame(clientMessage('session.hello', 'h', {
      client: { name: 'probe', version: '1.0.0' },
    })));

    expect(reply?.kind).toBe('session.error');
  });

  it('pairs a client page with the open document page and maps by name', async () => {
    const { sync } = session();
    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));

    expect(reply?.kind).toBe('page.paired');
    expect(reply?.body).toMatchObject({
      pageKey: 'client-page',
      documentPage: { id: 'doc-page', name: 'Page 1' },
      mapped: 1,
      rejected: [],
    });
    expect(sync.pairings()).toEqual([
      expect.objectContaining({ sessionToken: 'token-1', pageKey: 'client-page', mappedNodes: 1, connected: true }),
    ]);
  });

  it('names every client node it will not carry, and the reason', async () => {
    const { sync } = session();
    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [
        observed('n1', 'Hero', 0, 0),
        observed('n2', 'Squiggle', 0, 0, 'vector'),
        observed('n3', 'Nowhere', 0, 0),
        observed('n4', 'Twin', 0, 0),
        observed('n5', 'Twin', 0, 0),
      ],
    })));

    expect(reply?.kind).toBe('page.paired');
    expect(reply?.body).toMatchObject({
      mapped: 1,
      rejected: [
        { nodeKey: 'n2', kind: 'vector', reason: 'UnsupportedNodeKind' },
        { nodeKey: 'n3', name: 'Nowhere', reason: 'UnmappedNode' },
        { nodeKey: 'n4', name: 'Twin', reason: 'AmbiguousName' },
        { nodeKey: 'n5', name: 'Twin', reason: 'AmbiguousName' },
      ],
    });
  });

  it('refuses to pair when Crystal has no page open', async () => {
    const document = fakeDocument([], null);
    const sync = createCanvasSyncSession({
      document: document.port,
      host: HOST,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');

    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [],
    })));

    expect(reply?.kind).toBe('session.error');
    expect(reply?.body).toMatchObject({ code: 'NoDocumentPage' });
  });

  it('moves the mapped element as ONE labeled undo entry', async () => {
    const { sync, document } = session();
    await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));

    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 500,
      nodes: [observed('n1', 'Hero', 240, 120)],
    })));

    expect(reply?.kind).toBe('page.applied');
    expect(reply?.body).toMatchObject({ applied: 1, rejected: [] });
    expect(document.commits).toEqual([
      { label: SYNC_UNDO_LABEL, moves: [{ nodeId: 'doc-a', x: 240, y: 120 }] },
    ]);
    expect(document.node('doc-a')).toMatchObject({ x: 240, y: 120 });
  });

  it('writes nothing when the client re-reports what we just wrote', async () => {
    const { sync, document } = session();
    await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));
    await sync.receive('c1', encodeFrame(clientMessage('page.state', 's1', {
      pageKey: 'client-page',
      observedAt: 500,
      nodes: [observed('n1', 'Hero', 240, 120)],
    })));

    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('page.state', 's2', {
      pageKey: 'client-page',
      observedAt: 600,
      // Read back through a transform matrix, so not bit-identical.
      nodes: [observed('n1', 'Hero', 239.999998, 120.000001)],
    })));

    expect(reply?.body).toMatchObject({ applied: 0 });
    expect(document.commits).toHaveLength(1);
  });

  it('handles one frame at a time, so an overlapping pair cannot both read the old state', async () => {
    const document = fakeDocument([{ id: 'doc-a', kind: 'rectangle', name: 'Hero', x: 0, y: 0 }]);
    // A slow write is what makes the overlap observable; a real document's
    // action queue is asynchronous for the same reason.
    const applyMoves = document.port.applyMoves.bind(document.port);
    const slowPort = {
      ...document.port,
      applyMoves: async (...args: Parameters<typeof applyMoves>) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        await applyMoves(...args);
      },
    };
    const sync = createCanvasSyncSession({
      document: slowPort,
      host: HOST,
      now: () => 100,
      send: () => undefined,
    });
    sync.open('c1', 'token-1');
    await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));

    // The client reports the same move twice — a drag's trailing frame. The
    // second must see the first already applied.
    const first = sync.receive('c1', encodeFrame(clientMessage('page.state', 's1', {
      pageKey: 'client-page',
      observedAt: 500,
      nodes: [observed('n1', 'Hero', 10, 10)],
    })));
    const second = sync.receive('c1', encodeFrame(clientMessage('page.state', 's2', {
      pageKey: 'client-page',
      observedAt: 600,
      nodes: [observed('n1', 'Hero', 10, 10)],
    })));
    await Promise.all([first, second]);

    // One edit, one undo entry. Overlapping frames would both read the position
    // before either wrote it, and commit the same move twice.
    expect(document.commits.map((commit) => commit.moves)).toEqual([
      [{ nodeId: 'doc-a', x: 10, y: 10 }],
    ]);
    expect(document.node('doc-a')).toMatchObject({ x: 10, y: 10 });
  });

  it('refuses page state before a pairing, and for the wrong page', async () => {
    const { sync } = session();
    const [beforePairing] = await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 1,
      nodes: [],
    })));
    expect(beforePairing?.body).toMatchObject({ code: 'NotPaired' });

    await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));
    const [wrongPage] = await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'other-page',
      observedAt: 1,
      nodes: [],
    })));
    expect(wrongPage?.body).toMatchObject({ code: 'PageMismatch' });
  });

  it('keeps the pairing across a disconnect and resumes it on the same session token', async () => {
    const { sync, document } = session();
    await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));

    sync.close('c1');
    expect(sync.pairings()).toEqual([expect.objectContaining({ connected: false, mappedNodes: 1 })]);

    // The client reopened, presented its stored token, and got a new connection.
    sync.open('c2', 'token-1');
    const [reply] = await sync.receive('c2', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 700,
      nodes: [observed('n1', 'Hero', 12, 34)],
    })));

    expect(reply?.kind).toBe('page.applied');
    expect(document.node('doc-a')).toMatchObject({ x: 12, y: 34 });
  });
});

describe('createCanvasSyncSession — the reverse direction', () => {
  it('sends a move made in Crystal to the paired client', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);

    document.edit('doc-a', 240, 120);
    await settle();

    expect(writes()).toEqual([
      { pageKey: 'client-page', operations: [{ kind: 'move', nodeKey: 'n1', x: 240, y: 120 }] },
    ]);
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([
      { kind: 'move', nodeKey: 'n1', x: 240, y: 120 },
    ]);
  });

  it('goes quiet once the client says it made the change', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);
    document.edit('doc-a', 240, 120);
    await settle();

    const replies = await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 300,
      applied: 1,
      rejected: [],
      nodes: [observed('n1', 'Hero', 240, 120)],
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
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);
    document.edit('doc-a', 240, 120);
    await settle();

    await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 300,
      // The client read its own node back through a transform matrix.
      nodes: [observed('n1', 'Hero', 239.999998, 120.000001)],
    })));
    await settle();

    expect(writes()).toHaveLength(1);
    expect(document.commits).toEqual([]);
  });

  it('does not swallow a genuine client edit made while our write is in flight', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);

    // Crystal moves it. The frame is on the wire and unacknowledged.
    document.edit('doc-a', 240, 120);
    await settle();
    expect(writes()).toHaveLength(1);

    // In that same moment the person drags it somewhere else on their side, and
    // their client reports where it now is. That is news, not an echo.
    const [reply] = await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 900,
      nodes: [observed('n1', 'Hero', 700, 700)],
    })));
    await settle();

    expect(reply?.body).toMatchObject({ applied: 1 });
    expect(document.node('doc-a')).toMatchObject({ x: 700, y: 700 });
  });

  it('holds a move made while the client was away, and sends it when it comes back', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);

    sync.close('c1');
    document.edit('doc-a', 55, 66);
    await settle();

    expect(writes()).toEqual([]);
    expect(sync.pairings()[0]).toMatchObject({
      connected: false,
      pendingClientOperations: [{ kind: 'move', nodeKey: 'n1', x: 55, y: 66 }],
    });

    // The client reopened on its stored token and reported the page it still
    // holds — the OLD position. Nothing was agreed while it was away, so this
    // must not read as a move back.
    sync.open('c2', 'token-1');
    await sync.receive('c2', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 900,
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));
    await settle();

    expect(writes()).toEqual([
      { pageKey: 'client-page', operations: [{ kind: 'move', nodeKey: 'n1', x: 55, y: 66 }] },
    ]);
    expect(document.node('doc-a')).toMatchObject({ x: 55, y: 66 });
  });

  it('resolves a simultaneous edit as last write wins, without asking', async () => {
    const document = hero();
    let clock = 1000;
    const { sync, writes, settle } = session(document, () => clock);
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);

    // Crystal moved at 1000; the client moved at 900, before it.
    clock = 1000;
    document.edit('doc-a', 10, 10);
    await settle();
    const before = writes().length;

    await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 900,
      nodes: [observed('n1', 'Hero', 99, 99)],
    })));
    await settle();

    // The later hand wins and the earlier one is told where the page really is.
    expect(document.node('doc-a')).toMatchObject({ x: 10, y: 10 });
    expect(writes().slice(before)).toEqual([
      { pageKey: 'client-page', operations: [{ kind: 'move', nodeKey: 'n1', x: 10, y: 10 }] },
    ]);
  });

  it('lets the client win when the client moved later', async () => {
    const document = hero();
    let clock = 1000;
    const { sync, settle } = session(document, () => clock);
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);

    clock = 1000;
    document.edit('doc-a', 10, 10);
    await settle();

    await sync.receive('c1', encodeFrame(clientMessage('page.state', 's', {
      pageKey: 'client-page',
      observedAt: 2000,
      nodes: [observed('n1', 'Hero', 99, 99)],
    })));
    await settle();

    expect(document.node('doc-a')).toMatchObject({ x: 99, y: 99 });
  });

  it('refuses a write report before a pairing, and for the wrong page', async () => {
    const { sync } = session();
    const [beforePairing] = await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 1,
      applied: 0,
      rejected: [],
      nodes: [],
    })));
    expect(beforePairing?.body).toMatchObject({ code: 'NotPaired' });

    await pair(sync, [observed('n1', 'Hero', 0, 0)]);
    const [wrongPage] = await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'other-page',
      observedAt: 1,
      applied: 0,
      rejected: [],
      nodes: [],
    })));
    expect(wrongPage?.body).toMatchObject({ code: 'PageMismatch' });
  });

  it('stops watching the document when it is disposed', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);
    expect(document.observerCount).toBe(1);

    sync.dispose();
    document.edit('doc-a', 1, 1);
    await settle();

    expect(document.observerCount).toBe(0);
    expect(writes()).toEqual([]);
  });

  it('stops asking for a change the client says it cannot make, and keeps it visibly pending', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);
    document.edit('doc-a', 240, 120);
    await settle();
    expect(writes()).toHaveLength(1);

    // The client tried and its document refused — a locked node, a page that
    // closed. Its page therefore still reports the OLD position, which
    // reconciles to the very operation it just turned down.
    await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 300,
      applied: 0,
      rejected: [{ nodeKey: 'n1', name: 'Hero', kind: 'rectangle', reason: 'WriteRefused' }],
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));
    await settle();

    // Asking again would earn the same refusal, and the two would talk forever.
    expect(writes()).toHaveLength(1);
    // And the two pages are NOT equal, which the product can say out loud.
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([
      { kind: 'move', nodeKey: 'n1', x: 240, y: 120 },
    ]);
  });

  it('asks once more when a fresh hand moves the page', async () => {
    const { sync, document, writes, settle } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);
    document.edit('doc-a', 240, 120);
    await settle();
    await sync.receive('c1', encodeFrame(clientMessage('page.written', 'w', {
      pageKey: 'client-page',
      observedAt: 300,
      applied: 0,
      rejected: [{ nodeKey: 'n1', name: 'Hero', kind: 'rectangle', reason: 'WriteRefused' }],
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));
    await settle();
    expect(writes()).toHaveLength(1);

    // Whatever stopped the client may be over by now, and a person has just
    // acted again — that is worth one more attempt, not a permanent giving up.
    document.edit('doc-a', 500, 500);
    await settle();

    expect(writes()).toHaveLength(2);
    expect(writes()[1]?.operations).toEqual([{ kind: 'move', nodeKey: 'n1', x: 500, y: 500 }]);
  });

  it('watches the new page and lets the old one go when a client re-pairs', async () => {
    const { sync, document } = session();
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);
    await pair(sync, [observed('n1', 'Hero', 0, 0)]);

    expect(document.observerCount).toBe(1);
  });
});
