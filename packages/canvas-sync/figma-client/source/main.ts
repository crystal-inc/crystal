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
  describeUnreadableGroup,
  describeWriteRefusal,
  encodeFrame,
  groupUnreadableValues,
  isHostMessage,
  parseHostFrame,
  type CreatedNode,
  type DroppedElement,
  type ObservedNode,
  type PageAdoption,
  type PageOperation,
  type RejectedNode,
  type UnreadableValue,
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
  type FlexChildLayoutConfig,
  type FlexLayoutConfig,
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
  | { readonly type: 'main.status'; readonly text: string }
  /** Crystal no longer knows this pairing — ask for a code again. */
  | { readonly type: 'main.unpaired' };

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
 * A variant's coordinates as figma actually stores them: in its NAME.
 *
 * `"Size=Large, State=Hover"` is not a naming convention, it is where the value
 * lives — figma derives `variantProperties` from it and offers no setter. So
 * writing coordinates means writing the name, and that is faithful rather than
 * approximate.
 */
const variantName = (coordinates: Record<string, string>): string =>
  Object.entries(coordinates)
    .map(([axis, value]) => `${axis}=${value}`)
    .join(', ');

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
  // A variant's NAME is its coordinates — see `variantName`. It is therefore not
  // a name this node has of its own, and reporting it as one would put figma's
  // encoding of the coordinates into a fight with the coordinates themselves.
  // Absent means "this side cannot report it", which is exactly true here, and
  // the reconciler already leaves a property only one side reports alone.
  ...(node.variantProperties === undefined ? { name: node.name } : {}),
  opacity: node.opacity,
  visible: node.visible,
  locked: node.locked,
  ...(node.blendMode === undefined ? {} : { blendMode: node.blendMode }),
  ...(node.cornerRadius === undefined ? {} : { cornerRadius: node.cornerRadius }),
  ...(node.fills === undefined ? {} : { fills: asJson(node.fills) }),
  ...(node.strokes === undefined ? {} : { strokes: asJson(node.strokes) }),
  ...(node.effects === undefined ? {} : { effects: asJson(node.effects) }),
  ...(node.characters === undefined ? {} : { characters: node.characters }),
  // The five the registry has always declared available and no read carried.
  // Each is absent on a node that has no such notion — a rectangle neither
  // clips nor fails to clip — which is a different fact from a value, and the
  // one the reconciler needs.
  ...(node.clipContent === undefined ? {} : { clipContent: node.clipContent }),
  ...(node.constraints === undefined ? {} : { constraints: { ...node.constraints } }),
  ...(node.layoutGrids === undefined ? {} : { layoutGrids: asJson(node.layoutGrids) }),
  // `null` is a VALUE here: "this container can hold a layout and has none". It
  // is what lets a frame that stopped being an auto-layout container say so,
  // where an absence would be left alone and the far side would keep the layout
  // for ever.
  ...(node.flexLayout === undefined
    ? {}
    : { flexLayout: node.flexLayout === null ? null : { ...node.flexLayout } }),
  ...(node.flexChild === undefined ? {} : { flexChild: { ...node.flexChild } }),
  // Reported precisely so it can be REFUSED. The registry says no host honours
  // a mask, so Crystal cuts the whole node and names it — and a reader that
  // stayed quiet here would have handed over a plain shape instead.
  ...(node.isMask === undefined ? {} : { isMask: node.isMask }),
  // Absent on a node that is not a variant / not an instance; EMPTY on one that
  // is and has none set. The two are different facts, and only the second lets
  // the first value anyone sets ever cross.
  ...(node.variantProperties === undefined ? {} : { variantProperties: node.variantProperties }),
  ...(node.componentProperties === undefined
    ? {}
    : {
        componentProperties: Object.fromEntries(
          Object.entries(node.componentProperties).map(([name, property]) => [name, { ...property }]),
        ),
      }),
});

