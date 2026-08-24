/**
 * Crystal's LOCAL DOCUMENT API — the wire contract a local client speaks to a
 * running Crystal desktop application over the loopback bridge.
 *
 * Three rules hold this file together, and every future message must keep them:
 *
 * 1. **Closed vocabulary.** A client names documents, pages, nodes and a bounded
 *    set of operations. It can never hand over an instruction to execute. This
 *    mirrors the deliberate choice in `AgentProcessHost`, which names an agent id
 *    rather than accepting a command line precisely so a compromised page cannot
 *    escalate into arbitrary local execution.
 * 2. **Versioned from message one.** A second client arriving later negotiates
 *    against {@link LOCAL_API_PROTOCOL_VERSION} rather than guessing.
 * 3. **Nothing here names one client.** Canvas sync from a design tool is the
 *    FIRST client of this API; it is not the API. If a field name would carry a
 *    product's name, it belongs in that client instead.
 *
 * Every inbound frame is untrusted input — see `parse.ts`, which is the only
 * supported way to turn bytes on the wire into a {@link ClientMessage}.
 */

import type { SyncPropertyBag } from '../properties';
import { DEFAULT_SYNC_ADOPTION, type AdoptionPlan, type SyncAdoption } from '../reconcile/state';

/**
 * Bumped when the envelope or the vocabulary changes incompatibly.
 *
 * `2` widened a node from a placement to a whole node — hierarchy, every carried
 * property, and a create / delete / place / update vocabulary in place of a
 * single move — and made a client declare the host profile its abilities are
 * registered under.
 *
 * `3` widened a pairing from a PAGE to a FILE. Every frame that named one page
 * now names the file and carries its pages; every node says which page it is on;
 * and a second, smaller vocabulary — {@link FilePageOperation} — carries the
 * pages themselves, which are content like anything else.
 *
 * `4` let a client ASK before it commits to anything ({@link SessionStatusBody})
 * and RETURN to a pairing it has made before ({@link SessionReconnectBody}), and
 * let a pairing remember a link back to the client's file
 * ({@link FilePairBody.fileUrl}).
 *
 * `5` let a frame say whether the hand that produced it has STOPPED
 * ({@link SyncWritePhase}), so a gesture can be carried while it happens rather
 * than once it is over.
 *
 * `6` made the return a QUESTION rather than an automatic bind. A
 * {@link SessionReconnectBody} is now answered with {@link SessionReturningBody}
 * while somebody in Crystal is asked, and with `file.paired` only once they have
 * pressed; {@link SessionActiveBody.reconnectable} changed meaning with it, from
 * "you may bind" to "Crystal will ask". A version-5 client would read the first
 * as an unknown frame and sit on "connecting" until the press, so the two are
 * genuinely different protocols and the exact-match check refuses the older one.
 */
export const LOCAL_API_PROTOCOL_VERSION = 6;

/**
 * The envelope discriminator. A frame that does not carry it is not addressed to
 * this API and is refused before any field of it is read.
 */
export const LOCAL_API_CHANNEL = 'crystal.local-document-api';

/** The shared envelope. Both directions use it, so a relay never has to guess. */
export interface LocalApiEnvelope<TKind extends string, TBody> {
  readonly channel: typeof LOCAL_API_CHANNEL;
  readonly protocolVersion: number;
  /** Sender-chosen correlation id, echoed on the direct reply to this frame. */
  readonly id: string;
  readonly kind: TKind;
  readonly body: TBody;
}

// ---------------------------------------------------------------------------
// Bounds. Every one of these is a refusal threshold for untrusted input, never
// a soft truncation — a frame that exceeds one is rejected whole.
// ---------------------------------------------------------------------------

/** Longest accepted frame, in UTF-16 code units. */
export const MAX_FRAME_LENGTH = 4 * 1024 * 1024;
/** Longest accepted identifier or name field. */
export const MAX_TEXT_LENGTH = 512;
/** Longest accepted text CONTENT — a paragraph is not an identifier. */
export const MAX_CONTENT_LENGTH = 64 * 1024;
/** Most nodes one file-state frame may report. */
export const MAX_OBSERVED_NODES = 10_000;
/**
 * Most pages one file may report.
 *
 * Its own bound rather than a share of the node one, because the two are limited
 * by different things: a page costs a name and an ordinal, and a file with more
 * pages than this is not a document anyone is designing.
 */
export const MAX_OBSERVED_PAGES = 1_000;
/**
 * Most refused values one page report may name.
 *
 * Its OWN bound rather than the node count, because one element can refuse
 * several of its values at once — a frame with an angular gradient, a
 * `LINEAR_BURN` blend and a gradient stroke names three. Counting these against
 * the node bound would refuse a whole frame, and therefore fail the pairing,
 * over a page nobody would call large.
 */
export const MAX_UNREADABLE_VALUES = 8 * MAX_OBSERVED_NODES;
/** Most operations one page-write frame may carry. */
export const MAX_PAGE_OPERATIONS = 10_000;
/** How deeply one property value may nest — a paint set is three or four. */
export const MAX_PROPERTY_DEPTH = 8;
/** Most members one property value may hold, counted over the whole structure. */
export const MAX_PROPERTY_MEMBERS = 1_024;

// ---------------------------------------------------------------------------
// Whether the hand that produced a frame has stopped.
// ---------------------------------------------------------------------------

