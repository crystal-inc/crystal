/**
 * A design tool with the GUI and the socket taken out.
 *
 * Everything that makes the echo problem hard is kept:
 *
 * - it announces EVERY change to its document, including the ones Crystal made
 *   through the connection it is reporting on, and cannot say which is which;
 * - it normalizes geometry, so a written `100` reads back as `99.99999`;
 * - it decides what to report using the REAL `@repo/canvas-sync/observe` filter
 *   and the real protocol, so a test that ends quiet is evidence about the
 *   shipped filter rather than about this file.
 *
 * What is faked is the socket and the document. What is under test is the pair
 * of filters — the client's mirror and Crystal's baseline — meeting each other.
 */

import {
  clientMessage,
  encodeFrame,
  parseHostFrame,
  type ObservedNode,
  type PageOperation,
  type RejectedNode,
} from '@repo/canvas-sync/protocol';
import {
  materializePage,
  noteWrite,
  patchMirror,
  planPageRead,
  replaceMirror,
  type ObservedChange,
  type PageMirror,
} from '@repo/canvas-sync/observe';
import type { FakeLocalBridge } from './_fakeLocalBridge';

interface ClientNode {
  kind: string;
  name: string;
  x: number;
  y: number;
}

export interface FakeCanvasClient {
  /** Announce this page to Crystal and become its paired client. */
  pair(): Promise<void>;
  /** A person dragging a node in the other tool. */
  drag(nodeKey: string, x: number, y: number): Promise<void>;
  position(nodeKey: string): { x: number; y: number };
  /** Frames this client put on the wire, by kind. */
  readonly sentKinds: string[];
  readonly clock: { now: number };
}

/**
 * A design tool's transform matrix, in one line.
 *
 * Placement is stored as a matrix and read back out of it, so what comes back
 * is never bit-identical to what went in. This is the whole reason a tolerance
 * exists, and a fake that stored numbers faithfully would make every echo test
 * pass for the wrong reason.
 */
const normalize = (value: number): number => value - 0.0000021;

export function fakeCanvasClient(options: {
  bridge: FakeLocalBridge;
  connectionId: string;
  pageKey: string;
  pageName: string;
  nodes: Record<string, ClientNode>;
}): FakeCanvasClient {
  const nodes = new Map<string, ClientNode>(Object.entries(options.nodes).map(([key, node]) => [key, { ...node }]));
  const sentKinds: string[] = [];
  const clock = { now: 1_000 };

  let mirror: PageMirror = materializePage(options.pageKey, []);
  let paired = false;
  let frameCounter = 0;

  const observed = (nodeKey: string): ObservedNode => {
    const node = nodes.get(nodeKey)!;
    return { nodeKey, kind: node.kind, name: node.name, x: node.x, y: node.y };
  };

  const wholePage = (): ObservedNode[] => [...nodes.keys()].map(observed);

  const send = async (frame: string, kind: string): Promise<void> => {
    sentKinds.push(kind);
    await options.bridge.deliver(options.connectionId, frame);
  };

  const sendState = async (): Promise<void> => {
    await send(
      encodeFrame(clientMessage('page.state', `client-${++frameCounter}`, {
        pageKey: mirror.pageKey,
        observedAt: (clock.now += 1),
        nodes: mirror.nodes,
      })),
      'page.state',
    );
  };

  /** Exactly what the shipped client does with a batch of announcements. */
  const digest = async (changes: readonly ObservedChange[]): Promise<void> => {
    if (!paired) return;
    const plan = planPageRead(changes, mirror);
    if (plan.kind === 'none') return;

    const update = plan.kind === 'page'
      ? replaceMirror(mirror, options.pageKey, wholePage())
      : patchMirror(mirror, plan.nodeKeys.map(observed));
    mirror = update.mirror;
    if (update.changed) await sendState();
  };

  const applyWrite = async (pageKey: string, operations: readonly PageOperation[]): Promise<void> => {
    if (!paired || pageKey !== mirror.pageKey) return;

    const rejected: RejectedNode[] = [];
    const applicable: PageOperation[] = [];
    for (const operation of operations) {
      const node = nodes.get(operation.nodeKey);
      if (node === undefined) {
        rejected.push({ nodeKey: operation.nodeKey, name: '', kind: '', reason: 'UnmappedNode' });
        continue;
      }
      // Through the matrix on the way in, exactly like the real thing.
      node.x = normalize(operation.x);
      node.y = normalize(operation.y);
      applicable.push(operation);
    }
    if (applicable.length > 0) mirror = noteWrite(mirror, applicable);

    await send(
      encodeFrame(clientMessage('page.written', `client-${++frameCounter}`, {
        pageKey: mirror.pageKey,
        observedAt: (clock.now += 1),
        applied: applicable.length,
        rejected,
        nodes: mirror.nodes,
      })),
      'page.written',
    );

    // The host announces our write too, and cannot say it was ours. This is the
    // event the filter exists for.
    await digest(applicable.map((operation) => ({
      kind: 'properties' as const,
      nodeKey: operation.nodeKey,
      properties: ['x', 'y'],
    })));
  };

  options.bridge.onSent(({ connectionId, frame }) => {
    if (connectionId !== options.connectionId) return;
    const message = parseHostFrame(frame);
    if (message === null) return;
    if (message.kind === 'page.paired') paired = true;
    if (message.kind === 'page.write') void applyWrite(message.body.pageKey, message.body.operations);
  });

  return {
    sentKinds,
    clock,
    position(nodeKey) {
      const node = nodes.get(nodeKey)!;
      return { x: node.x, y: node.y };
    },
    async pair() {
      options.bridge.connect({ connectionId: options.connectionId, origin: 'null' });
      await send(
        encodeFrame(clientMessage('session.hello', `client-${++frameCounter}`, {
          client: { name: 'fake-canvas-client', version: '1.0.0' },
        })),
        'session.hello',
      );
      mirror = materializePage(options.pageKey, wholePage());
      await send(
        encodeFrame(clientMessage('page.pair', `client-${++frameCounter}`, {
          pageKey: options.pageKey,
          pageName: options.pageName,
          nodes: mirror.nodes,
        })),
        'page.pair',
      );
    },
    async drag(nodeKey, x, y) {
      const node = nodes.get(nodeKey);
      if (node === undefined) return;
      node.x = normalize(x);
      node.y = normalize(y);
      await digest([{ kind: 'properties', nodeKey, properties: ['x', 'y'] }]);
    },
  };
}
