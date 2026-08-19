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
  type PageOperation,
  type RejectedNode,
} from '../protocol';
import {
  EMPTY_BASELINE,
  reconcile,
  SUPPORTED_NODE_KINDS,
  type SyncBaseline,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageState,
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
  /**
   * Push a frame the client did not ask for.
   *
   * The reverse direction is the only unprompted traffic this API has: a change
   * a person makes in Crystal has no inbound frame to answer. Fire and forget,
   * like the rest of the relay — whether there is anyone to send TO is the
   * session's own bookkeeping, not the transport's.
   */
  readonly send: (connectionId: string, message: HostMessage) => void;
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
   * Reverse-direction operations sent and not yet acknowledged, or waiting for a
   * connection to send them on. Empty is the resting state; anything else means
   * the two pages are not equal yet.
   */
  readonly pendingClientOperations: readonly SyncOperation[];
}

export interface CanvasSyncSession {
  /** A connection authenticated by the bridge and carrying `sessionToken`. */
  open(connectionId: string, sessionToken: string): void;
  /** One inbound frame. Returns the frames to send back on the same connection. */
  receive(connectionId: string, frame: unknown): Promise<readonly HostMessage[]>;
  close(connectionId: string): void;
  pairings(): readonly CanvasSyncPairingStatus[];
  /** Stop watching every paired document page. Pairings themselves are kept. */
  dispose(): void;
}

interface Pairing {
  readonly pageKey: string;
  readonly pageName: string;
  readonly documentPageId: string;
  /** Client node id → Crystal node id. The mapping the parent spec puts on this side. */
  readonly mapping: Map<string, string>;
  baseline: SyncBaseline;
  /**
   * The client's page as Crystal last knew it — Crystal's own mirror of the far
   * side. A change made HERE has no inbound frame to compare against, so without
   * it the reverse direction would have nothing to reconcile with.
   */
  clientState: SyncPageState;
  /** When this page last moved. Not when it was last read — those differ. */
  documentChangedAt: number;
  pendingClientOperations: readonly SyncOperation[];
  /**
   * Nodes the client said it could not write.
   *
   * Without this the reverse direction has a second way to never go quiet: the
   * refusal report is itself a page state, reconciling it produces the same
   * operation again, sending it earns the same refusal, and round it goes. A
   * refusal is remembered until something new happens — a fresh change on
   * either side — and the operations stay visibly pending in the meantime.
   */
  readonly refusedByClient: Set<string>;
  /** The connection this pairing is reachable on, or `null` while it is away. */
  connectionId: string | null;
  unobserve: () => void;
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

  /** Correlation ids for the frames nobody asked for. */
  let hostFrameCounter = 0;
  const nextHostFrameId = (): string => `host-${++hostFrameCounter}`;

  const connectionFor = (sessionToken: string): string | null => {
    for (const [connectionId, token] of connections) {
      if (token === sessionToken) return connectionId;
    }
    return null;
  };

  const toNodeStates = (nodes: readonly ObservedNode[]): SyncNodeState[] =>
    nodes.map((node) => ({ nodeKey: node.nodeKey, kind: node.kind, name: node.name, x: node.x, y: node.y }));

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

  const toPageOperations = (operations: readonly SyncOperation[]): PageOperation[] =>
    operations.map((operation) => ({
      kind: 'move' as const,
      nodeKey: operation.nodeKey,
      x: operation.x,
      y: operation.y,
    }));

  /**
   * Ask the client to make these changes.
   *
   * A pairing with nobody on it simply keeps them pending: the baseline has not
   * moved, so the next reconcile — after the client comes back and says where it
   * is — produces the same operations again.
   */
  const sendWrite = (pairing: Pairing, operations: readonly SyncOperation[]): void => {
    if (pairing.connectionId === null) return;
    options.send(
      pairing.connectionId,
      hostMessage('page.write', nextHostFrameId(), {
        pageKey: pairing.pageKey,
        operations: toPageOperations(operations),
      }),
    );
  };