/**
 * Is the hand that produced this frame still moving, or has it stopped?
 *
 * A drag lasts a second or more, and a channel that only spoke once the pointer
 * came up would make the other tool jump instead of follow. So a frame says
 * which of the two it is, and both directions read it the same way:
 *
 * - **`'live'`** — a tick inside a gesture that is still happening. It is a
 *   PREVIEW: it is applied so it can be seen, and it is deliberately not
 *   committed to the receiving document's history. A side must never treat a
 *   live frame as an agreement — see the baseline rule in the session.
 * - **`'settle'`** — the hand has stopped, so this frame is the state that
 *   stands. It is applied AND committed, as exactly one entry, however many
 *   live ticks came before it.
 *
 * The two directions know it with different confidence, and the protocol
 * deliberately does not pretend otherwise.
 *
 * Crystal knows its own gesture boundaries EXACTLY, because the gesture and the
 * write both belong to it: a preview is a preview and a commit is a commit.
 * A client watching a foreign document usually cannot — a design tool announces
 * that something changed and never that a pointer came up — so it has to INFER
 * the end from a quiet window. That inference is a heuristic and is named as one
 * where it is measured: `FOREIGN_GESTURE_QUIET_MS` in `@repo/canvas-sync/observe`.
 *
 * A frame that omits it is a frame from a side that does not speak of gestures,
 * and `'settle'` is exactly true of every such frame: it reports a state nothing
 * is currently moving away from. That is why the wire field is optional and the
 * default is the safe one — a missed `'live'` costs a delay, while a missed
 * `'settle'` would leave a gesture uncommitted for ever.
 */
export type SyncWritePhase = 'live' | 'settle';

/** The same closed set as data, so an inbound phase can be checked against it. */
export const SYNC_WRITE_PHASES = {
  live: true,
  settle: true,
} as const satisfies Record<SyncWritePhase, true>;

/** What a frame that did not say means. Stated once; see {@link SyncWritePhase}. */
export const DEFAULT_WRITE_PHASE: SyncWritePhase = 'settle';

// ---------------------------------------------------------------------------
// Pages and nodes as a client observes them.
// ---------------------------------------------------------------------------

/**
 * One page of the client's file, as the client sees it right now.
 *
 * A page is CONTENT here. It is created, deleted, renamed and reordered like
 * anything else the two documents hold, which is why it has a key of its own
 * rather than being a setting the pairing was configured with — a page that
 * exists on one side only still has to be nameable.
 *
 * Its identity is `pageKey`, the client's own stable id, and NOTHING infers a
 * correspondence from `name`. Two files both holding a `Page 1` is the ordinary
 * case; treating the name as the identity would lay one document over the other,
 * and a mis-paired page moves everything on it.
 */
export interface ObservedPage {
  /** Stable, client-owned page identity. Crystal keys its mapping by this. */
  readonly pageKey: string;
  readonly name: string;
  /** Position among ALL the file's pages, first to last. */
  readonly index: number;
}

/**
 * One node on one of the client's pages, as the client sees it right now.
 *
 * `kind` is the client's own neutral vocabulary reported VERBATIM, and a kind
 * with no neutral word travels under the HOST's word. The protocol does not
 * decide what is representable — the capability registry does, through the
 * reconciler — and keeping the raw word here is what lets Crystal name the
 * element and the reason when it cuts one.
 *
 * `properties` is partial by design: a property absent from the bag is one this
 * node does not have (a rectangle has no `characters`), not one whose value is
 * empty. The two are different facts and the reconciler treats them differently.
 */
export interface ObservedNode {
  /** Stable, client-owned node identity. Crystal keys its mapping by this. */
  readonly nodeKey: string;
  /**
   * The client page id this node is on.
   *
   * Required on every node, because `parentKey: null` no longer says where a
   * node is: a pairing binds two FILES, so a direct child of "the page" has to
   * name WHICH page or every page's top level would read as one.
   */
  readonly pageKey: string;
  readonly kind: string;
  /** The client node id of this node's parent, or `null` for a direct child of its page. */
  readonly parentKey: string | null;
  /** Position among ALL its siblings on the client, back-to-front. */
  readonly index: number;
  readonly properties: SyncPropertyBag;
  /**
   * The client node id of the component this node is an INSTANCE of.
   *
   * Absent on every other kind, and `null` when the client says the instance has
   * no component left. The two are different facts: absent means "not an
   * instance", `null` means "an instance of nothing", and only the second is a
   * broken node.
   */
  readonly componentKey?: string | null;
}

// ---------------------------------------------------------------------------
// Operations, as the host asks a client to make them.
// ---------------------------------------------------------------------------

/**
 * One change the host asks a client to make to its own page.
 *
 * A CLOSED vocabulary, and the reason the API is safe to expose on a loopback
 * socket at all: a client is never handed an instruction to execute, only a
 * named change to a named node. Widening this union is how the API grows; there
 * is no escape hatch beside it.
 *
 * A `create` names itself by `ref` rather than by a node key, because the node
 * does not exist yet and only the client can say what its id will be. Every
 * later operation IN THE SAME FRAME may name that `ref` where it would name a
 * node key, which is what lets a whole subtree arrive in one frame. The client
 * reports each `ref`'s real id back in {@link PageWrittenBody.created}, and that
 * is the moment the correspondence exists — inferred from nothing.
 */
export type PageOperation =
  | {
      readonly kind: 'create';
      /** Host-chosen correlation id for the node about to exist. */
      readonly ref: string;
      readonly nodeKind: string;
      /**
       * The page to create it on — an existing page key, or a page `ref` this
       * same frame created in its page phase.
       *
       * Named rather than inferred from the parent, because a node with no
       * parent has nothing to infer it from and a file has more than one page it
       * could land on.
       */
      readonly pageKey: string;
      /** An existing node key, a `ref` created earlier in this frame, or `null`. */
      readonly parentKey: string | null;
      /**
       * The sibling to sit immediately after, or `null` for first.
       *
       * A NEIGHBOUR rather than an index, because the two sides do not have the
       * same siblings: content the host cut exists on one side only, so a
       * number counted on one lands somewhere else on the other, and inserting
       * at an absolute index shoves everything behind it along. Naming a
       * neighbour moves nothing a person did not move.
       */
      readonly after: string | null;
      /**
       * The component to make this an instance OF — an existing node key, or a
       * `ref` created earlier in this same frame, exactly like `parentKey`.
       *
       * `null` on every other kind. It rides on the create and nowhere else,
       * because no host can repoint an existing instance at a different
       * component; a pairing whose two sides come to disagree about one cuts the
       * node and names it rather than pretending to fix it.
       */
      readonly componentKey: string | null;
      readonly properties: SyncPropertyBag;
    }
  | { readonly kind: 'delete'; readonly nodeKey: string }
  | {
      readonly kind: 'place';
      readonly nodeKey: string;
      /** The page it ends up on — moving between pages is an ordinary placement. */
      readonly pageKey: string;
      readonly parentKey: string | null;
      /** The sibling to sit immediately after, or `null` for first. */
      readonly after: string | null;
    }
  | { readonly kind: 'update'; readonly nodeKey: string; readonly properties: SyncPropertyBag };

