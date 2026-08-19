import { describe, expect, it } from 'vitest';
import { clientMessage, encodeFrame, type ObservedNode } from '../../src/protocol';
import { createCanvasSyncSession, SYNC_UNDO_LABEL } from '../../src/session/canvasSyncSession';
import { fakeDocument } from './_fakeDocument';

const HOST = { name: 'Crystal', version: '0.0.0' } as const;

function observed(nodeKey: string, name: string, x: number, y: number, kind = 'rectangle'): ObservedNode {
  return { nodeKey, kind, name, x, y };
}

function session(document = fakeDocument([{ id: 'doc-a', kind: 'rectangle', name: 'Hero', x: 0, y: 0 }])) {
  const sync = createCanvasSyncSession({ document: document.port, host: HOST, now: () => 100 });
  sync.open('c1', 'token-1');
  return { sync, document };
}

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
    const sync = createCanvasSyncSession({ document: document.port, host: HOST });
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

  it('holds the reverse direction rather than discarding it', async () => {
    const document = fakeDocument([{ id: 'doc-a', kind: 'rectangle', name: 'Hero', x: 0, y: 0 }]);
    const sync = createCanvasSyncSession({ document: document.port, host: HOST, now: () => 9000 });
    sync.open('c1', 'token-1');
    await sync.receive('c1', encodeFrame(clientMessage('page.pair', 'p', {
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));
    await sync.receive('c1', encodeFrame(clientMessage('page.state', 's1', {
      pageKey: 'client-page',
      observedAt: 1,
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));

    // Crystal moved it; the client still reports the old place.
    await document.port.applyMoves('doc-page', 'Move', [{ nodeId: 'doc-a', x: 55, y: 66 }]);
    await sync.receive('c1', encodeFrame(clientMessage('page.state', 's2', {
      pageKey: 'client-page',
      observedAt: 2,
      nodes: [observed('n1', 'Hero', 0, 0)],
    })));

    expect(sync.pairings()[0]?.deferredClientOperations).toEqual([
      { kind: 'move', nodeKey: 'n1', x: 55, y: 66 },
    ]);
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
    const sync = createCanvasSyncSession({ document: slowPort, host: HOST, now: () => 100 });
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