  /**
   * Reconcile one pairing against the client page Crystal currently believes in,
   * apply what belongs here and send what belongs there.
   *
   * BOTH directions come through this one function on purpose. An inbound frame
   * and a change made in Crystal are the same question asked from two places,
   * and answering them in two places is how the two sides start disagreeing
   * about what they have agreed on.
   */
  const syncPairing = async (
    pairing: Pairing,
    clientState: SyncPageState,
  ): Promise<{ applied: number; rejected: RejectedNode[] }> => {
    const result = reconcile({
      baseline: pairing.baseline,
      client: clientState,
      // When this page last MOVED, not when it was last read. A read time is
      // always "now", which would win every simultaneous-edit tie for Crystal
      // whether or not Crystal was the later hand.
      document: { observedAt: pairing.documentChangedAt, nodes: documentStateFor(pairing) },
    });

    const moves = result.document.flatMap((operation) => {
      const nodeId = pairing.mapping.get(operation.nodeKey);
      return nodeId === undefined ? [] : [{ nodeId, x: operation.x, y: operation.y }];
    });
    if (moves.length > 0) {
      await options.document.applyMoves(pairing.documentPageId, SYNC_UNDO_LABEL, moves);
    }

    // The baseline is what the two sides have AGREED on, so it moves only when
    // there is nothing left to tell the client. Advancing it the moment we send
    // a write would be recording an agreement one side has not heard of, and it
    // has a specific consequence: the client's next report — of the page as it
    // was before our write reached it — would read as a fresh move BACK and win,
    // undoing the edit and starting the oscillation this whole ticket is about.
    //
    // Leaving it where it is instead means that report is compared against the
    // state both sides last shared, so it is judged as what it is: a
    // simultaneous edit, settled by whichever hand was later.
    if (result.client.length === 0) {
      pairing.baseline = result.baseline;
    } else {
      // A node the client already refused is not asked again until something
      // new happens. It stays pending, so the product can say the two pages are
      // not equal rather than showing a silence that looks like agreement.
      const askable = result.client.filter((operation) => !pairing.refusedByClient.has(operation.nodeKey));
      if (askable.length > 0) sendWrite(pairing, askable);
    }
    pairing.pendingClientOperations = result.client;

    return {
      applied: moves.length,
      rejected: result.rejected.map((rejection) => ({
        nodeKey: rejection.nodeKey,
        name: rejection.name,
        kind: rejection.kind,
        reason: rejection.reason,
      })),
    };
  };

  /** Crystal's own page moved. Nothing asked us; we noticed. */
  const onDocumentChanged = (sessionToken: string): void => {
    const pairing = pairings.get(sessionToken);
    if (pairing === undefined) return;
    pairing.documentChangedAt = now();
    // A fresh hand on this page is a fresh reason to try: whatever the client
    // refused last time, it is asked once more.
    pairing.refusedByClient.clear();
    // Through the same queue as an inbound frame, so a change we are still
    // applying cannot be reconciled against the state it is about to leave.
    //
    // A failure here has nowhere to be reported — nobody asked for this pass —
    // but it is not lost either: the baseline only advances on success, so the
    // next change or the client's next report derives the same operations again.
    void serialize(sessionToken, async () => {
      await syncPairing(pairing, pairing.clientState);
    }).catch(() => undefined);
  };