export type PageOperationKind = PageOperation['kind'];

export const PAGE_OPERATION_KINDS = {
  create: true,
  delete: true,
  place: true,
  update: true,
} as const satisfies Record<PageOperationKind, true>;

/**
 * One change the host asks a client to make to its file's PAGES.
 *
 * A second closed vocabulary beside {@link PageOperation}, rather than four more
 * members of it, because the two are applied against different things and in a
 * fixed order — see {@link FileWriteBody}, which states the three phases the
 * host and every client apply them in.
 *
 * A `create-page` names itself by `ref` for exactly the reason a node create
 * does: the page does not exist yet and only the client can say what its id will
 * be. Node operations later in the same frame may name that `ref` as their
 * `pageKey`, and the client reports the real id back in
 * {@link FileWrittenBody.createdPages} — which is the moment that page's
 * correspondence exists, inferred from nothing.
 */
export type FilePageOperation =
  | {
      readonly kind: 'create-page';
      /** Host-chosen correlation id for the page about to exist. */
      readonly ref: string;
      readonly name: string;
      /**
       * The page to sit immediately after, or `null` for first.
       *
       * A NEIGHBOUR rather than an index, for the reason a node's placement is:
       * the two files do not have the same pages, so a number counted on one
       * lands somewhere else on the other.
       */
      readonly after: string | null;
    }
  | { readonly kind: 'delete-page'; readonly pageKey: string }
  | { readonly kind: 'rename-page'; readonly pageKey: string; readonly name: string }
  | {
      readonly kind: 'move-page';
      readonly pageKey: string;
      /** The page to sit immediately after, or `null` for first. */
      readonly after: string | null;
    };

export type FilePageOperationKind = FilePageOperation['kind'];

export const FILE_PAGE_OPERATION_KINDS = {
  'create-page': true,
  'delete-page': true,
  'rename-page': true,
  'move-page': true,
} as const satisfies Record<FilePageOperationKind, true>;

/** One node a client brought into existence for a host `ref`. */
export interface CreatedNode {
  readonly ref: string;
  readonly nodeKey: string;
}

/** One page a client brought into existence for a host `ref`. */
export interface CreatedPage {
  readonly ref: string;
  readonly pageKey: string;
}

// ---------------------------------------------------------------------------
// Client → host.
// ---------------------------------------------------------------------------

/** Who is calling, and what it can do. Sent once, before anything else is accepted. */
export interface SessionHelloBody {
  readonly client: {
    readonly name: string;
    readonly version: string;
    /**
     * The host profile this client's abilities are registered under in the
     * capability registry.
     *
     * A key naming a DESTINATION, in the same spirit as a sync-target key — not
     * a description of the wire. The host needs it because the boundary is the
     * registry's answer for BOTH ends of the pairing: a property Crystal can
     * hold but this client cannot write does not round-trip, and carrying it one
     * way would be the silent half-loss the fidelity rule refuses.
     */
    readonly capabilityHost: string;
  };
}

/**
 * "Is there anything here for me?", asked before this client commits to anything.
 *
 * The one frame a client may send while UNPAIRED, and the only one whose answer
 * is not about a pairing this session holds. It exists so that returning to a
 * pairing can be a click: a client that learns the answer is yes hides the
 * pairing code AND the adoption question, and a client that learns it is no asks
 * for both.
 *
 * It names the client's own file and NOTHING else, deliberately. The answer is
 * one boolean about THAT file (see {@link SessionActiveBody}), so a caller
 * learns only what it already had to know to ask — and the loopback socket can
 * be answered by anything on the machine, so "the least that makes the flow
 * work" is the whole design rule for this exchange.
 */
export interface SessionStatusBody {
  readonly fileKey: string;
  /**
   * A link back to this file — the only thing on this frame that IDENTIFIES one.
   *
   * `fileKey` is the client's internal name for its file, and for the Figma
   * client that is `figma.root.id`, which is `0:0` in every Figma file ever
   * made. It is a necessary condition and nowhere near a sufficient one: a
   * pairing gate resting on it alone would let the next file the user opens the
   * plugin in pass for the one a person approved.
   *
   * What it is used for is CONTRADICTION, not proof. A caller presenting a link
   * that names a different file from the one the pairing holds is refused, and a
   * caller presenting none is not — silence is not evidence, and the whole point
   * of asking a person is that no field a caller supplies has to be. Figma hands
   * `figma.fileKey` only to a plugin running under `enablePrivatePluginApi`, so
   * the public Community artifact sends nothing here and still gets home. See
   * `offerableReturn`.
   */
  readonly fileUrl?: string;
}

