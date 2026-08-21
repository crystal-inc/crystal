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
 * 1. **The pairing is the FILE.** Every page is read, every page is written to,
 *    and the pages themselves are carried content — made, removed, renamed and
 *    reordered. Reading a page other than the current one has always been
 *    possible (`getPageSnapshot` names one); writing to one is possible for the
 *    same reason, because `loadAllPagesAsync` has already loaded them all and a
 *    loaded page is perfectly writable. The old restriction to one page was a
 *    product choice, not a platform limit, and CRY-172 reverses it.
 * 2. **The whole file is read exactly once**, at pairing. After that a change
 *    event is answered with the narrowest read that can answer it, decided by
 *    `@repo/canvas-sync/observe` — and a change to the PAGES is answered by
 *    re-reading the page list alone.
 * 3. **This plugin acts as this user**, so Figma's change event cannot tell our
 *    own writes from the user's hand. The filter is the file mirror; this file's
 *    only job in it is to perform the reads it asks for.
 */

import {
  clientMessage,
  DEFAULT_PAGE_ADOPTION,
  describeAdoptionMode,
  describeAdoptionOverlap,
  describeAdoptionSide,
  describeArrivingPages,
  describePageRejection,
  describeUnreadableGroup,
  describeWriteRefusal,
  encodeFrame,
  groupUnreadableValues,
  isHostMessage,
  PAGE_ADOPTIONS,
  parseHostFrame,
  type CreatedNode,
  type CreatedPage,
  type DroppedElement,
  type FilePageOperation,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
  type PageOperation,
  type RejectedNode,
  type RejectedPage,
  type SyncWritePhase,
  type UnreadableValue,
} from '../../src/protocol';
import {
  absorbChanges,
  createGestureWindow,
  materializeFile,
  noteWrite,
  type AppliedOperation,
  type AppliedPageOperation,
  type FileMirror,
  type FileReader,
  type ObservedChange,
} from '../../src/observe';
import { seatAfter, splitPageOperations } from '../../src/reconcile/state';
import { buildFileLink } from '../../src/record/fileLink';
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
} from '@crystal/universal-plugin';

/** Figma injects the built `ui.html` here. */
declare const __html__: string;

/**
 * Whether THIS artifact was granted Figma's private plugin API.
 *
 * The build folds it in as a literal — `canvasSyncFigmaDefines` in
 * `../artifact.ts`, derived from the same function that decides what the
 * manifest asks Figma for, so the code cannot come to reach for a capability the
 * manifest did not request.
 *
 * The name is spelled out on both sides rather than imported, because a
 * compile-time substitution matches an identifier's TEXT and an imported binding
 * is not that. `artifact.ts` owns the spelling and `artifact.test.ts` pins the
 * two agreeing — a mismatch is silent in the worst direction, since the
 * substitution would simply not happen, the guard would read `undefined`, and
 * the DEVELOPMENT build would quietly stop producing file links while every test
 * modelling the Community build went on passing.
 *
 * Read through `typeof` because an artifact built by any route that does not
 * supply the constant must still LOAD. A figma plugin sandbox has no
 * `globalThis` to reach through and an unbound identifier is a `ReferenceError`,
 * but `typeof` on one is not — so the untold case degrades to "no grant", which
 * is the safe answer rather than a dead plugin.
 *
 * Read INLINE at its one use site rather than through a named module constant,
 * and that is not a style choice: esbuild folds the expression either way but
 * only propagates it into the branch when it is written there, and the
 * difference is whether the ungranted artifact merely skips the read or does not
 * CONTAIN it. Measured — with the constant, `figma.fileKey` survives in both
 * bundles; inline, it appears in the development bundle and nowhere in the
 * Community one. `figmaArtifactRelease` re-checks that on every build, because a
 * property of the emitted bytes is only worth claiming if something looks.
 */
declare const __CANVAS_SYNC_PRIVATE_PLUGIN_API__: boolean;

/**
 * The host profile this client's abilities are registered under in the
 * capability registry. Crystal derives the boundary from it, so a kind or
 * property the registry marks unavailable HERE is cut rather than attempted.
 */
const CAPABILITY_HOST = 'figma';
const CLIENT = { name: 'figma-canvas-sync', version: '2.0.0', capabilityHost: CAPABILITY_HOST } as const;
const SESSION_TOKEN_KEY = 'crystal.canvas-sync.sessionToken';
/** The undo entry a frame from Crystal produces on this side. */
const WRITE_LABEL = 'Sync from Crystal';

/**
 * Where a host's own words go, now that they no longer go on a designer's screen.
 *
 * An error message thrown by an editor is written for whoever wrote the editor:
 * it names capabilities, internal identifiers and the host itself. Community
 * review rejects a plugin that talks to end users through developer error
 * messages, and the person reading this panel installed it without ever having
 * heard of Crystal — so none of that belongs in front of them.
 *
 * Those words are still the only precise account of what happened, and a
 * generic sentence is not findable where they are. So the two audiences are
 * SPLIT rather than chosen between: the raw words come here, where somebody
 * debugging this plugin is already looking, and the sentence recorded beside
 * each call is what travels on the wire and onto both panels. Nothing is
 * discarded — the two audiences simply stop sharing one string.
 *
 * Reached through a guard rather than called directly: a plugin main thread is
 * a minimal JavaScript environment rather than a browser, and a diagnostic that
 * threw would take down the write path it exists to describe.
 */
const reportToDeveloper = (context: string, cause: unknown): void => {
  const words = cause instanceof Error ? cause.message : String(cause);
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(`[canvas sync] ${context}: ${words}`);
  }
};

/**
 * What a designer is told when a change could not be written into this file.
 *
 * ONE sentence for every cause the surrounding catch covers — a locked node, a
 * page that closed, a value with no way to write it — because those causes are
 * not distinguishable at that point, and a sentence choosing between them would
 * simply be wrong some of the time. WHICH element it was is the part a designer
 * can act on, and that is named beside this by whoever renders it.
 *
 * It names no FILE, and that is the second rule about it. A detail travels on the
 * wire and is rendered on both panels, so a file word here is read by one person
 * who is looking at that file and one who is not — this used to open "this file",
 * which on Crystal's pairing list points at the wrong document. Where the refusal
 * happened is now said once, by `describeWriteRefusal`, in the voice of whichever
 * surface is reading; repeating it here could only disagree with that.
 */
const WRITE_REFUSED_DETAIL = 'the change was not accepted';

/**
 * What a designer is told when a change to this file's PAGES could not be made.
 *
 * The reason a designer acts on is the closed `PageRejectionReason` beside it —
 * a page limit is answered by a plan or by one fewer page, a refusal by looking
 * at what the other document did — and that reason is classified from the
 * host's own words before they are set aside, so nothing about the decision
 * changes.
 *
 * It names no FILE, which is the same rule `WRITE_REFUSED_DETAIL` above states
 * and for the same reason: a detail travels on the wire and is rendered on both
 * panels, so a file word here is read by one person looking at that file and one
 * who is not. This used to open "this file" while `describePageRejection` said
 * "the paired file" in the same breath, so the one sentence a designer got named
 * two different files, and the first of them was the wrong one for the only
 * surface that renders it. Where the refusal happened is said once now, by
 * `describePageRejection`, in the voice of whichever surface is reading.
 *
 * It also does not say "make", because the catch it describes covers every page
 * operation — a create, a rename, a reorder and a removal — and a page being
 * renamed was never going to be made.
 */
