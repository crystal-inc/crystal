/// <reference types="@figma/plugin-typings" />

/**
 * The Figma client of Crystal's local document API — the main-thread half.
 *
 * The split is forced by the platform and it happens to be the right one: the
 * main thread can read and write the document but cannot hold a socket, and the
 * UI iframe can hold a socket but cannot see the document. So this file owns
 * everything that means anything — reading the page through the neutral SDK,
 * applying what Crystal asks for, building protocol frames, understanding
 * replies — and the iframe stays a pipe that moves strings.
 *
 * NOTHING is read before the user consents. The iframe opens on a consent
 * screen; the page load, the change subscription and the first read all happen
 * inside `startReading`, which only runs once the iframe reports that the person
 * pressed Connect.
 *
 * Three decisions live here and nowhere else:
 *
 * 1. **The paired page is a page, not "the current page".** Every read names the
 *    page this session paired, so an edit a collaborator makes there still
 *    arrives while this user is looking at a different page. Every WRITE is
 *    confined to that same page — a product choice about where sync may act,
 *    not a platform limit, since a loaded page is perfectly writable.
 * 2. **The whole page is read exactly once**, at pairing. After that a change
 *    event is answered with the narrowest read that can answer it, decided by
 *    `@repo/canvas-sync/observe`.
 * 3. **This plugin acts as this user**, so Figma's change event cannot tell our
 *    own writes from the user's hand. The filter is the page mirror; this file's
 *    only job in it is to perform the reads it asks for.
 */

import {
  clientMessage,
  encodeFrame,
  isHostMessage,
  parseHostFrame,
  type CreatedNode,
  type DroppedElement,
  type ObservedNode,
  type PageAdoption,
  type PageOperation,
  type RejectedNode,
} from '../../src/protocol';
import {
  absorbChanges,
  materializePage,
  noteWrite,
  type AppliedOperation,
  type ObservedChange,
  type PageMirror,
  type PageReader,
} from '../../src/observe';
import type { SyncPropertyBag, SyncPropertyValue } from '../../src/properties';
import {
  nodeId,
  type DroppedNode,
  type NodeId,
  type NodeKind,
  type PageNodeSnapshot,
  type Staged,
  type Tx,
  type Universal,
} from '@glaze/universal-plugin';

/** Figma injects the built `ui.html` here. */
declare const __html__: string;

/**
 * The host profile this client's abilities are registered under in the
 * capability registry. Crystal derives the boundary from it, so a kind or
 * property the registry marks unavailable HERE is cut rather than attempted.
 */
const CAPABILITY_HOST = 'figma';
const CLIENT = { name: 'figma-canvas-sync', version: '2.0.0', capabilityHost: CAPABILITY_HOST } as const;
const SESSION_TOKEN_KEY = 'crystal.canvas-sync.sessionToken';
/** Coalesce a drag's flood of document changes into one read. */
const CHANGE_DEBOUNCE_MS = 120;
/** The undo entry a frame from Crystal produces on this side. */
const WRITE_LABEL = 'Sync from Crystal';

/** What the iframe sends up. Closed, like the wire protocol it feeds. */
type UiMessage =
  | { readonly type: 'ui.ready' }
  | { readonly type: 'ui.connected'; readonly adopt: PageAdoption }
  | { readonly type: 'ui.disconnected'; readonly reason: 'closed' | 'refused' }
  | { readonly type: 'ui.frame'; readonly frame: string };

/** What this thread sends down. */
type MainMessage =
  | { readonly type: 'main.resume'; readonly sessionToken: string | null }
  | { readonly type: 'main.frame'; readonly frame: string }
  | { readonly type: 'main.status'; readonly text: string };

let frameCounter = 0;
const nextFrameId = (): string => `figma-${++frameCounter}`;

/**
 * The SDK's neutral paint / stroke / effect structures, seen as the JSON they
 * already are.
 *
 * Every field in them is a number, a string, a boolean or another such
 * structure, so the value crossing the wire is unchanged — but TypeScript will
 * not accept an `interface` where an index signature is expected, so the
 * crossing is stated ONCE here rather than at each call site. Canvas sync
 * deliberately does not model these shapes: it moves and compares them, and a
 * second definition of a paint would be a copy of the SDK's, free to drift.
 */
const asJson = (value: readonly unknown[]): SyncPropertyValue => value as SyncPropertyValue;