/**
 * ASK to return to a pairing this file has been in before, without a fresh code.
 *
 * It asks rather than does: the answer is {@link SessionReturningBody} while
 * somebody in Crystal is shown which pairing this would bind to, and `file.paired`
 * only once they have pressed. Nothing about the caller decides it, which is the
 * whole design — every other field on this frame is one the caller chose, and a
 * person's press is the one condition a hostile local page cannot supply.
 *
 * Deliberately NOT a `file.pair` with a flag. Two properties come from it being
 * its own frame with its own body, and both are structural rather than checked:
 *
 * 1. **It cannot adopt.** There is no `adopt` field to set, so no reconnect —
 *    forged, replayed or mistaken — can rebuild one side's file from the other.
 *    The one destructive thing a pairing can do is reachable only from the frame
 *    a person answered a question to send.
 * 2. **It cannot create a pairing.** The host answers it only by rebinding one
 *    that already exists, so a caller with no stored prior pairing is refused
 *    rather than quietly paired. See {@link LocalApiErrorCode}'s
 *    `NotReconnectable`.
 *
 * It carries the client's whole file for the same reason `file.pair` does: the
 * baseline is not stored, and a reconnecting client re-establishes it by
 * reporting where it is.
 */
export interface SessionReconnectBody {
  readonly fileKey: string;
  /**
   * A link back to this file, when the client's host will say — otherwise absent.
   *
   * Corroboration rather than the identity the frame turns on: a link that
   * CONTRADICTS the one the pairing holds refuses the return outright, and a
   * missing link refuses nothing, because a client whose host will not tell it
   * where its file lives is the ordinary case rather than a suspicious one. It
   * doubles as the update that keeps a stored link current, which matters
   * because a return is now the ordinary way a client comes back.
   */
  readonly fileUrl?: string;
  /** Every page of that file, in order. */
  readonly pages: readonly ObservedPage[];
  /** What the client sees on all of those pages right now, each naming its page. */
  readonly nodes: readonly ObservedNode[];
  /** Elements anywhere in the file the client's own read could not carry. */
  readonly dropped: readonly DroppedElement[];
  /** Values of elements that DID cross which the client could not read. */
  readonly unreadable?: readonly UnreadableValue[];
}

/**
 * How the two FILES meet when they first meet.
 *
 * Three modes, and `merge` — which deletes nothing on either side — is what the
 * plugin offers first and what a person gets unless they choose otherwise. The
 * two rebuilds remain available; they stopped being what happens by default.
 *
 * The first pairing is the one moment with no shared history, and every automatic
 * way of guessing a correspondence — matching names, positions, tree paths —
 * mis-pairs on a real document. So the person chooses, once, and every
 * correspondence is CREATED rather than inferred, in all three modes.
 *
 * It settles PAGE identity as well as node identity, and that is the harder half:
 * `Page 1` exists in every file, so a first pairing that matched pages by name
 * would move a whole page's work into the wrong place. Under a REBUILD the losing
 * side's pages are removed and the winning side's are rebuilt, so every page key
 * is one this pairing minted while it built the page. Under a MERGE nothing is
 * removed at all: each side's pages are CREATED on the other, and each page's key
 * is minted as that page is built. Either way, nothing was matched.
 *
 * The full argument, including why a merge cannot be a semantic merge and what it
 * does instead, is on `SyncAdoption` in `@repo/canvas-sync/reconcile`.
 */
export type PageAdoption = SyncAdoption;

/**
 * The same closed set as data.
 *
 * Restated here rather than re-exported from the reconciler because this is what
 * a PARSER checks an untrusted frame against, and the two answering the same
 * question from one definition is exactly what a test should pin rather than what
 * an import should assume. `parse.ts` reads it with {@link Object.hasOwn} — `in`
 * would admit `constructor`, `toString` and every other name on the prototype
 * chain as a valid adoption mode.
 */
export const PAGE_ADOPTIONS = {
  client: true,
  document: true,
  merge: true,
} as const satisfies Record<PageAdoption, true>;

/**
 * What a client asks for when it says nothing about how the two files should
 * meet.
 *
 * Not used by the parser — a `file.pair` naming no mode is refused rather than
 * given one, because a pairing is a decision and inventing it is the opposite of
 * asking. It is here so that the plugin's own default and Crystal's idea of the
 * safe answer come from one constant.
 */
export const DEFAULT_PAGE_ADOPTION: PageAdoption = DEFAULT_SYNC_ADOPTION;

/**
 * One element the CLIENT itself could not read into the neutral model.
 *
 * Distinct from a node Crystal cuts: this one never reached the reconciler at
 * all, because the client's own read refused it. It travels so the designer is
 * told in the client's OWN words — "this gradient has no neutral reading" is a
 * different sentence from "this kind cannot be created", and re-deriving one
 * from the other would put the wrong reason on the screen.
 */
export interface DroppedElement {
  readonly nodeKey: string;
  /** The host's own type word, verbatim. */
  readonly kind: string;
  readonly name: string;
  readonly reason: RejectionReason;
  /** What refused, in the client's own words. */
  readonly detail: string;
}

/**
 * One VALUE of an element that DID cross, which the client's own read had no
 * neutral reading for.
 *
 * The third answer a read gives, and the one that was missing. A client that
 * knew only "carried" and "dropped" had to drop a whole element for one value it
 * could not read — and since a container's default blend mode is routinely such
 * a value, that meant dropping containers, and everything inside them, on
 * ordinary pages. Naming the property instead keeps the element and keeps the
 * promise: the loss is stated, in the client's own words, against the element it
 * happened to.
 *
 * Distinct from {@link CutProperty}, which is a fact about the whole PAIRING —
 * "this property never crosses, on anything". This one is a fact about one
 * element, and saying it as the other would tell a designer that no element
 * carries its blend mode when almost every one of them does.
 */
export interface UnreadableValue {
  readonly nodeKey: string;
  /** The client's own type word for the element, verbatim. */
  readonly kind: string;
  readonly name: string;
  /** The property with no neutral reading, in the client's own vocabulary. */
  readonly property: string;
  /** What refused, in the client's own words. */
  readonly detail: string;
}

