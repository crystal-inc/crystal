/**
 * The reconciler: three states in, two operation lists plus a new baseline out.
 *
 * Pure by construction — no I/O, no host API, no CRDT, no clock of its own. Both
 * sides are symmetric here even though the tracer only wires one direction; the
 * symmetry is what makes "both sides changed yields exactly one winner" a table
 * test today instead of a rewrite when the return path lands.
 */

import {
  DEFAULT_POSITION_TOLERANCE,
  SUPPORTED_NODE_KINDS,
  type SyncBaseline,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageState,
  type SyncRejection,
} from './state';

export interface ReconcileInput {
  readonly baseline: SyncBaseline;
  /** The paired client's page. */
  readonly client: SyncPageState;
  /** Crystal's own page, labelled with the same node keys through the identity mapping. */
  readonly document: SyncPageState;
  /** Positions closer than this are equal. Defaults to {@link DEFAULT_POSITION_TOLERANCE}. */
  readonly tolerance?: number;
}

export interface ReconcileResult {
  /** Apply these to the Crystal document. */
  readonly document: readonly SyncOperation[];
  /** Send these to the client. */
  readonly client: readonly SyncOperation[];
  /** What both sides now agree on — hand this back on the next pass. */
  readonly baseline: SyncBaseline;
  /** Nodes deliberately not carried, each with the reason. */
  readonly rejected: readonly SyncRejection[];
}

function byKey(nodes: readonly SyncNodeState[]): ReadonlyMap<string, SyncNodeState> {
  return new Map(nodes.map((node) => [node.nodeKey, node]));
}

function samePosition(left: SyncNodeState, right: SyncNodeState, tolerance: number): boolean {
  return Math.abs(left.x - right.x) <= tolerance && Math.abs(left.y - right.y) <= tolerance;
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const tolerance = input.tolerance ?? DEFAULT_POSITION_TOLERANCE;
  const baseline = byKey(input.baseline.nodes);
  const documentNodes = byKey(input.document.nodes);

  const documentOperations: SyncOperation[] = [];
  const clientOperations: SyncOperation[] = [];
  const rejected: SyncRejection[] = [];
  const nextBaseline: SyncNodeState[] = [];

  for (const client of input.client.nodes) {
    if (!SUPPORTED_NODE_KINDS.has(client.kind)) {
      // The fidelity rule: what we cannot represent is cut and named, never
      // approximated, and never quietly present in the operations.
      rejected.push({ nodeKey: client.nodeKey, name: client.name, kind: client.kind, reason: 'UnsupportedNodeKind' });
      continue;
    }

    const document = documentNodes.get(client.nodeKey);
    if (document === undefined) {
      // No counterpart on the Crystal side. Creating one is a later ticket, so
      // the node is cut with a reason rather than silently ignored.
      rejected.push({ nodeKey: client.nodeKey, name: client.name, kind: client.kind, reason: 'UnmappedNode' });
      continue;
    }

    const previous = baseline.get(client.nodeKey);
    const clientMoved = previous === undefined || !samePosition(client, previous, tolerance);
    const documentMoved = previous === undefined || !samePosition(document, previous, tolerance);

    // Already equal — including the case where what the client reports is
    // exactly what we last wrote into it. That is echo suppression, and it needs
    // no marker on the other side to work.
    if (samePosition(client, document, tolerance)) {
      nextBaseline.push({ ...document, nodeKey: client.nodeKey });
      continue;
    }

    // Last write wins. A tie goes to the document, so the outcome of two
    // indistinguishable clocks is still deterministic.
    const clientWins = clientMoved && (!documentMoved || input.client.observedAt > input.document.observedAt);

    if (clientWins) {
      documentOperations.push({ kind: 'move', nodeKey: client.nodeKey, x: client.x, y: client.y });
      nextBaseline.push({ ...client });
    } else {
      clientOperations.push({ kind: 'move', nodeKey: client.nodeKey, x: document.x, y: document.y });
      nextBaseline.push({ ...document, nodeKey: client.nodeKey });
    }
  }

  return {
    document: documentOperations,
    client: clientOperations,
    baseline: { nodes: nextBaseline },
    rejected,
  };
}
