/**
 * The Crystal half of canvas sync: pairings, the identity mapping, and the walk
 * from a validated protocol frame to one labeled document action.
 *
 * Crystal reconciles, so Crystal holds the state. The client is a reader and a
 * writer, never a decider — it reports what it sees and applies what it is told.
 * Concretely that means the identity mapping lives HERE, keyed by the client's
 * node id, and nothing is ever written into the client's file.
 *
 * The session owns no socket. It is handed frames and hands frames back, so the
 * whole chain is drivable by a fake client in a test.
 */

import {
  hostMessage,
  parseClientFrame,
  type ClientMessage,
  type HostMessage,
  type LocalApiErrorCode,
  type ObservedNode,
  type RejectedNode,
} from '../protocol';
import {
  EMPTY_BASELINE,
  reconcile,
  SUPPORTED_NODE_KINDS,
  type SyncBaseline,
  type SyncNodeState,
  type SyncOperation,
} from '../reconcile';
import type { SyncDocumentNode, SyncDocumentPort } from './documentPort';

/** The undo entry one incoming frame produces on the Crystal side. */
export const SYNC_UNDO_LABEL = 'Sync from paired page';

export interface CanvasSyncHostIdentity {
  readonly name: string;
  readonly version: string;
}

export interface CanvasSyncSessionOptions {
  readonly document: SyncDocumentPort;
  readonly host: CanvasSyncHostIdentity;
  /** Crystal's clock, injected so a test can make a tie deterministic. */
  readonly now?: () => number;
}

/** One paired client page, as the product surfaces it. */
export interface CanvasSyncPairingStatus {
  readonly sessionToken: string;
  readonly pageKey: string;
  readonly pageName: string;
  readonly documentPageId: string;
  readonly mappedNodes: number;
  readonly connected: boolean;
  /**
   * Reverse-direction operations the reconciler produced and this build does not
   * send yet. Surfaced rather than dropped so "nothing happened" is never a lie.
   */
  readonly deferredClientOperations: readonly SyncOperation[];
}

export interface CanvasSyncSession {
  /** A connection authenticated by the bridge and carrying `sessionToken`. */
  open(connectionId: string, sessionToken: string): void;
  /** One inbound frame. Returns the frames to send back on the same connection. */
  receive(connectionId: string, frame: unknown): Promise<readonly HostMessage[]>;
  close(connectionId: string): void;
  pairings(): readonly CanvasSyncPairingStatus[];
}

interface Pairing {
  readonly pageKey: string;
  readonly pageName: string;
  readonly documentPageId: string;
  /** Client node id → Crystal node id. The mapping the parent spec puts on this side. */
  readonly mapping: Map<string, string>;
  baseline: SyncBaseline;
  deferredClientOperations: readonly SyncOperation[];
}

function toRejected(nodeKey: string, node: ObservedNode | undefined, reason: RejectedNode['reason']): RejectedNode {
  return { nodeKey, name: node?.name ?? '', kind: node?.kind ?? '', reason };
}

/**
 * Build the identity mapping once, at pairing time, by matching supported nodes
 * on their name.
 *
 * A name is the only thing the two documents already share, so it is what the
 * tracer bootstraps from. It is deliberately strict: a name that is not unique
 * on one of the two sides is ambiguous and is refused rather than guessed. Once
 * bound the mapping is authoritative, so a later rename breaks nothing.
 *
 * The consequence, stated plainly because neither the ticket nor the spec picks
 * a bootstrap: a client node moves its Crystal counterpart only when a page-level
 * element of a supported kind already carries the same name. Everything else is
 * reported as `UnmappedNode` rather than guessed at or created.
 *
 * TODO: a durable, name-independent bootstrap — and a way to bind a pair by
 * hand — is later ticket work. This mapping lives for as long as the pairing
 * does, and a Crystal restart drops it with the rest of the session state.
 */