const observed = (node: PageNodeSnapshot): ObservedNode => ({
  nodeKey: String(node.id),
  kind: node.kind,
  parentKey: node.parentId === null ? null : String(node.parentId),
  index: node.index,
  properties: propertiesOf(node),
  ...(node.mainComponentId === undefined
    ? {}
    : { componentKey: node.mainComponentId === null ? null : String(node.mainComponentId) }),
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
      // The SDK's three drop reasons are the protocol's three, word for word.
      // Folding `UnreadableProperty` into `UnsupportedNodeKind` — as this did —
      // told a designer their rectangle was an unsupported KIND when what
      // actually refused was the gradient painted on it.
      reason: element.reason,
      detail: element.detail,
    }));

  /**
   * The same elements as bare node keys, which is what the echo filter speaks.
   *
   * It needs the KEYS and not the reasons: what it decides is whether a node it
   * holds has stopped being describable, and that is a change worth reporting.
   * The reasons travel separately, in {@link asDropped}, because Crystal is what
   * shows them.
   */
  const refusedKeys = (elements: readonly DroppedNode[]): string[] =>
    elements.map((element) => String(element.id));

  /**
   * The values this read could not carry on elements that DID cross.
   *
   * A third answer beside `nodes` and `dropped`, and the one that stopped this
   * plugin reporting an empty page: refusing the VALUE rather than the element is
   * what lets a container — and everything inside it — cross when one of its
   * values has no neutral reading. The property is named against the element it
   * happened to, so the absence cannot be read as "this frame has no fill".
   *
   * The value that emptied the page was figma's default blend mode on every frame
   * and group, `PASS_THROUGH`. CRY-168 stopped refusing it — it reads as `normal`,
   * matching the `.fig` importer — so today the refusals reaching here are values
   * like a radial gradient or a `LINEAR_BURN` blend.
   */
  const asUnreadable = (nodes: readonly PageNodeSnapshot[]): UnreadableValue[] =>
    nodes.flatMap((node) =>
      (node.unreadable ?? []).map((entry) => ({
        nodeKey: String(node.id),
        kind: node.kind,
        name: node.name,
        property: entry.property,
        detail: entry.detail,
      })),
    );

  /**
   * The paired page, read whole.
   *
   * Named explicitly rather than taken as `figma.currentPage`: this session is
   * bound to ONE page, and re-reading whatever the user happens to be looking at
   * would silently start describing a different document.
   */
  const readWholePage = async (): Promise<{
    pageKey: string;
    pageName: string;
    nodes: ObservedNode[];
    dropped: DroppedElement[];
    droppedKeys: string[];
    unreadable: UnreadableValue[];
  }> => {
    const page = await universal.readPage(mirror.pageKey === '' ? undefined : mirror.pageKey);
    return {
      pageKey: page.pageId,
      pageName: page.name,
      nodes: page.nodes.map(observed),
      dropped: asDropped(page.dropped),
      droppedKeys: refusedKeys(page.dropped),
      unreadable: asUnreadable(page.nodes),
    };
  };

  /** What the last whole-page read refused, kept so every report can repeat it. */
  let dropped: DroppedElement[] = [];
  /** The values it could not read on elements it DID carry, kept for the same reason. */
  let unreadable: UnreadableValue[] = [];

  /**
   * Only refusals about elements this page still holds.
   *
   * The mirror IS what this page holds, so an entry with no node behind it is
   * about something that has gone. `dropped` deliberately gets no such filter:
   * its elements are the ones NOT in the mirror, and the same rule would erase
   * the whole list.
   */
  const onlyHeld = (values: readonly UnreadableValue[]): UnreadableValue[] => {
    const held = new Set(mirror.nodes.map((node) => node.nodeKey));
    return values.filter((value) => held.has(value.nodeKey));
  };

  const sendPair = async (): Promise<void> => {
    const page = await readWholePage();
    // No unreadable set: a node the FIRST read could not describe was never
    // materialized, so it is not one this mirror holds. It travels to Crystal
    // as `dropped` on the pairing frame below, which is where an element that
    // never crossed at all belongs.
    mirror = materializePage(page.pageKey, page.nodes);
    dropped = page.dropped;
    unreadable = page.unreadable;
    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('page.pair', nextFrameId(), {
        pageKey: page.pageKey,
        pageName: page.pageName,
        adopt,
        nodes: page.nodes,
        dropped,
        unreadable,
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
        unreadable,
      })),
    });
  };

  /** The two reads the filter asks for, and the only judgement this file makes. */
  const reader: PageReader = {
    readPage: async () => {
      const page = await readWholePage();
      dropped = page.dropped;
      unreadable = page.unreadable;
      return { pageKey: page.pageKey, nodes: page.nodes, unreadable: page.droppedKeys };
    },
    readNodes: async (nodeKeys) => {
      const read = await universal.readNodes(nodeKeys.map((key) => nodeId(key)));
      // A node that has just become unreadable joins the drop list rather than
      // going quiet; one that has become readable leaves it.
      const asked = new Set(nodeKeys);
      dropped = [...dropped.filter((element) => !asked.has(element.nodeKey)), ...asDropped(read.dropped)];
      // The same replace-what-was-asked-about rule for per-value refusals: a
      // node whose gradient was just made angular gains an entry, and one whose
      // blend mode was just set back to a neutral one loses its.
      unreadable = [...unreadable.filter((entry) => !asked.has(entry.nodeKey)), ...asUnreadable(read.nodes)];
      // Told to the filter EXPLICITLY rather than left as an absence. A key
      // missing from a read is a node that is gone, and the filter has to be
      // able to tell that from a node that is there and cannot be described —
      // the first is a deletion to carry and the second is one to report.
      return { nodes: read.nodes.map(observed), unreadable: refusedKeys(read.dropped) };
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
    // A value refusal belongs to an element this page HOLDS. A deletion costs no
    // read — the event IS the fact — so nothing would otherwise take the entry
    // away, and the panel would go on naming an element the designer deleted.
    unreadable = onlyHeld(unreadable);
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
  const applyProperties = (
    tx: Tx,
    handle: Staged,
    properties: SyncPropertyBag,
    componentPropertyKeys: ReadonlyMap<string, string>,
    parentHandle: () => Staged | null,
    /**
     * Where a write that has to happen AFTER this node is in its parent goes.
     *
     * Exactly one property needs it, and it needs it absolutely: a flex-child
     * config is stated against a parent, and the host refuses it for a node that
     * is not that parent's direct child yet. A create stages its properties
     * before it is placed, so writing it inline refused every node created
     * inside an auto-layout frame — permanently, because the frame-splitting
     * retry re-ran the same order.
     */
    defer: (write: () => void) => void,
  ): void => {
    const staged = handle as unknown as Record<string, unknown>;
    for (const [property, value] of Object.entries(properties)) {
      if (value === undefined) continue;
      // The component system does not ride the ordinary staged-field route:
      // neither of these is a create-config field, and both need translating
      // into the shape figma actually stores.
      if (property === 'variantProperties') {
        // Coordinates ARE the name on this host. Writing the name is the write.
        staged.name = variantName(value as Record<string, string>);
        continue;
      }
      if (property === 'componentProperties') {
        for (const [name, entry] of Object.entries(value as Record<string, { value: string | boolean }>)) {
          const key = componentPropertyKeys.get(name);
          // figma keys a property `"Label#12:3"`, and only this instance knows
          // the suffix. A name it has never heard of is REFUSED by the host
          // rather than guessed at, which is what the surrounding catch turns
          // into a refusal Crystal can show.
          handle.setComponentProperty(key ?? name, entry.value);
        }
        continue;
      }
      // Auto layout has no create-config field either — the SDK models it as
      // two dedicated operations, because a container's layout and a child's
      // place in it are different nodes' facts. `null` on a container is the
      // operation "take the layout away", which is why it is not skipped above
      // with the undefined values.
      if (property === 'flexLayout') {
        // The same crossing `asJson` states in the other direction, read the
        // other way round: the wire carries the SDK's own neutral shape, and
        // TypeScript will not accept an index signature where an interface is
        // expected. Canvas sync deliberately does not model these shapes — a
        // second definition of a flex layout would be a copy of the SDK's, free
        // to drift — so the crossing is stated here rather than modelled.
        tx.setFlexLayout(handle, value as unknown as FlexLayoutConfig | null);
        continue;
      }
      if (property === 'flexChild') {
        defer(() => {
          const parent = parentHandle();
          // A flex-child config is stated against a PARENT, so a node whose
          // parent this frame cannot name has nothing to state it against.
          // Refusing loudly is the honest answer: the surrounding catch turns it
          // into a refusal Crystal shows, where a silent skip would look like
          // success.
          if (parent === null) {
            throw new Error('canvas sync cannot set auto-layout child sizing on a node with no parent');
          }
          tx.setFlexChild(handle, parent, value as unknown as FlexChildLayoutConfig);
        });
        continue;
      }
      staged[property] = value;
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
   * Make the node one create operation asks for.
   *
   * Three of the kinds are not shapes and are not made by `createByKind`: a
   * component comes from its own call, a set is made BY COMBINING components
   * this same batch has already built, and an instance is made FROM the
   * component it names. Each refusal below names the node and the reason, so a
   * batch this client cannot carry out says which part it could not.
   */
  const createOne = (
    tx: Tx,
    operation: Extract<PageOperation, { kind: 'create' }>,
    handles: ReadonlyMap<string, Staged>,
    variantsOfSet: ReadonlyMap<string, readonly string[]>,
    at: number,
    rejected: RejectedNode[],
  ): Staged | null => {
    const refuse = (reason: RejectedNode['reason'], detail: string): null => {
      rejected.push({ nodeKey: operation.ref, name: '', kind: operation.nodeKind, reason, detail });
      return null;
    };

    if (operation.nodeKind === 'component') return tx.createComponent() as Staged;

    if (operation.nodeKind === 'componentSet') {
      const members = (variantsOfSet.get(operation.ref) ?? []).flatMap((ref) => {
        const handle = handles.get(ref);
        return handle === undefined ? [] : [handle];
      });
      // There is no empty component set to create and fill on this host, so a
      // set arriving with nothing to combine is refused rather than approximated
      // by a frame that would look like one and behave like nothing.
      if (members.length === 0) {
        return refuse('UnsupportedNodeKind', 'a component set is made from components, and none arrived with it');
      }
      return tx.createComponentSet(members, null, at) as Staged;
    }

    if (operation.nodeKind === 'instance') {
      if (operation.componentKey === null) {
        return refuse('UnboundInstance', 'an instance needs a component, and none was named');
      }
      const component = handles.get(operation.componentKey) ?? tx.node(nodeId(operation.componentKey));
      return tx.createInstance(component) as Staged;
    }

    const handle = createByKind(tx, operation.nodeKind);
    return handle === null
      ? refuse('UnsupportedNodeKind', `this client cannot create a "${operation.nodeKind}"`)
      : handle;
  };

  /**
   * The component-property keys this instance answers to, by NAME.
   *
   * figma keys a non-variant property `"Label#12:3"`, and the suffix belongs to
   * one file — which is why only the name crosses. Resolving it back needs the
   * live node, and an `edit` closure must be synchronous, so it happens here.
   *
   * The same convention is applied in the READ direction by the SDK's figma
   * adapter. It is restated rather than imported on purpose: that adapter lives
   * behind the `@glaze/universal-plugin/figma` subpath so a non-figma bundle
   * never pulls figma code, and an isolation test enforces it — reaching in for
   * two lines would couple this client to the whole backend.
   */
  const componentPropertyKeysOf = async (nodeKey: string): Promise<ReadonlyMap<string, string>> => {
    const node = await figma.getNodeByIdAsync(nodeKey);
    const keys = new Map<string, string>();
    if (node === null || node.type !== 'INSTANCE') return keys;
    for (const key of Object.keys(node.componentProperties)) {
      const hash = key.lastIndexOf('#');
      keys.set(hash === -1 ? key : key.slice(0, hash), key);
    }
    return keys;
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

    /**
     * What to CALL the element one operation is about.
     *
     * A create carries its own name, because the node does not exist yet and its
     * `ref` names it nowhere a designer could look. Anything else is a node this
     * page already holds, so the mirror knows it. Empty only when neither does,
     * and then the key is all there is to say.
     */
    const heldBy = new Map(mirror.nodes.map((node) => [node.nodeKey, node]));
    const nameOf = (operation: PageOperation): string => {
      if (operation.kind === 'create') {
        const named = operation.properties.name;
        return typeof named === 'string' ? named : '';
      }
      const held = heldBy.get(operation.nodeKey)?.properties.name;
      return typeof held === 'string' ? held : '';
    };
    const kindOf = (nodeKey: string): string | undefined => heldBy.get(nodeKey)?.kind;

    // A named node has to be one this page holds, or one this very frame is
    // about to create. Anything else is refused by name rather than skipped.
    const reachable = (key: string | null): boolean => key === null || known.has(key) || refs.has(key);
    const applicable = operations.filter((operation) => {
      const target = operation.kind === 'create' ? operation.ref : operation.nodeKey;
      const missing =
        (operation.kind !== 'create' && !known.has(operation.nodeKey)) ||
        ((operation.kind === 'create' || operation.kind === 'place') && !reachable(operation.parentKey));
      if (!missing) return true;
      rejected.push({
        nodeKey: target,
        name: nameOf(operation),
        kind: operation.kind === 'create' ? operation.nodeKind : (kindOf(operation.nodeKey) ?? ''),
        reason: 'UnmappedNode',
        detail: 'this page has no such node',
      });
      return false;
    });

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

    /**
     * Instances this batch's deletions would otherwise orphan, detached first,
     * kept against the deletion that makes each one necessary.
     *
     * Removing a component in figma leaves every instance of it behind, pointing
     * at a main component that is gone — which is the orphan the other side is
     * careful not to make either. Detaching turns each one into the frame it was
     * already showing: the design a designer can see stays on the canvas, and
     * nothing is left claiming to be an instance of nothing.
     *
     * Keyed by the deletion rather than held as one list, so a detach still
     * travels in the same labeled edit as its deletion when the frame has to be
     * applied in pieces — see {@link commit}.
     */
    const orphanedBy = new Map<string, InstanceNode[]>();
    for (const operation of applicable) {
      if (operation.kind !== 'delete') continue;
      const going = await figma.getNodeByIdAsync(operation.nodeKey);
      if (going === null || (going.type !== 'COMPONENT' && going.type !== 'COMPONENT_SET')) continue;
      const components = going.type === 'COMPONENT_SET' ? going.children : [going];
      const ids = new Set(components.map((component) => component.id));
      const orphans: InstanceNode[] = [];
      for (const node of mirror.nodes) {
        if (node.componentKey === undefined || node.componentKey === null || !ids.has(node.componentKey)) continue;
        const instance = await figma.getNodeByIdAsync(node.nodeKey);
        if (instance !== null && instance.type === 'INSTANCE') orphans.push(instance);
      }
      orphanedBy.set(operation.nodeKey, orphans);
    }

    /** Every instance's name → key map, resolved before the synchronous edit. */
    const componentPropertyKeys = new Map<string, ReadonlyMap<string, string>>();
    for (const operation of applicable) {
      if (operation.kind !== 'update' || operation.properties.componentProperties === undefined) continue;
      componentPropertyKeys.set(operation.nodeKey, await componentPropertyKeysOf(operation.nodeKey));
    }

    /**
     * Which components each component SET in this batch is made of.
     *
     * A set is not created and then filled on this host — `combineAsVariants`
     * makes it FROM components that already exist. The wire says the same thing
     * the other way round, parents before children, so the set's create is held
     * until its variants have been made and the members are read off THEIR
     * operations. A set nothing is parented to is refused rather than guessed at.
     */
    const variantsOfSet = new Map<string, string[]>();
    for (const operation of applicable) {
      if (operation.kind !== 'create' || operation.parentKey === null) continue;
      const members = variantsOfSet.get(operation.parentKey);
      if (members === undefined) variantsOfSet.set(operation.parentKey, [operation.ref]);
      else members.push(operation.ref);
    }

    let applied = 0;
    const created: CreatedNode[] = [];
    /** ref → the real node key, filled in as each piece of the frame lands. */
    const realOf = new Map<string, string>();
    /** A key, as it is known NOW — a ref an earlier piece created is a real node. */
    const settled = (key: string): string => realOf.get(key) ?? key;
    const resolve = (key: string | null): string | null => (key === null ? null : settled(key));

    /**
     * Apply one list of operations as ONE labeled edit.
     *
     * Resolves to `null` when the list landed, or to the host's OWN sentence
     * when it refused. The sentence matters: it is the only place that knows
     * which value could not be written, and losing it is what made this failure
     * unfindable — see the caller.
     *
     * The host's pre-flight runs over the whole STAGED STREAM before it applies
     * any of it, so a refused list leaves no operation half-applied — which is
     * what makes retrying a smaller list below safe.
     *
     * With one exception, and it is stated here rather than left to be
     * discovered: `detachInstance` below is a DIRECT host call made while
     * staging, so it happens before anything can refuse and the rollback cannot
     * take it back. A refused attempt therefore leaves an already-detached
     * instance behind. The retry copes with that; nothing puts it back.
     */
    const commit = async (batch: readonly PageOperation[]): Promise<string | null> => {
      if (batch.length === 0) return null;
      /** ref → the temporary handle id, so the real ids can be bound after the commit. */
      const refOfTemp = new Map<string, string>();
      const landed: CreatedNode[] = [];
      /**
       * Refusals THIS attempt produced, kept back until it lands.
       *
       * An attempt that fails changes nothing, so its refusals describe nothing
       * either — and reporting them anyway would name the same element twice
       * once the frame is retried in pieces.
       */
      const refusals: RejectedNode[] = [];
      const hydrateFor: NodeId[] = [];
      for (const operation of batch) {
        // A key naming a node an EARLIER piece of this frame created is a real
        // node by now, so it hydrates like any other.
        if (operation.kind !== 'create') hydrateFor.push(nodeId(settled(operation.nodeKey)));
        if (operation.kind === 'create' || operation.kind === 'place') {
          const parent = resolve(operation.parentKey);
          if (parent !== null && !refs.has(parent)) hydrateFor.push(nodeId(parent));
        }
        // A flex-child write is stated against the node's PARENT, so the parent
        // has to be in this edit even though nothing is written to it — and it
        // is the parent the node ends up in, which a `place` in this same frame
        // may be about to change. (That parent is already hydrated by the place
        // branch above; this covers the node that is NOT being moved.)
        if (operation.kind === 'update' && operation.properties.flexChild !== undefined) {
          const parent = resolve(heldBy.get(operation.nodeKey)?.parentKey ?? null);
          if (parent !== null && !refs.has(parent)) hydrateFor.push(nodeId(parent));
        }
      }

      try {
        await universal.edit(
          WRITE_LABEL,
          {
            hydrate: hydrateFor,
            onCreated: (realIds) => {
              for (const [temp, real] of realIds) {
                const ref = refOfTemp.get(String(temp));
                if (ref !== undefined) landed.push({ ref, nodeKey: String(real) });
              }
            },
          },
          (tx) => {
            const handles = new Map<string, Staged>();
            const handleOf = (key: string): Staged => handles.get(key) ?? tx.node(nodeId(settled(key)));
            const parentOf = (key: string | null): Staged | null => (key === null ? null : handleOf(key));

            /** A set is placed by `combineAsVariants`, so it is not placed twice. */
            const combined = new Set<string>();

            /**
             * Writes held back until every node in this frame is where it
             * belongs.
             *
             * Drained at the END of the batch rather than after each node's own
             * create, because the frame can move a node too: a `place` for a
             * node an earlier operation updated arrives later in the same list,
             * and a flex-child config is stated against a PARENT.
             */
            const afterPlacement: (() => void)[] = [];
            const defer = (write: () => void): void => {
              afterPlacement.push(write);
            };

            /**
             * Where each node ENDS UP in this frame, which is not where the
             * mirror says it is.
             *
             * Deferring a write does not change which parent it NAMES, and that
             * distinction cost a whole frame: an update that moved a node and
             * changed its flex-child config in one action named the parent the
             * node was LEAVING, so the write refused on parentage after the move
             * had happened — permanently, because the frame-splitting retry
             * re-ran the same order. The reconciler emits updates before
             * placements, so the frame's own `place` operations are what say
             * where the node will be by the time this drains.
             */
            const parentAfter = new Map<string, string | null>();
            for (const operation of batch) {
              if (operation.kind === 'place') parentAfter.set(operation.nodeKey, operation.parentKey);
            }

            for (const operation of batch) {
              switch (operation.kind) {
                case 'create': {
                  const handle = createOne(tx, operation, handles, variantsOfSet, indexes.get(operation.ref) ?? 0, refusals);
                  if (handle === null) break;
                  handles.set(operation.ref, handle);
                  refOfTemp.set(String(handle.ref), operation.ref);
                  applyProperties(
                    tx,
                    handle,
                    operation.properties,
                    new Map(),
                    () => parentOf(operation.parentKey),
                    defer,
                  );
                  if (operation.nodeKind === 'componentSet') {
                    // `combineAsVariants` already parented it AND moved every
                    // variant inside; placing them again would take them out.
                    combined.add(operation.ref);
                    for (const ref of variantsOfSet.get(operation.ref) ?? []) combined.add(ref);
                    break;
                  }
                  if (combined.has(operation.ref)) break;
                  tx.placeNode(handle as never, parentOf(operation.parentKey) as never, indexes.get(operation.ref) ?? 0);
                  break;
                }
                case 'delete':
                  // Inside the SAME labeled edit as the deletion that makes it
                  // necessary, so detaching is never its own undo step.
                  // `detachInstance` is a direct host call rather than a staged
                  // operation, so an attempt that fails afterwards does NOT put
                  // it back — and a retry must not detach a node that is already
                  // detached, which on this host is a node that is gone.
                  for (const instance of orphanedBy.get(operation.nodeKey) ?? []) {
                    if (!instance.removed && instance.type === 'INSTANCE') instance.detachInstance();
                  }
                  handleOf(operation.nodeKey).remove();
                  break;
                case 'place':
                  tx.placeNode(handleOf(operation.nodeKey) as never, parentOf(operation.parentKey) as never, indexes.get(operation.nodeKey) ?? 0);
                  break;
                case 'update': {
                  // The node's parent AFTER this frame — the one this same batch
                  // is moving it to when it moves it, and the one the mirror
                  // holds otherwise. Resolved lazily, because only a flex-child
                  // write asks for it and hydrating a parent nothing needs would
                  // widen every ordinary frame.
                  const key = operation.nodeKey;
                  const parentKey = parentAfter.has(key)
                    ? parentAfter.get(key)!
                    : (heldBy.get(key)?.parentKey ?? null);
                  applyProperties(
                    tx,
                    handleOf(key),
                    operation.properties,
                    componentPropertyKeys.get(key) ?? new Map(),
                    () => (parentKey === null ? null : handleOf(parentKey)),
                    defer,
                  );
                  break;
                }
              }
            }

            for (const write of afterPlacement) write();
          },
        );
      } catch (cause) {
        // A locked node, a page that closed, a value this host has no way to
        // write. The host's own words are carried out rather than replaced by a
        // sentence of ours: "node.radialGradientFill is unavailable on figma"
        // is findable, and "this document refused the change" — which is what
        // this used to say — is not.
        return cause instanceof Error ? cause.message : String(cause);
      }

      for (const entry of landed) {
        created.push(entry);
        realOf.set(entry.ref, entry.nodeKey);
      }
      for (const refusal of refusals) rejected.push(refusal);
      // The mirror learns what we did in the CLIENT's own key space, which is
      // why the created ids had to come back first.
      const staged: AppliedOperation[] = [];
      for (const operation of batch) {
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
            nodeKey: settled(operation.nodeKey),
            parentKey: resolve(operation.parentKey),
            index: indexes.get(operation.nodeKey) ?? 0,
          });
          continue;
        }
        staged.push({ ...operation, nodeKey: settled(operation.nodeKey) });
      }
      mirror = noteWrite(mirror, staged);
      applied += staged.length;
      return null;
    };

    /**
     * The frame split into the smallest pieces that still stand on their own.
     *
     * One piece per node, because a refusal is about a node's VALUE and nothing
     * else in the frame is implicated by it. A component SET takes its variants
     * with it, because `combineAsVariants` makes a set FROM components and
     * cannot be handed them afterwards.
     *
     * First-appearance order, so the wire's parents-before-children ordering
     * survives the split and a child still finds the parent an earlier piece
     * built.
     */
    const piecesOf = (batch: readonly PageOperation[]): PageOperation[][] => {
      const setOfVariant = new Map<string, string>();
      for (const operation of batch) {
        if (operation.kind !== 'create' || operation.nodeKind !== 'componentSet') continue;
        for (const ref of variantsOfSet.get(operation.ref) ?? []) setOfVariant.set(ref, operation.ref);
      }
      const pieces: PageOperation[][] = [];
      const byNode = new Map<string, PageOperation[]>();
      for (const operation of batch) {
        const own = operation.kind === 'create' ? operation.ref : operation.nodeKey;
        const key = setOfVariant.get(own) ?? own;
        const piece = byNode.get(key);
        if (piece === undefined) {
          const fresh = [operation];
          byNode.set(key, fresh);
          pieces.push(fresh);
        } else piece.push(operation);
      }
      return pieces;
    };

    if (applicable.length > 0) {
      const refusal = await commit(applicable);
      if (refusal !== null) {
        // ONE element carrying a value this host cannot write used to refuse the
        // WHOLE frame — so a rectangle with nothing wrong with it never moved,
        // and it never would, because Crystal re-derives an outstanding
        // operation on every pass and the same poisoned frame came round again
        // for as long as the pairing lived. That is how a direction ends up dead
        // rather than merely lossy.
        //
        // So a frame that refuses as a whole is applied piece by piece instead,
        // and only the pieces that genuinely cannot land are refused — each
        // named, with the host's own reason.
        //
        // The cost is one undo entry per element rather than one for the frame,
        // and it is NOT a one-off. An element the far side cannot write is
        // outstanding for ever: Crystal re-derives it on every pass, so every
        // later frame contains it, refuses as a whole, and comes down this path
        // again. On such a pairing the split IS the steady state, and one
        // Crystal action becomes one undo entry per element over there for as
        // long as the offending element is on the page.
        //
        // That is a poor resting place and it is deliberately not the last word.
        // The right fix is upstream: the capability registry knows figma cannot
        // write a radial gradient, so the boundary should cut the element and
        // NAME it at pairing time and no frame should ever carry it. Doing that
        // needs a registry row that does not exist yet — see the ticket report.
        // This path stays regardless, because a locked node or a closed page can
        // refuse for reasons no boundary can predict.
        for (const piece of piecesOf(applicable)) {
          const refused = await commit(piece);
          if (refused === null) continue;
          for (const operation of piece) {
            rejected.push({
              nodeKey: operation.kind === 'create' ? operation.ref : operation.nodeKey,
              // NAMED, not just keyed. A refusal that says only why is half a
              // report: a create's key is a temporary ref that exists nowhere a
              // designer can look, so without the name the one question they
              // actually have — WHICH element — has no answer.
              name: nameOf(operation),
              kind: operation.kind === 'create' ? operation.nodeKind : (kindOf(operation.nodeKey) ?? ''),
              reason: 'WriteRefused',
              detail: refused,
            });
          }
        }
      }
    }

    // Said HERE and not only in Crystal's reply. A refusal this side produced is
    // this side's news, and the panel a designer is looking at while they are in
    // figma is the one place it is certain to be seen. The reply may also carry
    // it back later; a loss nobody mentions is the thing the rule forbids.
    writeRefusals = rejected;
    sayStatus();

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
        unreadable,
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

  /** What the pairing said about itself when it was made. */
  let headline = '';
  /** Properties this pairing carries on nothing, said once at pairing time. */
  let cutProperties = '';
  /** Elements Crystal's last reply said do not cross, and whether it is paused. */
  let cutByCrystal: readonly RejectedNode[] = [];
  let pausedInCrystal = false;
  /**
   * Elements the LAST write could not land here, with this host's own reason.
   *
   * Kept beside the two above rather than folded into them because it is a
   * different fact from a different place: those are Crystal's answer about what
   * cannot cross, and this is what happened when something that could cross was
   * actually written. A designer needs the second to know that the page in front
   * of them is not the page Crystal thinks it is.
   */
  let writeRefusals: readonly RejectedNode[] = [];

  /**
   * The whole state of this pairing, in one replaceable line.
   *
   * The panel's status is a REPLACEMENT rather than a log, so every fact it
   * should show has to be restated together — a message that mentioned only
   * pausing would erase the cut list, and one that mentioned only the cuts
   * would erase the pause. That is also why it takes no arguments: each fact is
   * remembered where it arrives, and this only ever says all of them.
   */
  const sayStatus = (): void => {
    const rejected = cutByCrystal;
    const cut = rejected.length;
    toUi({
      type: 'main.status',
      text: [
        pausedInCrystal
          ? 'Sync is paused in Crystal. Edits on either side are kept, and neither is being carried until it resumes.'
          : headline,
        cut === 0
          ? ''
          : `${cut} element${cut === 1 ? '' : 's'} not carried:\n` +
            rejected.map((entry) => `• ${entry.name || entry.nodeKey} (${entry.kind}) — ${entry.detail}`).join('\n'),
        cutProperties === '' ? '' : `Not carried on any element: ${cutProperties}.`,
        // The refusals this side produced, in this host's own words. Without
        // this line a write that could not land was invisible everywhere: the
        // cause was discarded here, and Crystal was told only "this document
        // refused the change".
        //
        // Worded by the SAME function Crystal's panel uses, for the reason the
        // comment below already gives about the unreadable list: two surfaces
        // describing one refusal in two ways is its own kind of silence.
        writeRefusals.length === 0
          ? ''
          : writeRefusals.map((entry) => `• ${describeWriteRefusal(entry)}`).join('\n'),
        // Said HERE as well as in Crystal, and from this side's own memory
        // rather than from a reply, because this side is the one that refused.
        // An element carried without one of its values is not in `rejected` —
        // it crossed — so a status line built only from the reply would leave
        // the loss unmentioned on the surface the designer is looking at.
        //
        // Grouped and worded by the SAME function Crystal's panel uses. A
        // frame's default blend mode is refused, so on a real page this is a
        // hundred identical sentences unless it is said once — and two
        // surfaces wording one loss differently is its own kind of silence.
        ...groupUnreadableValues(unreadable).map((group) => `• ${describeUnreadableGroup(group)}`),
      ]
        .filter((line) => line !== '')
        .join('\n'),
    });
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
      headline = `Paired with ${message.body.documentPage.name} — ${message.body.mapped} in sync.`;
      cutProperties = message.body.cutProperties.map((entry) => entry.property).join(', ');
      cutByCrystal = message.body.rejected;
      pausedInCrystal = false;
      // A pairing starts with nothing refused. Keeping the last one's refusals
      // would put a previous page's failures on this page's panel — the same
      // staleness the three lines above already avoid by being reassigned.
      writeRefusals = [];
      sayStatus();
      return;
    }
    if (isHostMessage(message, 'page.applied')) {
      // Both facts, on every reply. `paused` alone was being read and the CUTS
      // were thrown away, so a node the boundary refused ten minutes into a
      // session was reported on this side nowhere at all — the never-silent
      // rule failing in the one place a designer would look.
      //
      // A reply that applied nothing also looks exactly like "there was nothing
      // to do", so a paused pairing has to say so or this side goes on looking
      // healthy while nothing crosses in either direction.
      cutByCrystal = message.body.rejected;
      pausedInCrystal = message.body.paused;
      sayStatus();
      return;
    }
    if (isHostMessage(message, 'page.write')) {
      await applyWrite(message.body.pageKey, message.body.operations);
      return;
    }
    if (isHostMessage(message, 'session.error')) {
      // Somebody unpaired in Crystal. The stored token is not wrong, the
      // PAIRING is gone — so this side stops reporting and offers a fresh
      // start, rather than repeating a refusal it cannot act on.
      if (message.body.code === 'NotPaired') {
        paired = false;
        await figma.clientStorage.deleteAsync(SESSION_TOKEN_KEY);
        toUi({ type: 'main.unpaired' });
        toUi({
          type: 'main.status',
          text: 'Crystal has unpaired this page. The two pages are now independent; connect again with a new code to pair them.',
        });
        return;
      }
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
