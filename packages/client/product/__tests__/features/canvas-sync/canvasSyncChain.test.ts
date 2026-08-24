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
import { canvasSyncRecordsFor, type WorkspaceDoc } from '@repo/workspace';
import {
  clientMessage,
  encodeFrame,
  LOCAL_API_PROTOCOL_VERSION,
  parseHostFrame,
  type HostMessage,
  type ObservedNode,
} from '@repo/canvas-sync/protocol';
import type { SyncPropertyBag } from '@repo/canvas-sync/properties';
import { SYNC_UNDO_LABEL } from '@repo/canvas-sync/session';
import { createCanvasSyncBridge } from '@/features/canvas-sync/canvasSyncBridge';
import { createWorkspaceDocumentPort } from '@/features/canvas-sync/workspaceDocumentPort';
import { fakeLocalBridge, type FakeLocalBridge } from './_fakeLocalBridge';
import { fakeCanvasClient, type ClientNode, type FakeCanvasClient } from './_fakeCanvasClient';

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

/**
 * A neutral paint set as a carried `fills` value.
 *
 * `SyncPropertyValue` is JSON by construction and the SDK models paints as
 * interfaces, so the crossing needs one assertion — stated ONCE here rather
 * than at each call site. Canvas sync deliberately does not model these shapes.
 */
const fillsOf = (...paints: readonly { type: string; color: string }[]): SyncPropertyBag['fills'] =>
  paints as unknown as SyncPropertyBag['fills'];

/**
 * The client page every case here sits on.
 *
 * A pairing binds two FILES, so even a case about one page has to name it. The
 * reduction that has to hold is that a file with one page behaves exactly as
 * the one-page pairing did.
 */
const CLIENT_PAGE = 'figma-page-1';
const CLIENT_PAGES = [{ pageKey: CLIENT_PAGE, name: 'Cover', index: 0 }] as const;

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
    properties: { name: nodeKey, x: 0, y: 0, width: 100, height: 60, ...options.properties },
  };
}