  const handlePair = (sessionToken: string, message: Extract<ClientMessage, { kind: 'page.pair' }>): HostMessage[] => {
    const page = options.document.activePage();
    if (page === null) {
      return error(message.id, 'NoDocumentPage', 'Crystal has no page open to pair with.');
    }

    pairings.get(sessionToken)?.unobserve();

    const { mapping, rejected } = buildMapping(message.body.nodes, options.document.readPage(page.id));
    const pairing: Pairing = {
      pageKey: message.body.pageKey,
      pageName: message.body.pageName,
      documentPageId: page.id,
      mapping,
      baseline: EMPTY_BASELINE,
      clientState: { observedAt: now(), nodes: toNodeStates(message.body.nodes) },
      documentChangedAt: now(),
      pendingClientOperations: [],
      refusedByClient: new Set(),
      connectionId: connectionFor(sessionToken),
      unobserve: () => undefined,
    };
    // The baseline starts at what Crystal holds. Without it every node would
    // look changed on BOTH sides at the first report, which is not a conflict —
    // it is simply the moment before anything has happened. Seeding it here
    // means the first real edit on either side is the first thing that moves.
    pairing.baseline = { nodes: documentStateFor(pairing) };
    pairings.set(sessionToken, pairing);
    pairing.unobserve = options.document.observe(page.id, () => onDocumentChanged(sessionToken));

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

    const clientState: SyncPageState = {
      observedAt: message.body.observedAt,
      nodes: toNodeStates(message.body.nodes),
    };
    pairing.clientState = clientState;
    // The client is reporting of its own accord, so whatever it refused before
    // is worth one more try.
    pairing.refusedByClient.clear();
    const { applied, rejected } = await syncPairing(pairing, clientState);

    return [hostMessage('page.applied', message.id, { pageKey: pairing.pageKey, applied, rejected })];
  };

  /**
   * The client carried out what we asked, and says where its page ended up.
   *
   * This frame is what settles the race the reverse direction creates: a report
   * the client sent before our write reached it describes a page that no longer
   * exists, and this one describes the page that does. Reconciling it is
   * ordinarily a no-op — the client is exactly where we put it — and is not one
   * precisely when a person moved something in the same moment.
   */
  const handleWritten = async (
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'page.written' }>,
  ): Promise<HostMessage[]> => {
    const pairing = pairings.get(sessionToken);
    if (pairing === undefined) {
      return error(message.id, 'NotPaired', 'Pair a page before reporting a write.');
    }
    if (pairing.pageKey !== message.body.pageKey) {
      return error(message.id, 'PageMismatch', 'That page is not the one this session paired.');
    }

    pairing.pendingClientOperations = [];
    for (const refusal of message.body.rejected) pairing.refusedByClient.add(refusal.nodeKey);
    const clientState: SyncPageState = {
      observedAt: message.body.observedAt,
      nodes: toNodeStates(message.body.nodes),
    };
    pairing.clientState = clientState;
    await syncPairing(pairing, clientState);

    // Deliberately no reply: an acknowledgement of an acknowledgement is how a
    // two-way channel talks forever about nothing.
    return [];
  };

  return {
    open(connectionId, sessionToken) {
      connections.set(connectionId, sessionToken);
      const pairing = pairings.get(sessionToken);
      if (pairing !== undefined) pairing.connectionId = connectionId;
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
          case 'page.written':
            return handleWritten(sessionToken, message);
        }
      });
    },

    close(connectionId) {
      const sessionToken = connections.get(connectionId);
      connections.delete(connectionId);
      const pairing = sessionToken === undefined ? undefined : pairings.get(sessionToken);
      if (pairing !== undefined && pairing.connectionId === connectionId) pairing.connectionId = null;
    },

    pairings() {
      return [...pairings].map(([sessionToken, pairing]) => ({
        sessionToken,
        pageKey: pairing.pageKey,
        pageName: pairing.pageName,
        documentPageId: pairing.documentPageId,
        mappedNodes: pairing.mapping.size,
        // The same field the reverse direction sends on, so what the product
        // shows and where a frame goes cannot disagree.
        connected: pairing.connectionId !== null,
        pendingClientOperations: pairing.pendingClientOperations,
      }));
    },

    dispose() {
      for (const pairing of pairings.values()) pairing.unobserve();
    },
  };
}