/** Bind the client's file to the Crystal document. */
export interface FilePairBody {
  readonly fileKey: string;
  readonly fileName: string;
  /**
   * A link back to this file, so Crystal can offer to REOPEN it later.
   *
   * Optional, and honestly so: a client only sends one when its host will tell
   * it where its own file lives, and several will not — Figma hands a plugin the
   * file key only under `enablePrivatePluginApi`. A client that cannot name a
   * link sends none, and Crystal offers no button rather than one that opens
   * nothing.
   *
   * NEVER navigated to as sent. It arrives on a loopback socket anything on the
   * machine can answer, and it ends up in a COLLABORATIVE document, so Crystal
   * re-derives its own URL from the parts it recognises — see `parseFileLink` in
   * `@repo/canvas-sync/record`. A URL this side did not build is not opened.
   */
  readonly fileUrl?: string;
  /**
   * How the two files should meet — merged, or one rebuilt from the other.
   *
   * Required, and refused when absent, because a pairing is a decision. A frame
   * that named no mode could be given {@link DEFAULT_PAGE_ADOPTION} instead, and
   * that would be the one kind of default this feature must not have: a client
   * with a typo would silently get a different answer from the one its person
   * chose. Asking is the whole mechanism.
   *
   * Asking for a rebuild is not the same as getting one. Crystal answers a mode
   * that would take content away from the OPEN DOCUMENT with `file.proposed`
   * rather than `file.paired`, and writes nothing until somebody there confirms.
   */
  readonly adopt: PageAdoption;
  /** Every page of that file, in order — the pairing's page baseline. */
  readonly pages: readonly ObservedPage[];
  /** What the client sees on ALL of those pages right now, each naming its page. */
  readonly nodes: readonly ObservedNode[];
  /** Elements anywhere in the file the client's own read could not carry. */
  readonly dropped: readonly DroppedElement[];
  /**
   * Values of elements that DID cross which the client could not read.
   *
   * Optional on the wire because a loss is a list that can honestly be empty and
   * a client with nothing to say should not have to say it. Present-but-malformed
   * is refused like everything else.
   */
  readonly unreadable?: readonly UnreadableValue[];
}

/** The client's current view of the paired file. */
export interface FileStateBody {
  readonly fileKey: string;
  /** Client clock, used only to break a simultaneous-edit tie. */
  readonly observedAt: number;
  /**
   * Whether the hand that produced this state has stopped — see
   * {@link SyncWritePhase}.
   *
   * On THIS frame it is what turns a drag from a jump into a follow: a client
   * reporting mid-gesture says `'live'`, and the host applies the state as a
   * preview that costs its document no history. The client says `'settle'` once
   * it believes the gesture is over, and that frame is the one the host commits.
   *
   * Optional on the wire, for the reason {@link SyncWritePhase} gives: a client
   * that never speaks of gestures is a client whose every report is settled.
   */
  readonly phase?: SyncWritePhase;
  readonly pages: readonly ObservedPage[];
  readonly nodes: readonly ObservedNode[];
  /** Elements the client's own read could not carry. */
  readonly dropped: readonly DroppedElement[];
  /** Values of elements that DID cross which the client could not read. */
  readonly unreadable?: readonly UnreadableValue[];
}

/**
 * What a client did with a {@link PageWriteBody}, and what its page looks like
 * now that it has.
 *
 * The resulting state rides along rather than being asked for separately,
 * because the two are one fact: the host has to know where the page ENDED UP to
 * decide whether anything is still outstanding. It also settles the race the
 * reverse direction creates — a client report already on the wire when the host
 * wrote describes a page that no longer exists, and this frame is the one that
 * describes the page that does.
 */
export interface FileWrittenBody {
  readonly fileKey: string;
  /**
   * Which `file.write` this is the answer to — that frame's envelope `id`.
   *
   * The envelope's own `id` cannot carry it: a client mints that id itself and
   * the host echoes it back on `file.applied`, so reusing it here would break
   * the correlation the client is already relying on. Hence a body field.
   *
   * What it is FOR is the host's duplication guard. A create the host has asked
   * for and not yet heard about must not be asked for a second time, and the
   * fact that discharges the wait is the answer to the frame that asked — not
   * "some time passed" and not "the local document changed". Without this the
   * host can only assume that answers arrive in the order the writes went out,
   * which is true of an ordered socket and stops being true the moment a client
   * declines to answer one frame at all.
   *
   * Optional, because a client built before this field reports none — which is
   * true of it. The host's stated fallback for a report that does not say is the
   * OLDEST outstanding write, and everything sent before it.
   */
  readonly writeId?: string;
  /** Client clock, used only to break a simultaneous-edit tie. */
  readonly observedAt: number;
  /** How many of the operations the client could carry out. */
  readonly applied: number;
  /** Every node the client brought into existence, against the host's `ref`. */
  readonly created: readonly CreatedNode[];
  /**
   * Every PAGE the client brought into existence, against the host's `ref`.
   *
   * The moment a page's correspondence exists. It is reported rather than
   * assumed for the same reason a node's is: only the client can say what it
   * called the page it made, and matching it up afterwards by name or position
   * would be the guess this whole design refuses.
   */
  readonly createdPages: readonly CreatedPage[];
  readonly rejected: readonly RejectedNode[];
  /**
   * Pages the client was asked for and could not make.
   *
   * Its own list, because the reason is its own: Figma's Starter plan caps a
   * file in a team project at three pages and Crystal has no cap, so a page can
   * be perfectly ordinary here and impossible there. Only the side that tried
   * can know, so it says so — and Crystal cuts that page's content and names it
   * rather than asking again for ever or dropping it in silence.
   */
  readonly rejectedPages: readonly RejectedPage[];
  /** The client's whole file, after applying. */
  readonly pages: readonly ObservedPage[];
  readonly nodes: readonly ObservedNode[];
  /** Elements the client's own read could not carry. */
  readonly dropped: readonly DroppedElement[];
  /** Values of elements that DID cross which the client could not read. */
  readonly unreadable?: readonly UnreadableValue[];
}

