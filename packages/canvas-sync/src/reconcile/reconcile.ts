/**
 * The reconciler: three states in, two operation lists plus a new baseline out.
 *
 * Pure by construction — no I/O, no host API, no CRDT, no clock of its own. Both
 * sides are symmetric here even though the tracer only wires one direction; the
 * symmetry is what makes "both sides changed yields exactly one winner" a table
 * test today instead of a rewrite when the return path lands.
 */

import { sameValue, type SyncToleranceOverrides } from '../properties';
import {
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
  /**
   * Widen one property TYPE's tolerance. There is deliberately no single number
   * here: what counts as the same reading is a fact about the unit, so a caller
   * that needs looser pixels says so without also loosening a name.
   */
  readonly tolerances?: SyncToleranceOverrides;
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

/**
 * Same place? Asked per property, through the shared table, so the answer for a
 * length is a length's answer and never a borrowed epsilon.
 *
 * Only placement decides an operation. A node that was renamed but not moved is
 * the same placement, and a rename is not something this tracer carries — so it
 * must not be laundered into a move.
 */
function samePlacement(
  left: SyncNodeState,
  right: SyncNodeState,
  tolerances: SyncToleranceOverrides | undefined,
): boolean {
  return sameValue('x', left.x, right.x, tolerances) && sameValue('y', left.y, right.y, tolerances);
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const tolerances = input.tolerances;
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
    const clientMoved = previous === undefined || !samePlacement(client, previous, tolerances);
    const documentMoved = previous === undefined || !samePlacement(document, previous, tolerances);

    // Already equal — including the case where what the client reports is
    // exactly what we last wrote into it. That is echo suppression, and it needs
    // no marker on the other side to work.
    if (samePlacement(client, document, tolerances)) {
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