function buildMapping(
  clientNodes: readonly ObservedNode[],
  documentNodes: readonly SyncDocumentNode[],
): { mapping: Map<string, string>; rejected: RejectedNode[] } {
  const mapping = new Map<string, string>();
  const rejected: RejectedNode[] = [];

  const documentByName = new Map<string, SyncDocumentNode | null>();
  for (const node of documentNodes) {
    if (!SUPPORTED_NODE_KINDS.has(node.kind)) continue;
    documentByName.set(node.name, documentByName.has(node.name) ? null : node);
  }

  const clientNameCounts = new Map<string, number>();
  for (const node of clientNodes) {
    if (!SUPPORTED_NODE_KINDS.has(node.kind)) continue;
    clientNameCounts.set(node.name, (clientNameCounts.get(node.name) ?? 0) + 1);
  }

  for (const node of clientNodes) {
    if (!SUPPORTED_NODE_KINDS.has(node.kind)) {
      rejected.push(toRejected(node.nodeKey, node, 'UnsupportedNodeKind'));
      continue;
    }
    if ((clientNameCounts.get(node.name) ?? 0) > 1) {
      rejected.push(toRejected(node.nodeKey, node, 'AmbiguousName'));
      continue;
    }
    const match = documentByName.get(node.name);
    if (match === undefined) {
      rejected.push(toRejected(node.nodeKey, node, 'UnmappedNode'));
      continue;
    }
    if (match === null) {
      rejected.push(toRejected(node.nodeKey, node, 'AmbiguousName'));
      continue;
    }
    mapping.set(node.nodeKey, match.id);
  }

  return { mapping, rejected };
}

