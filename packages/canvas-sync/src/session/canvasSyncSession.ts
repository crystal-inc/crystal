/**
 * The Crystal half of canvas sync: pairings, the identity mapping, and the walk
 * from a validated protocol frame to one labeled document action.
 *
 * Crystal reconciles, so Crystal holds the state. The client is a reader and a
 * writer, never a decider — it reports what it sees and applies what it is told.
 * Concretely that means the identity mapping lives HERE, and nothing is ever
 * written into the client's file.
 *
 * ## The identity mapping, and how a pairing bootstraps it
 *
 * Every node is named by a **sync key** the pairing mints, and the mapping is two
 * dictionaries beside it: sync key ↔ client node id, and sync key ↔ document
 * node id. Neither side's id is the key, which is what lets a node that exists on
 * only one side be talked about at all — the case a shared id space cannot
 * express, and the reason creation could not round-trip before.
 *
 * The bootstrap is the hard part, and it is deliberately not a guess. A real page
 * has repeated names, names change freely, and two documents are not the same
 * shape, so matching on names or on tree positions MIS-PAIRS — and mis-pairing is
 * worse than not pairing, because it silently moves the wrong thing. Instead the
 * first pairing names one side as authoritative and rebuilds the other from it.
 * Every correspondence is then one this pairing CREATED, node by node, as it
 * built the counterpart. There is nothing to infer and nothing to get wrong.
 *
 * Nothing is written into the user's file to support any of this: the mapping is
 * in-process, and the client is asked only for ordinary document changes.
 *
 * The session owns no socket. It is handed frames and hands frames back, so the
 * whole chain is drivable by a fake client in a test.
 */

import {
  createCapabilityBoundary,
  describeVerdict,
  type CapabilityRow,
  type SyncCapabilityBoundary,
  type SyncStructuralChange,
} from '../capability';
import { SYNC_PROPERTIES } from '../properties';
import {
  hostMessage,
  parseClientFrame,
  type ClientMessage,
  type CutProperty,
  type DroppedElement,
  type HostMessage,
  type LocalApiErrorCode,
  type ObservedNode,
  type PageAdoption,
  type PageOperation,
  type RejectedNode,
} from '../protocol';
import {
  EMPTY_BASELINE,
  reconcile,
  type SyncBaseline,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageState,
} from '../reconcile';
import type { SyncDocumentNode, SyncDocumentOperation, SyncDocumentPort } from './documentPort';

/** The undo entry one incoming frame produces on the Crystal side. */
export const SYNC_UNDO_LABEL = 'Sync from paired page';

export interface CanvasSyncHostIdentity {
  readonly name: string;
  readonly version: string;
}