const PAGE_REFUSED_DETAIL = 'the change to the page list was not accepted';

/**
 * What a designer is told about a value that had no neutral reading.
 *
 * The PROPERTY is what makes this actionable and it is named beside this
 * sentence, so a designer reads "carried without fills" and knows exactly which
 * of their own values did not cross. Which internal capability refused is not
 * something they can do anything with.
 *
 * One constant rather than one sentence per cause has a second effect worth
 * knowing: losses are grouped by property AND detail, so a constant detail
 * collapses every unreadable value of one property into a single line instead
 * of one line per underlying reason. The reasons stay apart in the developer
 * channel, where telling them apart is the whole point.
 */
const UNREADABLE_DETAIL = 'it has no equivalent the two tools share';

/**
 * What a designer is told for each reason an element could not be carried.
 *
 * A `Map` rather than an object literal because the key arrives from a read
 * rather than as a literal here, and indexing a plain object with a value off a
 * document is how a prototype key becomes a lookup hit.
 */
const DROPPED_DETAIL = new Map<DroppedNode['reason'], string>([
  ['UnsupportedNodeKind', 'this pairing has no way to carry an element of this sort'],
  ['UnsupportedAncestor', 'the container it sits in does not cross, so there is nothing to hold it'],
  ['UnreadableProperty', 'it could not be read from this file'],
]);

/** For a reason this build has no sentence for — true whatever the reason is. */
const DROPPED_DETAIL_FALLBACK = 'this pairing has no way to carry it';

/** What the iframe sends up. Closed, like the wire protocol it feeds. */
type UiMessage =
  | { readonly type: 'ui.ready' }
  | {
      readonly type: 'ui.connected';
      readonly adopt: PageAdoption;
      /**
       * Was the adoption question actually ON SCREEN when Connect was pressed?
       *
       * The panel hides it the moment there is a token to return with, because a
       * return cannot rebuild anything and the question does not apply. But
       * whether the return is on is Crystal's answer, not the panel's guess — so
       * if Crystal says no, `adopt` above is a radio default nobody was shown,
       * and pairing on it is how a designer loses a file. This is what lets this
       * thread tell the two apart.
       */
      readonly chose: boolean;
    }
  /**
   * The socket went away, and which of the two ways matters.
   *
   * `closed` is a connection that was open and ended. `never-opened` is a
   * handshake that never completed — and it is named for what was OBSERVED
   * rather than for a cause, because the cause is not observable: a browser
   * reports a refused upgrade and a port nobody is listening on identically.
   * It was called `refused` while the panel said so too, and both were a guess.
   */
  | { readonly type: 'ui.disconnected'; readonly reason: 'closed' | 'never-opened' }
  | { readonly type: 'ui.frame'; readonly frame: string };

/** What this thread sends down. */
type MainMessage =
  | { readonly type: 'main.resume'; readonly sessionToken: string | null }
  | { readonly type: 'main.frame'; readonly frame: string }
  | { readonly type: 'main.status'; readonly text: string }
  /** Crystal no longer knows this pairing — ask for a code again. */
  | { readonly type: 'main.unpaired' }
  /**
   * Put the adoption question back on screen.
   *
   * A return does not need it, so the panel stops asking the moment there is a
   * token to return with. This is the one thing that can undo that: Crystal
   * turned the shortcut down, so the destructive question is live again and the
   * person has to answer it before anything binds.
   */
  | { readonly type: 'main.choose' };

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