/**
 * Every carried property this node has, and none it does not.
 *
 * Absence is a FACT here, not a gap: a rectangle has no `characters` and a group
 * has no `fills`, and the reconciler treats "cannot report" differently from
 * "reports empty". The SDK's page read already makes that distinction, so this
 * only has to preserve it.
 */
const propertiesOf = (node: PageNodeSnapshot): SyncPropertyBag => ({
  x: node.x,
  y: node.y,
  width: node.width,
  height: node.height,
  rotation: node.rotation,
  name: node.name,
  opacity: node.opacity,
  visible: node.visible,
  locked: node.locked,
  ...(node.blendMode === undefined ? {} : { blendMode: node.blendMode }),
  ...(node.cornerRadius === undefined ? {} : { cornerRadius: node.cornerRadius }),
  ...(node.fills === undefined ? {} : { fills: asJson(node.fills) }),
  ...(node.strokes === undefined ? {} : { strokes: asJson(node.strokes) }),
  ...(node.effects === undefined ? {} : { effects: asJson(node.effects) }),
  ...(node.characters === undefined ? {} : { characters: node.characters }),
  // Reported precisely so it can be REFUSED. The registry says no host honours
  // a mask, so Crystal cuts the whole node and names it — and a reader that
  // stayed quiet here would have handed over a plain shape instead.
  ...(node.isMask === undefined ? {} : { isMask: node.isMask }),
});

const observed = (node: PageNodeSnapshot): ObservedNode => ({
  nodeKey: String(node.id),
  kind: node.kind,
  parentKey: node.parentId === null ? null : String(node.parentId),
  index: node.index,
  properties: propertiesOf(node),
});