export type ClientMessage =
  | LocalApiEnvelope<'session.hello', SessionHelloBody>
  | LocalApiEnvelope<'session.status', SessionStatusBody>
  | LocalApiEnvelope<'session.reconnect', SessionReconnectBody>
  | LocalApiEnvelope<'file.pair', FilePairBody>
  | LocalApiEnvelope<'file.state', FileStateBody>
  | LocalApiEnvelope<'file.written', FileWrittenBody>;

export type ClientMessageKind = ClientMessage['kind'];

/** The closed inbound vocabulary. A kind absent from here is refused. */
export const CLIENT_MESSAGE_KINDS = {
  'session.hello': true,
  'session.status': true,
  'session.reconnect': true,
  'file.pair': true,
  'file.state': true,
  'file.written': true,
} as const satisfies Record<ClientMessageKind, true>;

// ---------------------------------------------------------------------------
// Host → client.
// ---------------------------------------------------------------------------

export interface SessionWelcomeBody {
  readonly protocolVersion: number;
  /**
   * The per-pairing session token this connection authenticated with. The client
   * persists it so reopening reconnects to the same pairing without a new code.
   */
  readonly sessionToken: string;
  readonly host: { readonly name: string; readonly version: string };
}

/**
 * The answer to {@link SessionStatusBody}, and the whole of it.
 *
 * ONE boolean about the file the caller named, and the version it is speaking
 * to. That is not minimalism for its own sake — it is the criterion. An unpaired
 * caller is anything on this machine that reached the socket, so every field
 * here is a field a hostile local page can read: the document's name, the file's
 * name, how many pairings exist and what they carry are all withheld because
 * none of them is needed to decide whether to show a code field.
 *
 * `reconnectable` is deliberately not "Crystal is running with a pairing", and
 * it is no longer "you may bind" either. It is "ask, and Crystal will put the
 * question to somebody here" — see `offerableReturn` in the session. The
 * difference matters to the client and to nobody else: a `true` means hide the
 * code field and send {@link SessionReconnectBody}, a `false` means show the
 * code field and the adoption question. A caller learns nothing from a `false`
 * that it did not already know, and from a `true` only a fact about a file key
 * it had to present.
 */
export interface SessionActiveBody {
  readonly protocolVersion: number;
  readonly reconnectable: boolean;
}

/**
 * Somebody in Crystal is being asked whether this file may return to its
 * pairing, and nothing has been bound.
 *
 * The answer to a {@link SessionReconnectBody} that qualifies. Its own kind
 * rather than `file.paired` with a flag, for the reason {@link FileProposedBody}
 * gives beside it: a client that does not know this kind ignores it and goes on
 * saying "connecting", which is TRUE, where a flag it missed would have it
 * reporting a pairing that does not exist yet.
 *
 * It carries the file key the caller itself named and nothing more. Crystal
 * knows the pairing's file name, the document's name and the destination, and
 * says all three to the person who has to decide — but this frame goes back down
 * a loopback socket anything on the machine can answer, so it tells the caller
 * only what the caller already told it.
 */
export interface SessionReturningBody {
  readonly fileKey: string;
}

export interface FilePairedBody {
  readonly fileKey: string;
  /** The Crystal document this file is now bound to. */
  readonly document: { readonly id: string; readonly name: string };
  /** How many client nodes Crystal carries, across every page. */
  readonly mapped: number;
  /** How many of the client's pages Crystal carries. */
  readonly mappedPages: number;
  readonly rejected: readonly RejectedNode[];
  /**
   * Properties this pairing does not carry, named ONCE rather than per node.
   *
   * The boundary is fixed for the pairing's lifetime — it is the capability
   * registry's answer for these two hosts — so repeating it on every node would
   * be noise. Each entry is a sentence a designer reads.
   */
  readonly cutProperties: readonly CutProperty[];
  /**
   * What the first pass actually DID to each side, or `null` on a resume.
   *
   * The other half of never-silent, applied to the one event that can destroy
   * work. A designer who chose "merge" is entitled to be told that 214 elements
   * and four pages arrived here from the other file, and a designer whose file
   * was rebuilt is entitled to be told what was removed to do it — in the same
   * numbers Crystal's own panel shows, because they come from the same plan.
   *
   * `null` for a RESUME, and honestly so: a resume adopts nothing, rebuilds
   * nothing and merges nothing. Reporting a plan there would describe a decision
   * nobody made.
   */
  readonly plan: AdoptionPlan | null;
}

/**
 * Crystal has this file's whole state and will not write anything until a person
 * THERE has confirmed what was asked for.
 *
 * The answer to a `file.pair` whose mode would take content away from the open
 * Crystal document. It is a refusal to act rather than an error — the pairing is
 * not made, nothing is written on either side, and the exchange is waiting on a
 * human rather than on a message.
 *
 * ## Its own frame, not `file.paired` with a flag
 *
 * The same reason `session.reconnect` is its own frame. A flag can be missed by
 * a path nobody reviewed, and the path that misses it here is the one that says
 * "paired" to a person whose file has not been touched. A separate kind cannot
 * be mistaken for a pairing by a client that does not know about it: an unknown
 * host frame is ignored, which leaves the plugin saying "connecting" — true —
 * instead of "paired", which would be false.
 *
 * ## Why the whole plan travels
 *
 * The client is being told that somebody else is now deciding, and the honest
 * version of that includes what the alternatives cost. A plugin that showed only
 * "waiting" would leave its person unable to answer the obvious question — what
 * am I waiting for, and what will it do — which is exactly the silence on the
 * Crystal side that this ticket exists to fix, moved to the other tool.
 */
export interface FileProposedBody {
  readonly fileKey: string;
  /** The Crystal document that is being asked to accept this. */
  readonly document: { readonly id: string; readonly name: string };
  /** The mode the client asked for. */
  readonly requested: PageAdoption;
  /** What each mode would do to each side — every mode, so the offer is complete. */
  readonly plans: readonly AdoptionPlan[];
}

