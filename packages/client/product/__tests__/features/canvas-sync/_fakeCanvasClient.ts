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
  absorbChanges,
  materializePage,
  noteWrite,
  type ObservedChange,
  type PageMirror,
  type PageReader,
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
  /**
   * How far ahead of this machine's clock this client's hand is, in ms.
   *
   * Both applications run on one machine — the bridge is loopback only — so the
   * two clocks ARE one clock, and a test that wants a hand to be unambiguously
   * later says so here rather than inventing a clock of its own.
   */
  readonly clock: { skew: number };
  /** Make this client's document refuse every write, the way a locked node does. */
  refuseWrites(): void;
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
  const clock = { skew: 0 };
  let refusing = false;
  const observedNow = (): number => Date.now() + clock.skew;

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

  const sendState = async (observedAt: number): Promise<void> => {
    await send(
      encodeFrame(clientMessage('page.state', `client-${++frameCounter}`, {
        pageKey: mirror.pageKey,
        observedAt,
        nodes: mirror.nodes,
      })),
      'page.state',
    );
  };

  const reader: PageReader = {
    readPage: async () => ({ pageKey: options.pageKey, nodes: wholePage() }),
    readNodes: async (nodeKeys) => nodeKeys.filter((key) => nodes.has(key)).map(observed),
  };

  /**
   * The SHIPPED decision, not a restatement of it: `absorbChanges` is the same
   * function the Figma client calls. This file supplies the two reads and the
   * socket, which is all a client is.
   */
  const reportIfChanged = async (changes: readonly ObservedChange[], observedAt: number): Promise<void> => {
    if (!paired) return;
    const update = await absorbChanges(mirror, changes, reader);
    mirror = update.mirror;
    if (update.changed) await sendState(observedAt);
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
      if (refusing) {
        rejected.push({ nodeKey: operation.nodeKey, name: node.name, kind: node.kind, reason: 'WriteRefused' });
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
        observedAt: observedNow(),
        applied: applicable.length,
        rejected,
        nodes: mirror.nodes,
      })),
      'page.written',
    );

    // The host announces our write too, and cannot say it was ours. This is the
    // event the filter exists for.
    await reportIfChanged(
      applicable.map((operation) => ({
        kind: 'properties' as const,
        nodeKey: operation.nodeKey,
        properties: ['x', 'y'],
      })),
      observedNow(),
    );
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
    refuseWrites() {
      refusing = true;
    },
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
      // Stamped when the hand moved, not when the frame goes — the same rule
      // the shipped client follows, and the one that makes a tie mean anything.
      const observedAt = observedNow();
      await reportIfChanged([{ kind: 'properties', nodeKey, properties: ['x', 'y'] }], observedAt);
    },
  };
}
