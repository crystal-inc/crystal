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

/**
 * Bumped when the envelope or the vocabulary changes incompatibly.
 *
 * `2` widened a node from a placement to a whole node — hierarchy, every carried
 * property, and a create / delete / place / update vocabulary in place of a
 * single move — and made a client declare the host profile its abilities are
 * registered under.
 */
export const LOCAL_API_PROTOCOL_VERSION = 2;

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
/** Most nodes one page-state frame may report. */
export const MAX_OBSERVED_NODES = 10_000;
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
// Nodes as a client observes them.
// ---------------------------------------------------------------------------

/**
 * One node on the client's page, as the client sees it right now.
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
  readonly kind: string;
  /** The client node id of this node's parent, or `null` for a page child. */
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

/** One node a client brought into existence for a host `ref`. */
export interface CreatedNode {
  readonly ref: string;
  readonly nodeKey: string;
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
 * Which side's content stands when the two pages first meet.
 *
 * There is no third option and no default. The first pairing is the one moment
 * with no shared history, and every automatic way of guessing a correspondence —
 * matching names, positions, tree paths — mis-pairs on a real page. So the
 * person chooses, once, and the correspondence is CREATED rather than inferred.
 */
export type PageAdoption = 'client' | 'document';

export const PAGE_ADOPTIONS = {
  client: true,
  document: true,
} as const satisfies Record<PageAdoption, true>;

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

/** Bind one client page to the document page Crystal currently has open. */
export interface PagePairBody {
  readonly pageKey: string;
  readonly pageName: string;
  /** Which side's content survives the first pass. */
  readonly adopt: PageAdoption;
  /** What the client sees on that page right now — the pairing baseline. */
  readonly nodes: readonly ObservedNode[];
  /** Elements on that page the client's own read could not carry. */
  readonly dropped: readonly DroppedElement[];
  /**
   * Values of elements that DID cross which the client could not read.
   *
   * OPTIONAL on the wire, and only here: a client built before this field
   * existed reports nothing, which is exactly what it knew — it dropped those
   * elements instead, and said so in {@link dropped}. Treating absence as an
   * empty list is therefore true of that client rather than lenient, and it is
   * what lets an already-installed plugin keep working without a protocol bump.
   */
  readonly unreadable?: readonly UnreadableValue[];
}

/** The client's current view of a paired page. */
export interface PageStateBody {
  readonly pageKey: string;
  /** Client clock, used only to break a simultaneous-edit tie. */
  readonly observedAt: number;
  readonly nodes: readonly ObservedNode[];
  /** Elements on that page the client's own read could not carry. */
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
export interface PageWrittenBody {
  readonly pageKey: string;
  /** Client clock, used only to break a simultaneous-edit tie. */
  readonly observedAt: number;
  /** How many of the operations the client could carry out. */
  readonly applied: number;
  /** Every node the client brought into existence, against the host's `ref`. */
  readonly created: readonly CreatedNode[];
  readonly rejected: readonly RejectedNode[];
  /** The client's whole page, after applying. */
  readonly nodes: readonly ObservedNode[];
  /** Elements on that page the client's own read could not carry. */
  readonly dropped: readonly DroppedElement[];
  /** Values of elements that DID cross which the client could not read. */
  readonly unreadable?: readonly UnreadableValue[];
}

export type ClientMessage =
  | LocalApiEnvelope<'session.hello', SessionHelloBody>
  | LocalApiEnvelope<'page.pair', PagePairBody>
  | LocalApiEnvelope<'page.state', PageStateBody>
  | LocalApiEnvelope<'page.written', PageWrittenBody>;

export type ClientMessageKind = ClientMessage['kind'];

/** The closed inbound vocabulary. A kind absent from here is refused. */
export const CLIENT_MESSAGE_KINDS = {
  'session.hello': true,
  'page.pair': true,
  'page.state': true,
  'page.written': true,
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

export interface PagePairedBody {
  readonly pageKey: string;
  readonly documentPage: { readonly id: string; readonly name: string };
  /** How many client nodes Crystal carries. */
  readonly mapped: number;
  readonly rejected: readonly RejectedNode[];
  /**
   * Properties this pairing does not carry, named ONCE rather than per node.
   *
   * The boundary is fixed for the pairing's lifetime — it is the capability
   * registry's answer for these two hosts — so repeating it on every node would
   * be noise. Each entry is a sentence a designer reads.
   */
  readonly cutProperties: readonly CutProperty[];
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
  | 'WriteRefused';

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
} as const satisfies Record<RejectionReason, true>;

export interface PageAppliedBody {
  readonly pageKey: string;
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
export interface PageWriteBody {
  readonly pageKey: string;
  readonly operations: readonly PageOperation[];
}

/** Closed error vocabulary — the client branches on the code, not the prose. */
export type LocalApiErrorCode =
  | 'MalformedFrame'
  | 'UnknownMessageKind'
  | 'UnsupportedProtocolVersion'
  | 'FrameTooLarge'
  | 'NotPaired'
  | 'PageMismatch'
  | 'NoDocumentPage'
  | 'NoClientIdentity';

export interface SessionErrorBody {
  readonly code: LocalApiErrorCode;
  readonly message: string;
}

export type HostMessage =
  | LocalApiEnvelope<'session.welcome', SessionWelcomeBody>
  | LocalApiEnvelope<'page.paired', PagePairedBody>
  | LocalApiEnvelope<'page.applied', PageAppliedBody>
  | LocalApiEnvelope<'page.write', PageWriteBody>
  | LocalApiEnvelope<'session.error', SessionErrorBody>;

export type HostMessageKind = HostMessage['kind'];

/** The closed outbound vocabulary, kept beside its inbound twin. */
export const HOST_MESSAGE_KINDS = {
  'session.welcome': true,
  'page.paired': true,
  'page.applied': true,
  'page.write': true,
  'session.error': true,
} as const satisfies Record<HostMessageKind, true>;
