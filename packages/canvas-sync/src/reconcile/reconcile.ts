/**
 * The reconciler: three states in, two operation lists plus a new baseline out.
 *
 * Pure by construction — no I/O, no host API, no CRDT, no clock of its own. Both
 * sides are symmetric, which is what makes "both sides changed yields exactly one
 * winner" a table test rather than a pair of nearly-identical code paths.
 *
 * Four questions are answered here, in this order, and nothing else is:
 *
 * 1. **What can cross at all.** The capability boundary — derived from the
 *    capability registry — is asked about every node's kind. A refused node is
 *    cut and named, together with its children, and never appears in an
 *    operation. There is no list of exceptions here to drift from the registry.
 *    A node a side's own READ refused arrives through the same door
 *    ({@link ReconcileInput.unreadable}) and is cut the same way, so "cannot be
 *    represented" and "could not be read" produce the same visible outcome: an
 *    element named with a reason, never a silent difference. The same section
 *    answers the one disagreement the three below cannot: two sides holding one
 *    node as two different KINDS.
 * 2. **What exists.** A node one side has and the other does not is either a
 *    creation to carry or a deletion to carry, decided by whether the two sides
 *    ever agreed it existed.
 * 3. **What it looks like.** Every carried property is compared through the
 *    per-type tolerance table, and a difference is resolved per property, so two
 *    people editing two properties of one node both keep their edit.
 * 4. **Where it sits.** A node's parent and its rank among its carried siblings
 *    are one placement, resolved as one.
 */

import { pickProperties, sameValue, type SyncProperty, type SyncPropertyBag, type SyncToleranceOverrides } from '../properties';
import { describeVerdict, type SyncCapabilityBoundary } from '../capability';
import {
  type SyncAdoption,
  type SyncBaseline,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageState,
  type SyncRejection,
} from './state';