const observed = (node: PageNodeSnapshot, pageKey: string): ObservedNode => ({
  nodeKey: String(node.id),
  pageKey,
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
  // Merge, because it is the one mode that cannot destroy anything and a
  // default that can is not a default. The panel offers it first and checked;
  // this is what a frame carries if the panel never says otherwise.
  let adopt: PageAdoption = DEFAULT_PAGE_ADOPTION;
  /** Was the adoption question on screen when Connect was pressed? */
  let chose = false;
  /** The file as we last knew it. The echo filter's whole memory. */
  let mirror: FileMirror = materializeFile('', [], []);
  /**
   * Has a live tick gone out that no settle has closed yet?
   *
   * What makes the END of a gesture reportable even when the last two readings
   * agree. A designer who moves an element and then holds still before letting
   * go produces exactly that: the settle finds nothing changed since the last
   * tick, and without this the gesture would never be closed, so Crystal would
   * hold the preview — uncommitted, and outside its undo stack — for ever.
   */
  let livePending = false;
  /**
   * Changes from Crystal applied here and not yet committed to figma's history.
   *
   * Figma does not add a plugin's changes to the undo history unless it is asked
   * to (`figma.commitUndo`), which is what makes streaming a gesture free: the
   * ticks land, the element follows, and nothing accumulates. The commit is then
   * one deliberate call at the end. This is what remembers that there is
   * something to commit — so a connection that dies mid-gesture still leaves the
   * person able to undo what arrived, rather than a change figma will never let
   * them take back.
   */
  let uncommittedWrites = false;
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
    dropped.map((element) => {
      // The read's own words describe an internal capability, so they go to the
      // developer channel and the wire carries a sentence instead. The REASON is
      // what survives, and it is the part that was always meant to be shown:
      // `RejectionReason` is a closed set precisely so that each value becomes a
      // sentence a designer reads.
      reportToDeveloper(`element "${element.name}" (${element.hostKind}) was not carried`, element.detail);
      return {
        nodeKey: String(element.id),
        kind: element.hostKind,
        name: element.name,
        // The read's three drop reasons are the protocol's three, word for word.
        // Folding `UnreadableProperty` into `UnsupportedNodeKind` — as this did —
        // told a designer their rectangle was an unsupported KIND when what
        // actually refused was the gradient painted on it.
        reason: element.reason,
        detail: DROPPED_DETAIL.get(element.reason) ?? DROPPED_DETAIL_FALLBACK,
      };
    });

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
      (node.unreadable ?? []).map((entry) => {
        // The read's own words for a refused value name the capability that
        // refused and the host it refused on. That is the sentence Community
        // review means when it says not to show a developer error message to an
        // end user, so it goes to the developer channel and the PROPERTY — which
        // is what a designer can act on — carries the loss instead.
        reportToDeveloper(`"${node.name}" carried without ${String(entry.property)}`, entry.detail);
        return {
          nodeKey: String(node.id),
          kind: node.kind,
          name: node.name,
          property: entry.property,
          detail: UNREADABLE_DETAIL,
        };
      }),
    );

  /**
   * The file's pages, in order, as the protocol names them.
   *
   * `figma.root.children` IS the page list and its order IS the order a designer
   * sees, so nothing here is derived or sorted. Cheap enough to be the answer to
   * every page question: a page carries a name and a position and nothing else.
   */
  const readPages = (): ObservedPage[] =>
    figma.root.children.map((page, index) => ({ pageKey: page.id, name: page.name, index }));

  /**
   * Where this file lives, so Crystal can offer to reopen it — or nothing.
   *
   * `figma.root.id` is what the pairing calls the file, and it is `0:0` in every
   * Figma file ever made: an identity within this document, not an address. The
   * address needs `figma.fileKey`, and Figma hands that only to plugins running
   * under `enablePrivatePluginApi` — a private organization plugin, or a
   * development build whose manifest asks for it. `artifact.ts` asks on the
   * development profile and not on the Community one; that choice, and which
   * part of it Figma actually documents, is reasoned where the choice is made
   * rather than restated here. So there is a key in a development build and
   * none in the Community build, which is the honest answer for it: Crystal
   * then offers no button rather than one that opens nothing.
   *
   * Coming BACK to a pairing no longer depends on it. That used to be the same
   * question — the return gate turned on this address — and it made the whole
   * feature unconditionally off on the only distribution it will ship to. It is
   * now a person's press in Crystal, and this is corroboration: a link that
   * contradicts the pairing's refuses the return, and a link that is absent
   * refuses nothing.
   *
   * The URL is BUILT by `@repo/canvas-sync/record`, not here: the key's shape,
   * the tail's alphabet and length, the canonical host and the path root are
   * decided in the same file that is going to read this back, so a client cannot
   * come to disagree with its own parser. This supplies only what figma told it.
   *
   * The property is not TOUCHED on a build that was not granted it, and the
   * distinction between not touching and not trusting is the whole of this
   * guard. Figma types `fileKey` as `string | undefined`, and forum reports
   * agree that an ungranted plugin reads `undefined` rather than throwing — but
   * Figma documents nothing about the runtime behaviour, and the code below
   * would already have coped with `undefined` on its own. What it could not cope
   * with is a throw, which would take down the read that opens every pairing, on
   * the one distribution this ships as. So the read sits behind a constant the
   * build folds in, and on the Community artifact the branch is dead code that
   * esbuild drops: the shipped bundle does not name the property at all.
   */
  const fileUrl = (): string | undefined => {
    // Written out here rather than behind a named constant so esbuild folds it
    // into the branch and drops what follows — see the declaration for why that
    // distinction is the whole guard.
    if (typeof __CANVAS_SYNC_PRIVATE_PLUGIN_API__ === 'undefined' || __CANVAS_SYNC_PRIVATE_PLUGIN_API__ !== true) {
      return undefined;
    }
    // Read ONCE, into a local. Two reads of a property whose behaviour nobody
    // has documented are two chances to be surprised, and one place to look is
    // also what lets a test assert that this is the only place at all.
    const key = figma.fileKey;
    return buildFileLink(CAPABILITY_HOST, typeof key === 'string' ? key : '', figma.root.name)?.webUrl;
  };

  /**
   * The whole FILE, read page by page.
   *
   * Each page is named explicitly rather than taken as `figma.currentPage`,
   * which is what lets an edit a collaborator makes on a page nobody is looking
   * at still arrive. `loadAllPagesAsync` has already loaded them, and the SDK's
   * page read calls `loadAsync` for a named page besides.
   */
  const readWholeFile = async (): Promise<{
    fileKey: string;
    fileName: string;
    fileUrl: string | undefined;
    pages: ObservedPage[];
    nodes: ObservedNode[];
    dropped: DroppedElement[];
    droppedKeys: string[];
    unreadable: UnreadableValue[];
  }> => {
    const pages = readPages();
    const nodes: ObservedNode[] = [];
    const dropped: DroppedElement[] = [];
    const droppedKeys: string[] = [];
    const unreadable: UnreadableValue[] = [];
    for (const page of pages) {
      const read = await universal.readPage(page.pageKey);
      for (const node of read.nodes) nodes.push(observed(node, page.pageKey));
      dropped.push(...asDropped(read.dropped));
      droppedKeys.push(...refusedKeys(read.dropped));
      unreadable.push(...asUnreadable(read.nodes));
    }
    return {
      fileKey: figma.root.id,
      fileName: figma.root.name,
      fileUrl: fileUrl(),
      pages,
      nodes,
      dropped,
      droppedKeys,
      unreadable,
    };
  };

  /**
   * Which page one node is on, from the live document.
   *
   * A narrow re-read answers with nodes and not with pages, so the page has to
   * be found — and the mirror is not a safe answer, because the node may be
   * exactly the one that just MOVED to another page. So it is walked from the
   * node itself, which is the only reading that cannot be stale.
   */
  const pageKeyOf = async (nodeKey: string): Promise<string | null> => {
    const node = await figma.getNodeByIdAsync(nodeKey);
    return pageOf(node);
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

  /**
   * Bind this file to Crystal — as a FIRST pairing or as a RETURN to one.
   *
   * One function for both because the read is the same read: neither side keeps
   * a baseline across a disconnection, so a client establishes one by reporting
   * its whole file either way. Only the frame differs, and the difference is the
   * whole point of the second one — `session.reconnect` carries no adoption, so
   * returning to a pairing cannot rebuild a file, whatever this thread believes
   * about which side should win.
   */
  const sendBinding = async (returning: boolean): Promise<void> => {
    const file = await readWholeFile();
    // No unreadable set: a node the FIRST read could not describe was never
    // materialized, so it is not one this mirror holds. It travels to Crystal
    // as `dropped` on the pairing frame below, which is where an element that
    // never crossed at all belongs.
    mirror = materializeFile(file.fileKey, file.pages, file.nodes);
    dropped = file.dropped;
    unreadable = file.unreadable;
    const seen = { pages: file.pages, nodes: file.nodes, dropped, unreadable };
    toUi({
      type: 'main.frame',
      frame: returning
        ? encodeFrame(clientMessage('session.reconnect', nextFrameId(), {
            fileKey: file.fileKey,
            // Corroboration rather than the identity the gate turns on: a
            // link that CONTRADICTS the pairing's refuses the return, and an
            // absent one refuses nothing. A build that cannot name its file
            // still gets home, because a person in Crystal decides.
            ...(file.fileUrl === undefined ? {} : { fileUrl: file.fileUrl }),
            ...seen,
          }))
        : encodeFrame(clientMessage('file.pair', nextFrameId(), {
            fileKey: file.fileKey,
            fileName: file.fileName,
            ...(file.fileUrl === undefined ? {} : { fileUrl: file.fileUrl }),
            adopt,
            ...seen,
          })),
    });
  };

  const sendState = (observedAt: number, phase: SyncWritePhase): void => {
    livePending = phase === 'live';
    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('file.state', nextFrameId(), {
        fileKey: mirror.fileKey,
        observedAt,
        phase,
        pages: mirror.pages,
        nodes: mirror.nodes,
        dropped,
        unreadable,
      })),
    });
  };

  /** The three reads the filter asks for, and the only judgement this file makes. */
  const reader: FileReader = {
    readFile: async () => {
      const file = await readWholeFile();
      dropped = file.dropped;
      unreadable = file.unreadable;
      return { fileKey: file.fileKey, pages: file.pages, nodes: file.nodes, unreadable: file.droppedKeys };
    },
    readPages: async () => readPages(),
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
      // A narrow read answers with nodes and never with pages, so each node's
      // page is walked from the node itself. A node whose page cannot be found
      // has been detached between the event and the read; it is left out, which
      // the filter reads as "gone", which is what it is.
      const nodes: ObservedNode[] = [];
      for (const node of read.nodes) {
        const pageKey = await pageKeyOf(String(node.id));
        if (pageKey !== null) nodes.push(observed(node, pageKey));
      }
      // Told to the filter EXPLICITLY rather than left as an absence. A key
      // missing from a read is a node that is gone, and the filter has to be
      // able to tell that from a node that is there and cannot be described —
      // the first is a deletion to carry and the second is one to report.
      return { nodes, unreadable: refusedKeys(read.dropped) };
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
  const reportIfChanged = async (phase: SyncWritePhase): Promise<void> => {
    const changes = announced;
    const observedAt = announcedAt;
    // Taken before the pairing check: a change announced before pairing is
    // already in the snapshot `page.pair` sends, and keeping it would leave a
    // stale time attached to the next real batch.
    announced = [];
    // A gesture that was reported live and then produced nothing new still has
    // to be CLOSED, so this is checked before the empty-batch exit rather than
    // after it — see `livePending`.
    if (!paired || (changes.length === 0 && !(phase === 'settle' && livePending))) return;

    const update = await absorbChanges(mirror, changes, reader);
    mirror = update.mirror;
    // A value refusal belongs to an element this page HOLDS. A deletion costs no
    // read — the event IS the fact — so nothing would otherwise take the entry
    // away, and the panel would go on naming an element the designer deleted.
    unreadable = onlyHeld(unreadable);
    // Nothing moved AND no gesture is open: the batch was our own echo coming
    // back, which is exactly the case the mirror exists to answer with silence.
    if (!update.changed && !(phase === 'settle' && livePending)) return;
    sendState(observedAt, phase);
  };

  /**
   * When to speak while somebody else's hand is moving, and when to decide it
   * has stopped.
   *
   * Both answers come from `@repo/canvas-sync/observe`, which is where the
   * quiet window is DEFINED and where it is named as the heuristic it is: figma
   * announces that something changed and never that a pointer came up, so the
   * end of a gesture can only be inferred from silence. This file supplies the
   * runtime's timers and nothing else — the policy is not the plugin's to have
   * an opinion about, and a second client watching a second tool would want the
   * same one.
   */
  const gestureWindow = createGestureWindow({
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    report: (phase) => {
      // Reached from a TIMER, so there is no caller to reject to and nothing
      // above it would ever hear. A bare `void` here made this the one path
      // whose failure was a silence: the batch is dropped, the mirror is not
      // advanced, and the two files quietly stop agreeing until something else
      // happens to move. It is not retried, for the reason this whole channel
      // is state-based rather than a queue — the next announcement derives the
      // same work from the same state — but it is SAID.
      void reportIfChanged(phase).catch((cause: unknown) => {
        reportToDeveloper(`a "${phase}" report could not be made`, cause);
      });
    },
  });

  /**
   * Which page a node sits on, walking up until a page is reached.
   *
   * `loadAllPagesAsync` is what makes `documentchange` fire at all under this
   * manifest's access mode, and it makes it fire for every page — which is now
   * exactly what is wanted, because a pairing binds the file. What this answers
   * is the node's own page, which every reported node has to carry.
   */
  const pageOf = (node: BaseNode | null): string | null => {
    let cursor: BaseNode | null = node;
    while (cursor !== null && cursor.type !== 'PAGE') {
      cursor = 'parent' in cursor ? cursor.parent : null;
    }
    return cursor === null ? null : cursor.id;
  };

  /**
   * Is this change about a PAGE itself rather than about something on one?
   *
   * A page IS a node on this host, so making, removing or renaming one arrives
   * through the same event as everything else. Telling the two apart is what
   * keeps a page rename out of the node path, where the filter would try to
   * re-read a "node" the mirror has never held and fall back to reading the
   * whole file.
   *
   * A DELETE names a node that is already detached, so its `type` is the only
   * thing left to ask — and the mirror is consulted first, because a node it
   * holds is not a page by construction.
   */
  const isPageChange = (change: DocumentChange): boolean => {
    if (mirror.nodes.some((node) => node.nodeKey === String(change.id))) return false;
    if (mirror.pages.some((page) => page.pageKey === String(change.id))) return true;
    const node = ('node' in change ? change.node : null) as BaseNode | null;
    return node !== null && node.type === 'PAGE';
  };

  /**
   * Figma's change events, translated into the neutral vocabulary the filter
   * reads. Property NAMES travel verbatim — the filter owns which words mean a
   * property sync carries, so that decision stays in one testable place.
   *
   * Nothing is scoped away by page any more. A pairing binds the FILE, so a
   * collaborator editing a page nobody is looking at is the ordinary case rather
   * than one to filter out.
   */
  const onDocumentChange = (event: DocumentChangeEvent): void => {
    announcedAt = Date.now();
    for (const change of event.documentChanges) {
      // A change to the page LIST — one made, removed, renamed or reordered.
      // Answered by one small read of the list rather than by anything about
      // nodes; see `planFileRead`.
      if (isPageChange(change)) {
        announced.push({ kind: 'pages' });
        continue;
      }
      if (change.type === 'CREATE') announced.push({ kind: 'created', nodeKey: String(change.id) });
      else if (change.type === 'DELETE') announced.push({ kind: 'removed', nodeKey: String(change.id) });
      else if (change.type === 'PROPERTY_CHANGE') {
        announced.push({ kind: 'properties', nodeKey: String(change.id), properties: change.properties });
      }
    }
    gestureWindow.announce();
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
  const CREATORS: ReadonlyMap<string, (tx: Tx) => Staged> = new Map(
    Object.entries({
      rect: (tx: Tx) => tx.createRectangle() as Staged,
      ellipse: (tx: Tx) => tx.createEllipse() as Staged,
      frame: (tx: Tx) => tx.createFrame() as Staged,
      text: (tx: Tx) => tx.createText() as Staged,
      line: (tx: Tx) => tx.createLine() as Staged,
    } as const satisfies Record<NodeKind, (tx: Tx) => Staged>),
  );

  const createByKind = (tx: Tx, kind: string): Staged | null => {
    // A `Map` rather than the object literal itself, because `kind` is
    // `nodeKind` off the wire and that is the one field in a write's body
    // checked against nothing — deliberately, so a host-specific kind can travel
    // under its own word. Indexing a plain object with it walks
    // `Object.prototype`, so `"constructor"` answers with `Object`, the
    // `undefined` guard below passes, and `Object(tx)` hands back the
    // TRANSACTION as the new node's handle for everything after this to write
    // to, register and place. A `Map` has no such members to find.
    const creator = CREATORS.get(kind);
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
   * behind the `@crystal/universal-plugin/figma` subpath so a non-figma bundle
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
  /**
   * A create that could not be made, told apart from a file that is out of
   * pages.
   *
   * A HINT, and only ever a hint: figma does not give a typed error for the page
   * cap, so the only evidence is the host's own sentence. The DETAIL carries
   * that sentence verbatim and is what a designer reads; this decides one word
   * of the wrapper around it. Guessing wrong changes the opening clause and
   * nothing else — it can never turn a loss into a silence.
   */
  const PAGE_LIMIT_WORDS = /page limit|maximum number of pages|too many pages|upgrade|starter/i;
  const pageRejectionReason = (message: string): RejectedPage['reason'] =>
    PAGE_LIMIT_WORDS.test(message) ? 'PageLimitReached' : 'WriteRefused';

  /**
   * Apply page operations, and say which could not be made.
   *
   * DIRECT host calls rather than staged operations, and the reason is the
   * platform's: the neutral op stream is a stream of scene-node operations, its
   * `Tx` resolves a parent by hydrating it as a node, and a `PAGE` has no
   * neutral kind to hydrate as. Teaching the SDK one would be widening it to
   * hold an answer canvas sync already has.
   *
   * TODO: A page change is therefore its own undo entry rather than part of the
   * frame's. One Crystal action becomes one undo step for the pages and one for
   * the content on this side. Closing it needs a page surface in the SDK's
   * transaction, which is a larger change than this ticket.
   */
  const applyPageWrites = async (
    operations: readonly FilePageOperation[],
    realPageOf: Map<string, string>,
    created: CreatedPage[],
    applied: AppliedPageOperation[],
    rejected: RejectedPage[],
  ): Promise<void> => {
    /**
     * Where a page anchored to a neighbour actually lands, read live each time.
     *
     * `moving` is the page being placed, and it is excluded from the count by
     * `seatAfter`: `insertChild` takes the page out before putting it back,
     * so an index read while it is still in the list is one seat too far right.
     */
    const anchorIndex = (moving: string | null, after: string | null): number =>
      seatAfter(
        figma.root.children.map((page) => page.id),
        moving,
        after === null ? null : (realPageOf.get(after) ?? after),
      );
    const pageById = (pageKey: string): PageNode | undefined =>
      figma.root.children.find((page) => page.id === pageKey);

    for (const operation of operations) {
      const key = operation.kind === 'create-page' ? operation.ref : operation.pageKey;
      try {
        switch (operation.kind) {
          case 'create-page': {
            const page = figma.createPage();
            page.name = operation.name;
            // `createPage` appends, so the array already holds it; `insertChild`
            // MOVES it to where the anchor says it belongs — and the seat is
            // computed with the new page excluded, exactly as a move's is.
            figma.root.insertChild(anchorIndex(page.id, operation.after), page);
            realPageOf.set(operation.ref, page.id);
            created.push({ ref: operation.ref, pageKey: page.id });
            applied.push({
              kind: 'create-page',
              pageKey: page.id,
              name: operation.name,
              index: figma.root.children.indexOf(page),
            });
            break;
          }
          case 'delete-page': {
            const page = pageById(operation.pageKey);
            // Already gone is an ANSWER, not a failure: somebody removed it here
            // between the decision and the write, which is what we were asked to
            // do anyway.
            if (page === undefined) break;
            if (figma.root.children.length <= 1) {
              throw new Error('a figma file must keep at least one page');
            }
            // figma refuses to remove the page the user is looking at. Moving
            // them off it is visible and is the lesser evil: the alternative is
            // refusing a deletion the other document has already made, and the
            // two files then differ by a page for as long as they stay open.
            if (page.id === figma.currentPage.id) {
              const other = figma.root.children.find((candidate) => candidate.id !== page.id)!;
              await figma.setCurrentPageAsync(other);
            }
            page.remove();
            applied.push({ kind: 'delete-page', pageKey: operation.pageKey });
            break;
          }
          case 'rename-page': {
            const page = pageById(operation.pageKey);
            if (page === undefined) break;
            page.name = operation.name;
            applied.push({ kind: 'rename-page', pageKey: operation.pageKey, name: operation.name });
            break;
          }
          case 'move-page': {
            const page = pageById(operation.pageKey);
            if (page === undefined) break;
            figma.root.insertChild(anchorIndex(page.id, operation.after), page);
            applied.push({
              kind: 'move-page',
              pageKey: operation.pageKey,
              index: figma.root.children.indexOf(page),
            });
            break;
          }
        }
      } catch (cause) {
        // Only this file knows whether it is out of pages or refused for some
        // other reason, so its own words are what CLASSIFIES the refusal — and
        // that happens here, before they are set aside. What crosses is the
        // closed `reason`, which is the half Crystal acts on: it turns what
        // arrives into a cut naming the page AND everything that was on it.
        //
        // The words themselves go to the developer channel rather than onto the
        // wire, because from there they reach a designer's screen as prose, and
        // a page refusal is exactly the kind of message an editor writes for
        // whoever wrote the editor.
        const words = cause instanceof Error ? cause.message : String(cause);
        const named = operation.kind === 'create-page' || operation.kind === 'rename-page' ? operation.name : '';
        reportToDeveloper(`page "${named || key}" was refused`, cause);
        rejected.push({
          pageKey: key,
          name: named,
          reason: pageRejectionReason(words),
          detail: PAGE_REFUSED_DETAIL,
        });
      }
    }
  };

  /**
   * Put everything that has landed here since the last commit into figma's undo
   * history, as ONE entry.
   *
   * Figma's own words: "By default, plugin actions are not committed to undo
   * history." That is the whole mechanism — a gesture's ticks cost nothing to
   * stream because nothing accumulates, and the person gets one entry for one
   * movement because exactly one call is made, when the hand stops.
   *
   * Called on a settle and on a disconnection. The second is not tidiness: a
   * change that arrived and was never committed is a change figma will not let
   * a designer take back, and a pairing that ended mid-gesture would otherwise
   * leave one in their file.
   */
  const commitWrites = (): void => {
    if (!uncommittedWrites) return;
    uncommittedWrites = false;
    figma.commitUndo();
  };

  /**
   * `writeId` is the envelope id of the frame being answered, carried through
   * so the report can name it. Crystal suppresses a create it has asked for and
   * not yet heard about, and the fact that discharges the wait is the answer to
   * the frame that asked — so a report that could not say which frame it was
   * answering would leave Crystal guessing from arrival order.
   *
   * Note that the early return below produces NO report at all, which is the
   * case that makes the correlation worth carrying rather than inferring.
   */
  const applyWrite = async (
    writeId: string,
    fileKey: string,
    phase: SyncWritePhase,
    pages: readonly FilePageOperation[],
    operations: readonly PageOperation[],
  ): Promise<void> => {
    if (!paired || fileKey !== mirror.fileKey) return;

    const rejectedPages: RejectedPage[] = [];
    const createdPages: CreatedPage[] = [];
    const appliedPages: AppliedPageOperation[] = [];
    /** page `ref` → the real page id, filled in as this frame's pages are made. */
    const realPageOf = new Map<string, string>();
    // Three phases, and the split is `@repo/canvas-sync`'s so that no applier
    // writes the ordering rule out a second time: make, rename and reorder
    // pages; then the node operations; then remove the pages that are going —
    // because a node moved OFF a page that is going exists on both sides and a
    // deletion that ran first would destroy it.
    const phased = splitPageOperations(pages);
    await applyPageWrites(phased.before, realPageOf, createdPages, appliedPages, rejectedPages);
    /** A page key as it is known NOW — a `ref` phase one created is a real page. */
    const settledPage = (key: string): string => realPageOf.get(key) ?? key;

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
    const childrenOf = async (pageKey: string, parentKey: string | null): Promise<readonly string[]> => {
      const parent = await figma.getNodeByIdAsync(parentKey ?? settledPage(pageKey));
      return parent !== null && 'children' in parent ? parent.children.map((child) => child.id) : [];
    };

    const indexes = new Map<string, number>();
    /**
     * Nodes that belong at the TOP LEVEL of a page, moved after the edit.
     *
     * The one thing the staged stream cannot express. `tx.placeNode(handle,
     * null, …)` resolves `null` to `figma.currentPage`, which is right for a
     * one-page pairing and wrong for a file: a node meant for another page would
     * land on whichever page the designer happens to be looking at. Passing the
     * page as a parent handle is not open either — `tx.node` resolves a handle
     * by hydrating it as a NODE, and a `PAGE` has no neutral kind to hydrate as.
     *
     * So the node is created or moved by the edit and put on its page directly
     * afterwards. The cost is one extra change event, which the mirror absorbs
     * as its own echo because it records where the node ENDED UP.
     */
    const pagePlacements: { readonly target: string; readonly pageKey: string }[] = [];
    /**
     * Each container's child list AS THIS FRAME WILL LEAVE IT, built up as the
     * seats are worked out.
     *
     * Every other applier resolves an anchor at the moment it applies the
     * operation, against a document that already holds everything the frame did
     * before it. This one cannot: `edit` takes a SYNCHRONOUS closure and reading
     * a parent's children is asynchronous, so every seat in the frame has to be
     * settled up front — against a document where none of the frame has
     * happened yet.
     *
     * Answering from that document is what made a subtree arrive backwards. A
     * whole subtree crosses in one frame, so each child's anchor names a sibling
     * the frame is about to CREATE: the anchor resolves to nothing, every child
     * is seated first, and a container's children land in the reverse of the
     * order they were drawn in. The same read is what put a moved node one seat
     * too far right, because a list read before the move still holds the node
     * that is moving.
     *
     * So the frame is SIMULATED rather than read once. A list is seeded from the
     * document the first time it is asked for — empty for a container this frame
     * is creating, which genuinely has no children yet — and every seat this
     * loop hands out is then spliced into it, so the next operation on the same
     * container is measured against the list its predecessors left behind.
     * `seatAfter` is the arithmetic, unchanged from the page half.
     */
    const projected = new Map<string, string[]>();
    /**
     * One container, named by the page it is on and the parent within it.
     *
     * The page is SETTLED first, because phase one has already run: an
     * operation naming a page this frame created carries the `ref`, while the
     * mirror below names the same page by the id figma gave it. Two names for
     * one container would be two lists for it.
     *
     * The separator is a character figma cannot put in an id, so no pair of
     * keys can spell another pair's key between them.
     */
    const containerKey = (pageKey: string, parentKey: string | null): string =>
      `${settledPage(pageKey)}\u0000${parentKey ?? ''}`;
    const childListOf = async (pageKey: string, parentKey: string | null): Promise<string[]> => {
      const key = containerKey(pageKey, parentKey);
      const held = projected.get(key);
      if (held !== undefined) return held;
      const seeded =
        parentKey !== null && refs.has(parentKey) ? [] : [...(await childrenOf(pageKey, parentKey))];
      projected.set(key, seeded);
      return seeded;
    };
    /** Take a node out of a container this loop has already worked out. */
    const leaveContainer = (nodeKey: string, pageKey: string, parentKey: string | null): void => {
      const leaving = projected.get(containerKey(pageKey, parentKey));
      const at = leaving?.indexOf(nodeKey) ?? -1;
      if (leaving !== undefined && at >= 0) leaving.splice(at, 1);
    };

    for (const operation of applicable) {
      if (operation.kind !== 'create' && operation.kind !== 'place') continue;
      const target = operation.kind === 'create' ? operation.ref : operation.nodeKey;
      // A node that is MOVING leaves the container it is in, and a later
      // operation seated in that container must not be measured against a list
      // that still holds it. Only a container this loop has already seeded can
      // be corrected — one seeded afterwards is read from a document where the
      // move has not happened either, and the residue is the same one seat. It
      // does not arise on a frame the reconciler produced: an anchor names a
      // sibling in the state being carried, where the moved node is no longer
      // among them.
      const from = operation.kind === 'place' ? heldBy.get(operation.nodeKey) : undefined;
      if (from !== undefined) leaveContainer(target, from.pageKey, from.parentKey ?? null);
      const siblings = await childListOf(operation.pageKey, operation.parentKey);
      const seat = seatAfter(siblings, target, operation.after);
      indexes.set(target, seat);
      const already = siblings.indexOf(target);
      if (already >= 0) siblings.splice(already, 1);
      siblings.splice(seat, 0, target);
      if (operation.parentKey === null) pagePlacements.push({ target, pageKey: operation.pageKey });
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
                  // A node with no parent belongs at the TOP LEVEL of a named
                  // page, and the staged stream cannot say which page — see
                  // `pagePlacements`. Placing it here would put it on whatever
                  // page the designer is looking at first, so it is left where
                  // `createNode` put it and moved once, afterwards.
                  if (operation.parentKey === null) break;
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
                  // As above: a move to a page's top level is performed after
                  // the edit, against the page the operation names.
                  if (operation.parentKey === null) break;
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
        // A locked node, a page that closed, a value this file has no way to
        // write. Which of those it was is not distinguishable here, so the
        // sentence does not guess between them.
        //
        // The host's own words ARE more findable than a sentence of ours — that
        // is why they are kept — but they read like
        // `Capability "node.radialGradientFill" is unavailable on host "figma"`,
        // which is an internal identifier and a host name on a designer's
        // screen. So they go to the developer channel, where being findable is
        // worth something, and the wire carries the sentence.
        reportToDeveloper('a change from Crystal was refused by this file', cause);
        return WRITE_REFUSED_DETAIL;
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
            pageKey: settledPage(operation.pageKey),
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
            pageKey: settledPage(operation.pageKey),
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

    // Every node that belongs at the top level of a page, put there.
    //
    // After the edit rather than inside it, because the staged stream cannot
    // name a page — see `pagePlacements`. Each one is applied against the page
    // the OPERATION named, resolved through this frame's own page creates, so a
    // node made for a page this very frame built lands on it.
    const movedToPage: AppliedOperation[] = [];
    for (const placement of pagePlacements) {
      const nodeKey = realOf.get(placement.target) ?? placement.target;
      const page = figma.root.children.find((candidate) => candidate.id === settledPage(placement.pageKey));
      const node = await figma.getNodeByIdAsync(nodeKey);
      // A page or a node that is not there is not an error to report: the page
      // was refused (and Crystal has already cut its content) or the node has
      // gone since the decision, and the next pass derives whatever is left.
      if (page === undefined || node === null || !('parent' in node)) continue;
      const index = Math.min(indexes.get(placement.target) ?? 0, page.children.length);
      page.insertChild(index, node as SceneNode);
      movedToPage.push({
        kind: 'place',
        nodeKey,
        pageKey: page.id,
        parentKey: null,
        index: page.children.indexOf(node as SceneNode),
      });
    }
    if (movedToPage.length > 0) mirror = noteWrite(mirror, movedToPage);

    // Phase three: the pages that are going, now that everything leaving them
    // has been moved off.
    await applyPageWrites(phased.after, realPageOf, createdPages, appliedPages, rejectedPages);
    // The mirror learns every page change we made, in the CLIENT's own key
    // space, so the host's announcement of them reads back as our own echo.
    if (appliedPages.length > 0) mirror = noteWrite(mirror, [], appliedPages);

    // Said HERE and not only in Crystal's reply. A refusal this side produced is
    // this side's news, and the panel a designer is looking at while they are in
    // figma is the one place it is certain to be seen. The reply may also carry
    // it back later; a loss nobody mentions is the thing the rule forbids.
    writeRefusals = rejected;
    pageRefusals = rejectedPages;
    sayStatus();

    // Anything that landed is now something a person would expect to be able to
    // undo — but only once the hand that produced it has stopped. A `'live'`
    // frame is a tick inside a gesture Crystal's user is still making, and
    // committing each of them would cost them one press per tick to get back
    // past a single movement.
    if (applied + appliedPages.length > 0) uncommittedWrites = true;
    if (phase === 'settle') commitWrites();

    toUi({
      type: 'main.frame',
      frame: encodeFrame(clientMessage('file.written', nextFrameId(), {
        fileKey: mirror.fileKey,
        writeId,
        observedAt: Date.now(),
        applied: applied + appliedPages.length,
        created,
        createdPages,
        rejected,
        rejectedPages,
        pages: mirror.pages,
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
    // is loaded — and a pairing binds the FILE, so an edit a collaborator makes
    // on a page nobody here is looking at is an edit we have to hear.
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
   * What the first pass DID, once it has run — this side and Crystal's.
   *
   * Kept rather than printed once, because the status line is rebuilt from
   * scratch on every change and a sentence that was not held would vanish the
   * moment anything else happened.
   */
  let adoptionLines: readonly string[] = [];
  /**
   * What is being waited for, while a person in Crystal decides — or `null`.
   *
   * Its own field beside {@link headline} rather than written into it, because
   * the two are different states and only one of them is a pairing. Cleared by
   * whichever answer arrives.
   *
   * ONE field for both of the questions Crystal can put to a person there — a
   * first pairing that would remove content, and a return to an existing pairing
   * — because from this side they are the same state: nothing is bound, nothing
   * has been written on either file, and the panel is waiting on somebody in
   * another application. Two fields would let both be shown at once, which is a
   * screen that cannot happen.
   */
  let waitingOnCrystal: readonly string[] | null = null;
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
   * PAGES the last write could not make here, with this host's own reason.
   *
   * Its own line because it is the largest loss this feature can report: a page
   * that does not cross takes everything on it, so a designer reading a list of
   * missing elements without being told a whole page was refused would be
   * looking for the wrong thing entirely.
   */
  let pageRefusals: readonly RejectedPage[] = [];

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
        // FIRST, because while it holds nothing else on this panel is true yet:
        // there is no pairing, nothing has been carried, and nothing has been
        // cut. Everything below is the last pairing's, or empty.
        ...(waitingOnCrystal ?? []),
        pausedInCrystal
          ? 'Sync is paused in Crystal. Edits on either side are kept, and neither is being carried until it resumes.'
          : headline,
        // What this pairing did when the two files met. Below the headline,
        // because the headline says whether it worked and this says what it
        // cost.
        ...adoptionLines,
        cut === 0
          ? ''
          : `${cut} element${cut === 1 ? '' : 's'} not carried:\n` +
            rejected.map((entry) => `• ${entry.name || entry.nodeKey} (${entry.kind}) — ${entry.detail}`).join('\n'),
        cutProperties === '' ? '' : `Not carried by this pairing: ${cutProperties}.`,
        // The refusals this side produced, in this host's own words. Without
        // this line a write that could not land was invisible everywhere: the
        // cause was discarded here, and Crystal was told only "this document
        // refused the change".
        //
        // Worded by the SAME function Crystal's panel uses, for the reason the
        // comment below already gives about the unreadable list: two surfaces
        // describing one refusal in two ways is its own kind of silence.
        // Pages FIRST among the refusals, because a page that did not cross
        // takes everything on it: reading the element list without that line
        // would send a designer hunting for elements one sentence explains.
        //
        // Only the ones Crystal has not already named. Crystal answers a write
        // report whose cut list MOVED, so a page it decided to cut arrives in
        // `cutByCrystal` a beat later, with the elements that were on it — and
        // printing it here as well would say one loss twice. What stays is the
        // half Crystal never cuts: a page that is still there and could not be
        // changed, which this side is the only one to hear about.
        (() => {
          const named = new Set(cutByCrystal.map((entry) => entry.nodeKey));
          const unsaid = pageRefusals.filter((entry) => !named.has(entry.pageKey));
          return unsaid.length === 0
            ? ''
            : unsaid.map((entry) => `• ${describePageRejection(entry, 'client')}`).join('\n');
        })(),
        writeRefusals.length === 0
          ? ''
          : writeRefusals.map((entry) => `• ${describeWriteRefusal(entry, 'client')}`).join('\n'),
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
      // ASK before binding. The answer decides which of two frames goes next,
      // and the difference matters: one of them can rebuild this file from
      // Crystal's and the other cannot. Asking costs one round trip and takes
      // the decision away from what this side happens to remember.
      // The LINK goes with the ask when this build has one, because it is the
      // only thing on the frame that identifies a file: `figma.root.id` is `0:0`
      // in every Figma file, and this plugin's stored token moves with the
      // plugin rather than with the file. It is corroboration rather than the
      // gate — a build that cannot name its file still gets home, because what
      // decides is a person in Crystal pressing a button, and a link that
      // CONTRADICTS the pairing's is what refuses.
      const link = fileUrl();
      toUi({
        type: 'main.frame',
        frame: encodeFrame(clientMessage('session.status', nextFrameId(), {
          fileKey: figma.root.id,
          ...(link === undefined ? {} : { fileUrl: link }),
        })),
      });
      return;
    }
    if (isHostMessage(message, 'session.active')) {
      // Crystal's answer, used rather than re-derived. Every condition behind it
      // is a fact about Crystal's own state — a stored record of a pairing this
      // document has with this destination, the file it was made with, the open
      // document — and a second opinion formed here would be the guess the whole
      // exchange exists to replace.
      //
      // Compared against `true` rather than trusted as a boolean, because this
      // is the one host-supplied value the client BRANCHES its protocol on, and
      // `parseHostFrame` checks the shape of every frame but the BODY of only
      // the one a client writes into the document from.
      if (message.body.reconnectable === true) {
        // Careful with the tense. Crystal is going to ASK somebody there, and
        // nothing is bound until they press — so a line saying this file is
        // returning would be describing something that has not happened and may
        // not. `session.returning` is what says the question is up.
        toUi({ type: 'main.status', text: 'Asking Crystal to let this file back into the pairing it already has.' });
        await sendBinding(true);
        return;
      }
      // Crystal says this is not a return, and the panel had stopped asking
      // how the two files meet because it expected an answer. `adopt` is therefore a default
      // nobody was shown, and `file.pair` acts on it — so the question goes back
      // up and NOTHING is sent until it has been answered. One extra press
      // against a file rebuilt from the wrong side is not a trade.
      if (!chose) {
        toUi({ type: 'main.choose' });
        toUi({
          type: 'main.status',
          text: 'This file is not in a pairing Crystal can return to. Choose how the two should meet and connect again.',
        });
        return;
      }
      await sendBinding(false);
      return;
    }
    if (isHostMessage(message, 'file.paired')) {
      paired = true;
      waitingOnCrystal = null;
      const { mapped, mappedPages, plan } = message.body;
      headline =
        `Paired with ${message.body.document.name} — ${mapped} element${mapped === 1 ? '' : 's'} ` +
        `across ${mappedPages} page${mappedPages === 1 ? '' : 's'} in sync.`;
      // What the first pass actually DID, on THIS side and on Crystal's. A
      // pairing that said only "paired" left the one event that can move a whole
      // file's worth of content unremarked — which is the never-silent rule
      // failing at the loudest moment it has. Null on a return, where nothing
      // was adopted, rebuilt or merged.
      adoptionLines =
        plan === null
          ? []
          : [
              describeAdoptionMode(plan.mode, 'client'),
              describeAdoptionSide(plan, 'client', 'client'),
              describeAdoptionSide(plan, 'document', 'client'),
              describeArrivingPages(plan, 'client'),
              describeAdoptionOverlap(plan, 'client', 'client'),
            ].filter((line): line is string => line !== null);
      cutProperties = message.body.cutProperties.map((entry) => entry.property).join(', ');
      cutByCrystal = message.body.rejected;
      pausedInCrystal = false;
      // A pairing starts with nothing refused. Keeping the last one's refusals
      // would put a previous file's failures on this file's panel — the same
      // staleness the three lines above already avoid by being reassigned.
      writeRefusals = [];
      pageRefusals = [];
      sayStatus();
      return;
    }
    if (isHostMessage(message, 'session.returning')) {
      // Crystal is asking somebody there whether this file may come back, and
      // has bound nothing. Deliberately not treated as a pairing, for the same
      // reason `file.proposed` is not: reporting a success that has not happened
      // is the one thing a status line must never do.
      //
      // The adoption question stays hidden. A return cannot rebuild either file
      // — the frame that asked for it has no field to ask with — so there is
      // nothing here for a person to choose, and offering the choice would
      // suggest the press over there decides a direction. It does not; it
      // decides whether this file gets back to the pairing it already had.
      waitingOnCrystal = [
        'Waiting for somebody in Crystal to let this file back into the pairing it already has.',
        'Nothing has been changed in either file, and nothing will be rebuilt.',
      ];
      sayStatus();
      return;
    }
    if (isHostMessage(message, 'file.proposed')) {
      // Crystal has this file's whole state and will write NOTHING until a
      // person there answers. Deliberately not treated as a pairing: nothing is
      // bound on either side, so the panel says what is being waited for rather
      // than reporting a success that has not happened.
      //
      // What is shown is the whole offer, not only "waiting", because the
      // obvious question — what am I waiting for, and what will it do — is
      // exactly the silence this feature exists to end, and leaving it here
      // would only have moved that silence into the other tool.
      const { plans, requested } = message.body;
      const asked = plans.find((plan) => plan.mode === requested);
      waitingOnCrystal = [
        `Waiting for somebody in ${message.body.document.name} to confirm this, because it would remove content there.`,
        ...(asked === undefined
          ? []
          : [
              describeAdoptionMode(asked.mode, 'client'),
              describeAdoptionSide(asked, 'document', 'client'),
              describeAdoptionSide(asked, 'client', 'client'),
            ]),
        'Nothing has been changed in either file.',
      ];
      sayStatus();
      return;
    }
    if (isHostMessage(message, 'file.applied')) {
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
    if (isHostMessage(message, 'file.write')) {
      await applyWrite(
        message.id,
        message.body.fileKey,
        message.body.phase,
        message.body.pages,
        message.body.operations,
      );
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
          text: 'Crystal has unpaired this file. The two documents are now independent; connect again with a new code to pair them.',
        });
        return;
      }
      if (message.body.code === 'AdoptionDeclined') {
        // A person in Crystal said no. The two files are NOT paired and nothing
        // was changed on either side, so the way forward is a different mode —
        // which means putting the question back rather than retrying the one
        // that was refused. The stored token is untouched: it is still a good
        // credential, and it was not the problem.
        paired = false;
        waitingOnCrystal = null;
        toUi({ type: 'main.choose' });
        toUi({ type: 'main.status', text: message.body.message });
        return;
      }
      if (message.body.code === 'AdoptionNeedsClientConsent') {
        // Somebody in Crystal would rather meet the other way round, and the
        // mode they chose would rebuild THIS file. Crystal refused to do it on
        // their word alone — the person whose work goes is here — so what
        // arrives is a proposal rather than a result.
        //
        // The question therefore goes back on screen with the sentence beside
        // it: agreeing means choosing that mode here and connecting again, which
        // is the ordinary pairing route rather than anything new. Declining
        // means choosing something else, which works exactly as it always did.
        // Nothing was written on either side, and the stored token is untouched
        // because it was never the problem.
        paired = false;
        waitingOnCrystal = null;
        toUi({ type: 'main.choose' });
        toUi({ type: 'main.status', text: message.body.message });
        return;
      }
      if (message.body.code === 'ReturnDeclined') {
        // A person in Crystal was asked whether this file may come back, and
        // said no. Nothing was bound and nothing was written, so the way forward
        // is the ordinary route — which means putting the adoption question back
        // rather than asking again. The stored token is untouched: it is still a
        // good credential, and it was not what was turned down.
        paired = false;
        waitingOnCrystal = null;
        toUi({ type: 'main.choose' });
        toUi({ type: 'main.status', text: message.body.message });
        return;
      }
      if (message.body.code === 'NotReconnectable') {
        // Crystal will not put the question, or will not act on one it put — the
        // pairing went, somebody else is on it, or the document changed under
        // it. This side deliberately does NOT fall back to `file.pair` on its
        // own: that frame carries an adoption, the panel had stopped asking for
        // one because a return does not need it, and pairing on a stale default
        // is how a designer loses a file to a race. So the question comes back
        // instead.
        //
        // Crystal's OWN sentence is shown rather than one invented here. There
        // are four reasons this code arrives and they are not the same fact —
        // "no pairing to return to" is false of the one where somebody else is
        // on it — and a client that hardcoded one of them would be telling a
        // designer something Crystal knows to be untrue.
        waitingOnCrystal = null;
        toUi({ type: 'main.choose' });
        toUi({
          type: 'main.status',
          text: `${message.body.message} Choose how the two should meet and connect again.`,
        });
        return;
      }
      toUi({ type: 'main.status', text: `Crystal refused: ${message.body.message}` });
    }
  };

  figma.showUI(__html__, { width: 340, height: 420, title: 'Crystal' });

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
        // Read against the closed set with an OWN-property check, so a value
        // this thread did not put on screen cannot become an adoption mode —
        // and so adding a fourth mode is one row in `PAGE_ADOPTIONS` rather
        // than another literal here. Anything unrecognised falls back to the
        // mode that deletes nothing.
        adopt =
          typeof message.adopt === 'string' && Object.hasOwn(PAGE_ADOPTIONS, message.adopt)
            ? (message.adopt as PageAdoption)
            : DEFAULT_PAGE_ADOPTION;
        chose = message.chose === true;
        toUi({
          type: 'main.frame',
          frame: encodeFrame(clientMessage('session.hello', nextFrameId(), { client: CLIENT })),
        });
        return;
      case 'ui.disconnected':
        connected = false;
        paired = false;
        // Nothing more is coming, so the settle that would have committed
        // Crystal's last gesture never will. Commit it here instead: the change
        // is in the file either way, and the only question is whether the person
        // can undo it. Pending reads are dropped for the mirror image of the
        // same reason — a report nobody can hear is not a report.
        gestureWindow.cancel();
        commitWrites();
        // A handshake that never opened means the stored token is dead, and it
        // means that whichever of the two indistinguishable causes it was:
        // Crystal forgets every pairing when its bridge stops, so a token that
        // goes unanswered has nothing left to answer it. Dropping it here is
        // what stops the plugin re-dialling a token that cannot be accepted
        // again.
        if (message.reason === 'never-opened') void figma.clientStorage.deleteAsync(SESSION_TOKEN_KEY);
        return;
      case 'ui.frame':
        // A frame this thread cannot handle says so in the panel rather than
        // vanishing into a floating promise. Crystal's baseline only advances
        // when this side confirms, so a silent failure here would leave the two
        // pages unequal with nothing on screen to explain it.
        if (connected) {
          void onHostFrame(message.frame).catch((cause: unknown) => {
            // The exception itself is a stack-shaped string written for whoever
            // wrote this code, so it goes to the developer channel. What the
            // panel says instead is the part a designer needs: the two files may
            // have stopped matching, and reconnecting is what settles them.
            reportToDeveloper('a message from Crystal could not be handled', cause);
            toUi({
              type: 'main.status',
              text:
                'Canvas sync could not handle a message from Crystal. This file and the Crystal document may '
                + 'no longer match — reconnect to bring them back together.',
            });
          });
        }
        return;
      default:
        return;
    }
  };
}
