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

/** Bumped when the envelope or the vocabulary changes incompatibly. */
export const LOCAL_API_PROTOCOL_VERSION = 1;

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
/** Most nodes one page-state frame may report. */
export const MAX_OBSERVED_NODES = 10_000;

// ---------------------------------------------------------------------------
// Nodes as a client observes them.
// ---------------------------------------------------------------------------

/**
 * One node on the client's page, as the client sees it right now.
 *
 * `kind` is the client's own vocabulary reported VERBATIM — the protocol does
 * not decide what is representable, the reconciler does. Keeping the raw word
 * here is what lets Crystal name the element and the reason when it drops one.
 */
export interface ObservedNode {
  /** Stable, client-owned node identity. Crystal keys its mapping by this. */
  readonly nodeKey: string;
  readonly kind: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

// ---------------------------------------------------------------------------
// Client → host.
// ---------------------------------------------------------------------------

/** Who is calling. Sent once, before anything else is accepted. */
export interface SessionHelloBody {
  readonly client: { readonly name: string; readonly version: string };
}

/** Bind one client page to the document page Crystal currently has open. */
export interface PagePairBody {
  readonly pageKey: string;
  readonly pageName: string;
  /** What the client sees on that page right now — the pairing baseline. */
  readonly nodes: readonly ObservedNode[];
}

/** The client's current view of a paired page. */
export interface PageStateBody {
  readonly pageKey: string;
  /** Client clock, used only to break a simultaneous-edit tie. */
  readonly observedAt: number;
  readonly nodes: readonly ObservedNode[];
}

export type ClientMessage =
  | LocalApiEnvelope<'session.hello', SessionHelloBody>
  | LocalApiEnvelope<'page.pair', PagePairBody>
  | LocalApiEnvelope<'page.state', PageStateBody>;

export type ClientMessageKind = ClientMessage['kind'];

/** The closed inbound vocabulary. A kind absent from here is refused. */
export const CLIENT_MESSAGE_KINDS = {
  'session.hello': true,
  'page.pair': true,
  'page.state': true,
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
  /** How many client nodes Crystal could match to an element of its own. */
  readonly mapped: number;
  readonly rejected: readonly RejectedNode[];
}

/** One client node Crystal will not carry, named together with the reason. */
export interface RejectedNode {
  readonly nodeKey: string;
  readonly name: string;
  readonly kind: string;
  readonly reason: RejectionReason;
}

/**
 * Why a node was cut. Closed, because the product turns each value into a
 * sentence a designer reads.
 */
export type RejectionReason = 'UnsupportedNodeKind' | 'UnmappedNode' | 'AmbiguousName';

export interface PageAppliedBody {
  readonly pageKey: string;
  /** Operations Crystal applied to its own document from this frame. */
  readonly applied: number;
  readonly rejected: readonly RejectedNode[];
}

/** Closed error vocabulary — the client branches on the code, not the prose. */
export type LocalApiErrorCode =
  | 'MalformedFrame'
  | 'UnknownMessageKind'
  | 'UnsupportedProtocolVersion'
  | 'FrameTooLarge'
  | 'NotPaired'
  | 'PageMismatch'
  | 'NoDocumentPage';

export interface SessionErrorBody {
  readonly code: LocalApiErrorCode;
  readonly message: string;
}

export type HostMessage =
  | LocalApiEnvelope<'session.welcome', SessionWelcomeBody>
  | LocalApiEnvelope<'page.paired', PagePairedBody>
  | LocalApiEnvelope<'page.applied', PageAppliedBody>
  | LocalApiEnvelope<'session.error', SessionErrorBody>;

export type HostMessageKind = HostMessage['kind'];

/** The closed outbound vocabulary, kept beside its inbound twin. */
export const HOST_MESSAGE_KINDS = {
  'session.welcome': true,
  'page.paired': true,
  'page.applied': true,
  'session.error': true,
} as const satisfies Record<HostMessageKind, true>;