export async function run(universal: Universal): Promise<void> {
  // One source builds an artifact per host, and only Figma has the document,
  // iframe and storage this client is written against.
  if (universal.host !== 'figma') return;

  let connected = false;
  let paired = false;
  let reading = false;
  let adopt: PageAdoption = 'client';
  let pending: ReturnType<typeof setTimeout> | undefined;
  /** The page as we last knew it. The echo filter's whole memory. */
  let mirror: PageMirror = materializePage('', []);
  /** Changes Figma announced and we have not yet decided about. */
  let announced: ObservedChange[] = [];
  /**
   * When the state about to be reported became true — the moment of the LAST
   * announcement in the batch.
   *
   * Neither end of the batch is arbitrary. Stamping at send time would put this
   * side a whole debounce later than it was, and stamping at the batch's first
   * event would put it a whole drag EARLIER, because what is reported is where
   * the drag ended and not where it began. Both make a simultaneous edit resolve
   * by an accident of timing rather than by whose hand was last.
   *
   * Both applications run on this machine — the bridge is loopback only — so
   * the two clocks are the same clock and the comparison means something.
   */
  let announcedAt = 0;

  const toUi = (message: MainMessage): void => figma.ui.postMessage(message);

  /**
   * The paired page, read whole.
   *
   * Named explicitly rather than taken as `figma.currentPage`: this session is
   * bound to ONE page, and re-reading whatever the user happens to be looking at
   * would silently start describing a different document.
   */
  /**
   * What this read could not carry, in the reason the READ gave.
   *
   * Not folded into the node list under a made-up kind: Crystal would then have
   * to re-derive a reason from the host word, and would say "this kind cannot be
   * created" about a rectangle whose gradient simply had no neutral reading.
   * The element and the reason travel together, from the place that knows both.
   */
  const asDropped = (dropped: readonly DroppedNode[]): DroppedElement[] =>
    dropped.map((element) => ({
      nodeKey: String(element.id),
      kind: element.hostKind,
      name: element.name,
      reason: element.reason === 'UnsupportedAncestor' ? 'UnsupportedAncestor' : 'UnsupportedNodeKind',
      detail: element.detail,
    }));

  const readWholePage = async (): Promise<{
    pageKey: string;
    pageName: string;
    nodes: ObservedNode[];
    dropped: DroppedElement[];
  }> => {
    const page = await universal.readPage(mirror.pageKey === '' ? undefined : mirror.pageKey);
    return {
      pageKey: page.pageId,
      pageName: page.name,
      nodes: page.nodes.map(observed),
      dropped: asDropped(page.dropped),
    };
  };

  /** What the last whole-page read refused, kept so every report can repeat it. */
  let dropped: DroppedElement[] = [];

  const sendPair = async (): Promise<void> => {
    const page = await readWholePage();
    mirror = materializePage(page.pageKey, page.nodes);
    dropped = page.dropped;
    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('page.pair', nextFrameId(), {
        pageKey: page.pageKey,
        pageName: page.pageName,
        adopt,
        nodes: page.nodes,
        dropped,
      })),
    });
  };

  const sendState = (observedAt: number): void => {
    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('page.state', nextFrameId(), {
        pageKey: mirror.pageKey,
        observedAt,
        nodes: mirror.nodes,
        dropped,
      })),
    });
  };

  /** The two reads the filter asks for, and the only judgement this file makes. */
  const reader: PageReader = {
    readPage: async () => {
      const page = await readWholePage();
      dropped = page.dropped;
      return { pageKey: page.pageKey, nodes: page.nodes };
    },
    readNodes: async (nodeKeys) => {
      const read = await universal.readNodes(nodeKeys.map((key) => nodeId(key)));
      // A node that has just become unreadable joins the drop list rather than
      // going quiet; one that has become readable leaves it.
      const asked = new Set(nodeKeys);
      dropped = [...dropped.filter((element) => !asked.has(element.nodeKey)), ...asDropped(read.dropped)];
      return read.nodes.map(observed);
    },
  };

  /**
   * Decide what a batch of announcements means, and speak only if it means
   * something.
   *
   * Every decision lives in `absorbChanges`: most announcements are about
   * properties sync does not carry and cost no read at all, and what IS read is
   * compared against the mirror, where within the property type's tolerance it
   * is Crystal's own write coming back and the batch ends.
   */
  const reportIfChanged = async (): Promise<void> => {
    const changes = announced;
    const observedAt = announcedAt;
    // Taken before the pairing check: a change announced before pairing is
    // already in the snapshot `page.pair` sends, and keeping it would leave a
    // stale time attached to the next real batch.
    announced = [];
    if (!paired || changes.length === 0) return;

    const update = await absorbChanges(mirror, changes, reader);
    mirror = update.mirror;
    if (update.changed) sendState(observedAt);
  };

  const scheduleReport = (): void => {
    if (pending !== undefined) clearTimeout(pending);
    pending = setTimeout(() => {
      pending = undefined;
      void reportIfChanged();
    }, CHANGE_DEBOUNCE_MS);
  };

  /**
   * Which page a node sits on, walking up until a page is reached.
   *
   * Needed because `loadAllPagesAsync` is what makes `documentchange` fire at
   * all under this manifest's access mode, and it makes it fire for EVERY page.
   * A change somewhere else in the file is not this pairing's business.
   */
  const pageOf = (node: BaseNode | null): string | null => {
    let cursor: BaseNode | null = node;
    while (cursor !== null && cursor.type !== 'PAGE') {
      cursor = 'parent' in cursor ? cursor.parent : null;
    }
    return cursor === null ? null : cursor.id;
  };

  /**
   * Is this change about the page we paired?
   *
   * A node we already hold is on it by definition. Anything else is asked
   * directly, and a node whose page cannot be determined — a deletion, whose
   * node is already detached — is kept only when the mirror knew it.
   */
  const onPairedPage = (change: DocumentChange): boolean => {
    if (mirror.nodes.some((node) => node.nodeKey === String(change.id))) return true;
    if (change.type === 'DELETE') return false;
    return pageOf(('node' in change ? change.node : null) as BaseNode | null) === mirror.pageKey;
  };

  /**
   * Figma's change events, translated into the neutral vocabulary the filter
   * reads. Property NAMES travel verbatim — the filter owns which words mean a
   * property sync carries, so that decision stays in one testable place.
   */
  const onDocumentChange = (event: DocumentChangeEvent): void => {
    announcedAt = Date.now();
    for (const change of event.documentChanges) {
      // Scoped HERE rather than in the filter: only this side knows which page
      // a node is on, and letting an off-page node through would have Crystal
      // build a counterpart for something the pairing never agreed to watch.
      if (!onPairedPage(change)) continue;
      if (change.type === 'CREATE') announced.push({ kind: 'created', nodeKey: String(change.id) });
      else if (change.type === 'DELETE') announced.push({ kind: 'removed', nodeKey: String(change.id) });
      else if (change.type === 'PROPERTY_CHANGE') {
        announced.push({ kind: 'properties', nodeKey: String(change.id), properties: change.properties });
      }
    }
    scheduleReport();
  };

  /**
   * Stage every property the operation carries.
   *
   * Deliberately NOT filtered against a per-kind allowlist here. Such a list
   * would be a second answer to what can cross, free to drift from the
   * capability registry that gives the first — and it would drop a write
   * SILENTLY, which is the one thing this feature promises never to do. A
   * property a node cannot hold is refused by the host at commit, loudly, and
   * comes back to Crystal as a refusal it can show.
   *
   * In practice it does not arise: Crystal only asks for a property this node
   * REPORTED, and a rectangle does not report characters.
   */
  const applyProperties = (handle: Staged, properties: SyncPropertyBag): void => {
    const staged = handle as unknown as Record<string, unknown>;
    for (const [property, value] of Object.entries(properties)) {
      if (value !== undefined) staged[property] = value;
    }
  };

  /**
   * The SDK's creators, keyed by the kind each one makes.
   *
   * `satisfies Record<NodeKind, …>` is the guard that matters: `NodeKind` is the
   * SDK's own createable set, so a kind added there is a compile error here
   * until this says how to make one. It is a DISPATCH over methods, not a second
   * opinion about what may cross — the registry decided that long before an
   * operation reached this file.
   *
   * Each creator hands back a per-kind handle (a line has no `fills`), which is
   * right for an author writing against one kind; this client works from DATA,
   * so it holds the wide one.
   */
  const CREATORS = {
    rect: (tx: Tx) => tx.createRectangle() as Staged,
    ellipse: (tx: Tx) => tx.createEllipse() as Staged,
    frame: (tx: Tx) => tx.createFrame() as Staged,
    text: (tx: Tx) => tx.createText() as Staged,
    line: (tx: Tx) => tx.createLine() as Staged,
  } as const satisfies Record<NodeKind, (tx: Tx) => Staged>;

  const createByKind = (tx: Tx, kind: string): Staged | null => {
    const creator = (CREATORS as Record<string, ((tx: Tx) => Staged) | undefined>)[kind];
    // Crystal's boundary already cut everything else, so reaching here means
    // this client and the registry disagree. Refusing loudly is the only honest
    // answer — a silent skip would look like a successful sync.
    return creator === undefined ? null : creator(tx);
  };

  /**
   * Apply what Crystal asked for, and say where the page ended up.
   *
   * The mirror is told about the write BEFORE Figma announces it, which is what
   * makes the announcement recognisable as our own. A genuine edit made in the
   * same moment still reads back different, and still travels.
   */
  const applyWrite = async (pageKey: string, operations: readonly PageOperation[]): Promise<void> => {
    if (!paired || pageKey !== mirror.pageKey) return;

    const known = new Set(mirror.nodes.map((node) => node.nodeKey));
    const refs = new Set(operations.flatMap((operation) => (operation.kind === 'create' ? [operation.ref] : [])));
    const rejected: RejectedNode[] = [];

    // A named node has to be one this page holds, or one this very frame is
    // about to create. Anything else is refused by name rather than skipped.
    const reachable = (key: string | null): boolean => key === null || known.has(key) || refs.has(key);
    const applicable = operations.filter((operation) => {
      const target = operation.kind === 'create' ? operation.ref : operation.nodeKey;
      const missing =
        (operation.kind !== 'create' && !known.has(operation.nodeKey)) ||
        ((operation.kind === 'create' || operation.kind === 'place') && !reachable(operation.parentKey));
      if (!missing) return true;
      rejected.push({ nodeKey: target, name: '', kind: '', reason: 'UnmappedNode', detail: 'this page has no such node' });
      return false;
    });

    const hydrate: NodeId[] = [];
    for (const operation of applicable) {
      if (operation.kind !== 'create') hydrate.push(nodeId(operation.nodeKey));
      if ((operation.kind === 'create' || operation.kind === 'place') && operation.parentKey !== null && !refs.has(operation.parentKey)) {
        hydrate.push(nodeId(operation.parentKey));
      }
    }

    /**
     * Where each anchored operation actually lands, resolved before the edit.
     *
     * An operation names a NEIGHBOUR, not a number, so that content Crystal
     * cannot carry never shifts anything: the node goes immediately after the
     * sibling named, wherever that sibling happens to sit among children Crystal
     * has never heard of. Resolving it needs the parent's current children,
     * which is a read, and an `edit` closure must be synchronous — so it happens
     * here.
     */
    const childrenOf = async (parentKey: string | null): Promise<readonly string[]> => {
      const parent = await figma.getNodeByIdAsync(parentKey ?? mirror.pageKey);
      return parent !== null && 'children' in parent ? parent.children.map((child) => child.id) : [];
    };

    const indexes = new Map<string, number>();
    for (const operation of applicable) {
      if (operation.kind !== 'create' && operation.kind !== 'place') continue;
      const target = operation.kind === 'create' ? operation.ref : operation.nodeKey;
      // A parent being created in this same batch has no children yet, and a
      // ref anchor has no position yet — both mean "first", which is where a
      // subtree's own first child belongs anyway.
      const siblings = operation.parentKey !== null && refs.has(operation.parentKey)
        ? []
        : await childrenOf(operation.parentKey);
      const at = operation.after === null ? -1 : siblings.indexOf(operation.after);
      indexes.set(target, at + 1);
    }

    let applied = 0;
    const created: CreatedNode[] = [];
    const staged: AppliedOperation[] = [];

    if (applicable.length > 0) {
      try {
        /** ref → the temporary handle id, so the real ids can be bound after the commit. */
        const refOfTemp = new Map<string, string>();
        await universal.edit(
          WRITE_LABEL,
          {
            hydrate,
            onCreated: (realIds) => {
              for (const [temp, real] of realIds) {
                const ref = refOfTemp.get(String(temp));
                if (ref !== undefined) created.push({ ref, nodeKey: String(real) });
              }
            },
          },
          (tx) => {
            const handles = new Map<string, Staged>();
            const handleOf = (key: string): Staged => handles.get(key) ?? tx.node(nodeId(key));
            const parentOf = (key: string | null): Staged | null => (key === null ? null : handleOf(key));

            for (const operation of applicable) {
              switch (operation.kind) {
                case 'create': {
                  const handle = createByKind(tx, operation.nodeKind);
                  if (handle === null) {
                    rejected.push({
                      nodeKey: operation.ref,
                      name: '',
                      kind: operation.nodeKind,
                      reason: 'UnsupportedNodeKind',
                      detail: `this client cannot create a "${operation.nodeKind}"`,
                    });
                    break;
                  }
                  handles.set(operation.ref, handle);
                  refOfTemp.set(String(handle.ref), operation.ref);
                  applyProperties(handle, operation.properties);
                  tx.placeNode(handle as never, parentOf(operation.parentKey) as never, indexes.get(operation.ref) ?? 0);
                  break;
                }
                case 'delete':
                  handleOf(operation.nodeKey).remove();
                  break;
                case 'place':
                  tx.placeNode(handleOf(operation.nodeKey) as never, parentOf(operation.parentKey) as never, indexes.get(operation.nodeKey) ?? 0);
                  break;
                case 'update':
                  applyProperties(handleOf(operation.nodeKey), operation.properties);
                  break;
              }
            }
          },
        );

        // The mirror learns what we did in the CLIENT's own key space, which is
        // why the created ids had to come back first.
        const realOf = new Map(created.map((entry) => [entry.ref, entry.nodeKey]));
        const resolve = (key: string | null): string | null => (key === null ? null : (realOf.get(key) ?? key));
        for (const operation of applicable) {
          if (operation.kind === 'create') {
            const nodeKey = realOf.get(operation.ref);
            if (nodeKey === undefined) continue;
            staged.push({
              kind: 'create',
              nodeKey,
              nodeKind: operation.nodeKind,
              parentKey: resolve(operation.parentKey),
              index: indexes.get(operation.ref) ?? 0,
              properties: operation.properties,
            });
            continue;
          }
          if (operation.kind === 'place') {
            staged.push({
              kind: 'place',
              nodeKey: operation.nodeKey,
              parentKey: resolve(operation.parentKey),
              index: indexes.get(operation.nodeKey) ?? 0,
            });
            continue;
          }
          staged.push(operation);
        }
        mirror = noteWrite(mirror, staged);
        applied = staged.length;
      } catch {
        // A locked node, a page that closed, a host that said no. The report
        // still goes back: Crystal only advances its baseline when the client
        // confirms, so a refusal that never arrived would leave the two pages
        // unequal with nothing to say so.
        for (const operation of applicable) {
          rejected.push({
            nodeKey: operation.kind === 'create' ? operation.ref : operation.nodeKey,
            name: '',
            kind: '',
            reason: 'WriteRefused',
            detail: 'this document refused the change',
          });
        }
      }
    }

    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('page.written', nextFrameId(), {
        pageKey: mirror.pageKey,
        observedAt: Date.now(),
        applied,
        created,
        rejected,
        nodes: mirror.nodes,
        dropped,
      })),
    });
  };

  /**
   * The first thing that touches the file, and the reason it is a function
   * rather than top-level work: consent has to have happened first.
   */
  const startReading = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    // `documentchange` is unavailable under dynamic-page access until every page
    // is loaded, and an edit a collaborator makes on the paired page while this
    // user is looking at another one is still an edit we have to hear.
    await figma.loadAllPagesAsync();
    figma.on('documentchange', onDocumentChange);
  };

  const onHostFrame = async (raw: string): Promise<void> => {
    const message = parseHostFrame(raw);
    if (message === null) return;

    if (isHostMessage(message, 'session.welcome')) {
      // Storing the token is what lets the plugin reopen into the same pairing.
      await figma.clientStorage.setAsync(SESSION_TOKEN_KEY, message.body.sessionToken);
      await startReading();
      await sendPair();
      return;
    }
    if (isHostMessage(message, 'page.paired')) {
      paired = true;
      const cut = message.body.rejected.length;
      const cutProperties = message.body.cutProperties.map((entry) => entry.property).join(', ');
      toUi({
        type: 'main.status',
        text: [
          `Paired with ${message.body.documentPage.name} — ${message.body.mapped} in sync.`,
          cut === 0 ? '' : `${cut} element${cut === 1 ? '' : 's'} not carried:\n` +
            message.body.rejected.map((entry) => `• ${entry.name || entry.nodeKey} (${entry.kind}) — ${entry.detail}`).join('\n'),
          cutProperties === '' ? '' : `Not carried on any element: ${cutProperties}.`,
        ].filter((line) => line !== '').join('\n'),
      });
      return;
    }
    if (isHostMessage(message, 'page.write')) {
      await applyWrite(message.body.pageKey, message.body.operations);
      return;
    }
    if (isHostMessage(message, 'session.error')) {
      toUi({ type: 'main.status', text: `Crystal refused: ${message.body.message}` });
    }
  };

  figma.showUI(__html__, { width: 340, height: 420, title: 'Crystal canvas sync' });

  figma.ui.onmessage = (raw: unknown): void => {
    const message = raw as UiMessage;
    switch (message?.type) {
      case 'ui.ready':
        void figma.clientStorage
          .getAsync(SESSION_TOKEN_KEY)
          .then((token) => toUi({ type: 'main.resume', sessionToken: typeof token === 'string' ? token : null }));
        return;
      case 'ui.connected':
        connected = true;
        // The person chose which page survives the first pass. There is no
        // default here on purpose: the two pages have no shared history yet, and
        // every automatic way of matching them up mis-pairs on a real page.
        adopt = message.adopt === 'document' ? 'document' : 'client';
        toUi({
          type: 'main.frame',
          frame: encodeFrame(clientMessage('session.hello', nextFrameId(), { client: CLIENT })),
        });
        return;
      case 'ui.disconnected':
        connected = false;
        paired = false;
        // A refused handshake means the stored token is dead — Crystal forgets
        // every pairing when its bridge stops. Dropping it here is what stops
        // the plugin re-dialling a token that will never be accepted again.
        if (message.reason === 'refused') void figma.clientStorage.deleteAsync(SESSION_TOKEN_KEY);
        return;
      case 'ui.frame':
        // A frame this thread cannot handle says so in the panel rather than
        // vanishing into a floating promise. Crystal's baseline only advances
        // when this side confirms, so a silent failure here would leave the two
        // pages unequal with nothing on screen to explain it.
        if (connected) {
          void onHostFrame(message.frame).catch((cause: unknown) => {
            toUi({ type: 'main.status', text: `Canvas sync could not handle a message: ${String(cause)}` });
          });
        }
        return;
      default:
        return;
    }
  };
}
