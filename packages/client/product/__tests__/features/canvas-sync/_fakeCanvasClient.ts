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
  type CreatedNode,
  type FilePageOperation,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
  type DroppedElement,
  type PageOperation,
  type RejectedNode,
  type SyncWritePhase,
  type UnreadableValue,
} from '@repo/canvas-sync/protocol';
import { seatAfter, splitPageOperations } from '@repo/canvas-sync/reconcile';
import {
  absorbChanges,
  CARRIED_PROPERTY_ALIASES,
  materializeFile,
  noteWrite,
  type AppliedOperation,
  type AppliedPageOperation,
  type FileMirror,
  type FileReader,
  type ObservedChange,
} from '@repo/canvas-sync/observe';
import type { SyncPropertyBag, SyncPropertyValue } from '@repo/canvas-sync/properties';
import type { FakeLocalBridge } from './_fakeLocalBridge';

export interface ClientNode {
  kind: string;
  /** The page this node is on. A pairing binds the FILE, so every node names one. */
  pageKey: string;
  parentKey: string | null;
  index: number;
  properties: SyncPropertyBag;
  /** The component this node is an INSTANCE of. Absent on every other kind. */
  componentKey?: string | null;
}

export interface FakeCanvasClient {
  /** Announce this page to Crystal and become its paired client. */
  pair(adopt?: PageAdoption): Promise<void>;
  /**
   * Ask Crystal whether this file may return to a pairing without a code.
   *
   * The one frame a client may send while unpaired, so this one deliberately
   * does NOT connect or say hello first — a caller that had to be paired to ask
   * could not answer the question the ask exists for.
   */
  askIfReconnectable(): Promise<boolean>;
  /**
   * ASK to come back to a pairing this file already has, without a code and
   * without choosing which side wins.
   *
   * No adoption argument, because the frame has no field for one. That is the
   * property, not an omission in the fake.
   *
   * It binds nothing on its own: Crystal names the pairing to somebody there and
   * waits for a press. A caller wanting the whole return drives `decideReturn`
   * afterwards, which is what the panel does.
   */
  reconnect(): Promise<void>;
  /** The code of the last `session.error` Crystal sent this client, if any. */
  lastRefusal(): string | null;
  /** A person dragging a node in the other tool. */
  drag(nodeKey: string, x: number, y: number): Promise<void>;
  /** One frame of that drag with the pointer still DOWN — reported as a preview. */
  dragLive(nodeKey: string, x: number, y: number): Promise<void>;
  /** The pointer coming up: the gesture is closed, whether or not it moved. */
  drop(): Promise<void>;
  /** A person changing any carried property in the other tool. */
  change(nodeKey: string, properties: SyncPropertyBag): Promise<void>;
  /** A person drawing a new node in the other tool. */
  create(nodeKey: string, node: Partial<ClientNode>): Promise<void>;
  /** A person deleting a node in the other tool. */
  destroy(nodeKey: string): Promise<void>;
  position(nodeKey: string): { x: number; y: number };
  property(nodeKey: string, property: keyof SyncPropertyBag): SyncPropertyValue | undefined;
  has(nodeKey: string): boolean;
  keys(): readonly string[];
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
  /**
   * The node is still on the page, but the client's own read can no longer
   * describe it — a gradient with no neutral shape painted onto it. Pass `null`
   * to make it readable again.
   */
  refuseToRead(nodeKey: string, detail: string | null): void;
  /**
   * The node crosses, but ONE of its values has no neutral reading — a frame
   * whose one fill is a radial gradient, or whose blend mode is a compositing
   * mode outside the neutral 16. The property is left out of what this client
   * reports and named instead. Pass `null` to read it again.
   */
  refuseValue(nodeKey: string, property: string, detail: string | null): void;
  /**
   * Announce EVERY node as changed, without changing any of them.
   *
   * What a client that resolved each instance against its component would do
   * after one component edit. Figma deliberately does not — and this exists so a
   * test can prove that even if one did, none of it comes back as news.
   */
  announceAll(): Promise<void>;
}