/** One property this pairing cannot carry, and the registry's reason. */
export interface CutProperty {
  readonly property: string;
  readonly detail: string;
}

/** One client node Crystal will not carry, named together with the reason. */
export interface RejectedNode {
  readonly nodeKey: string;
  readonly name: string;
  readonly kind: string;
  readonly reason: RejectionReason;
  /** The registry capability that refused, in its own words. */
  readonly detail: string;
}

/**
 * One page a side was asked for and could not make, named with the reason.
 *
 * Its own shape rather than a {@link RejectedNode} carrying a page-shaped kind,
 * because the two are told apart by a PARSER on an untrusted socket and a
 * distinction that rests on a string being `"page"` is not one a parser can
 * enforce. A page rejection carries a page key and a page's reasons.
 */
export interface RejectedPage {
  readonly pageKey: string;
  readonly name: string;
  readonly reason: PageRejectionReason;
  /** What refused, in the refusing side's own words. */
  readonly detail: string;
}

/**
 * Why a page could not be made. Closed, because the product turns each value
 * into a sentence a designer reads.
 */
export type PageRejectionReason =
  /**
   * That file cannot hold another page.
   *
   * The asymmetry this whole channel exists for: Figma's Starter plan caps a
   * file in a team project at three pages, Drafts are unlimited, and Crystal has
   * no cap. It is a fact about one file's plan rather than about a host, so no
   * capability could have predicted it and only the attempt can find it.
   */
  | 'PageLimitReached'
  /** The side asked to make the page tried, and its document refused otherwise. */
  | 'WriteRefused';

/** The same closed set as data, so an inbound reason can be checked against it. */
export const PAGE_REJECTION_REASONS = {
  PageLimitReached: true,
  WriteRefused: true,
} as const satisfies Record<PageRejectionReason, true>;

/**
 * Why a node was cut. Closed, because the product turns each value into a
 * sentence a designer reads.
 */
export type RejectionReason =
  /** The capability registry has no available way to create this kind. */
  | 'UnsupportedNodeKind'
  /** It carries a property whose absence would misrepresent it — a mask. */
  | 'UnsupportedProperty'
  /**
   * Its KIND is carriable, but one of its own values has no neutral reading —
   * an angular gradient, a fill that varies across text ranges.
   *
   * Its own reason, and not `UnsupportedNodeKind`, because the two say different
   * things to a designer: one means "this sort of element never crosses", the
   * other means "this particular element has something on it that does not". A
   * side that reported the second as the first would send someone looking for a
   * product limitation instead of at their own gradient.
   */
  | 'UnreadableProperty'
  /** Its container could not cross, so there is nothing to put it in. */
  | 'UnsupportedAncestor'
  /** It is an instance of a component that does not cross, or of none. */
  | 'UnboundInstance'
  /**
   * The two sides hold it as different KINDS.
   *
   * Its own reason because a designer acts on it differently from every other:
   * nothing is unsupported and nothing failed to read — both documents are
   * exactly as their owners made them, and they have simply parted company at
   * this node. The answer is a person deciding which one is right, not a
   * capability being added.
   */
  | 'KindDisagreement'
  /** The operation named a node this side does not have. */
  | 'UnmappedNode'
  /** The side asked to make the change tried, and its document refused. */
  | 'WriteRefused'
  /**
   * The PAGE this element is on does not exist on the other side and cannot be
   * made there.
   *
   * Its own reason because a designer acts on it completely differently: nothing
   * about the element is unsupported and nothing failed to read. The answer is a
   * plan, or one fewer page — never a capability.
   */
  | 'UnavailablePage'
  /**
   * The two sides hold this element on two different PAGES, and this pairing
   * cannot move an element between pages.
   *
   * The page-level twin of `KindDisagreement`: nothing is unsupported and
   * nothing failed to read, the two documents have simply parted company, and
   * the answer is a person deciding which page is right.
   */
  | 'PageDisagreement'
  /**
   * It was asked for, over and over, and never appeared. Sync has stopped
   * asking.
   *
   * The one reason here that is about the PAIRING's own behaviour rather than
   * about either document. Nothing is unsupported, nothing failed to read, and
   * nobody refused: the create was sent, the answer came back, and the element
   * still was not there — so the next pass derived it again, and the one after
   * that. Left alone that is unbounded, and its failure mode is a file filling
   * with copies of the same element rather than an error anybody can read.
   *
   * So it is bounded and named. The number is an OPERATIONAL claim — no correct
   * settlement asks for one element that many times — and it is deliberately
   * not a second opinion about whether the element could cross, which is the
   * capability boundary's question and is answered elsewhere.
   */
  | 'CreateAbandoned';

/** The same closed set as data, so an inbound reason can be checked against it. */
export const REJECTION_REASONS = {
  UnsupportedNodeKind: true,
  UnsupportedProperty: true,
  UnreadableProperty: true,
  UnsupportedAncestor: true,
  UnboundInstance: true,
  KindDisagreement: true,
  UnmappedNode: true,
  WriteRefused: true,
  UnavailablePage: true,
  PageDisagreement: true,
  CreateAbandoned: true,
} as const satisfies Record<RejectionReason, true>;

export interface FileAppliedBody {
  readonly fileKey: string;
  /** Operations Crystal applied to its own document from this frame. */
  readonly applied: number;
  readonly rejected: readonly RejectedNode[];
  /**
   * The host is not carrying anything in either direction right now.
   *
   * A person paused this pairing to experiment on one side without polluting the
   * other. It rides on every reply rather than being announced once, because a
   * client that heard a one-off announcement and then reconnected would believe
   * sync was running while nothing crossed — a report of `applied: 0` is
   * otherwise indistinguishable from "there was nothing to do".
   */
  readonly paused: boolean;
}