export function createCanvasSyncSession(options: CanvasSyncSessionOptions): CanvasSyncSession {
  const now = options.now ?? (() => Date.now());
  const pairings = new Map<string, Pairing>();
  const connections = new Map<string, string>();
  /**
   * One frame at a time per pairing.
   *
   * Handling a frame reads the document, decides, and then awaits the write. Two
   * frames in flight would both read the state before either wrote it — a lost
   * update, and two undo entries where the user made one edit. A transport is
   * free to hand frames over as fast as they arrive; ordering them is this
   * session's job, not the transport's.
   */
  const queues = new Map<string, Promise<unknown>>();

  const serialize = async <T>(sessionToken: string, task: () => Promise<T>): Promise<T> => {
    const queued = (queues.get(sessionToken) ?? Promise.resolve()).then(task, task);
    // A failed frame must not wedge the queue behind a rejected promise.
    queues.set(sessionToken, queued.catch(() => undefined));
    return queued;
  };

  const error = (id: string, code: LocalApiErrorCode, message: string): HostMessage[] => [
    hostMessage('session.error', id, { code, message }),
  ];

  /**
   * Crystal's page, relabelled with the client's node keys. Only mapped nodes
   * appear, because an unmapped node has no counterpart to compare against.
   */
  const documentStateFor = (pairing: Pairing): SyncNodeState[] => {
    const byId = new Map(options.document.readPage(pairing.documentPageId).map((node) => [node.id, node]));
    const state: SyncNodeState[] = [];
    for (const [nodeKey, nodeId] of pairing.mapping) {
      const node = byId.get(nodeId);
      if (node === undefined) continue;
      state.push({ nodeKey, kind: node.kind, name: node.name, x: node.x, y: node.y });
    }
    return state;
  };

  const handlePair = (sessionToken: string, message: Extract<ClientMessage, { kind: 'page.pair' }>): HostMessage[] => {
    const page = options.document.activePage();
    if (page === null) {
      return error(message.id, 'NoDocumentPage', 'Crystal has no page open to pair with.');
    }

    const { mapping, rejected } = buildMapping(message.body.nodes, options.document.readPage(page.id));
    const pairing: Pairing = {
      pageKey: message.body.pageKey,
      pageName: message.body.pageName,
      documentPageId: page.id,
      mapping,
      baseline: EMPTY_BASELINE,
      deferredClientOperations: [],
    };
    // The baseline starts at what Crystal holds. Without it every node would
    // look changed on BOTH sides at the first report, which is not a conflict —
    // it is simply the moment before anything has happened. Seeding it here
    // means the first real edit on either side is the first thing that moves.
    pairing.baseline = { nodes: documentStateFor(pairing) };
    pairings.set(sessionToken, pairing);

    return [
      hostMessage('page.paired', message.id, {
        pageKey: pairing.pageKey,
        documentPage: { id: page.id, name: page.name },
        mapped: mapping.size,
        rejected,
      }),
    ];
  };

  const handleState = async (
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'page.state' }>,
  ): Promise<HostMessage[]> => {
    const pairing = pairings.get(sessionToken);
    if (pairing === undefined) {
      return error(message.id, 'NotPaired', 'Pair a page before reporting its state.');
    }
    if (pairing.pageKey !== message.body.pageKey) {
      return error(message.id, 'PageMismatch', 'That page is not the one this session paired.');
    }

    const clientNodes: SyncNodeState[] = message.body.nodes.map((node) => ({
      nodeKey: node.nodeKey,
      kind: node.kind,
      name: node.name,
      x: node.x,
      y: node.y,
    }));

    const result = reconcile({
      baseline: pairing.baseline,
      client: { observedAt: message.body.observedAt, nodes: clientNodes },
      // TODO: this is when the document was READ, not when it last changed, so a
      // genuine simultaneous edit resolves toward Crystal. It only matters once
      // the reverse direction is wired — CRY-160 — which is where a real
      // change time comes from.
      document: { observedAt: now(), nodes: documentStateFor(pairing) },
    });

    const moves = result.document.flatMap((operation) => {
      const nodeId = pairing.mapping.get(operation.nodeKey);
      return nodeId === undefined ? [] : [{ nodeId, x: operation.x, y: operation.y }];
    });
    if (moves.length > 0) {
      await options.document.applyMoves(pairing.documentPageId, SYNC_UNDO_LABEL, moves);
    }

    pairing.baseline = result.baseline;
    // TODO: the reverse direction — sending these back to the client — is
    // CRY-160's echo-suppression work. Held rather than discarded so the product
    // can say that something is pending instead of showing nothing.
    pairing.deferredClientOperations = result.client;

    return [
      hostMessage('page.applied', message.id, {
        pageKey: pairing.pageKey,
        applied: moves.length,
        rejected: result.rejected.map((rejection) => ({
          nodeKey: rejection.nodeKey,
          name: rejection.name,
          kind: rejection.kind,
          reason: rejection.reason,
        })),
      }),
    ];
  };

  return {
    open(connectionId, sessionToken) {
      connections.set(connectionId, sessionToken);
    },

    async receive(connectionId, frame) {
      const sessionToken = connections.get(connectionId);
      if (sessionToken === undefined) {
        // The bridge authenticates before it forwards, so this can only be a
        // frame from a connection this session never saw opened.
        return error('', 'NotPaired', 'This connection has not been opened on the bridge.');
      }

      const parsed = parseClientFrame(frame);
      if (!parsed.ok) return error(parsed.id ?? '', parsed.code, parsed.detail);
      const message = parsed.message;

      return serialize(sessionToken, async () => {
        switch (message.kind) {
          case 'session.hello':
            return [
              hostMessage('session.welcome', message.id, {
                protocolVersion: message.protocolVersion,
                sessionToken,
                host: options.host,
              }),
            ];
          case 'page.pair':
            return handlePair(sessionToken, message);
          case 'page.state':
            return handleState(sessionToken, message);
        }
      });
    },

    close(connectionId) {
      connections.delete(connectionId);
    },

    pairings() {
      const connected = new Set(connections.values());
      return [...pairings].map(([sessionToken, pairing]) => ({
        sessionToken,
        pageKey: pairing.pageKey,
        pageName: pairing.pageName,
        documentPageId: pairing.documentPageId,
        mappedNodes: pairing.mapping.size,
        connected: connected.has(sessionToken),
        deferredClientOperations: pairing.deferredClientOperations,
      }));
    },
  };
}