describe('canvas sync — a page carried into the document', () => {
  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-${Math.random().toString(36).slice(2)}`,
    });

    bridge = fakeLocalBridge();
    sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc }),
      records: canvasSyncRecordsFor(doc),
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
    if (message?.kind !== 'file.paired') throw new Error(`expected file.paired, got ${String(message?.kind)}`);
    return message.body;
  };

  const pair = async (connectionId: string, nodes: readonly ObservedNode[]) => {
    bridge.connect({ connectionId, origin: 'null' });
    await send(connectionId, clientMessage('session.hello', 'h', {
      client: { name: 'figma-canvas-sync', version: '2.0.0', capabilityHost: 'figma' },
    }));
    await send(connectionId, clientMessage('file.pair', 'p', {
      fileKey: 'figma-file-1',
      fileName: 'Cover',
      adopt: 'client',
      pages: CLIENT_PAGES,
      nodes,
      dropped: [],
    }));
  };

  /**
   * The scene graph of the page the pairing is ON, read live.
   *
   * Not the page id captured at setup: adopting the client REMOVES this
   * document's own page and builds the client's in its place, which is how a
   * page's correspondence comes into existence — created, never matched. A
   * helper holding the old id would find nothing and say so as a crash.
   */
  const graph = () => doc.getPages()[0]!.sceneGraph;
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

    await send('c1', clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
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

    await send('c1', clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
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

    await send('c1', clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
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

    await send('c1', clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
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

    await send('c1', clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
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

    await send('c1', clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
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
    await send('c1', clientMessage('file.state', 's1', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
      observedAt: 1,
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 200, y: 100 } })],
      dropped: [],
    }));
    const after = doc.undo.undoStackLength;

    await send('c1', clientMessage('file.state', 's2', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
      observedAt: 2,
      // A design tool normalizes geometry, so the echo is not bit-identical.
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 199.999998, y: 100.000001 } })],
      dropped: [],
    }));

    expect(doc.undo.undoStackLength).toBe(after);
  });

  it('keeps the identity mapping on the Crystal side, out of the document', async () => {
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } })]);

    const paired = replies().find((message) => message?.kind === 'file.paired');
    expect(paired?.body).toMatchObject({ mapped: 1, document: { id: doc.id } });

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

    const paired = replies().find((message) => message?.kind === 'file.paired');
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
    const paired = replies().find((message) => message?.kind === 'file.paired');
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

    await send('c1', clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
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
        protocolVersion: LOCAL_API_PROTOCOL_VERSION,
        id: 'x',
        kind: 'document.execute',
        body: { command: 'anything' },
      }),
    );

    const error = replies().find((message) => message?.kind === 'session.error');
    expect(error?.body).toMatchObject({ code: 'UnknownMessageKind' });
  });

  it('survives the client closing and reopening on its stored session token, after a press', async () => {
    // The pairing survives the socket; the CARRY does not resume with it. A
    // returning client is rebound by the transport before it has said a word —
    // the pairing keeps its token and its memory of the client's file — so
    // without a press this whole chain would write a caller's content into the
    // open document with nobody having agreed to it. This is that rule end to
    // end, through the real bridge and a real workspace document rather than
    // against a fake, which is the only place the transport's own rebinding is
    // in the picture at all.
    await pair('c1', [observed('fig-1', { properties: { name: 'Hero' } })]);
    const welcome = replies().find((message) => message?.kind === 'session.welcome');
    const sessionToken = (welcome?.body as { sessionToken: string }).sessionToken;
    expect(sync.pairings()).toHaveLength(1);

    bridge.disconnect('c1');
    expect(sync.pairings()).toEqual([expect.objectContaining({ connected: false })]);

    // The plugin reopened, presented the token it stored, and did not re-pair.
    bridge.connect({ connectionId: 'c2', sessionToken, resumed: true });
    const reporting = () => clientMessage('file.state', 's', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
      observedAt: Date.now(),
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 77, y: 88 } })],
      dropped: [],
    });
    await send('c2', reporting());

    // Nothing yet. The pairing is right there and the token is good; what is
    // missing is a person.
    expect(built('Hero').components.transform).toMatchObject({ x: 0, y: 0 });
    expect(replies().at(-1)).toMatchObject({ kind: 'session.error', body: { code: 'NotReconnectable' } });

    // So it asks, and somebody presses.
    await send('c2', clientMessage('session.reconnect', 'r', {
      fileKey: 'figma-file-1',
      pages: CLIENT_PAGES,
      nodes: [observed('fig-1', { properties: { name: 'Hero', x: 77, y: 88 } })],
      dropped: [],
    }));
    expect(sync.returnRequests()).toHaveLength(1);
    await sync.decideReturn(sync.returnRequests()[0]!.requestId, true);

    // And now it carries, in one pass, exactly as it did before.
    await send('c2', reporting());

    expect(built('Hero').components.transform).toMatchObject({ x: 77, y: 88 });
    expect(replies().at(-1)?.kind).toBe('file.applied');
  });

  it('reports the undo entry under the label a designer will read', async () => {
    expect(SYNC_UNDO_LABEL).toBe('Sync from paired file');
  });
});

describe('canvas sync — both directions, with a client that cannot tell our writes apart', () => {
  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;
  let client: FakeCanvasClient;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-two-way-${Math.random().toString(36).slice(2)}`,
    });

    bridge = fakeLocalBridge();
    sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc }),
      records: canvasSyncRecordsFor(doc),
      host: { name: 'Crystal', version: 'test' },
    });
    await sync.start();

    client = fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      fileKey: 'client-file-1',
      fileName: 'Cover',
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

  /**
   * The scene graph of the page the pairing is ON, read live.
   *
   * Not the page id captured at setup: adopting the client REMOVES this
   * document's own page and builds the client's in its place, which is how a
   * page's correspondence comes into existence — created, never matched. A
   * helper holding the old id would find nothing and say so as a crash.
   */
  const graph = () => doc.getPages()[0]!.sceneGraph;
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

  it('says so when the CLIENT stops being able to read a node, instead of going quiet', async () => {
    // Mid-session, on the other side: a gradient with no neutral shape is
    // painted onto a node the pairing already carries. The client's own read
    // refuses it from then on.
    client.refuseToRead('fig-1', 'this gradient has no neutral reading');
    // Any change event touching it is enough to notice — the read is what
    // discovers the refusal, and the read only happens when something moves.
    await client.change('fig-1', { name: 'Hero' });
    await bridge.settle();

    expect(sync.pairings()[0]?.rejected.map((entry) => [entry.nodeKey, entry.reason])).toEqual([
      ['fig-1', 'UnreadableProperty'],
    ]);

    // Crystal keeps its counterpart: undescribable is not deleted.
    expect(built('Hero').id).toBeDefined();

    // And the pairing still works for everything else.
    await moveInCrystal('Badge', 77, 88);
    expect(client.position('fig-2')).toMatchObject({ x: expect.closeTo(77, 3), y: expect.closeTo(88, 3) });
  });

  it('does not un-hide a fill a designer hid, on a pass that said nothing about it', async () => {
    // The neutral Paint has no visibility flag, so a hidden fill and a visible
    // one read identically. That is a stated loss — the registry declares
    // `node.paintVisible` unavailable and the pairing names it — but a WRITE
    // that re-asserted `visible: true` would turn the loss into a change, and
    // un-hide something nobody touched.
    const heroId = built('Hero').id;
    await doc.atomic('Hide a fill', () => {
      graph().replaceCollectionItems(heroId, 'fills', [
        { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, opacity: 1, visible: false },
      ]);
    });
    await bridge.settle();

    // The other tool restyles the same node's fills. Nothing in the neutral
    // value it sends says anything about visibility.
    await client.change('fig-1', {
      fills: fillsOf({ type: 'solid', color: '#0000FF' }),
    });
    await bridge.settle();

    const fills = built('Hero').components.fills?.fills ?? [];
    expect(fills).toHaveLength(1);
    expect(fills[0]?.visible).toBe(false);
    expect(fills[0]?.paint).toMatchObject({ type: 'solid' });
  });

  it('keeps a hidden fill hidden when the far side REORDERS the set, not just when it restyles it', async () => {
    // Position is not identity. Matching on index alone lands a hidden fill's
    // flag on its neighbour the moment the two paints swap places — which turns
    // the stated loss into a silent change, the exact thing the write-side rule
    // exists to prevent.
    const red = { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } };
    const blue = { type: 'solid' as const, color: { r: 0, g: 0, b: 1, a: 1 } };
    const heroId = built('Hero').id;
    await doc.atomic('Two fills, the blue one hidden', () => {
      graph().replaceCollectionItems(heroId, 'fills', [
        { paint: red, opacity: 1, visible: true },
        { paint: blue, opacity: 1, visible: false },
      ]);
    });
    await bridge.settle();

    // The other tool puts blue in front. Nothing it sent says anything about
    // visibility — the neutral paint has no room for it.
    await client.change('fig-1', {
      fills: fillsOf({ type: 'solid', color: '#0000FF' }, { type: 'solid', color: '#FF0000' }),
    });
    await bridge.settle();

    const fills = built('Hero').components.fills?.fills ?? [];
    expect(fills).toHaveLength(2);
    // Blue is still the hidden one, wherever it now sits.
    expect(fills[0]?.visible).toBe(false);
    expect(fills[1]?.visible).toBe(true);
  });

  it('leaves a fill the node never had visible, rather than borrowing a neighbour\'s flag', async () => {
    const heroId = built('Hero').id;
    await doc.atomic('One hidden fill', () => {
      graph().replaceCollectionItems(heroId, 'fills', [
        { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, opacity: 1, visible: false },
      ]);
    });
    await bridge.settle();

    // A second fill arrives in front of it. A new fill is visible; the one that
    // was already hidden stays hidden.
    await client.change('fig-1', {
      fills: fillsOf({ type: 'solid', color: '#00FF00' }, { type: 'solid', color: '#FF0000' }),
    });
    await bridge.settle();

    const fills = built('Hero').components.fills?.fills ?? [];
    expect(fills.map((fill) => fill.visible)).toEqual([true, false]);
  });

  it('says once that per-paint visibility does not cross, rather than leaving it to be found', async () => {
    expect(sync.pairings()[0]?.cutProperties.map((cut) => cut.property)).toContain('paintVisibility');
  });

  it('costs one VALUE, not the node and not the pairing, when Crystal holds a fill it cannot read', async () => {
    // An angular gradient has no neutral paint — `convertPaintToNeutral` says
    // so with a typed `Unavailable` rather than inventing one. That refusal
    // used to escape `readPage`, get swallowed by the bridge's frame catch, and
    // stop sync in BOTH directions with nothing on screen to explain it.
    //
    // It then cost the whole NODE, which was better and still wrong: a frame
    // carrying one swirl is still that frame, and dropping it takes everything
    // inside it away over a value nobody asked about. CRY-164 drew the same
    // distinction here that the figma side already had — a typed capability
    // refusal costs the value and is named, anything else still drops the
    // node.
    const heroId = built('Hero').id;
    await doc.atomic('Paint a swirl', () => {
      graph().replaceCollectionItems(heroId, 'fills', [
        {
          paint: {
            type: 'angular-gradient',
            center: { x: 0.5, y: 0.5 },
            angle: 0,
            stops: [
              { id: 's1', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 's2', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ]);
    });
    await bridge.settle();

    // The NODE crosses. The one value does not, and it is named against the
    // element it happened to — which is what keeps "this frame has no fill"
    // apart from "this frame has one we could not describe".
    expect(sync.pairings()[0]?.rejected ?? []).toEqual([]);
    const unreadable = sync.pairings()[0]?.unreadableValues ?? [];
    expect(unreadable.map((entry) => [entry.name, entry.property])).toEqual([['Hero', 'fills']]);
    expect(unreadable[0]?.detail).toContain('angular-gradient');

    // Its counterpart is NOT deleted for being undescribable.
    expect(client.has('fig-1')).toBe(true);

    // And the pairing is still alive in both directions afterwards.
    await moveInCrystal('Badge', 640, 480);
    expect(client.position('fig-2')).toMatchObject({ x: expect.closeTo(640, 3), y: expect.closeTo(480, 3) });

    await client.drag('fig-2', 12, 34);
    await bridge.settle();
    expect(nodeAt('Badge')).toMatchObject({ x: expect.closeTo(12, 3), y: expect.closeTo(34, 3) });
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
      .flatMap((message) => (message?.kind === 'file.write' ? message.body.operations : []));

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

/**
 * This suite deliberately builds a LARGE document — 150 uses of one component,
 * into a real `WorkspaceDoc`, once per test — because the criterion it exists to
 * prove is about what happens when an edit fans out across many nodes, and a
 * handful of instances would not be evidence of that. It is therefore genuinely
 * slow, and its timeout says so rather than leaving it to fail under load beside
 * the rest of the suite.
 */
const FAN_OUT_TIMEOUT_MS = 90_000;

describe('canvas sync — a design system, and the fan-out an edit to one causes', () => {
  /** How many places the component is used. Large enough that N-per-edit shows. */
  const USES = 150;

  let doc: WorkspaceDoc;
  let bridge: FakeLocalBridge;
  let sync: ReturnType<typeof createCanvasSyncBridge>;
  let client: FakeCanvasClient;

  /** A set, one variant of it, and `USES` instances — as a client reports them. */
  const designSystem = (): Record<string, Partial<ClientNode>> => {
    const nodes: Record<string, Partial<ClientNode>> = {
      'fig-set': { kind: 'componentSet', index: 0, properties: { name: 'Button', x: 0, y: 0 } },
      'fig-variant': {
        kind: 'component',
        parentKey: 'fig-set',
        index: 0,
        properties: { name: 'Size=Large', x: 0, y: 0, variantProperties: { Size: 'Large' } },
      },
    };
    for (let at = 0; at < USES; at += 1) {
      nodes[`fig-use-${at}`] = {
        kind: 'instance',
        componentKey: 'fig-variant',
        index: at + 1,
        properties: { name: `Use ${at}`, x: at * 10, y: 400 },
      };
    }
    return nodes;
  };

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-components-${Math.random().toString(36).slice(2)}`,
    });

    bridge = fakeLocalBridge();
    sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc }),
      records: canvasSyncRecordsFor(doc),
      host: { name: 'Crystal', version: 'test' },
    });
    await sync.start();

    client = fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      fileKey: 'client-file-1',
      fileName: 'Cover',
      pageKey: 'client-page-1',
      pageName: 'Cover',
      nodes: designSystem(),
    });
    await client.pair('client');
    await bridge.settle();
  }, FAN_OUT_TIMEOUT_MS);

  afterEach(async () => {
    await sync.stop();
    await doc.destroy();
  }, FAN_OUT_TIMEOUT_MS);

  /**
   * The scene graph of the page the pairing is ON, read live.
   *
   * Not the page id captured at setup: adopting the client REMOVES this
   * document's own page and builds the client's in its place, which is how a
   * page's correspondence comes into existence — created, never matched. A
   * helper holding the old id would find nothing and say so as a crash.
   */
  const graph = () => doc.getPages()[0]!.sceneGraph;
  const nodesNamed = (name: string): BaseNode[] =>
    [...graph().getAllNodes().values()].filter((node) => node.name === name);
  const built = (name: string): BaseNode => nodesNamed(name)[0]!;
  const instances = (): BaseNode[] =>
    [...graph().getAllNodes().values()].filter((node) => node.components.instance !== undefined);

  const writesSince = (from: number) =>
    bridge.sent
      .slice(from)
      .map(({ frame }) => parseHostFrame(frame))
      .flatMap((message) => (message?.kind === 'file.write' ? message.body.operations : []));

  it('builds the whole design system into the document, bound and shaped', () => {
    const set = built('Button');
    expect(set.components.componentSet).toBeDefined();

    const variant = built('Size=Large');
    expect(variant.components.componentVariant).toBeDefined();
    // The variant's coordinates landed under an axis the SET now carries, keyed
    // by the name the designer typed rather than by anyone's minted id.
    const axes = set.components.componentSet!.variantAxes;
    expect(axes.map((axis) => axis.name)).toEqual(['Size']);
    expect(variant.components.componentVariant!.coordinates[axes[0]!.id]).toBe('Large');

    // Every instance exists, and every one of them is bound to that variant.
    expect(instances()).toHaveLength(USES);
    for (const instance of instances()) {
      expect(instance.components.instance).toMatchObject({ componentSetId: set.id, variantId: variant.id });
    }
  }, FAN_OUT_TIMEOUT_MS);

  it('never carries an instance sublayer, because an instance has none of its own', () => {
    // Crystal resolves an instance's content from its component rather than
    // materializing it, so `getChildIds` on one is empty and the port's walk has
    // nothing to descend into. The rule is asserted, not assumed.
    for (const instance of instances()) {
      expect(graph().getChildIds(instance.id)).toEqual([]);
    }
  }, FAN_OUT_TIMEOUT_MS);

  it('answers an edit to a component used 150 times with exactly one operation', async () => {
    const before = bridge.sent.length;
    const variant = built('Size=Large');

    await doc.atomic('Rename the variant', () => {
      graph().updateNode(variant.id, { name: 'Size=Huge' });
    });
    await bridge.settle();

    const operations = writesSince(before);
    // ONE node changed, so ONE operation — not one per place it is used.
    expect(operations).toEqual([
      { kind: 'update', nodeKey: expect.any(String), properties: { name: 'Size=Huge' } },
    ]);
    // …and not one of the 150 instances is named in it.
    const instanceKeys = new Set(client.keys().filter((key) => key.startsWith('fig-use-')));
    expect(instanceKeys.size).toBe(USES);
    for (const operation of operations) {
      const named = operation.kind === 'create' ? operation.ref : operation.nodeKey;
      expect(instanceKeys.has(named)).toBe(false);
    }
  }, FAN_OUT_TIMEOUT_MS);

  it('stays quiet after the fan-out, rather than answering itself', async () => {
    await doc.atomic('Rename the variant', () => {
      graph().updateNode(built('Size=Large').id, { name: 'Size=Huge' });
    });
    await bridge.settle();

    const afterEdit = bridge.sent.length;
    const undoAfterEdit = doc.undo.undoStackLength;
    await bridge.settle();
    await bridge.settle();
    await bridge.settle();

    expect(bridge.sent.length).toBe(afterEdit);
    expect(doc.undo.undoStackLength).toBe(undoAfterEdit);
    expect(sync.pairings()[0]?.pendingClientOperations).toEqual([]);
  }, FAN_OUT_TIMEOUT_MS);

  it('does not take a fan-out reported back as news, however many nodes it names', async () => {
    // The adversarial version. A client that resolved each instance against its
    // component would announce all 150 of them as changed for one edit. Figma
    // deliberately does not — and this proves that even if one did, nothing
    // comes back: the values it reports are the values Crystal already holds.
    await doc.atomic('Rename the variant', () => {
      graph().updateNode(built('Size=Large').id, { name: 'Size=Huge' });
    });
    await bridge.settle();

    const before = bridge.sent.length;
    const undoBefore = doc.undo.undoStackLength;

    await client.announceAll();
    await bridge.settle();
    await bridge.settle();

    // Not one operation, and not one further undo entry on the Crystal side.
    expect(writesSince(before)).toEqual([]);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  }, FAN_OUT_TIMEOUT_MS);

  it('carries a typed component property both ways, under the name a designer typed', async () => {
    const before = bridge.sent.length;
    await client.change('fig-use-3', { componentProperties: { Label: { type: 'text', value: 'Publish' } } });
    await bridge.settle();

    const set = built('Button');
    const definitions = set.components.componentPropertyDefs?.definitions ?? [];
    expect(definitions.map((definition) => [definition.name, definition.type])).toEqual([['Label', 'text']]);

    const instance = [...graph().getAllNodes().values()].find((node) => node.name === 'Use 3')!;
    expect(instance.components.componentProperties?.values[definitions[0]!.id]).toBe('Publish');

    // And it does not bounce back out as a change of our own.
    const after = bridge.sent.length;
    await bridge.settle();
    expect(bridge.sent.length).toBe(after);
    expect(writesSince(before).filter((operation) => operation.kind === 'update')).toEqual([]);
  }, FAN_OUT_TIMEOUT_MS);

  it('deletes a component without leaving an orphaned instance behind', async () => {
    const set = built('Button');
    const variant = built('Size=Large');

    // The deletion comes from the OTHER tool, which is the direction this port
    // owns: a plain remove here would leave 150 instances pointing at nothing.
    await client.destroy('fig-set');
    await bridge.settle();

    // Crystal's own rule ran. The set and its variant are gone, the 150 uses
    // are STILL THERE — as ordinary frames carrying the design they had — and
    // not one of them still points at something that no longer exists.
    const remaining = [...graph().getAllNodes().values()];
    expect(remaining).toHaveLength(USES);
    for (const node of remaining) {
      expect(node.components.instance).toBeUndefined();
      expect(node.components.componentSet).toBeUndefined();
      expect(node.components.componentVariant).toBeUndefined();
    }
    expect(graph().getNode(set.id)).toBeUndefined();
    expect(graph().getNode(variant.id)).toBeUndefined();

    // And the pairing SAYS the uses have stopped being instances, rather than
    // letting them go quiet.
    expect(sync.pairings()[0]?.rejected.some((entry) => entry.reason === 'UnboundInstance')).toBe(true);
  }, FAN_OUT_TIMEOUT_MS);
});
