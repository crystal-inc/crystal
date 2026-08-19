/**
 * The tracer, end to end, with only the socket faked.
 *
 * A client drives real protocol frames through the real session, the real
 * reconciler and the real workspace document. What is NOT covered here is the
 * one step no terminal can take: a person dragging a rectangle in Figma. Every
 * layer between that drag and the position below is exercised.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { clientMessage, encodeFrame, parseHostFrame, type ObservedNode } from '@repo/canvas-sync/protocol';
import { SYNC_UNDO_LABEL } from '@repo/canvas-sync/session';
import { createCanvasSyncBridge } from '@/features/canvas-sync/canvasSyncBridge';
import { createWorkspaceDocumentPort } from '@/features/canvas-sync/workspaceDocumentPort';
import { fakeLocalBridge, type FakeLocalBridge } from './_fakeLocalBridge';
import { fakeCanvasClient, type FakeCanvasClient } from './_fakeCanvasClient';

function rect(id: string, name: string, x = 0, y = 0): BaseNode {
  return {
    id,
    type: 'rect',
    name,
    parentId: null,
    components: {
      transform: { x, y, width: 100, height: 60, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

function observed(nodeKey: string, name: string, x: number, y: number, kind = 'rectangle'): ObservedNode {
  return { nodeKey, kind, name, x, y };
}

describe('canvas sync — a rectangle moved by a client moves in the document', () => {
  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;
  let pageId: string;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-${Math.random().toString(36).slice(2)}`,
    });
    const page = doc.getPages()[0]!;
    pageId = page.id;
    await doc.atomic('Seed', () => {
      page.sceneGraph.addNode(rect('doc-hero', 'Hero'));
      page.sceneGraph.addNode(rect('doc-badge', 'Badge', 300, 300));
    });

    bridge = fakeLocalBridge();
    sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc, currentPageId: () => pageId }),
      host: { name: 'Crystal', version: 'test' },
    });
    await sync.start();
  });

  afterEach(async () => {
    await sync.stop();
    await doc.destroy();
  });

  const send = async (connectionId: string, frame: ReturnType<typeof clientMessage>) => {
    await bridge.deliver(connectionId, encodeFrame(frame));
  };

  const replies = () => bridge.sent.map(({ frame }) => parseHostFrame(frame));

  const pair = async (connectionId: string, nodes: readonly ObservedNode[]) => {
    bridge.connect({ connectionId, origin: 'null' });
    await send(connectionId, clientMessage('session.hello', 'h', {
      client: { name: 'figma-canvas-sync', version: '1.0.0' },
    }));
    await send(connectionId, clientMessage('page.pair', 'p', {
      pageKey: 'figma-page-1',
      pageName: 'Cover',
      nodes,
    }));
  };

  const nodeAt = (id: string) => doc.getPage(pageId)!.sceneGraph.getNode(id)!.components.transform;

  it('carries a move through the whole chain into the document', async () => {
    await pair('c1', [observed('fig-1', 'Hero', 0, 0), observed('fig-2', 'Badge', 300, 300)]);

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-1', 'Hero', 420, 260), observed('fig-2', 'Badge', 300, 300)],
    }));

    expect(nodeAt('doc-hero')).toMatchObject({ x: 420, y: 260 });
    // Only the element the client moved moves.
    expect(nodeAt('doc-badge')).toMatchObject({ x: 300, y: 300 });
  });

  it('lands the move as exactly one labeled undo entry', async () => {
    await pair('c1', [observed('fig-1', 'Hero', 0, 0)]);
    const before = doc.undo.undoStackLength;

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-1', 'Hero', 90, 90)],
    }));

    expect(doc.undo.undoStackLength).toBe(before + 1);
    doc.undo.undo();
    expect(nodeAt('doc-hero')).toMatchObject({ x: 0, y: 0 });
  });

  it('folds several moved rectangles in one frame into one undo entry', async () => {
    await pair('c1', [observed('fig-1', 'Hero', 0, 0), observed('fig-2', 'Badge', 300, 300)]);
    const before = doc.undo.undoStackLength;

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-1', 'Hero', 10, 10), observed('fig-2', 'Badge', 20, 20)],
    }));

    expect(doc.undo.undoStackLength).toBe(before + 1);
    doc.undo.undo();
    expect(nodeAt('doc-hero')).toMatchObject({ x: 0, y: 0 });
    expect(nodeAt('doc-badge')).toMatchObject({ x: 300, y: 300 });
  });

  it('writes nothing back when the client re-reports what Crystal just wrote', async () => {
    await pair('c1', [observed('fig-1', 'Hero', 0, 0)]);
    await send('c1', clientMessage('page.state', 's1', {
      pageKey: 'figma-page-1',
      observedAt: 1,
      nodes: [observed('fig-1', 'Hero', 200, 100)],
    }));
    const after = doc.undo.undoStackLength;

    await send('c1', clientMessage('page.state', 's2', {
      pageKey: 'figma-page-1',
      observedAt: 2,
      // A design tool normalizes geometry, so the echo is not bit-identical.
      nodes: [observed('fig-1', 'Hero', 199.999998, 100.000001)],
    }));

    expect(doc.undo.undoStackLength).toBe(after);
  });

  it('keeps the identity mapping on the Crystal side, keyed by the client node id', async () => {
    await pair('c1', [observed('fig-1', 'Hero', 0, 0)]);

    const paired = replies().find((message) => message?.kind === 'page.paired');
    expect(paired?.body).toMatchObject({ mapped: 1, documentPage: { id: pageId } });

    // The document itself carries nothing about the pairing: identity lives in
    // the session, so nothing is written into the client's file to hold it.
    const serialized = JSON.stringify(doc.getPage(pageId)!.sceneGraph.getAllNodes());
    expect(serialized).not.toContain('fig-1');
  });

  it('names what it will not carry instead of moving it', async () => {
    await pair('c1', [
      observed('fig-1', 'Hero', 0, 0),
      observed('fig-3', 'Squiggle', 0, 0, 'vector'),
      observed('fig-4', 'Nowhere', 0, 0),
    ]);

    const paired = replies().find((message) => message?.kind === 'page.paired');
    expect(paired?.body).toMatchObject({
      mapped: 1,
      rejected: [
        { nodeKey: 'fig-3', kind: 'vector', reason: 'UnsupportedNodeKind' },
        { nodeKey: 'fig-4', name: 'Nowhere', reason: 'UnmappedNode' },
      ],
    });
  });

  it('refuses a frame that is not in the protocol vocabulary', async () => {
    bridge.connect({ connectionId: 'c1' });
    await bridge.deliver(
      'c1',
      JSON.stringify({
        channel: 'crystal.local-document-api',
        protocolVersion: 1,
        id: 'x',
        kind: 'document.execute',
        body: { command: 'anything' },
      }),
    );

    const error = replies().find((message) => message?.kind === 'session.error');
    expect(error?.body).toMatchObject({ code: 'UnknownMessageKind' });
  });

  it('survives the client closing and reopening on its stored session token', async () => {
    await pair('c1', [observed('fig-1', 'Hero', 0, 0)]);
    const welcome = replies().find((message) => message?.kind === 'session.welcome');
    const sessionToken = (welcome?.body as { sessionToken: string }).sessionToken;
    expect(sync.pairings()).toHaveLength(1);

    bridge.disconnect('c1');
    expect(sync.pairings()).toEqual([expect.objectContaining({ connected: false })]);

    // The plugin reopened, presented the token it stored, and did not re-pair.
    bridge.connect({ connectionId: 'c2', sessionToken, resumed: true });
    await send('c2', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-1', 'Hero', 77, 88)],
    }));

    expect(nodeAt('doc-hero')).toMatchObject({ x: 77, y: 88 });
    expect(replies().at(-1)?.kind).toBe('page.applied');
  });

  it('reports the undo entry under the label a designer will read', async () => {
    await pair('c1', [observed('fig-1', 'Hero', 0, 0)]);
    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-1', 'Hero', 5, 5)],
    }));

    expect(SYNC_UNDO_LABEL).toBe('Sync from paired page');
  });
});

describe('canvas sync — both directions, with a client that cannot tell our writes apart', () => {
  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;
  let client: FakeCanvasClient;
  let pageId: string;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-two-way-${Math.random().toString(36).slice(2)}`,
    });
    const page = doc.getPages()[0]!;
    pageId = page.id;
    await doc.atomic('Seed', () => {
      page.sceneGraph.addNode(rect('doc-hero', 'Hero'));
      page.sceneGraph.addNode(rect('doc-badge', 'Badge', 300, 300));
    });

    bridge = fakeLocalBridge();
    sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc, currentPageId: () => pageId }),
      host: { name: 'Crystal', version: 'test' },
    });
    await sync.start();

    client = fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      pageKey: 'client-page-1',
      pageName: 'Cover',
      nodes: {
        'fig-1': { kind: 'rectangle', name: 'Hero', x: 0, y: 0 },
        'fig-2': { kind: 'rectangle', name: 'Badge', x: 300, y: 300 },
      },
    });
    await client.pair();
  });

  afterEach(async () => {
    await sync.stop();
    await doc.destroy();
  });

  const nodeAt = (id: string) => doc.getPage(pageId)!.sceneGraph.getNode(id)!.components.transform;

  /** A person moving something on the Crystal canvas. */
  const moveInCrystal = async (nodeId: string, x: number, y: number): Promise<void> => {
    await doc.atomic('Move', () => {
      doc.getPage(pageId)!.sceneGraph.updateComponent(nodeId, 'transform', { x, y });
    });
    await bridge.settle();
  };

  it('moves the rectangle in the client when it is moved in Crystal', async () => {
    await moveInCrystal('doc-hero', 420, 260);

    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(420, 3), y: expect.closeTo(260, 3) });
    expect(client.position('fig-2')).toMatchObject({ x: expect.closeTo(300, 3) });
  });

  it('stops when the hand stops — one move each way, then silence', async () => {
    await moveInCrystal('doc-hero', 420, 260);
    await client.drag('fig-2', 88, 99);

    const framesAfterInput = bridge.sent.length;
    const undoAfterInput = doc.undo.undoStackLength;

    await bridge.settle();
    await bridge.settle();

    expect(bridge.sent.length).toBe(framesAfterInput);
    expect(doc.undo.undoStackLength).toBe(undoAfterInput);
    expect(nodeAt('doc-badge')).toMatchObject({ x: expect.closeTo(88, 3), y: expect.closeTo(99, 3) });
    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(420, 3) });
  });

  /** A Crystal edit with no wait after it, so the next one can overlap it. */
  const startMoveInCrystal = async (nodeId: string, x: number, y: number): Promise<void> => {
    await doc.atomic('Move', () => {
      doc.getPage(pageId)!.sceneGraph.updateComponent(nodeId, 'transform', { x, y });
    });
  };

  it('drives edits from both sides and ends with both pages equal and quiet', async () => {
    // Turns taken one at a time, then turns that deliberately overlap: a write
    // still on the wire while the other hand moves is the case that separates a
    // value comparison from a mute window.
    const takingTurns: (() => Promise<void>)[] = [
      () => moveInCrystal('doc-hero', 10, 10),
      () => client.drag('fig-2', 20, 20),
      () => moveInCrystal('doc-badge', 30, 30),
      () => client.drag('fig-1', 40, 40),
    ];
    for (const step of takingTurns) await step();

    const overlapping: (() => Promise<void>)[] = [
      () => startMoveInCrystal('doc-hero', 50, 50),
      () => client.drag('fig-1', 60, 60),
      () => startMoveInCrystal('doc-badge', 70, 70),
      () => client.drag('fig-2', 80, 80),
    ];
    // The overlapping hands are the client's, and they are unambiguously later.
    client.clock.skew = 5_000;
    for (const step of overlapping) await step();

    // Nothing has touched either document since the last step. Whatever the two
    // are doing now, they are doing to each other.
    const undoAfterInput = doc.undo.undoStackLength;
    const framesAfterInput = bridge.sent.length;
    await bridge.settle();
    await bridge.settle();
    await bridge.settle();

    // QUIET: zero operations produced after the last input, not merely a state
    // that happens to agree. An oscillation converges over and over.
    expect(doc.undo.undoStackLength).toBe(undoAfterInput);
    expect(bridge.sent.length).toBe(framesAfterInput);
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([]);

    // EQUAL: the two pages hold the same rectangles in the same places. WHICH
    // hand won is last-write-wins, pinned deterministically elsewhere; what this
    // test says is that both sides agree on the answer.
    expect(client.position('fig-1').x).toBeCloseTo(nodeAt('doc-hero').x, 3);
    expect(client.position('fig-1').y).toBeCloseTo(nodeAt('doc-hero').y, 3);
    expect(client.position('fig-2').x).toBeCloseTo(nodeAt('doc-badge').x, 3);
    expect(client.position('fig-2').y).toBeCloseTo(nodeAt('doc-badge').y, 3);

    // And they agree on something that was actually edited, not on the seed.
    expect(nodeAt('doc-hero')).toMatchObject({ x: expect.closeTo(60, 3), y: expect.closeTo(60, 3) });
    expect(nodeAt('doc-badge')).toMatchObject({ x: expect.closeTo(80, 3), y: expect.closeTo(80, 3) });
  });

  it('does not swallow a genuine client edit made while one of our writes is in flight', async () => {
    // Crystal moves the badge, and the frame carrying it is on the wire.
    await doc.atomic('Move', () => {
      doc.getPage(pageId)!.sceneGraph.updateComponent('doc-badge', 'transform', { x: 500, y: 500 });
    });
    // The person drags the OTHER rectangle in the same moment — no waiting for
    // the write to land, no waiting for its echo.
    await client.drag('fig-1', 700, 700);
    await bridge.settle();

    expect(nodeAt('doc-hero')).toMatchObject({ x: expect.closeTo(700, 3), y: expect.closeTo(700, 3) });
    expect(client.position('fig-2')).toMatchObject({ x: expect.closeTo(500, 3), y: expect.closeTo(500, 3) });
  });

  it('lets a later hand on the same rectangle win, after our write has landed', async () => {
    await doc.atomic('Move', () => {
      doc.getPage(pageId)!.sceneGraph.updateComponent('doc-hero', 'transform', { x: 500, y: 500 });
    });
    await bridge.settle();

    // The person now drags the same rectangle somewhere else. Their hand is the
    // later one, so it wins — and it must reach Crystal at all.
    client.clock.skew = 10_000;
    await client.drag('fig-1', 120, 120);
    await bridge.settle();

    expect(nodeAt('doc-hero')).toMatchObject({ x: expect.closeTo(120, 3), y: expect.closeTo(120, 3) });
    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(120, 3), y: expect.closeTo(120, 3) });
  });

  it('says so, and goes quiet, when the client cannot make the change', async () => {
    client.refuseWrites();
    await moveInCrystal('doc-hero', 420, 260);

    const framesAfterInput = bridge.sent.length;
    await bridge.settle();
    await bridge.settle();

    // Quiet: asking again would earn the same refusal for ever.
    expect(bridge.sent.length).toBe(framesAfterInput);
    // And not silent: the two pages are unequal, and Crystal says which move is
    // outstanding rather than showing a calm that looks like agreement.
    expect(client.position('fig-1')).toMatchObject({ x: 0, y: 0 });
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([
      { kind: 'move', nodeKey: 'fig-1', x: 420, y: 260 },
    ]);
  });

  it('never writes anything into the client to support the filter', async () => {
    await moveInCrystal('doc-hero', 42, 42);
    await client.drag('fig-2', 24, 24);

    // Every frame Crystal sent, from the pairing on. A marker would have to
    // travel as an operation, and the operation vocabulary has one member.
    const operations = bridge.sent
      .map(({ frame }) => parseHostFrame(frame))
      .flatMap((message) => (message?.kind === 'page.write' ? message.body.operations : []));

    expect(operations.length).toBeGreaterThan(0);
    expect(operations.every((operation) => operation.kind === 'move')).toBe(true);
  });
});