export interface ReconcileInput {
  readonly baseline: SyncBaseline;
  /** The paired client's page, in sync-key space. */
  readonly client: SyncPageState;
  /** Crystal's own page, in the same sync-key space. */
  readonly document: SyncPageState;
  /** What the capability registry says can cross between these two hosts. */
  readonly boundary: SyncCapabilityBoundary;
  /**
   * Set ONLY on a pairing's first pass. Names which side's content is
   * authoritative, so the two pages meet by adoption rather than by a guess —
   * see {@link SyncAdoption}.
   */
  readonly adopt?: SyncAdoption;
  /**
   * Nodes a side's OWN read could not carry, already named in sync-key space.
   *
   * The one input here that is not a state and not a registry answer. A node
   * whose kind maps but whose fill has no neutral shape cannot be reported as a
   * node at all — reporting it stripped would say "this has no fill", which is
   * false — so it arrives here instead, with the reason its reader gave.
   *
   * It is fed through the SAME cut machinery as a registry refusal, which is the
   * whole point: the node never enters an operation, its subtree is cut behind
   * it, and it comes back in {@link ReconcileResult.rejected} with the element
   * and the reason. Without this door the node would simply be missing from one
   * side's page, and section 2 below would read that as a deletion and remove
   * the other side's copy — destroying content because a gradient could not be
   * read.
   */
  readonly unreadable?: readonly SyncRejection[];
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

/** A node's placement: which parent, and where among the CARRIED siblings. */
interface Placement {
  readonly parentKey: string | null;
  readonly rank: number;
}

function byKey(nodes: readonly SyncNodeState[]): ReadonlyMap<string, SyncNodeState> {
  return new Map(nodes.map((node) => [node.nodeKey, node]));
}

function nameOf(node: SyncNodeState | undefined): string {
  const name = node?.properties.name;
  return typeof name === 'string' ? name : '';
}

/**
 * Rank every node among the siblings that will survive this pass.
 *
 * Restricting to surviving keys is what stops a delete or a create from being
 * answered with a reorder of everything after it: a node only one side has is
 * absent from BOTH rank tables, so the ranks either side computes still line up.
 */
function placements(
  nodes: readonly SyncNodeState[],
  surviving: ReadonlySet<string>,
): ReadonlyMap<string, Placement> {
  const kept = nodes.filter((node) => surviving.has(node.nodeKey));
  const byParent = new Map<string, SyncNodeState[]>();
  for (const node of kept) {
    const parent = node.parentKey ?? '';
    const siblings = byParent.get(parent);
    if (siblings === undefined) byParent.set(parent, [node]);
    else siblings.push(node);
  }

  const result = new Map<string, Placement>();
  for (const siblings of byParent.values()) {
    const ordered = [...siblings].sort((left, right) => left.index - right.index);
    ordered.forEach((node, rank) => result.set(node.nodeKey, { parentKey: node.parentKey, rank }));
  }
  return result;
}

/** Each parent's carried children, in order — what a neighbour is named from. */
function siblingOrder(placements_: ReadonlyMap<string, Placement>): ReadonlyMap<string, readonly string[]> {
  const byParent = new Map<string, { key: string; rank: number }[]>();
  for (const [key, placement] of placements_) {
    const parent = placement.parentKey ?? '';
    const siblings = byParent.get(parent);
    if (siblings === undefined) byParent.set(parent, [{ key, rank: placement.rank }]);
    else siblings.push({ key, rank: placement.rank });
  }
  return new Map(
    [...byParent].map(([parent, siblings]) => [
      parent,
      [...siblings].sort((left, right) => left.rank - right.rank).map((entry) => entry.key),
    ]),
  );
}

/** The carried sibling this one should sit immediately after, or `null` for first. */
function neighbourBefore(
  order: ReadonlyMap<string, readonly string[]>,
  placement: Placement,
  key: string,
): string | null {
  const siblings = order.get(placement.parentKey ?? '') ?? [];
  const at = siblings.indexOf(key);
  return at <= 0 ? null : (siblings[at - 1] ?? null);
}

function samePlacement(left: Placement | undefined, right: Placement | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.parentKey === right.parentKey && left.rank === right.rank;
}

/**
 * Which side's value stands.
 *
 * A tie goes to the document, so the outcome of two indistinguishable clocks is
 * still deterministic. A side that did not move cannot win, which is what makes
 * one side's edit survive the other side merely reporting where it already was.
 */
function clientWins(clientMoved: boolean, documentMoved: boolean, clientAt: number, documentAt: number): boolean {
  return clientMoved && (!documentMoved || clientAt > documentAt);
}

/** Every ancestor of `key`, nearest first, guarded against a malformed cycle. */
function ancestorsOf(key: string, parentOf: ReadonlyMap<string, string | null>): readonly string[] {
  const chain: string[] = [];
  const seen = new Set<string>([key]);
  let current = parentOf.get(key) ?? null;
  while (current !== null && !seen.has(current)) {
    chain.push(current);
    seen.add(current);
    current = parentOf.get(current) ?? null;
  }
  return chain;
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const { boundary, tolerances } = input;
  const baseline = byKey(input.baseline.nodes);
  const clientNodes = byKey(input.client.nodes);
  const documentNodes = byKey(input.document.nodes);

  const unreadable = input.unreadable ?? [];
  // An unreadable node is in no side's page state — that is what unreadable
  // means — so its key has to be named here or the cut below would have nothing
  // to hang on and its children nothing to be orphaned by.
  const keys = [
    ...new Set([
      ...clientNodes.keys(),
      ...documentNodes.keys(),
      ...baseline.keys(),
      ...unreadable.map((refusal) => refusal.nodeKey),
    ]),
  ];
  const stateOf = (key: string): SyncNodeState | undefined =>
    clientNodes.get(key) ?? documentNodes.get(key) ?? baseline.get(key);

  // ---- 1. What can cross at all -------------------------------------------
  //
  // The fidelity rule: what we cannot represent is cut and NAMED, never
  // approximated, and never quietly present in the operations. Every answer here
  // comes from the capability registry.

  const parentOf = new Map<string, string | null>(keys.map((key) => [key, stateOf(key)?.parentKey ?? null]));
  const rejected: SyncRejection[] = [];
  const cutReason = new Map<string, SyncRejection>();

  // Seeded FIRST, so the ancestor sweep below carries the refusal down to the
  // subtree exactly as it does for a registry cut. The reader's own words are
  // kept verbatim — re-deriving a reason here would put "this kind cannot be
  // created" on a rectangle whose gradient simply had no neutral reading.
  for (const refusal of unreadable) cutReason.set(refusal.nodeKey, refusal);

  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const node = stateOf(key);
    if (node === undefined) continue;
    const verdict = boundary.kind(node.kind);
    if (!verdict.carried) {
      cutReason.set(key, {
        nodeKey: key,
        name: nameOf(node),
        kind: node.kind,
        reason: 'UnsupportedNodeKind',
        detail: describeVerdict(verdict),
      });
      continue;
    }

    // A KNOWN kind can still be uncarriable. A mask is a rectangle whose whole
    // purpose is the flag, so carrying the rectangle without it would put a
    // plain shape on the other canvas and say nothing — the document would look
    // right and be wrong. Which properties are like that, and which capability
    // each needs, are both stated in `../capability`; the registry decides.
    //
    // Either side reporting it is enough: the node is the same node, and it is
    // no more carriable in one direction than the other.
    const constitutive = boundary.constitutiveRefusals.find(
      (property) =>
        clientNodes.get(key)?.properties[property] === true || documentNodes.get(key)?.properties[property] === true,
    );
    if (constitutive === undefined) continue;
    const refusal = boundary.property(constitutive);
    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(node),
      kind: node.kind,
      reason: 'UnsupportedProperty',
      detail: refusal.carried ? constitutive : `${constitutive}: ${describeVerdict(refusal)}`,
    });
  }

  // A component that is not inside a component SET has nowhere to exist.
  //
  // This is a structural fact about the model, not a preference: glaze has no
  // component outside a set — `node.create.component`'s own registry note says
  // so — so a lone one has no faithful target there. Cutting it here is what
  // stops the far side being asked to build something it would have to refuse,
  // which would take the whole page write down with it. Its instances follow by
  // the ordinary rule below: the component they are of does not cross.
  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const node = stateOf(key);
    if (node?.kind !== 'component') continue;
    const parent = node.parentKey === null ? undefined : stateOf(node.parentKey);
    if (parent?.kind === 'componentSet') continue;
    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(node),
      kind: node.kind,
      reason: 'UnsupportedNodeKind',
      detail: 'a component exists only inside a component set, and this one is not in one',
    });
  }

  /**
   * Carry every cut down to the subtree beneath it.
   *
   * A function rather than a loop because it is run TWICE: once here, so the
   * instance pass below sees an instance whose component sits inside a cut
   * container, and once at the end, so a cut the later passes make takes its
   * own subtree with it. It is idempotent — a node already cut is skipped — so
   * the second run costs a walk and decides nothing new about anything the
   * first one settled.
   */
  const sweepCutAncestors = (): void => {
    for (const key of keys) {
      if (cutReason.has(key)) continue;
      // A node whose container cannot cross cannot cross either — there would be
      // nothing on the other side to put it in.
      const cutAncestor = ancestorsOf(key, parentOf).find((ancestor) => cutReason.get(ancestor)?.reason !== undefined);
      if (cutAncestor === undefined) continue;
      const node = stateOf(key);
      cutReason.set(key, {
        nodeKey: key,
        name: nameOf(node),
        kind: node?.kind ?? '',
        reason: 'UnsupportedAncestor',
        detail: `its container ${cutReason.get(cutAncestor)?.kind ?? ''} does not cross`,
      });
    }
  };
  sweepCutAncestors();

  // An instance is an instance OF something. If that something does not cross —
  // it was cut, or it is gone, or the two sides no longer name the same one —
  // then what would arrive on the far side is a container with the right box and
  // none of the meaning. That is the fidelity rule's exact case: cut it, and say
  // which of the three it was, because a designer acts differently on each.
  //
  // Run AFTER the ancestor pass, so a cut component takes its instances with it
  // in the same sweep it takes its children.
  const componentKeyOf = (key: string, side: ReadonlyMap<string, SyncNodeState>): string | null | undefined =>
    side.get(key)?.componentKey;

  // Stated once. A pairing whose hosts could both rebind would carry the change
  // instead of cutting the node, and this sentence would never be reached.
  const rebind = boundary.structure('bind');
  const rebindDetail = rebind.carried
    ? 'this pairing carries a rebinding'
    : describeVerdict(rebind);

  /**
   * Is this node about to be removed by this very pass?
   *
   * The same question section 2 answers about existence, asked one step early —
   * because an instance whose component is being deleted has nothing to be an
   * instance of the moment the pass lands, and waiting for the next report would
   * mean carrying it once more into a document that cannot hold it.
   */
  const goingAway = (key: string): boolean => {
    const onClient = clientNodes.has(key);
    const onDocument = documentNodes.has(key);
    if (onClient && onDocument) return false;
    // Only one side has it. The baseline is what tells a creation from a
    // deletion; without one, an adoption pass removes it from the losing side.
    if (baseline.has(key)) return true;
    return (input.adopt === 'document' && onClient) || (input.adopt === 'client' && onDocument);
  };

  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const node = stateOf(key);
    if (node?.kind !== 'instance') continue;

    const client = componentKeyOf(key, clientNodes);
    const document = componentKeyOf(key, documentNodes);
    // A side that does not hold the node at all has no opinion; only two sides
    // that BOTH hold it and name different components have disagreed.
    const disagree = client !== undefined && document !== undefined && (client ?? null) !== (document ?? null);
    const componentKey = node.componentKey ?? null;

    const detail = disagree
      ? `the two sides disagree about which component this is an instance of, and ${rebindDetail}`
      : componentKey === null
        ? 'it is an instance of no component'
        : cutReason.has(componentKey)
          ? `the component it is of does not cross: ${cutReason.get(componentKey)?.detail ?? ''}`
          : stateOf(componentKey) === undefined
            ? 'the component it is of is not on this page'
            : goingAway(componentKey)
              ? 'the component it is of is being removed'
              : null;
    if (detail === null) continue;

    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(node),
      kind: node.kind,
      reason: 'UnboundInstance',
      detail,
    });
  }

  // The two sides holding one node as two different kinds.
  //
  // LAST of the cut passes, deliberately. Every reason above says something more
  // specific about the same node — an instance whose component was removed
  // becomes a plain frame on the side that removed it, and "the component it is
  // of is being removed" is the CAUSE where a kind disagreement is only the
  // symptom. So this answers the disagreements nothing else explains.
  //
  // Nothing noticed this before: sections 3 and 4 compare properties and
  // placement, and a node's KIND was simply read off whichever side answered
  // first. So a node that became a frame here and stayed a rectangle there
  // diverged quietly, and went on diverging — every later pass compared the same
  // properties on two nodes that were no longer the same kind of thing.
  //
  // It is cut rather than resolved, and that is deliberate. Last-write-wins on a
  // kind means deleting the node on one side and building a different one in its
  // place, which loses whatever it contains — on a guess between two clocks. The
  // fidelity rule's answer to "we cannot carry this faithfully" is to cut it and
  // say so, and this is that case exactly.
  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const client = clientNodes.get(key);
    const document = documentNodes.get(key);
    // Only two sides that BOTH hold it can disagree. One side alone is a
    // creation or a deletion, which section 2 answers.
    if (client === undefined || document === undefined || client.kind === document.kind) continue;
    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(document),
      kind: document.kind,
      reason: 'KindDisagreement',
      detail: `the paired page holds this as a ${client.kind} and this document holds it as a ${document.kind}; changing a node's kind does not cross, so the two are left as they are`,
    });
  }

  // A cut this pass made takes its subtree with it, like every other.
  sweepCutAncestors();

  for (const key of keys) {
    const rejection = cutReason.get(key);
    if (rejection !== undefined) rejected.push(rejection);
  }

  const carried = keys.filter((key) => !cutReason.has(key));

  // ---- 2. What exists ------------------------------------------------------

  const documentOperations: SyncOperation[] = [];
  const clientOperations: SyncOperation[] = [];
  const createOnDocument: string[] = [];
  const createOnClient: string[] = [];
  const deleteOnDocument: string[] = [];
  const deleteOnClient: string[] = [];
  const common: string[] = [];

  for (const key of carried) {
    const client = clientNodes.get(key);
    const document = documentNodes.get(key);
    const previous = baseline.get(key);

    if (client !== undefined && document !== undefined) {
      common.push(key);
      continue;
    }
    if (client !== undefined) {
      // Only the client has it. Either it is new there, or the document removed
      // it — the baseline is what tells the two apart.
      if (previous !== undefined) deleteOnClient.push(key);
      else if (input.adopt === 'document') deleteOnClient.push(key);
      else createOnDocument.push(key);
      continue;
    }
    if (document !== undefined) {
      if (previous !== undefined) deleteOnDocument.push(key);
      else if (input.adopt === 'client') deleteOnDocument.push(key);
      else createOnClient.push(key);
      continue;
    }
    // Gone from both sides. Nothing to do but forget it.
  }

  // Two rankings, for two different questions.
  //
  // A CREATE is ranked among everything that will exist after this pass, because
  // that is where the new node actually goes. A PLACEMENT DECISION is ranked
  // among the nodes both sides already have, because a node only one side holds
  // shifts every rank behind it on that side alone — and answering that with a
  // reorder of the whole page is exactly the storm this split avoids.
  const surviving = new Set([...common, ...createOnDocument, ...createOnClient]);
  const commonSet = new Set(common);
  const clientArrivals = placements(input.client.nodes, surviving);
  const documentArrivals = placements(input.document.nodes, surviving);
  const clientPlacements = placements(input.client.nodes, commonSet);
  const documentPlacements = placements(input.document.nodes, commonSet);
  const baselinePlacements = placements(input.baseline.nodes, commonSet);

  /** Only what BOTH the boundary carries and this side actually reported. */
  const carriedProperties = new Set<SyncProperty>(boundary.properties);
  const carriedBag = (bag: SyncPropertyBag): SyncPropertyBag =>
    pickProperties(bag, (property) => carriedProperties.has(property));

  const clientArrivalOrder = siblingOrder(clientArrivals);
  const documentArrivalOrder = siblingOrder(documentArrivals);

  const createOperation = (
    key: string,
    node: SyncNodeState,
    placement: Placement | undefined,
    order: ReadonlyMap<string, readonly string[]>,
  ): SyncOperation => ({
    kind: 'create',
    nodeKey: key,
    nodeKind: node.kind,
    parentKey: placement?.parentKey ?? node.parentKey,
    after: placement === undefined ? null : neighbourBefore(order, placement, key),
    componentKey: node.componentKey ?? null,
    properties: carriedBag(node.properties),
  });

  /**
   * Parents before children — and a component before anything that is an
   * instance of it.
   *
   * Depth alone is not enough: an instance may sit at the top of the page while
   * the component it is of lives three frames deep, and a side asked to make the
   * instance first has nothing to make it FROM. Counting the component as one
   * more step of depth puts them in the only order that can be applied.
   */
  const depthOf = (key: string, seen: ReadonlySet<string> = new Set()): number => {
    if (seen.has(key)) return 0;
    const node = stateOf(key);
    const componentKey = node?.componentKey ?? null;
    const own = ancestorsOf(key, parentOf).length;
    if (componentKey === null) return own;
    return Math.max(own, depthOf(componentKey, new Set([...seen, key])) + 1);
  };

  const creationOrder = (keys_: readonly string[]): readonly string[] =>
    [...keys_].sort((left, right) => depthOf(left) - depthOf(right));

  for (const key of creationOrder(createOnDocument)) {
    const node = clientNodes.get(key);
    if (node !== undefined) documentOperations.push(createOperation(key, node, clientArrivals.get(key), clientArrivalOrder));
  }
  for (const key of creationOrder(createOnClient)) {
    const node = documentNodes.get(key);
    if (node !== undefined) clientOperations.push(createOperation(key, node, documentArrivals.get(key), documentArrivalOrder));
  }

  // ---- 3. What it looks like ----------------------------------------------

  const agreedProperties = new Map<string, SyncPropertyBag>();

  for (const key of common) {
    const client = clientNodes.get(key)!;
    const document = documentNodes.get(key)!;
    const previous = baseline.get(key);

    const toDocument: { [K in SyncProperty]?: SyncPropertyBag[K] } = {};
    const toClient: { [K in SyncProperty]?: SyncPropertyBag[K] } = {};
    const agreed: { [K in SyncProperty]?: SyncPropertyBag[K] } = {};

    for (const property of boundary.properties) {
      const clientValue = client.properties[property];
      const documentValue = document.properties[property];
      // A property only ONE side reports is not a boundary the registry drew —
      // it is a node that does not have it (a rectangle has no characters).
      // Carrying it would be inventing content on the side that cannot hold it.
      if (clientValue === undefined || documentValue === undefined) continue;

      if (sameValue(property, clientValue, documentValue, tolerances)) {
        agreed[property] = documentValue;
        continue;
      }

      const previousValue = previous?.properties[property];
      const clientMoved = previous === undefined || !sameValue(property, clientValue, previousValue, tolerances);
      const documentMoved = previous === undefined || !sameValue(property, documentValue, previousValue, tolerances);

      if (clientWins(clientMoved, documentMoved, input.client.observedAt, input.document.observedAt)) {
        toDocument[property] = clientValue;
        agreed[property] = clientValue;
      } else {
        toClient[property] = documentValue;
        agreed[property] = documentValue;
      }
    }

    if (Object.keys(toDocument).length > 0) {
      documentOperations.push({ kind: 'update', nodeKey: key, properties: toDocument });
    }
    if (Object.keys(toClient).length > 0) {
      clientOperations.push({ kind: 'update', nodeKey: key, properties: toClient });
    }
    agreedProperties.set(key, agreed);
  }

  // ---- 4. Where it sits ----------------------------------------------------
  //
  // Placement rides on the registry too. A pairing whose hosts cannot both
  // reparent does not get to move nodes around: the placement is simply not
  // carried, exactly as an unavailable property is not carried, rather than
  // attempted and half-applied.

  const agreedPlacement = new Map<string, Placement>();
  const carriesPlacement = boundary.structure('place').carried;
  const clientOrder = siblingOrder(clientPlacements);
  const documentOrder = siblingOrder(documentPlacements);
  const placements_: {
    key: string;
    rank: number;
    operation: SyncOperation;
    into: SyncOperation[];
  }[] = [];

  for (const key of carriesPlacement ? common : []) {
    const client = clientPlacements.get(key);
    const document = documentPlacements.get(key);
    if (client === undefined || document === undefined) continue;

    if (samePlacement(client, document)) {
      agreedPlacement.set(key, document);
      continue;
    }

    const previous = baselinePlacements.get(key);
    const clientMoved = previous === undefined || !samePlacement(client, previous);
    const documentMoved = previous === undefined || !samePlacement(document, previous);

    const clientDecides = clientWins(clientMoved, documentMoved, input.client.observedAt, input.document.observedAt);
    const winner = clientDecides ? client : document;
    // Front to back, each node anchored to the neighbour already put right, so
    // a batch of moves applies in one pass without any of them fighting.
    placements_.push({
      key,
      rank: winner.rank,
      operation: {
        kind: 'place',
        nodeKey: key,
        parentKey: winner.parentKey,
        after: neighbourBefore(clientDecides ? clientOrder : documentOrder, winner, key),
      },
      into: clientDecides ? documentOperations : clientOperations,
    });
    agreedPlacement.set(key, winner);
  }

  for (const entry of [...placements_].sort((left, right) => left.rank - right.rank)) {
    entry.into.push(entry.operation);
  }

  // ---- Deletions, children before parents ---------------------------------
  //
  // A node whose container is going too does not need its own operation: every
  // host removes a subtree with its root. Sending both would ask a side to
  // delete something that no longer exists.

  const carriesDeletion = boundary.structure('delete').carried;
  const deleteOperations = (keys_: readonly string[], into: SyncOperation[]): void => {
    if (!carriesDeletion) return;
    const going = new Set(keys_);
    for (const key of keys_) {
      if (ancestorsOf(key, parentOf).some((ancestor) => going.has(ancestor))) continue;
      into.push({ kind: 'delete', nodeKey: key });
    }
  };
  deleteOperations(deleteOnDocument, documentOperations);
  deleteOperations(deleteOnClient, clientOperations);

  // ---- The new baseline ----------------------------------------------------
  //
  // What the two sides now agree on. A node that is only about to be created
  // does NOT appear: the sides have not agreed it exists until the side that has
  // to build it says it did.

  const nextBaseline: SyncNodeState[] = [];
  for (const key of common) {
    const node = documentNodes.get(key)!;
    const placement = agreedPlacement.get(key) ?? documentPlacements.get(key);
    nextBaseline.push({
      nodeKey: key,
      kind: node.kind,
      parentKey: placement?.parentKey ?? node.parentKey,
      index: placement?.rank ?? node.index,
      componentKey: node.componentKey ?? null,
      properties: agreedProperties.get(key) ?? {},
    });
  }

  return {
    document: documentOperations,
    client: clientOperations,
    baseline: { nodes: nextBaseline },
    rejected,
  };
}