/**
 * Apply these to your page.
 *
 * The host sends this UNPROMPTED — it is the only frame that is not a reply, and
 * it is what makes the API two-way. A client that cannot write simply refuses
 * every operation and says so in {@link PageWrittenBody}; nothing about the
 * handshake assumes it can.
 */
export interface FileWriteBody {
  readonly fileKey: string;
  /**
   * Whether the hand that produced these changes has stopped — see
   * {@link SyncWritePhase}.
   *
   * A `'live'` write is a tick inside a gesture the HOST's user is still making.
   * The client applies it so the element follows, and must NOT commit it to its
   * document's undo history: a drag that left one entry per tick would take a
   * designer thirty presses to undo one movement. A `'settle'` write is the end
   * of that gesture — or an ordinary edit, which is a gesture of length one —
   * and the client commits exactly once after applying it.
   *
   * Required, because Crystal is the only side that produces this frame and it
   * knows its own gesture boundaries exactly. A client that receives a frame
   * without one treats it as `'settle'`, which is the safe direction: an
   * un-committed change is one a person cannot undo.
   */
  readonly phase: SyncWritePhase;
  /**
   * Changes to the file's PAGES, applied in three phases around the node
   * operations below.
   *
   * The order is not a convention a client may improve on, it is a correctness
   * rule with a case behind each half:
   *
   * 1. every page operation that is NOT a `delete-page`, because a node cannot
   *    be created on a page that does not exist yet;
   * 2. every {@link operations} entry;
   * 3. every `delete-page`, because a node moved OFF a page that is going exists
   *    on both sides, and a deletion that ran first would destroy it.
   *
   * `splitPageOperations` in `@repo/canvas-sync/reconcile` performs the split,
   * and is used by every applier so the rule has one implementation.
   */
  readonly pages: readonly FilePageOperation[];
  readonly operations: readonly PageOperation[];
}

/** Closed error vocabulary — the client branches on the code, not the prose. */
export type LocalApiErrorCode =
  | 'MalformedFrame'
  | 'UnknownMessageKind'
  | 'UnsupportedProtocolVersion'
  | 'FrameTooLarge'
  | 'NotPaired'
  | 'FileMismatch'
  | 'NoDocument'
  | 'NoClientIdentity'
  /**
   * A `session.reconnect` Crystal will not even ASK about — this document and
   * this destination have no stored pairing, the caller names a file the pairing
   * was not made with, the link it presents contradicts the one the pairing
   * holds, or somebody else is on that pairing right now.
   *
   * Distinct from `ReturnDeclined`, which is a person having said no to a
   * question that was actually put. This one was never put.
   *
   * Its own code rather than `NotPaired`, because the client does something
   * different with it: `NotPaired` means Crystal has let this pairing go and the
   * stored token should be forgotten, while this means the pairing may well be
   * there and the ordinary route — a code, and the adoption question — is the
   * way in. One sentence for both would send a returning client to the wrong
   * screen.
   */
  | 'NotReconnectable'
  /**
   * Somebody in Crystal was asked whether this file may return to its pairing,
   * and said no.
   *
   * Its own code rather than `NotReconnectable`, because the two mean different
   * things to the person reading them: that one says Crystal has nothing to
   * offer, and this one says it had something and a person turned it down.
   * Nothing was bound and nothing was written on either side, and the stored
   * token is untouched — it was never the problem, and the way forward is the
   * ordinary one: choose how the two should meet and connect again.
   */
  | 'ReturnDeclined'
  /**
   * A first pairing that would have taken content away from the Crystal document
   * was put to a person there, and they said no.
   *
   * Its own code rather than a bare refusal, because the client does something
   * specific with it: the two files are NOT paired, nothing was written on either
   * side, and the way forward is to ask for a different mode — not to retry the
   * same one, and not to forget the stored token, which is what `NotPaired`
   * means.
   */
  | 'AdoptionDeclined'
  /**
   * Somebody in Crystal answered a first pairing with a mode that would rebuild
   * the CLIENT's file, and only the client's own person can agree to that.
   *
   * Its own code rather than `AdoptionDeclined`, because the two mean
   * opposite things to the person reading them: declined says nobody in Crystal
   * wants this pairing and the way forward is a different mode; this says
   * somebody in Crystal wants a specific mode and is asking for it. Both put the
   * adoption question back, and only one of them arrives with a proposal
   * attached to the sentence.
   *
   * Deliberately NOT a new frame kind, and that is the load-bearing part. A
   * client answers this by sending an ordinary `file.pair` naming that mode —
   * which is already how a client says what it wants — so nothing new is added
   * to the surface a hostile local page can reach. The consent is the pairing
   * frame the client sends of its own accord, not a flag a caller could set.
   */
  | 'AdoptionNeedsClientConsent';

export interface SessionErrorBody {
  readonly code: LocalApiErrorCode;
  readonly message: string;
}

export type HostMessage =
  | LocalApiEnvelope<'session.welcome', SessionWelcomeBody>
  | LocalApiEnvelope<'session.active', SessionActiveBody>
  | LocalApiEnvelope<'session.returning', SessionReturningBody>
  | LocalApiEnvelope<'file.paired', FilePairedBody>
  | LocalApiEnvelope<'file.proposed', FileProposedBody>
  | LocalApiEnvelope<'file.applied', FileAppliedBody>
  | LocalApiEnvelope<'file.write', FileWriteBody>
  | LocalApiEnvelope<'session.error', SessionErrorBody>;

export type HostMessageKind = HostMessage['kind'];

/** The closed outbound vocabulary, kept beside its inbound twin. */
export const HOST_MESSAGE_KINDS = {
  'session.welcome': true,
  'session.active': true,
  'session.returning': true,
  'file.paired': true,
  'file.proposed': true,
  'file.applied': true,
  'file.write': true,
  'session.error': true,
} as const satisfies Record<HostMessageKind, true>;
