/**
 * Canvas sync end to end, with only the socket faked.
 *
 * A client drives real protocol frames through the real session, the real
 * reconciler and a real `WorkspaceDoc`. What is NOT covered here is the one step
 * no terminal can take: a person dragging a rectangle in Figma. Every layer
 * between that drag and the document below is exercised.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine';
import { readPlainText } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  clientMessage,
  encodeFrame,
  parseHostFrame,
  type HostMessage,
  type ObservedNode,
} from '@repo/canvas-sync/protocol';
import type { SyncPropertyBag } from '@repo/canvas-sync/properties';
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

function observed(
  nodeKey: string,
  options: { kind?: string; parentKey?: string | null; index?: number; properties?: SyncPropertyBag } = {},
): ObservedNode {
  return {
    nodeKey,
    kind: options.kind ?? 'rect',
    parentKey: options.parentKey ?? null,
    index: options.index ?? 0,
    properties: { name: nodeKey, x: 0, y: 0, width: 100, height: 60, ...options.properties },
  };
}

describe('canvas sync — a page carried into the document', () => {
  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;
  let pageId: string;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-${Math.random().toString(36).slice(2)}`,
    });
    pageId = doc.getPages()[0]!.id;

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

  /** Narrow a reply to the pairing body, so a test reads fields rather than casts. */
  const pairedBody = (message: HostMessage | null | undefined) => {
    if (message?.kind !== 'page.paired') throw new Error(`expected page.paired, got ${String(message?.kind)}`);
    return message.body;
  };

  const pair = async (connectionId: string, nodes: readonly ObservedNode[]) => {
    bridge.connect({ connectionId, origin: 'null' });
    await send(connectionId, clientMessage('session.hello', 'h', {
      client: { name: 'figma-canvas-sync', version: '2.0.0', capabilityHost: 'figma' },
    }));
    await send(connectionId, clientMessage('page.pair', 'p', {
      pageKey: 'figma-page-1',
      pageName: 'Cover',
      adopt: 'client',
      nodes,
      dropped: [],
    }));
  };

  const graph = () => doc.getPage(pageId)!.sceneGraph;
  /** The Crystal node the pairing BUILT for a client node of this name. */
  const built = (name: string): BaseNode =>
    [...graph().getAllNodes().values()].find((node) => node.name === name)!;

  it('builds the whole client page into the document, with every carried property', async () => {
    await pair('c1', [
      observed('fig-1', {
        properties: {
          name: 'Hero',
          x: 12,
          y: 34,
          width: 200,
          height: 80,
          rotation: 15,
          opacity: 0.5,
          visible: false,
          locked: true,
          blendMode: 'multiply',
          cornerRadius: [4, 4, 8, 8],
          fills: [{ type: 'solid', color: '#ff0000' }],
        },
      }),
    ]);

    const hero = built('Hero');
    expect(hero.type).toBe('rect');
    expect(hero.components.transform).toMatchObject({ x: 12, y: 34, width: 200, height: 80, rotation: 15 });
    expect(hero.components.appearance).toMatchObject({
      opacity: 0.5,
      visible: false,
      locked: true,
      blendMode: 'multiply',
    });
    expect(hero.components.cornerRadius?.cornerRadius).toMatchObject({
      kind: 'per-corner',
      values: { topLeft: 4, topRight: 4, bottomRight: 8, bottomLeft: 8 },
    });
    expect(hero.components.fills?.fills[0]?.paint).toMatchObject({ type: 'solid' });
  });

  it('carries text content into the document, and a later edit to it', async () => {
    await pair('c1', [observed('fig-text', { kind: 'text', properties: { name: 'Caption', characters: 'Hello' } })]);

    expect(built('Caption').type).toBe('text');
    expect(readPlainText(built('Caption').components.text!.doc)).toBe('Hello');

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-text', { kind: 'text', properties: { name: 'Caption', characters: 'Goodbye' } })],
      dropped: [],
    }));

    expect(readPlainText(built('Caption').components.text!.doc)).toBe('Goodbye');
  });

  it('builds a whole tree, parents before children', async () => {
    await pair('c1', [
      observed('fig-frame', { kind: 'frame', properties: { name: 'Card' } }),
      observed('fig-child', { parentKey: 'fig-frame', properties: { name: 'Inside' } }),
    ]);

    const frame = built('Card');
    const child = built('Inside');
    expect(frame.type).toBe('frame');
    expect(child.parentId).toBe(frame.id);
  });

  it('carries a move through the whole chain into the document', async () => {
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } }), observed('fig-2', { index: 1, properties: { name: 'Badge', x: 300, y: 300 } })]);

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [
        observed('fig-1', { properties: { name: 'Hero', x: 420, y: 260 } }),
        observed('fig-2', { index: 1, properties: { name: 'Badge', x: 300, y: 300 } }),
      ],
      dropped: [],
    }));

    expect(built('Hero').components.transform).toMatchObject({ x: 420, y: 260 });
    // Only the element the client moved moves.
    expect(built('Badge').components.transform).toMatchObject({ x: 300, y: 300 });
  });

  it('carries a deletion, so the document does not accumulate what the client removed', async () => {
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } }), observed('fig-2', { index: 1, properties: { name: 'Badge' } })]);
    expect(graph().getRootIds()).toHaveLength(2);

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-1', { properties: { name: 'Hero' } })],
      dropped: [],
    }));

    expect(graph().getRootIds()).toHaveLength(1);
    expect(built('Hero')).toBeDefined();
  });

  it('carries a reparent', async () => {
    await pair('c1', [
      observed('fig-frame', { kind: 'frame', properties: { name: 'Card' } }),
      observed('fig-1', { index: 1, properties: { name: 'Hero' } }),
    ]);
    expect(built('Hero').parentId).toBeNull();

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [
        observed('fig-frame', { kind: 'frame', properties: { name: 'Card' } }),
        observed('fig-1', { parentKey: 'fig-frame', properties: { name: 'Hero' } }),
      ],
      dropped: [],
    }));

    expect(built('Hero').parentId).toBe(built('Card').id);
  });

  it('lands one frame as exactly one labeled undo entry', async () => {
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } })]);
    const before = doc.undo.undoStackLength;

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 90, y: 90 } })],
      dropped: [],
    }));

    expect(doc.undo.undoStackLength).toBe(before + 1);
    doc.undo.undo();
    expect(built('Hero').components.transform).toMatchObject({ x: 0, y: 0 });
  });

  it('folds several changed rectangles in one frame into one undo entry', async () => {
    await pair('c1', [
      observed('fig-1', { properties: { name: 'Hero' } }),
      observed('fig-2', { index: 1, properties: { name: 'Badge', x: 300, y: 300 } }),
    ]);
    const before = doc.undo.undoStackLength;

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [
        observed('fig-1', { properties: { name: 'Hero', x: 10, y: 10 } }),
        observed('fig-2', { index: 1, properties: { name: 'Badge', x: 20, y: 20 } }),
      ],
      dropped: [],
    }));

    expect(doc.undo.undoStackLength).toBe(before + 1);
    doc.undo.undo();
    expect(built('Hero').components.transform).toMatchObject({ x: 0, y: 0 });
    expect(built('Badge').components.transform).toMatchObject({ x: 300, y: 300 });
  });

  it('writes nothing back when the client re-reports what Crystal just wrote', async () => {
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } })]);
    await send('c1', clientMessage('page.state', 's1', {
      pageKey: 'figma-page-1',
      observedAt: 1,
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 200, y: 100 } })],
      dropped: [],
    }));
    const after = doc.undo.undoStackLength;

    await send('c1', clientMessage('page.state', 's2', {
      pageKey: 'figma-page-1',
      observedAt: 2,
      // A design tool normalizes geometry, so the echo is not bit-identical.
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 199.999998, y: 100.000001 } })],
      dropped: [],
    }));

    expect(doc.undo.undoStackLength).toBe(after);
  });

  it('keeps the identity mapping on the Crystal side, out of the document', async () => {
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } })]);

    const paired = replies().find((message) => message?.kind === 'page.paired');
    expect(paired?.body).toMatchObject({ mapped: 1, documentPage: { id: pageId } });

    // The document itself carries nothing about the pairing: identity lives in
    // the session, so nothing is written into the client's file to hold it.
    const serialized = JSON.stringify(graph().getAllNodes());
    expect(serialized).not.toContain('fig-1');
  });

  it('names what it will not carry instead of building it', async () => {
    await pair('c1', [
      observed('fig-1', { properties: { name: 'Hero' } }),
      observed('fig-3', { kind: 'BOOLEAN_OPERATION', index: 1, properties: { name: 'Cutout' } }),
      observed('fig-4', { kind: 'polygon', index: 2, properties: { name: 'Squiggle' } }),
    ]);

    const paired = replies().find((message) => message?.kind === 'page.paired');
    expect(paired?.body).toMatchObject({
      mapped: 1,
      rejected: [
        { nodeKey: 'fig-3', kind: 'BOOLEAN_OPERATION', name: 'Cutout', reason: 'UnsupportedNodeKind' },
        { nodeKey: 'fig-4', kind: 'polygon', name: 'Squiggle', reason: 'UnsupportedNodeKind' },
      ],
    });
    // Cut means cut: nothing was built for either of them.
    expect(graph().getRootIds()).toHaveLength(1);
  });

  it('cuts a masking rectangle and names it, rather than building a plain one', async () => {
    // The registry declares `node.isMask` unavailable on every host. Without
    // that row the rectangle would have been built as an ordinary rectangle and
    // nothing would have said so — the page looking right and being wrong.
    await pair('c1', [
      observed('fig-1', { properties: { name: 'Hero' } }),
      observed('fig-mask', { index: 1, properties: { name: 'Cutout', isMask: true } }),
    ]);

    expect(graph().getRootIds()).toHaveLength(1);
    expect(built('Cutout')).toBeUndefined();
    const paired = replies().find((message) => message?.kind === 'page.paired');
    expect(paired?.body).toMatchObject({
      rejected: [{ nodeKey: 'fig-mask', name: 'Cutout', reason: 'UnsupportedProperty' }],
    });
    // And said once for the whole pairing, so a designer knows before they
    // wonder where the mask went.
    expect(pairedBody(paired).cutProperties.map((cut) => cut.property)).toContain('isMask');
  });

  it('reorders around content it cannot carry without disturbing it', async () => {
    // `fig-mask` sits between the two carried rectangles and cannot cross. When
    // the carried pair swap, the placement must anchor to the sibling Crystal
    // actually has — an absolute index counted past the mask would land wrong.
    await pair('c1', [
      observed('fig-1', { properties: { name: 'Hero' } }),
      observed('fig-mask', { index: 1, properties: { name: 'Cutout', isMask: true } }),
      observed('fig-2', { index: 2, properties: { name: 'Badge' } }),
    ]);
    expect(graph().getRootIds().map((id) => graph().getNode(id)!.name)).toEqual(['Hero', 'Badge']);

    await send('c1', clientMessage('page.state', 's', {
      pageKey: 'figma-page-1',
      observedAt: Date.now(),
      nodes: [
        observed('fig-2', { properties: { name: 'Badge' } }),
        observed('fig-mask', { index: 1, properties: { name: 'Cutout', isMask: true } }),
        observed('fig-1', { index: 2, properties: { name: 'Hero' } }),
      ],
      dropped: [],
    }));

    expect(graph().getRootIds().map((id) => graph().getNode(id)!.name)).toEqual(['Badge', 'Hero']);
  });

  it('refuses a frame that is not in the protocol vocabulary', async () => {
    bridge.connect({ connectionId: 'c1' });
    await bridge.deliver(
      'c1',
      JSON.stringify({
        channel: 'crystal.local-document-api',
        protocolVersion: 2,
        id: 'x',
        kind: 'document.execute',
        body: { command: 'anything' },
      }),
    );

    const error = replies().find((message) => message?.kind === 'session.error');
    expect(error?.body).toMatchObject({ code: 'UnknownMessageKind' });
  });

  it('survives the client closing and reopening on its stored session token', async () => {
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } })]);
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
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 77, y: 88 } })],
      dropped: [],
    }));

    expect(built('Hero').components.transform).toMatchObject({ x: 77, y: 88 });
    expect(replies().at(-1)?.kind).toBe('page.applied');
  });

  it('reports the undo entry under the label a designer will read', async () => {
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
    pageId = doc.getPages()[0]!.id;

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
        'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero', x: 0, y: 0 } },
        'fig-2': { kind: 'rect', index: 1, properties: { name: 'Badge', x: 300, y: 300 } },
      },
    });
    // The client's page is authoritative, so Crystal's page is built from it and
    // every correspondence is one this pairing made.
    await client.pair('client');
    await bridge.settle();
  });

  afterEach(async () => {
    await sync.stop();
    await doc.destroy();
  });

  const graph = () => doc.getPage(pageId)!.sceneGraph;
  const built = (name: string): BaseNode => [...graph().getAllNodes().values()].find((node) => node.name === name)!;
  const nodeAt = (name: string) => built(name).components.transform;

  /** A person moving something on the Crystal canvas. */
  const moveInCrystal = async (name: string, x: number, y: number): Promise<void> => {
    await startMoveInCrystal(name, x, y);
    await bridge.settle();
  };

  /** A Crystal edit with no wait after it, so the next one can overlap it. */
  const startMoveInCrystal = async (name: string, x: number, y: number): Promise<void> => {
    const id = built(name).id;
    await doc.atomic('Move', () => {
      graph().updateComponent(id, 'transform', { x, y });
    });
  };

  it('pairs by building, so the two pages start equal', () => {
    expect(graph().getRootIds()).toHaveLength(2);
    expect(nodeAt('Hero')).toMatchObject({ x: 0, y: 0 });
    expect(nodeAt('Badge')).toMatchObject({ x: 300, y: 300 });
  });

  it('moves the rectangle in the client when it is moved in Crystal', async () => {
    await moveInCrystal('Hero', 420, 260);

    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(420, 3), y: expect.closeTo(260, 3) });
    expect(client.position('fig-2')).toMatchObject({ x: expect.closeTo(300, 3) });
  });

  it('carries every carried property out to the client, not only a position', async () => {
    const id = built('Hero').id;
    await doc.atomic('Restyle', () => {
      graph().updateComponent(id, 'appearance', { opacity: 0.25, blendMode: 'multiply', visible: false });
      graph().updateNode(id, { name: 'Renamed' });
    });
    await bridge.settle();

    expect(client.property('fig-1', 'opacity')).toBeCloseTo(0.25, 6);
    expect(client.property('fig-1', 'blendMode')).toBe('multiply');
    expect(client.property('fig-1', 'visible')).toBe(false);
    expect(client.property('fig-1', 'name')).toBe('Renamed');
  });

  it('carries a node created in the client into Crystal, and back the other way', async () => {
    await client.create('fig-3', { kind: 'ellipse', index: 2, properties: { name: 'Dot', x: 5, y: 5 } });
    await bridge.settle();
    expect(built('Dot').type).toBe('ellipse');

    // And the other direction: a node made in Crystal appears in the client,
    // under an id the CLIENT chose and reported back.
    const before = client.keys().length;
    await doc.atomic('Draw', () => {
      graph().addNode(rect('doc-new', 'Fresh', 9, 9));
    });
    await bridge.settle();

    expect(client.keys()).toHaveLength(before + 1);
    const fresh = client.keys().find((key) => client.property(key, 'name') === 'Fresh');
    expect(fresh).toBeDefined();
    expect(client.position(fresh!)).toMatchObject({ x: expect.closeTo(9, 3) });
  });

  it('carries a deletion each way, so neither page keeps what the other removed', async () => {
    await client.destroy('fig-2');
    await bridge.settle();
    expect(graph().getRootIds()).toHaveLength(1);

    const heroId = built('Hero').id;
    await doc.atomic('Delete', () => {
      graph().removeNode(heroId);
    });
    await bridge.settle();

    expect(client.has('fig-1')).toBe(false);
    expect(client.keys()).toEqual([]);
  });

  it('stops when the hand stops — one move each way, then silence', async () => {
    await moveInCrystal('Hero', 420, 260);
    await client.drag('fig-2', 88, 99);
    await bridge.settle();

    const framesAfterInput = bridge.sent.length;
    const undoAfterInput = doc.undo.undoStackLength;

    await bridge.settle();
    await bridge.settle();

    expect(bridge.sent.length).toBe(framesAfterInput);
    expect(doc.undo.undoStackLength).toBe(undoAfterInput);
    expect(nodeAt('Badge')).toMatchObject({ x: expect.closeTo(88, 3), y: expect.closeTo(99, 3) });
    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(420, 3) });
  });

  it('drives edits from both sides and ends with both pages equal and quiet', async () => {
    // Turns taken one at a time, then turns that deliberately overlap: a write
    // still on the wire while the other hand moves is the case that separates a
    // value comparison from a mute window.
    const takingTurns: (() => Promise<void>)[] = [
      () => moveInCrystal('Hero', 10, 10),
      () => client.drag('fig-2', 20, 20),
      () => moveInCrystal('Badge', 30, 30),
      () => client.drag('fig-1', 40, 40),
    ];
    for (const step of takingTurns) await step();

    const overlapping: (() => Promise<void>)[] = [
      () => startMoveInCrystal('Hero', 50, 50),
      () => client.drag('fig-1', 60, 60),
      () => startMoveInCrystal('Badge', 70, 70),
      () => client.drag('fig-2', 80, 80),
    ];
    // The overlapping hands are the client's, and they are unambiguously later.
    client.clock.skew = 5_000;
    for (const step of overlapping) await step();

    // Nothing has touched either document since the last step. Whatever the two
    // are doing now, they are doing to each other.
    await bridge.settle();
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
    expect(client.position('fig-1').x).toBeCloseTo(nodeAt('Hero').x, 3);
    expect(client.position('fig-1').y).toBeCloseTo(nodeAt('Hero').y, 3);
    expect(client.position('fig-2').x).toBeCloseTo(nodeAt('Badge').x, 3);
    expect(client.position('fig-2').y).toBeCloseTo(nodeAt('Badge').y, 3);

    // And they agree on something that was actually edited, not on the seed.
    expect(nodeAt('Hero')).toMatchObject({ x: expect.closeTo(60, 3), y: expect.closeTo(60, 3) });
    expect(nodeAt('Badge')).toMatchObject({ x: expect.closeTo(80, 3), y: expect.closeTo(80, 3) });
  });

  it('does not swallow a genuine client edit made while one of our writes is in flight', async () => {
    // Crystal moves the badge, and the frame carrying it is on the wire.
    await startMoveInCrystal('Badge', 500, 500);
    // The person drags the OTHER rectangle in the same moment — no waiting for
    // the write to land, no waiting for its echo.
    await client.drag('fig-1', 700, 700);
    await bridge.settle();

    expect(nodeAt('Hero')).toMatchObject({ x: expect.closeTo(700, 3), y: expect.closeTo(700, 3) });
    expect(client.position('fig-2')).toMatchObject({ x: expect.closeTo(500, 3), y: expect.closeTo(500, 3) });
  });

  it('lets a later hand on the same rectangle win, after our write has landed', async () => {
    await moveInCrystal('Hero', 500, 500);

    // The person now drags the same rectangle somewhere else. Their hand is the
    // later one, so it wins — and it must reach Crystal at all.
    client.clock.skew = 10_000;
    await client.drag('fig-1', 120, 120);
    await bridge.settle();

    expect(nodeAt('Hero')).toMatchObject({ x: expect.closeTo(120, 3), y: expect.closeTo(120, 3) });
    expect(client.position('fig-1')).toMatchObject({ x: expect.closeTo(120, 3), y: expect.closeTo(120, 3) });
  });

  it('says so, and goes quiet, when the client cannot make the change', async () => {
    client.refuseWrites();
    await moveInCrystal('Hero', 420, 260);

    const framesAfterInput = bridge.sent.length;
    await bridge.settle();
    await bridge.settle();

    // Quiet: asking again would earn the same refusal for ever.
    expect(bridge.sent.length).toBe(framesAfterInput);
    // And not silent: the two pages are unequal, and Crystal says which change
    // is outstanding rather than showing a calm that looks like agreement.
    expect(client.position('fig-1')).toMatchObject({ x: 0, y: 0 });
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([
      { kind: 'update', nodeKey: expect.any(String), properties: { x: 420, y: 260 } },
    ]);
  });

  it('never writes anything into the client to support the filter', async () => {
    await moveInCrystal('Hero', 42, 42);
    await client.drag('fig-2', 24, 24);
    await bridge.settle();

    // Every frame Crystal sent, from the pairing on. A marker would have to
    // travel as an operation, and every operation names a carried property or a
    // node's place in the tree — there is nowhere for one to ride.
    const operations = bridge.sent
      .map(({ frame }) => parseHostFrame(frame))
      .flatMap((message) => (message?.kind === 'page.write' ? message.body.operations : []));

    expect(operations.length).toBeGreaterThan(0);
    for (const operation of operations) {
      if (operation.kind === 'update' || operation.kind === 'create') {
        for (const property of Object.keys(operation.properties)) {
          expect(
            ['x', 'y', 'width', 'height', 'rotation', 'name', 'opacity', 'visible', 'locked', 'blendMode', 'cornerRadius', 'fills', 'strokes', 'effects', 'characters'],
          ).toContain(property);
        }
      }
    }
  });
});