export interface CanvasSyncSessionOptions {
  readonly document: SyncDocumentPort;
  readonly host: CanvasSyncHostIdentity;
  /**
   * The capability registry, verbatim. The boundary of what sync carries is
   * derived from it at runtime, per pairing, once the client has said which host
   * profile its own abilities are registered under.
   */
  readonly registry: readonly CapabilityRow[];
  /** The host profile Crystal's own document is registered under in that registry. */
  readonly capabilityHost: string;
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
  /** Nodes this pairing will not carry, each with the registry's reason. */
  readonly rejected: readonly RejectedNode[];
  /** Properties this pairing will not carry, named once for the whole pairing. */
  readonly cutProperties: readonly CutProperty[];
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

/**
 * The identity mapping: one sync key per node, and each side's id beside it.
 *
 * Kept as four dictionaries rather than one, because every lookup in the session
 * goes one specific way and a single structure would make three of the four a
 * scan.
 */
interface Mapping {
  readonly syncOfClient: Map<string, string>;
  readonly clientOfSync: Map<string, string>;
  readonly syncOfDocument: Map<string, string>;
  readonly documentOfSync: Map<string, string>;
}

interface Pairing {
  readonly pageKey: string;
  readonly pageName: string;
  readonly documentPageId: string;
  readonly mapping: Mapping;
  readonly boundary: SyncCapabilityBoundary;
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
  rejected: readonly RejectedNode[];
  /** What the client's OWN read could not carry, in the client's own words. */
  droppedByClient: readonly DroppedElement[];
  readonly cutProperties: readonly CutProperty[];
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

function emptyMapping(): Mapping {
  return {
    syncOfClient: new Map(),
    clientOfSync: new Map(),
    syncOfDocument: new Map(),
    documentOfSync: new Map(),
  };
}

export function createCanvasSyncSession(options: CanvasSyncSessionOptions): CanvasSyncSession {
  const now = options.now ?? (() => Date.now());
  const pairings = new Map<string, Pairing>();
  const connections = new Map<string, string>();
  /** The host profile each session's client declared in `session.hello`. */
  const clientCapabilityHost = new Map<string, string>();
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

  let syncKeyCounter = 0;
  /** Belongs to neither side, so a node only one side has still has a name. */
  const mintSyncKey = (): string => `sk-${++syncKeyCounter}`;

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

  // -------------------------------------------------------------------------
  // Translation between the two id spaces and the sync-key space.
  // -------------------------------------------------------------------------

  const bindClient = (mapping: Mapping, clientKey: string): string => {
    const existing = mapping.syncOfClient.get(clientKey);
    if (existing !== undefined) return existing;
    const syncKey = mintSyncKey();
    mapping.syncOfClient.set(clientKey, syncKey);
    mapping.clientOfSync.set(syncKey, clientKey);
    return syncKey;
  };

  const bindDocument = (mapping: Mapping, nodeId: string): string => {
    const existing = mapping.syncOfDocument.get(nodeId);
    if (existing !== undefined) return existing;
    const syncKey = mintSyncKey();
    mapping.syncOfDocument.set(nodeId, syncKey);
    mapping.documentOfSync.set(syncKey, nodeId);
    return syncKey;
  };

  const bindDocumentTo = (mapping: Mapping, syncKey: string, nodeId: string): void => {
    mapping.syncOfDocument.set(nodeId, syncKey);
    mapping.documentOfSync.set(syncKey, nodeId);
  };

  const bindClientTo = (mapping: Mapping, syncKey: string, clientKey: string): void => {
    mapping.syncOfClient.set(clientKey, syncKey);
    mapping.clientOfSync.set(syncKey, clientKey);
  };

  /** The client's page in sync-key space. Every node it names gets a key here. */
  const clientStateFor = (mapping: Mapping, nodes: readonly ObservedNode[], observedAt: number): SyncPageState => {
    // Two passes: every node earns a key before any parent is resolved, so a
    // child that arrives before its parent still finds one.
    for (const node of nodes) bindClient(mapping, node.nodeKey);
    return {
      observedAt,
      nodes: nodes.map((node) => ({
        nodeKey: mapping.syncOfClient.get(node.nodeKey)!,
        kind: node.kind,
        parentKey: node.parentKey === null ? null : (mapping.syncOfClient.get(node.parentKey) ?? null),
        index: node.index,
        properties: node.properties,
        // A component the client names but this page does not hold resolves to
        // `null`, which the reconciler reads as "an instance of nothing" and
        // cuts. That is the honest reading: we cannot carry what we cannot name.
        ...(node.componentKey === undefined
          ? {}
          : { componentKey: node.componentKey === null ? null : (mapping.syncOfClient.get(node.componentKey) ?? null) }),
      })),
    };
  };

  /** Crystal's page in the same sync-key space. */
  const documentStateFor = (pairing: Pairing): SyncNodeState[] => {
    const nodes: readonly SyncDocumentNode[] = options.document.readPage(pairing.documentPageId);
    for (const node of nodes) bindDocument(pairing.mapping, node.id);
    return nodes.map((node) => ({
      nodeKey: pairing.mapping.syncOfDocument.get(node.id)!,
      kind: node.kind,
      parentKey: node.parentId === null ? null : (pairing.mapping.syncOfDocument.get(node.parentId) ?? null),
      index: node.index,
      properties: node.properties,
      ...(node.componentId === undefined
        ? {}
        : {
            componentKey:
              node.componentId === null ? null : (pairing.mapping.syncOfDocument.get(node.componentId) ?? null),
          }),
    }));
  };

  /**
   * One sync-space operation, in one side's own id space.
   *
   * ONE translator rather than two nearly-identical ones: the two id spaces
   * differ only in which dictionary they look in and what the fields are called,
   * and a second copy of this walk would be a second place for the `create` /
   * `place` / `update` / `delete` vocabulary to fall behind.
   *
   * A `parent` being created in the SAME batch has no id on that side yet, so
   * its `ref` — which is its sync key — travels instead, and the side resolves
   * it against what it built earlier in the batch. Only a key that IS one of
   * this batch's creates falls through: anything else missing from the
   * dictionary would be a sync key silently entering an id space.
   */
  const translate = <TOperation>(
    operations: readonly SyncOperation[],
    idOf: ReadonlyMap<string, string>,
    build: (
      operation: SyncOperation,
      target: string,
      parent: string | null,
      after: string | null,
      component: string | null,
    ) => TOperation,
  ): TOperation[] => {
    const created = new Set(operations.flatMap((operation) => (operation.kind === 'create' ? [operation.nodeKey] : [])));
    const parentOf = (parentKey: string | null): { readonly parent: string | null } | null => {
      if (parentKey === null) return { parent: null };
      const known = idOf.get(parentKey);
      if (known !== undefined) return { parent: known };
      return created.has(parentKey) ? { parent: parentKey } : null;
    };

    return operations.flatMap((operation): TOperation[] => {
      // A key with no id on this side names a node that has gone between the
      // decision and the translation. Skipping it is not a silence: the
      // baseline only advances when there is nothing left to tell the client,
      // so the next report derives whatever is still outstanding again.
      const target = operation.kind === 'create' ? operation.nodeKey : idOf.get(operation.nodeKey);
      if (target === undefined) return [];
      if (operation.kind === 'delete' || operation.kind === 'update') return [build(operation, target, null, null, null)];
      const parent = parentOf(operation.parentKey);
      if (parent === null) return [];
      // An anchor that does not resolve means "first": the neighbour we meant
      // is not on that side, so there is nothing to sit after.
      const after = operation.after === null ? null : (parentOf(operation.after)?.parent ?? null);
      if (operation.kind !== 'create') return [build(operation, target, parent.parent, after, null)];
      // The component, on the other hand, is NOT optional. A create that names
      // one we cannot resolve on this side would ask for an instance of nothing,
      // so it is dropped and re-derived next pass — the same rule the target and
      // the parent already follow, for the same reason.
      if (operation.componentKey === null) return [build(operation, target, parent.parent, after, null)];
      const component = parentOf(operation.componentKey);
      if (component === null || component.parent === null) return [];
      return [build(operation, target, parent.parent, after, component.parent)];
    });
  };

  const toDocumentOperations = (mapping: Mapping, operations: readonly SyncOperation[]): SyncDocumentOperation[] =>
    translate(operations, mapping.documentOfSync, (operation, nodeId, parentId, after, componentId): SyncDocumentOperation => {
      switch (operation.kind) {
        case 'create':
          return {
            kind: 'create',
            ref: nodeId,
            nodeKind: operation.nodeKind,
            parentId,
            after,
            componentId,
            properties: operation.properties,
          };
        case 'delete':
          return { kind: 'delete', nodeId };
        case 'place':
          return { kind: 'place', nodeId, parentId, after };
        case 'update':
          return { kind: 'update', nodeId, properties: operation.properties };
      }
    });

  const toPageOperations = (mapping: Mapping, operations: readonly SyncOperation[]): PageOperation[] =>
    translate(operations, mapping.clientOfSync, (operation, nodeKey, parentKey, after, componentKey): PageOperation => {
      switch (operation.kind) {
        case 'create':
          return {
            kind: 'create',
            ref: nodeKey,
            nodeKind: operation.nodeKind,
            parentKey,
            after,
            componentKey,
            properties: operation.properties,
          };
        case 'delete':
          return { kind: 'delete', nodeKey };
        case 'place':
          return { kind: 'place', nodeKey, parentKey, after };
        case 'update':
          return { kind: 'update', nodeKey, properties: operation.properties };
      }
    });

  /**
   * Ask the client to make these changes.
   *
   * A pairing with nobody on it simply keeps them pending: the baseline has not
   * moved, so the next reconcile — after the client comes back and says where it
   * is — produces the same operations again.
   */
  const sendWrite = (pairing: Pairing, operations: readonly SyncOperation[]): void => {
    if (pairing.connectionId === null) return;
    const page = toPageOperations(pairing.mapping, operations);
    if (page.length === 0) return;
    options.send(
      pairing.connectionId,
      hostMessage('page.write', nextHostFrameId(), { pageKey: pairing.pageKey, operations: page }),
    );
  };

  /** Forget sync keys for nodes neither side holds any more. */
  const prune = (pairing: Pairing, client: SyncPageState, document: readonly SyncNodeState[]): void => {
    const alive = new Set([...client.nodes, ...document].map((node) => node.nodeKey));
    for (const syncKey of [...pairing.mapping.clientOfSync.keys(), ...pairing.mapping.documentOfSync.keys()]) {
      if (alive.has(syncKey)) continue;
      const clientKey = pairing.mapping.clientOfSync.get(syncKey);
      const nodeId = pairing.mapping.documentOfSync.get(syncKey);
      if (clientKey !== undefined) pairing.mapping.syncOfClient.delete(clientKey);
      if (nodeId !== undefined) pairing.mapping.syncOfDocument.delete(nodeId);
      pairing.mapping.clientOfSync.delete(syncKey);
      pairing.mapping.documentOfSync.delete(syncKey);
    }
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
    adopt?: PageAdoption,
  ): Promise<{ applied: number; rejected: RejectedNode[] }> => {
    // Whatever the CLIENT could not read is already a refusal, in the client's
    // own words. Re-deriving a reason for it here would put the wrong sentence
    // on the screen — "this kind cannot be created" for a gradient that simply
    // has no neutral reading.
    const droppedByClient: RejectedNode[] = pairing.droppedByClient.map((element) => ({ ...element }));
    const documentNodes = documentStateFor(pairing);
    const result = reconcile({
      baseline: pairing.baseline,
      client: clientState,
      // When this page last MOVED, not when it was last read. A read time is
      // always "now", which would win every simultaneous-edit tie for Crystal
      // whether or not Crystal was the later hand.
      document: { observedAt: pairing.documentChangedAt, nodes: documentNodes },
      boundary: pairing.boundary,
      ...(adopt === undefined ? {} : { adopt }),
    });

    const documentOperations = toDocumentOperations(pairing.mapping, result.document);
    if (documentOperations.length > 0) {
      const created = await options.document.applyOperations(
        pairing.documentPageId,
        SYNC_UNDO_LABEL,
        documentOperations,
      );
      // The correspondence exists from this moment, and it exists because we
      // built it — never because two nodes looked alike.
      for (const entry of created) bindDocumentTo(pairing.mapping, entry.ref, entry.nodeId);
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

    const rejected = [
      ...droppedByClient,
      ...result.rejected.map((rejection): RejectedNode => ({
        // Named in the CLIENT's own id space when it has one, so a designer
        // looking at the plugin can find the element being talked about.
        nodeKey: pairing.mapping.clientOfSync.get(rejection.nodeKey) ?? rejection.nodeKey,
        name: rejection.name,
        kind: rejection.kind,
        reason: rejection.reason,
        detail: rejection.detail,
      })),
    ];
    pairing.rejected = rejected;
    prune(pairing, clientState, documentNodes);

    return { applied: documentOperations.length, rejected };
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

  /**
   * How many nodes this pairing actually CARRIES — one counterpart on each side.
   *
   * Not how many keys have been minted: a node that was cut still earns a key so
   * it can be named, and counting those would report a pairing as healthier than
   * it is.
   */
  const carriedCount = (mapping: Mapping): number =>
    [...mapping.clientOfSync.keys()].filter((syncKey) => mapping.documentOfSync.has(syncKey)).length;

  /**
   * What this pairing cannot carry AT ALL, stated once rather than per node.
   *
   * Properties and structure together, because a designer does not care which
   * of the two a thing is: a pairing that cannot reparent is a pairing where
   * moving something into a frame will not travel, and saying nothing about
   * that would be the silent loss the whole feature refuses. The boundary is
   * fixed for the pairing's lifetime, so once is the right number of times.
   */
  const STRUCTURE_NAMES: Record<SyncStructuralChange, string> = {
    place: 'reparenting and reordering',
    delete: 'deletion',
    bind: 'changing which component an instance points at',
  };

  const cutPropertiesFor = (boundary: SyncCapabilityBoundary): CutProperty[] => [
    ...SYNC_PROPERTIES.flatMap((property) => {
      const verdict = boundary.property(property);
      return verdict.carried ? [] : [{ property, detail: describeVerdict(verdict) }];
    }),
    ...(Object.keys(STRUCTURE_NAMES) as SyncStructuralChange[]).flatMap((change) => {
      const verdict = boundary.structure(change);
      return verdict.carried ? [] : [{ property: STRUCTURE_NAMES[change], detail: describeVerdict(verdict) }];
    }),
  ];

  const handlePair = async (
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'page.pair' }>,
  ): Promise<HostMessage[]> => {
    const capabilityHost = clientCapabilityHost.get(sessionToken);
    if (capabilityHost === undefined) {
      return error(message.id, 'NoClientIdentity', 'Say hello before pairing — the boundary needs your host profile.');
    }
    const page = options.document.activePage();
    if (page === null) {
      return error(message.id, 'NoDocumentPage', 'Crystal has no page open to pair with.');
    }

    const existing = pairings.get(sessionToken);
    if (existing !== undefined && existing.pageKey === message.body.pageKey && existing.documentPageId === page.id) {
      // A RESUME, not a first meeting. Adoption rebuilds one page from the
      // other, which is exactly right the first time and catastrophic the
      // second: the correspondence already exists, and re-adopting would
      // delete everything done on the non-authoritative side while the client
      // was away. The client cannot know it is resuming — it has a stored token
      // and a page, nothing more — so the session decides.
      const clientState = clientStateFor(existing.mapping, message.body.nodes, now());
      existing.clientState = clientState;
      existing.droppedByClient = message.body.dropped;
      existing.connectionId = connectionFor(sessionToken);
      existing.refusedByClient.clear();
      const resumed = await syncPairing(existing, clientState);

      return [
        hostMessage('page.paired', message.id, {
          pageKey: existing.pageKey,
          documentPage: { id: page.id, name: page.name },
          mapped: carriedCount(existing.mapping),
          rejected: resumed.rejected,
          cutProperties: existing.cutProperties,
        }),
      ];
    }

    existing?.unobserve();

    const boundary = createCapabilityBoundary({
      registry: options.registry,
      hosts: [options.capabilityHost, capabilityHost],
    });
    const mapping = emptyMapping();
    const pairing: Pairing = {
      pageKey: message.body.pageKey,
      pageName: message.body.pageName,
      documentPageId: page.id,
      mapping,
      boundary,
      // Both sides start from nothing agreed. The adoption pass below is what
      // turns that into a full correspondence, by building one side from the
      // other rather than by matching them up.
      baseline: EMPTY_BASELINE,
      clientState: clientStateFor(mapping, message.body.nodes, now()),
      documentChangedAt: now(),
      pendingClientOperations: [],
      rejected: [],
      droppedByClient: message.body.dropped,
      cutProperties: cutPropertiesFor(boundary),
      refusedByClient: new Set(),
      connectionId: connectionFor(sessionToken),
      unobserve: () => undefined,
    };
    pairings.set(sessionToken, pairing);
    pairing.unobserve = options.document.observe(page.id, () => onDocumentChanged(sessionToken));

    const { rejected } = await syncPairing(pairing, pairing.clientState, message.body.adopt);

    return [
      hostMessage('page.paired', message.id, {
        pageKey: pairing.pageKey,
        documentPage: { id: page.id, name: page.name },
        mapped: carriedCount(pairing.mapping),
        rejected,
        cutProperties: pairing.cutProperties,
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

    const clientState = clientStateFor(pairing.mapping, message.body.nodes, message.body.observedAt);
    pairing.clientState = clientState;
    pairing.droppedByClient = message.body.dropped;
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
   * exists, and this one describes the page that does. It also carries the ids
   * of everything the client just created, which is the moment those nodes gain
   * a correspondence.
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
    // Bind BEFORE reading the reported page, so the nodes the client just built
    // arrive under the key we asked for rather than under a fresh one.
    for (const created of message.body.created) bindClientTo(pairing.mapping, created.ref, created.nodeKey);
    for (const refusal of message.body.rejected) {
      const syncKey = pairing.mapping.syncOfClient.get(refusal.nodeKey) ?? refusal.nodeKey;
      pairing.refusedByClient.add(syncKey);
    }

    const clientState = clientStateFor(pairing.mapping, message.body.nodes, message.body.observedAt);
    pairing.clientState = clientState;
    pairing.droppedByClient = message.body.dropped;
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
            clientCapabilityHost.set(sessionToken, message.body.client.capabilityHost);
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
        mappedNodes: carriedCount(pairing.mapping),
        // The same field the reverse direction sends on, so what the product
        // shows and where a frame goes cannot disagree.
        connected: pairing.connectionId !== null,
        rejected: pairing.rejected,
        cutProperties: pairing.cutProperties,
        pendingClientOperations: pairing.pendingClientOperations,
      }));
    },

    dispose() {
      for (const pairing of pairings.values()) pairing.unobserve();
    },
  };
}