/**
 * A design tool's transform matrix, in one line.
 *
 * Placement is stored as a matrix and read back out of it, so what comes back
 * is never bit-identical to what went in. This is the whole reason a tolerance
 * exists, and a fake that stored numbers faithfully would make every echo test
 * pass for the wrong reason.
 */
const normalize = (value: SyncPropertyValue | undefined): SyncPropertyValue | undefined =>
  typeof value === 'number' ? value - 0.0000021 : value;

/** What every node on this client's page reports. */
const DEFAULT_PROPERTIES: SyncPropertyBag = {
  x: 0,
  y: 0,
  width: 100,
  height: 60,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal',
};

/** Only geometry goes through the matrix; a colour is stored as written. */
const NORMALIZED = new Set(['x', 'y', 'width', 'height', 'rotation']);

/**
 * What a node of this kind reports BEYOND the common scalars.
 *
 * An instance always reports its typed properties, even when it has none —
 * because "an instance with nothing set" and "not an instance" are different
 * facts, and a side that reported neither would leave the reconciler unable to
 * carry the first property anyone ever set. A real client behaves the same way.
 */
const KIND_PROPERTIES: Record<string, SyncPropertyBag> = {
  instance: { componentProperties: {} },
  component: { variantProperties: {} },
};

export function fakeCanvasClient(options: {
  bridge: FakeLocalBridge;
  connectionId: string;
  fileKey: string;
  fileName: string;
  /** Where this client's file lives, when its host will say. Most cannot. */
  fileUrl?: string;
  /** The client's first page — where a seeded node lands unless it says otherwise. */
  pageKey: string;
  pageName: string;
  nodes: Record<string, Partial<ClientNode>>;
}): FakeCanvasClient {
  const nodes = new Map<string, ClientNode>(
    Object.entries(options.nodes).map(([key, node], index) => [
      key,
      {
        kind: node.kind ?? 'rect',
        pageKey: node.pageKey ?? options.pageKey,
        parentKey: node.parentKey ?? null,
        index: node.index ?? index,
        ...(node.componentKey === undefined ? {} : { componentKey: node.componentKey }),
        // A real client reports every property its node HAS, so the fixture
        // does too — a property one side never mentions is one the reconciler
        // deliberately leaves alone, and a fixture that under-reports would
        // quietly narrow what the tests cover.
        properties: {
          ...DEFAULT_PROPERTIES,
          name: key,
          ...(KIND_PROPERTIES[node.kind ?? 'rect'] ?? {}),
          ...node.properties,
        },
      },
    ]),
  );
  const sentKinds: string[] = [];
  /** Has a live tick gone out that no settle has closed? */
  let livePending = false;
  const clock = { skew: 0 };
  /** Nodes this page still holds that this client's own read refuses. */
  const unreadable = new Map<string, DroppedElement>();
  /** Values of nodes it DOES carry that its read refuses: node → property → why. */
  const refusedValues = new Map<string, Map<string, string>>();
  let refusing = false;
  let minted = 0;
  const observedNow = (): number => Date.now() + clock.skew;

  /** The client's pages, in order. The first is the one a seeded node lands on. */
  const pages: ObservedPage[] = [{ pageKey: options.pageKey, name: options.pageName, index: 0 }];
  let mintedPages = 0;
  const renumberPages = (): void => {
    pages.forEach((page, index) => {
      pages[index] = { ...page, index };
    });
  };
  let mirror: FileMirror = materializeFile(options.fileKey, pages, []);
  let paired = false;
  /** Crystal's last answer to `session.status`, and its last refusal. */
  let reconnectable = false;
  let lastError: string | null = null;
  /**
   * The session token this client has been given, as the real plugin stores it.
   *
   * Held rather than ignored because it decides something: a connection that
   * presents a stored token is one the shell reports as `resumed`, and Crystal
   * refuses to let a `file.pair` RESUME an existing pairing on one of those —
   * the press is the way back. A fake that minted a fresh token on every
   * connection would look to Crystal exactly like somebody typing a fresh code
   * each time, which is the one thing a returning plugin never does.
   */
  let storedToken: string | null = null;
  let frameCounter = 0;

  const observed = (nodeKey: string): ObservedNode => {
    const node = nodes.get(nodeKey)!;
    const refused = refusedValues.get(nodeKey);
    return {
      nodeKey,
      pageKey: node.pageKey,
      kind: node.kind,
      parentKey: node.parentKey,
      index: node.index,
      // A refused value is ABSENT from what this client reports — carrying it
      // would state something the client cannot read — and named separately, so
      // the absence is not mistaken for "this node has no such property".
      properties:
        refused === undefined
          ? node.properties
          : Object.fromEntries(Object.entries(node.properties).filter(([key]) => !refused.has(key))),
      ...(node.componentKey === undefined ? {} : { componentKey: node.componentKey }),
    };
  };

  const wholePage = (): ObservedNode[] =>
    [...nodes.keys()].filter((key) => !unreadable.has(key)).map(observed);

  /** What this client's read cannot describe, in its own words. */
  const dropped = (): DroppedElement[] => [...unreadable.values()];

  /** Values it could not read on nodes it DID carry, named against each node. */
  const unreadableValues = (): UnreadableValue[] =>
    [...refusedValues].flatMap(([nodeKey, properties]) =>
      unreadable.has(nodeKey) || !nodes.has(nodeKey)
        ? []
        : [...properties].map(([property, detail]) => ({
            nodeKey,
            kind: nodes.get(nodeKey)!.kind,
            // The element's own NAME, the way a real client reports it — that
            // is the word a designer can find on their canvas.
            name: String(nodes.get(nodeKey)!.properties.name ?? nodeKey),
            property,
            detail,
          })),
    );

  const writeProperties = (node: ClientNode, properties: SyncPropertyBag): void => {
    const next: Record<string, SyncPropertyValue> = { ...node.properties } as Record<string, SyncPropertyValue>;
    for (const [property, value] of Object.entries(properties)) {
      if (value === undefined) continue;
      next[property] = (NORMALIZED.has(property) ? normalize(value) : value) as SyncPropertyValue;
    }
    node.properties = next;
  };

  const descendants = (nodeKey: string): string[] => {
    const going = [nodeKey];
    for (let cursor = 0; cursor < going.length; cursor += 1) {
      for (const [key, node] of nodes) {
        if (node.parentKey === going[cursor] && !going.includes(key)) going.push(key);
      }
    }
    return going;
  };

  const send = async (frame: string, kind: string): Promise<void> => {
    sentKinds.push(kind);
    await options.bridge.deliver(options.connectionId, frame);
  };

  const sendState = async (observedAt: number, phase: SyncWritePhase): Promise<void> => {
    await send(
      encodeFrame(clientMessage('file.state', `client-${++frameCounter}`, {
        fileKey: mirror.fileKey,
        pages: mirror.pages,
        observedAt,
        phase,
        nodes: mirror.nodes,
        dropped: dropped(),
        unreadable: unreadableValues(),
      })),
      'file.state',
    );
  };

  const reader: FileReader = {
    readFile: async () => ({
      fileKey: options.fileKey,
      pages: [...pages],
      nodes: wholePage(),
      unreadable: [...unreadable.keys()],
    }),
    readPages: async () => [...pages],
    readNodes: async (nodeKeys) => ({
      nodes: nodeKeys.filter((key) => nodes.has(key) && !unreadable.has(key)).map(observed),
      unreadable: nodeKeys.filter((key) => unreadable.has(key)),
    }),
  };

  /**
   * The SHIPPED decision, not a restatement of it: `absorbChanges` is the same
   * function the Figma client calls. This file supplies the two reads and the
   * socket, which is all a client is.
   */
  const reportIfChanged = async (
    changes: readonly ObservedChange[],
    observedAt: number,
    phase: SyncWritePhase = 'settle',
  ): Promise<void> => {
    if (!paired) return;
    const update = await absorbChanges(mirror, changes, reader);
    mirror = update.mirror;
    // A gesture that ended where its last tick left it still has to be CLOSED,
    // exactly as the shipped client does it — see `livePending` there.
    if (update.changed || (phase === 'settle' && livePending)) await sendState(observedAt, phase);
    livePending = phase === 'live';
  };

  const applyWrite = async (
    fileKey: string,
    pageOperations: readonly FilePageOperation[],
    operations: readonly PageOperation[],
  ): Promise<void> => {
    if (!paired || fileKey !== mirror.fileKey) return;

    const rejected: RejectedNode[] = [];
    const created: CreatedNode[] = [];
    const createdPages: { readonly ref: string; readonly pageKey: string }[] = [];
    const appliedPages: AppliedPageOperation[] = [];
    const applied: AppliedOperation[] = [];
    const announced: ObservedChange[] = [];
    const realOf = new Map<string, string>();
    const realPageOf = new Map<string, string>();
    const resolve = (key: string | null): string | null => (key === null ? null : (realOf.get(key) ?? key));
    const resolvePage = (key: string): string => realPageOf.get(key) ?? key;

    /** The client's three phases, split by the one implementation of the rule. */
    const applyPages = (phase: readonly FilePageOperation[]): void => {
      for (const operation of phase) {
        // The shipped seat rule, not a restatement of it.
        const anchor = (moving: string | null, after: string | null): number =>
          seatAfter(
            pages.map((page) => page.pageKey),
            moving,
            after === null ? null : resolvePage(after),
          );
        switch (operation.kind) {
          case 'create-page': {
            const pageKey = `client-page-${++mintedPages}`;
            realPageOf.set(operation.ref, pageKey);
            createdPages.push({ ref: operation.ref, pageKey });
            pages.splice(anchor(pageKey, operation.after), 0, { pageKey, name: operation.name, index: 0 });
            renumberPages();
            appliedPages.push({
              kind: 'create-page',
              pageKey,
              name: operation.name,
              index: pages.findIndex((page) => page.pageKey === pageKey),
            });
            break;
          }
          case 'delete-page': {
            const at = pages.findIndex((page) => page.pageKey === operation.pageKey);
            if (at < 0) break;
            pages.splice(at, 1);
            renumberPages();
            // A page takes its content, exactly as both real hosts do.
            for (const [key, node] of [...nodes]) {
              if (node.pageKey !== operation.pageKey) continue;
              nodes.delete(key);
              announced.push({ kind: 'removed', nodeKey: key });
            }
            appliedPages.push({ kind: 'delete-page', pageKey: operation.pageKey });
            break;
          }
          case 'rename-page': {
            const at = pages.findIndex((page) => page.pageKey === operation.pageKey);
            if (at < 0) break;
            pages[at] = { ...pages[at]!, name: operation.name };
            appliedPages.push({ kind: 'rename-page', pageKey: operation.pageKey, name: operation.name });
            break;
          }
          case 'move-page': {
            const at = pages.findIndex((page) => page.pageKey === operation.pageKey);
            if (at < 0) break;
            const seat = anchor(operation.pageKey, operation.after);
            const [page] = pages.splice(at, 1);
            pages.splice(seat, 0, page!);
            renumberPages();
            appliedPages.push({
              kind: 'move-page',
              pageKey: operation.pageKey,
              index: pages.findIndex((entry) => entry.pageKey === operation.pageKey),
            });
            break;
          }
        }
        announced.push({ kind: 'pages' });
      }
    };

    /**
     * An operation names a NEIGHBOUR; this page turns it into a position.
     *
     * The point of the anchor is that the walk below counts THIS page's
     * children — including the ones Crystal never heard of — so cut content
     * stays exactly where it was.
     */
    const indexAfter = (pageKey: string, parentKey: string | null, after: string | null): number => {
      if (after === null) return 0;
      const siblings = [...nodes.entries()]
        .filter(([, node]) => node.pageKey === pageKey && node.parentKey === parentKey)
        .sort((left, right) => left[1].index - right[1].index);
      const at = siblings.findIndex(([key]) => key === after);
      return at < 0 ? 0 : at + 1;
    };

    const phased = splitPageOperations(pageOperations);
    applyPages(phased.before);

    for (const operation of operations) {
      const target = operation.kind === 'create' ? operation.ref : operation.nodeKey;
      if (refusing) {
        rejected.push({ nodeKey: target, name: '', kind: '', reason: 'WriteRefused', detail: 'locked' });
        continue;
      }
      if (operation.kind !== 'create' && !nodes.has(operation.nodeKey)) {
        rejected.push({ nodeKey: target, name: '', kind: '', reason: 'UnmappedNode', detail: 'no such node' });
        continue;
      }

      switch (operation.kind) {
        case 'create': {
          // The client owns its own ids, and Crystal learns them from the
          // report below — never by guessing where the node landed.
          const nodeKey = `client-node-${++minted}`;
          realOf.set(operation.ref, nodeKey);
          created.push({ ref: operation.ref, nodeKey });
          const parentKey = resolve(operation.parentKey);
          const pageKey = resolvePage(operation.pageKey);
          const node: ClientNode = {
            kind: operation.nodeKind,
            pageKey,
            parentKey,
            // Half a place, so a later sibling still sorts behind it.
            index: indexAfter(pageKey, parentKey, resolve(operation.after)) - 0.5,
            properties: {},
            // An instance is born bound. Anything else has no binding at all,
            // which is a different fact from being bound to nothing.
            ...(operation.nodeKind === 'instance'
              ? { componentKey: resolve(operation.componentKey) }
              : {}),
          };
          nodes.set(nodeKey, node);
          writeProperties(node, operation.properties);
          applied.push({
            kind: 'create',
            nodeKey,
            nodeKind: node.kind,
            pageKey: node.pageKey,
            parentKey: node.parentKey,
            index: node.index,
            properties: node.properties,
            ...(node.componentKey === undefined ? {} : { componentKey: node.componentKey }),
          });
          announced.push({ kind: 'created', nodeKey });
          break;
        }
        case 'delete': {
          for (const key of descendants(operation.nodeKey)) {
            nodes.delete(key);
            announced.push({ kind: 'removed', nodeKey: key });
          }
          applied.push(operation);
          break;
        }
        case 'place': {
          const node = nodes.get(operation.nodeKey)!;
          node.pageKey = resolvePage(operation.pageKey);
          node.parentKey = resolve(operation.parentKey);
          node.index = indexAfter(node.pageKey, node.parentKey, resolve(operation.after)) - 0.5;
          applied.push({
            kind: 'place',
            nodeKey: operation.nodeKey,
            pageKey: node.pageKey,
            parentKey: node.parentKey,
            index: node.index,
          });
          announced.push({ kind: 'properties', nodeKey: operation.nodeKey, properties: ['parent', 'order'] });
          break;
        }
        case 'update': {
          writeProperties(nodes.get(operation.nodeKey)!, operation.properties);
          applied.push(operation);
          announced.push({
            kind: 'properties',
            nodeKey: operation.nodeKey,
            properties: Object.keys(operation.properties),
          });
          break;
        }
      }
    }
    applyPages(phased.after);
    if (applied.length > 0 || appliedPages.length > 0) mirror = noteWrite(mirror, applied, appliedPages);

    await send(
      encodeFrame(clientMessage('file.written', `client-${++frameCounter}`, {
        fileKey: mirror.fileKey,
        pages: mirror.pages,
        observedAt: observedNow(),
        applied: applied.length + appliedPages.length,
        created,
        createdPages,
        rejected,
        rejectedPages: [],
        nodes: mirror.nodes,
        dropped: dropped(),
        unreadable: unreadableValues(),
      })),
      'file.written',
    );

    // The host announces our write too, and cannot say it was ours. This is the
    // event the filter exists for.
    await reportIfChanged(announced, observedNow());
  };

  /**
   * Knock on the bridge the way this client's own history says it would.
   *
   * The FIRST connection redeems a pairing code, so it presents no token and the
   * shell mints one. Every later one presents what it was given, which is what
   * the shell reports as `resumed`.
   */
  const connect = (): void => {
    options.bridge.connect({
      connectionId: options.connectionId,
      origin: 'null',
      ...(storedToken === null ? {} : { sessionToken: storedToken, resumed: true }),
    });
  };

  options.bridge.onSent(({ connectionId, frame }) => {
    if (connectionId !== options.connectionId) return;
    const message = parseHostFrame(frame);
    if (message === null) return;
    if (message.kind === 'session.welcome') storedToken = message.body.sessionToken;
    if (message.kind === 'file.paired') paired = true;
    if (message.kind === 'session.active') reconnectable = message.body.reconnectable;
    if (message.kind === 'session.error') lastError = message.body.code;
    if (message.kind === 'file.write') {
      void applyWrite(message.body.fileKey, message.body.pages, message.body.operations);
    }
  });

  return {
    sentKinds,
    clock,
    refuseWrites() {
      refusing = true;
    },
    refuseValue(nodeKey, property, detail) {
      const refused = refusedValues.get(nodeKey) ?? new Map<string, string>();
      if (detail === null) refused.delete(property);
      else refused.set(property, detail);
      if (refused.size === 0) refusedValues.delete(nodeKey);
      else refusedValues.set(nodeKey, refused);
    },
    refuseToRead(nodeKey, detail) {
      if (detail === null) unreadable.delete(nodeKey);
      else {
        unreadable.set(nodeKey, {
          nodeKey,
          kind: nodes.get(nodeKey)?.kind ?? 'rect',
          name: nodeKey,
          reason: 'UnreadableProperty',
          detail,
        });
      }
    },
    position(nodeKey) {
      const node = nodes.get(nodeKey)!;
      return { x: node.properties.x as number, y: node.properties.y as number };
    },
    property(nodeKey, property) {
      return nodes.get(nodeKey)?.properties[property];
    },
    has: (nodeKey) => nodes.has(nodeKey),
    keys: () => [...nodes.keys()],
    async pair(adopt = 'client') {
      connect();
      await send(
        encodeFrame(clientMessage('session.hello', `client-${++frameCounter}`, {
          client: { name: 'fake-canvas-client', version: '1.0.0', capabilityHost: 'figma' },
        })),
        'session.hello',
      );
      mirror = materializeFile(options.fileKey, pages, wholePage());
      await send(
        encodeFrame(clientMessage('file.pair', `client-${++frameCounter}`, {
          fileKey: options.fileKey,
          fileName: options.fileName,
          ...(options.fileUrl === undefined ? {} : { fileUrl: options.fileUrl }),
          adopt,
          pages: mirror.pages,
          nodes: mirror.nodes,
          dropped: dropped(),
          unreadable: unreadableValues(),
        })),
        'file.pair',
      );
    },
    lastRefusal: () => lastError,
    async askIfReconnectable() {
      connect();
      reconnectable = false;
      // Say hello first: the answer is about a pairing to a named destination,
      // so a caller with no destination is told no. And carry the link, which is
      // the only thing on the frame that identifies a FILE.
      await send(
        encodeFrame(clientMessage('session.hello', `client-${++frameCounter}`, {
          client: { name: 'fake-canvas-client', version: '1.0.0', capabilityHost: 'figma' },
        })),
        'session.hello',
      );
      await send(
        encodeFrame(clientMessage('session.status', `client-${++frameCounter}`, {
          fileKey: options.fileKey,
          ...(options.fileUrl === undefined ? {} : { fileUrl: options.fileUrl }),
        })),
        'session.status',
      );
      return reconnectable;
    },
    async reconnect() {
      connect();
      lastError = null;
      await send(
        encodeFrame(clientMessage('session.hello', `client-${++frameCounter}`, {
          client: { name: 'fake-canvas-client', version: '1.0.0', capabilityHost: 'figma' },
        })),
        'session.hello',
      );
      mirror = materializeFile(options.fileKey, pages, wholePage());
      await send(
        encodeFrame(clientMessage('session.reconnect', `client-${++frameCounter}`, {
          fileKey: options.fileKey,
          // Corroboration rather than the identity the gate turns on: a link
          // that CONTRADICTS the pairing's refuses the return, and an absent one
          // refuses nothing — which is the case the ordinary Figma build is in,
          // and the reason a press decides instead.
          ...(options.fileUrl === undefined ? {} : { fileUrl: options.fileUrl }),
          pages: mirror.pages,
          nodes: mirror.nodes,
          dropped: dropped(),
          unreadable: unreadableValues(),
        })),
        'session.reconnect',
      );
    },
    drag(nodeKey, x, y) {
      return this.change(nodeKey, { x, y });
    },
    async dragLive(nodeKey, x, y) {
      const node = nodes.get(nodeKey);
      if (node === undefined) return;
      writeProperties(node, { x, y });
      // One frame of a held pointer. The client's own quiet window is what
      // decides the phase in the shipped plugin; here the test says which frame
      // of the gesture this is, because a fake driving a soak at ten ticks a
      // second cannot also be waiting out a real clock.
      await reportIfChanged([{ kind: 'properties', nodeKey, properties: ['x', 'y'] }], observedNow(), 'live');
    },
    async drop() {
      await reportIfChanged([], observedNow(), 'settle');
    },
    async change(nodeKey, properties) {
      const node = nodes.get(nodeKey);
      if (node === undefined) return;
      writeProperties(node, properties);
      // Stamped when the hand moved, not when the frame goes — the same rule
      // the shipped client follows, and the one that makes a tie mean anything.
      await reportIfChanged(
        [{ kind: 'properties', nodeKey, properties: Object.keys(properties) }],
        observedNow(),
      );
    },
    async announceAll() {
      // EVERY carried word, not a convenient few: a naive client resolving each
      // instance against its component would announce exactly this, and a test
      // that named only geometry would let the filter answer an easier question
      // than the one the criterion asks.
      await reportIfChanged(
        [...nodes.keys()].map((nodeKey) => ({
          kind: 'properties' as const,
          nodeKey,
          properties: [...CARRIED_PROPERTY_ALIASES.keys()],
        })),
        observedNow(),
      );
    },
    async create(nodeKey, node) {
      nodes.set(nodeKey, {
        kind: node.kind ?? 'rect',
        pageKey: node.pageKey ?? options.pageKey,
        parentKey: node.parentKey ?? null,
        index: node.index ?? nodes.size,
        properties: {
          ...DEFAULT_PROPERTIES,
          name: nodeKey,
          ...(KIND_PROPERTIES[node.kind ?? 'rect'] ?? {}),
          ...node.properties,
        },
        ...(node.componentKey === undefined ? {} : { componentKey: node.componentKey }),
      });
      await reportIfChanged([{ kind: 'created', nodeKey }], observedNow());
    },
    async destroy(nodeKey) {
      const going = descendants(nodeKey);
      for (const key of going) nodes.delete(key);
      await reportIfChanged(going.map((key) => ({ kind: 'removed' as const, nodeKey: key })), observedNow());
    },
  };
}
