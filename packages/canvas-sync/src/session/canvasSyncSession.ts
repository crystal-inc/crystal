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
 * **Every PAGE is named the same way, from the same counter**, so a page key and
 * a node key can never collide and the reconciler can group a parentless node by
 * its page without a prefix. A pairing binds two FILES, and a page inside one is
 * carried content: created, deleted, renamed and reordered like anything else.
 *
 * The bootstrap is the hard part, and it is deliberately not a guess. A real file
 * has repeated names, names change freely, and two documents are not the same
 * shape, so matching on names or on tree positions MIS-PAIRS — and mis-pairing is
 * worse than not pairing, because it silently moves the wrong thing. Instead the
 * first pairing names one side as authoritative and rebuilds the other from it.
 * Every correspondence is then one this pairing CREATED, node by node and page by
 * page, as it built the counterpart. There is nothing to infer and nothing to get
 * wrong.
 *
 * Page identity is where that rule earns its keep. `Page 1` exists in every file
 * ever made, so a first pairing that matched pages by name would lay two
 * unrelated documents over each other — and where a mis-paired node moves one
 * element, a mis-paired page moves everything on it.
 *
 * Nothing is written into the user's FILE to support any of this: the client is
 * asked only for ordinary document changes. The mapping is written into
 * CRYSTAL's document, which is a different thing — see below.
 *
 * ## What survives, and where it is kept
 *
 * A pairing outlives the application. Its record — the page binding, the
 * identity mapping, whether it is paused, and what each destination already
 * holds — lives in the Crystal document, outside undo scope, so that reopening
 * Crystal finds the correspondence rather than having to rebuild one page from
 * the other. See `../record`, which says what is deliberately NOT stored and
 * why.
 *
 * The BASELINE is not part of that record. A reconnecting client reports its
 * whole page, which is what re-establishes the baseline — the same full read a
 * first connection already does. Storing it would put a second copy of every
 * carried property inside the document it describes.
 *
 * ## Paused
 *
 * A paused pairing reads nothing into the document and sends nothing to the
 * client. It keeps LISTENING, because a mirror of the far side is state rather
 * than a queue: resuming reconciles the two pages as they are NOW, in one pass,
 * and never replays what happened during the pause. That is the same property
 * that lets a week-old baseline converge, applied to a deliberate gap.
 *
 * The session owns no socket. It is handed frames and hands frames back, so the
 * whole chain is drivable by a fake client in a test.
 */

import {
  createCapabilityBoundary,
  describeVerdict,
  SYNC_CUT_CAPABILITY_DECISIONS,
  SYNC_PAGE_STRUCTURE,
  type CapabilityRow,
  type SyncCapabilityBoundary,
  type SyncPageChange,
  type SyncStructuralChange,
} from '../capability';
import { SYNC_PROPERTIES } from '../properties';
import {
  createLiveTicker,
  LIVE_TICK_INTERVAL_MS,
  type GestureTimers,
  type LiveTicker,
} from '../observe';
import {
  DEFAULT_WRITE_PHASE,
  describeAdoptionNeedsConsent,
  hostMessage,
  parseClientFrame,
  type ClientMessage,
  type CutProperty,
  type DroppedElement,
  type FilePageOperation,
  type HostMessage,
  type LocalApiErrorCode,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
  type PageOperation,
  type RejectedNode,
  type RejectedPage,
  type SyncWritePhase,
  type UnreadableValue,
} from '../protocol';
import {
  EMPTY_BASELINE,
  needsClientConsent,
  planEveryAdoption,
  planFor,
  reconcile,
  removesFromDocument,
  SYNC_PAGE_KIND,
  type AdoptionPlan,
  type SyncBaseline,
  type SyncFileState,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageOperation,
  type SyncPageState,
  type SyncRejection,
} from '../reconcile';
import {
  CURRENT_SEAT_ORDER_VERSION,
  pairingRecordKey,
  readStoredPairings,
  parseFileLink,
  storedFileLink,
  STORED_PAIRING_VERSION,
  type FileLink,
  type NodeSyncState,
  type StoredPairing,
  type SyncRecordStore,
} from '../record';
import {
  answerWrite,
  awaitingNode,
  awaitingPage,
  awaitWrite,
  createOutstandingWrites,
  exhausted,
  forgetOutstanding,
  MAX_CREATE_ATTEMPTS,
  noteCreated,
  type OutstandingWrites,
} from './outstandingWrites';
import type {
  SyncDocumentFile,
  SyncDocumentOperation,
  SyncDocumentPageOperation,
  SyncDocumentPort,
} from './documentPort';

/** The undo entry one incoming frame produces on the Crystal side. */
export const SYNC_UNDO_LABEL = 'Sync from paired file';

/**
 * How coarsely the "when this page last moved" clock is written down.
 *
 * The value in memory is exact — it settles simultaneous edits, which happen in
 * milliseconds. The value in the DOCUMENT is only ever read after a restart, and
 * a second of drift cannot decide an argument that a restart already took longer
 * than. Persisting it exactly would put the whole record into the document once
 * per edit, for a number nothing reads until the application is reopened.
 */
const PERSISTED_CLOCK_RESOLUTION_MS = 1_000;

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
  /**
   * Where pairing records are kept — the document, in production.
   *
   * Required rather than optional on purpose. A session built without one would
   * work perfectly until the application was restarted, which is the one moment
   * durability matters and the one moment nobody tests by hand.
   */
  readonly records: SyncRecordStore;
  /** Crystal's clock, injected so a test can make a tie deterministic. */
  readonly now?: () => number;
  /**
   * The timer functions the live tick runs on, injected for the same reason the
   * clock is: a test that had to WAIT half a second per tick would be a test
   * nobody runs in a loop, and the soak test runs hundreds.
   */
  readonly timers?: GestureTimers;
  /** Overridable so a test can state the interval it is asserting about. */
  readonly liveTickMs?: number;
  /**
   * Push a frame the client did not ask for.
   *
   * The reverse direction is the only unprompted traffic this API has: a change
   * a person makes in Crystal has no inbound frame to answer. Fire and forget,
   * like the rest of the relay — whether there is anyone to send TO is the
   * session's own bookkeeping, not the transport's.
   */
  readonly send: (connectionId: string, message: HostMessage) => void;
  /**
   * The pairing list changed — hand it to whoever is showing it.
   *
   * A PUSH rather than something the product asks for. What a designer most
   * needs to hear about is a node cut ten minutes into a session, and that is
   * exactly what polling on button presses cannot deliver: nothing prompts the
   * person to press Refresh, so the honest report arrives only if they happen to
   * look. Everything that can move a pairing's status calls this.
   */
  readonly onPairingsChanged?: (pairings: readonly CanvasSyncPairingStatus[]) => void;
  /**
   * A first pairing is waiting on a person HERE, because what it asked for would
   * take content away from this document.
   *
   * A push for the same reason the one above is, and more so: nothing on this
   * machine prompts the person to look. The whole defect this answers is that
   * the direction of a first pairing was chosen entirely in the other tool while
   * Crystal's panel said nothing and asked nothing — so an answer that had to be
   * polled for would be the same silence with a different shape.
   */
  readonly onAdoptionProposed?: (proposals: readonly CanvasSyncProposal[]) => void;
  /**
   * A client holding a stored token wants to come back to its pairing, and
   * nothing will bind until somebody HERE presses.
   *
   * Pushed for the same reason the two above are, and with the sharpest version
   * of the reason: the person who has to answer is sitting in Crystal looking at
   * a canvas, and the client that asked is in another application. Nothing on
   * this machine would prompt them to press Refresh.
   */
  readonly onReturnRequested?: (requests: readonly CanvasSyncReturnRequest[]) => void;
}

/**
 * A first pairing that will not proceed until somebody in Crystal says so.
 *
 * Raised when, and only when, the mode the client asked for would REMOVE content
 * from the open document. That is a question about the consequence rather than
 * about the mode, and the difference matters: "rebuild this document from the
 * other file" removes everything when the document holds a design and removes
 * nothing when it is empty — which is the ordinary case, and one nobody should
 * have to confirm. See `removesFromDocument`.
 *
 * Nothing has been written when this exists. No pairing has been created, no
 * record has been stored, and the client has been told it is waiting rather than
 * that it is paired.
 */
export interface CanvasSyncProposal {
  /** The handle the product decides by. */
  readonly proposalId: string;
  /** The destination this would carry to — the client's host profile. */
  readonly target: string;
  readonly fileKey: string;
  readonly fileName: string;
  readonly documentId: string;
  readonly documentName: string;
  /** What the client asked for. */
  readonly requested: PageAdoption;
  /**
   * What every mode would do to both sides, in {@link ADOPTION_ORDER}.
   *
   * Every mode rather than the one requested, because the surface showing this
   * is offering a person a different answer — and "rebuilding this document
   * removes 214 elements; merging removes none" is a sentence that needs both
   * numbers. Computing the alternative when the button is pressed would compute
   * it against a document that has moved in the meantime.
   *
   * A SNAPSHOT, taken when the client's frame arrived. Whichever mode is finally
   * confirmed is applied against the document as it is THEN, by the ordinary
   * reconcile path — so a document edited while the question was on screen
   * behaves correctly and only the numbers a person read were a moment old.
   */
  readonly plans: readonly AdoptionPlan[];
  /**
   * Why the last answer to this question did nothing, or `null` if none has.
   *
   * A proposal outlives an answer that could not be acted on, and this is what
   * makes that bearable rather than baffling. Every path out of `decideAdoption`
   * that does not pair now names itself here: a mode only the other side can
   * agree to, a client that is no longer connected, a document that has been
   * closed since, a mode this session cannot plan. Before this existed two of
   * those returned in silence, so a person's press had no effect and no
   * message — this feature's own never-silent rule failing on the one screen
   * where somebody is deciding whether their work survives.
   *
   * The question is deliberately still standing when this is set. Nothing was
   * written, so every other answer on the panel — including the one that deletes
   * nothing — is still available and still means what it did.
   */
  readonly refusal: string | null;
}

/**
 * A client asking to come back to a pairing it has been in before, waiting on a
 * person here.
 *
 * ## Why there is a press at all
 *
 * The pairing code is the only gate on the bridge, and a WebSocket is not
 * subject to same-origin policy — so a rule that lets a caller in without one
 * has to turn on something a caller cannot supply. Every field the old automatic
 * gate turned on was supplied by the caller: the file key it named, the link it
 * presented, the destination it declared. A person pressing a button is not, and
 * that makes this a TIGHTENING rather than a loosening, even though it removes
 * conditions.
 *
 * It also makes the return work on every distribution. The condition it replaces
 * — the caller proving WHICH file it is — needs `figma.fileKey`, which Figma
 * grants only under `enablePrivatePluginApi`, which a public Community artifact
 * cannot ask for. So the old rule was unconditionally off everywhere the plugin
 * will actually be installed.
 *
 * Nothing has been bound when this exists. The pairing is exactly as it was, no
 * token has moved onto it, and the client has been told it is waiting rather
 * than that it is paired.
 */
export interface CanvasSyncReturnRequest {
  /** The handle the product answers by. */
  readonly requestId: string;
  /** The pairing this would bind back to. */
  readonly pairingId: string;
  /** The destination it carries to — the client's host profile. */
  readonly target: string;
  /**
   * What the pairing calls the file it is bound to.
   *
   * The criterion's own words: Crystal names what it is about to bind BEFORE the
   * press. A question that said only "a client wants to reconnect" would be a
   * yes/no about nothing, which is not a decision a person can take.
   */
  readonly fileName: string;
  /** The document it would be bound back to, so the press names both sides. */
  readonly documentName: string;
  /**
   * Why the last answer to this question did nothing, or `null` if none has.
   *
   * The same rule `CanvasSyncProposal.refusal` states: a press that could not be
   * acted on — the client dropped, the document was closed, somebody else took
   * the pairing while the question was on screen — says so rather than doing
   * nothing in silence. The question STAYS, because nothing was written.
   */
  readonly refusal: string | null;
}

/** One paired client FILE, as the product surfaces it. */
export interface CanvasSyncPairingStatus {
  /**
   * This pairing's durable identity — the document and the destination.
   *
   * The handle the product pauses, resumes and unpairs by. NOT the session
   * token: a pairing restored from the document after a restart has no token
   * until its client comes back, and it is still a pairing a designer can see
   * and can unpair.
   */
  readonly pairingId: string;
  /** The destination this pairing carries to — the client's host profile. */
  readonly target: string;
  /** The credential the live connection authenticated with, or `null`. */
  readonly sessionToken: string | null;
  readonly fileKey: string;
  readonly fileName: string;
  /**
   * How to get BACK to the client's file, or `null` when it never said.
   *
   * Read back through the same door it arrived by, so what a surface is handed
   * is a URL this package built rather than one a client — or a collaborator
   * editing the document the record lives in — chose. A pairing with no link is
   * the ordinary case, and a surface must offer nothing rather than a button
   * that opens nothing.
   */
  readonly fileLink: FileLink | null;
  readonly documentId: string;
  readonly mappedNodes: number;
  /** How many pages this pairing carries — one counterpart on each side. */
  readonly mappedPages: number;
  readonly connected: boolean;
  /** Paused pairings read and write nothing until they are resumed. */
  readonly paused: boolean;
  /**
   * Nothing crosses until somebody here says this client may be back.
   *
   * Reported rather than left to be inferred, because it is the one state in
   * which {@link connected} is true and says nothing useful: a client that
   * returns on a stored token is reattached by the transport before it has said
   * a word, so the socket really is open and the carry really is stopped. A
   * surface reading only `connected` would say "in sync" about a pairing across
   * which nothing can move, which is the dishonest status this whole feature
   * refuses.
   *
   * It also answers a press. Resuming a paused pairing carries nothing while
   * this holds, and a person who pressed a button and saw no change is owed the
   * reason — it is a different question from the pause, and the panel would
   * otherwise report the pause as resolved and stop there.
   *
   * A superset of "a return question is standing": that question only exists
   * once a client has asked, and this holds from the moment the socket returns.
   */
  readonly awaitingPress: boolean;
  /**
   * Nodes this pairing carries that the destination does not hold yet.
   *
   * Derived from state on every pass, never accumulated. A node counts here
   * because the two pages differ about it right now, and stops counting because
   * they stopped differing — nothing is queued and nothing is replayed.
   */
  readonly unsynchronizedNodes: number;
  /**
   * When this pairing last had nothing outstanding, or `null` when something is.
   *
   * Survives a restart, because the per-node records it is derived from do.
   */
  readonly synchronizedAt: number | null;
  /**
   * Pages and nodes this pairing will not carry, each with its reason.
   *
   * ONE list for both, because a designer asking what did not cross should have
   * one place to look. A page is told apart from an element by its `kind` being
   * {@link SYNC_PAGE_KIND}, and a page cut is listed BEFORE the elements that
   * were on it — learning that a whole page did not cross is what makes the
   * elements under it make sense.
   */
  readonly rejected: readonly RejectedNode[];
  /** Properties this pairing will not carry, named once for the whole pairing. */
  readonly cutProperties: readonly CutProperty[];
  /**
   * Values of elements that DID cross which the client could not read, named
   * per element.
   *
   * Kept apart from both lists beside it because it is a third fact and saying
   * it as either of them would be false. It is not {@link rejected}: those
   * elements did not cross and these did. It is not {@link cutProperties}:
   * that says a property crosses on NOTHING, and this one crosses on almost
   * everything — a frame whose one fill is a radial gradient is the case that
   * matters, and every other frame carries its fills fine.
   */
  readonly unreadableValues: readonly UnreadableValue[];
  /**
   * Reverse-direction operations sent and not yet acknowledged, or waiting for a
   * connection to send them on. Empty is the resting state; anything else means
   * the two pages are not equal yet.
   */
  readonly pendingClientOperations: readonly SyncOperation[];
  /**
   * Changes the client could not carry out, in the CLIENT's own words.
   *
   * A fourth loss, distinct from all three above, and the one whose absence made
   * a dead direction unfindable. {@link rejected} and {@link cutProperties} are
   * answers about what CANNOT cross; {@link unreadableValues} is about a value
   * that could not be read. This is about a change that crossed, was asked for,
   * and could not be applied on the far side — the client said so, and Crystal
   * used to keep it to itself.
   *
   * Derived from the last write report, never accumulated: a refusal stops being
   * reported because the change landed, not because time passed.
   */
  readonly writeRefusals: readonly RejectedNode[];
  /**
   * What the FIRST pass did to each side when the two files met, or `null`.
   *
   * Kept for as long as the pairing lives, because the question it answers —
   * "where did all this content come from" — is asked minutes after the moment
   * it happened, by which time a notification would be gone. `null` on a pairing
   * restored from the document: the record deliberately holds correspondence
   * rather than history, and a plan read back after a restart would be a report
   * about a decision taken on a state nobody can see any more.
   */
  readonly adoption: AdoptionPlan | null;
}

export interface CanvasSyncSession {
  /**
   * A connection authenticated by the bridge and carrying `sessionToken`.
   *
   * `resumed` is the shell's word for HOW it authenticated: `true` when the
   * client presented a stored token, `false` when it redeemed a fresh pairing
   * code. It is the one fact about a caller that the caller did not supply, and
   * it is the ticket's own condition — "a client connects with a stored session
   * token and no pairing code" is precisely `resumed`. A code is a person in
   * Crystal reading six characters out and another person typing them in, which
   * is a human decision already made; a stored token is not.
   *
   * Optional, and it defaults to the CODE reading. A session driven without a
   * shell — every test harness — is one where nothing presented a stored token,
   * and that is the answer that preserves the behaviour those harnesses were
   * written against.
   */
  open(connectionId: string, sessionToken: string, resumed?: boolean): void;
  /** One inbound frame. Returns the frames to send back on the same connection. */
  receive(connectionId: string, frame: unknown): Promise<readonly HostMessage[]>;
  close(connectionId: string): void;
  pairings(): readonly CanvasSyncPairingStatus[];
  /** First pairings waiting on a person here. Empty is the resting state. */
  proposals(): readonly CanvasSyncProposal[];
  /**
   * Answer one of them: pair in this mode, or `null` to refuse and pair at all.
   *
   * This is the confirmation the whole gate exists for, so it is the ONLY way a
   * pairing that removes content from this document comes into existence. A mode
   * given here is applied against the document as it is NOW — the plans the
   * person read were a snapshot, and the work is done by the same reconcile pass
   * an unproposed pairing takes.
   *
   * Answering an id nobody proposed does nothing at all, rather than throwing: a
   * surface can be a frame behind a connection that dropped, and a stale press
   * is not an error a person should see.
   */
  decideAdoption(proposalId: string, mode: PageAdoption | null): Promise<void>;
  /** Clients waiting to come back to a pairing. Empty is the resting state. */
  returnRequests(): readonly CanvasSyncReturnRequest[];
  /**
   * Answer one: let this client back onto its pairing, or turn it away.
   *
   * The press the whole feature turns on. Nothing was bound when the request was
   * made, so `false` is not an undo — the pairing is exactly as it was, and the
   * client is told to take the ordinary route.
   *
   * Answering an id nobody asked about does nothing at all, rather than
   * throwing: a surface can be a frame behind a connection that dropped, and a
   * stale press is not an error a person should see.
   */
  decideReturn(requestId: string, allow: boolean): Promise<void>;
  /**
   * Stop carrying anything, in either direction, until `resume`.
   *
   * What it is FOR: experimenting in one tool without polluting the other. So it
   * has to be a real stop rather than a filter — nothing is applied to this
   * document and nothing is sent to the client while it holds.
   */
  pause(pairingId: string): void;
  /**
   * Start carrying again, from where the two pages ARE.
   *
   * Not a flush. The pause left no queue to drain: what happened on either side
   * is in that side's current state, and one reconcile pass settles it. A gap of
   * a week converges exactly like a gap of a second.
   */
  resume(pairingId: string): Promise<void>;
  /**
   * Let the two pages diverge deliberately: forget the correspondence, stop
   * watching, and drop the record from the document.
   *
   * The client finds out on its next frame, which is refused as unpaired. There
   * is deliberately no frame that says "we are done" — a message the client
   * might never receive is a worse contract than one it discovers by asking.
   */
  unpair(pairingId: string): void;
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
  /**
   * The same four dictionaries again, for PAGES.
   *
   * A separate space rather than four more entries in the node one, because the
   * two sides' page ids and node ids are separate spaces too: figma's page id
   * and its node ids are both strings, and one dictionary would let a page id
   * that happened to equal a node id resolve to the wrong thing. The SYNC keys
   * come from one counter, so no page key is ever also a node key.
   */
  readonly syncOfClientPage: Map<string, string>;
  readonly clientPageOfSync: Map<string, string>;
  readonly syncOfDocumentPage: Map<string, string>;
  readonly documentPageOfSync: Map<string, string>;
}

interface Pairing {
  /** `documentId` + destination. Stable across restarts; the durable key. */
  readonly pairingId: string;
  /** The destination — the host profile the client declared. */
  readonly target: string;
  /** The client's own file identity, and what it calls it. */
  readonly fileKey: string;
  readonly fileName: string;
  /**
   * The way back to that file, as THIS side rebuilt it, or `null`.
   *
   * Mutable, because a client that could not name a link the first time may be
   * able to the next — and because a file that moved has a new address. It is
   * only ever assigned from `parseFileLink`, never from the wire.
   */
  fileUrl: string | null;
  readonly documentId: string;
  readonly mapping: Mapping;
  readonly boundary: SyncCapabilityBoundary;
  /** One reconnect-only migration for records written before create seating was fixed. */
  seatOrderVersion: 1 | typeof CURRENT_SEAT_ORDER_VERSION;
  /** The credential the client authenticated with, or `null` before it returns. */
  sessionToken: string | null;
  /** Nothing is applied and nothing is sent while this holds. */
  paused: boolean;
  baseline: SyncBaseline;
  /**
   * The client's page as Crystal last knew it — Crystal's own mirror of the far
   * side. A change made HERE has no inbound frame to compare against, so without
   * it the reverse direction would have nothing to reconcile with.
   *
   * `null` on a pairing restored from the document whose client has not come
   * back yet. That is a different thing from an EMPTY page, and the difference
   * decides behaviour: an empty page would reconcile as "the client deleted
   * everything", while "we have not heard from it" reconciles as nothing at all.
   */
  clientState: SyncFileState | null;
  /** Document node id → what each destination holds of it. */
  nodeSync: Map<string, NodeSyncState>;
  /** The record as last written, minus the clock, so an unchanged pairing writes nothing. */
  lastWritten: string | null;
  /** The change time last written down — see `PERSISTED_CLOCK_RESOLUTION_MS`. */
  lastWrittenChangedAt: number;
  /** When this page last moved. Not when it was last read — those differ. */
  documentChangedAt: number;
  /**
   * Is this pairing in the middle of writing the CLIENT's changes into the
   * document right now?
   *
   * A write made here on the client's behalf was made by the client's hand, so
   * it must not make this document the later one in a tie. That was always true
   * and never mattered, because a client acknowledging a settled write reports a
   * clock later than ours anyway. Under a stream it matters completely: a
   * client's live report is stamped when FIGMA changed, our preview of it lands
   * a few milliseconds afterwards, and a document that counted its own preview
   * as a move would win every tie against the gesture it was previewing — and
   * hand the drag back to where it was one tick ago, over and over.
   */
  applyingForClient: boolean;
  /**
   * Is a person on THIS machine in the middle of a gesture right now?
   *
   * Crystal knows this exactly — the gesture and the commit are both ours —
   * which is the whole asymmetry with {@link clientPhase} beside it. While it
   * holds `'live'`, what this document reports is a PREVIEW: it is worth sending
   * so the other tool follows, and it is not worth banking, so the baseline
   * stays where it was and nothing is written into the record.
   */
  documentPhase: SyncWritePhase;
  /**
   * Is the CLIENT in the middle of a gesture right now, as far as it can tell?
   *
   * Sticky between its reports rather than read off each frame, because the
   * question is asked from places no client frame reaches — a change made HERE
   * has to know whether the far side is mid-drag before deciding what to apply.
   * Unlike the field above this is the far side's own inference, and the
   * heuristic behind it is named where it is measured.
   */
  clientPhase: SyncWritePhase;
  /**
   * The phase the last {@link SyncDocumentPort.applyOperations} ran in.
   *
   * What tells a settle that there is a preview to put back. Without it a
   * gesture that ended with nothing left to apply — undone on the far side, or
   * cancelled — would leave its last preview in the document with no tracked
   * write to supersede it and nothing to say it was ever there.
   */
  appliedPhase: SyncWritePhase;
  /**
   * One reconcile pass per tick while THIS document is mid-gesture.
   *
   * Not an optimisation. A pass reads the document as it is being drawn right
   * now, so a pass triggered by the answer to the pass before it reads a pointer
   * that has moved again — write, acknowledge, read, write, at whatever speed
   * the socket manages. The ticker is what makes that a rate rather than a loop,
   * and the rate is the one the ticket asks for.
   */
  readonly liveTicker: LiveTicker;
  /**
   * The phase of the last `file.write` this client was actually SENT.
   *
   * What makes the end of a gesture reachable when the far side has nothing
   * left to be told. A drag whose last tick already put the element where it
   * ended up produces no operation at the settle — and the client would then
   * never hear that the gesture was over, so what it applied would stay
   * uncommitted in its own history and a person could not take it back.
   */
  lastSentPhase: SyncWritePhase;
  pendingClientOperations: readonly SyncOperation[];
  rejected: readonly RejectedNode[];
  /** What the client's OWN read could not carry, in the client's own words. */
  droppedByClient: readonly DroppedElement[];
  /** Values of CARRIED client elements its own read refused, in its own words. */
  unreadableByClient: readonly UnreadableValue[];
  /**
   * The same, for elements CRYSTAL carries and Crystal's own read refused.
   *
   * Derived from the last document read rather than accumulated, exactly like
   * the client's half: a value stops being refused because it changed, not
   * because time passed. Kept as its own field so the two halves cannot
   * overwrite each other — a client that refuses nothing must not erase what
   * this side refused.
   */
  unreadableByDocument: readonly UnreadableValue[];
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
  /** Those same refusals with the client's REASON kept, so a person can read it. */
  writeRefusals: readonly RejectedNode[];
  /** @see forgetRefusals — the two above are cleared together, never apart. */
  /**
   * Write frames this pairing has sent and not yet heard the answer to, plus
   * what it has given up asking for.
   *
   * A fact about FRAMES rather than about the pairing, which is why it is not in
   * {@link forgetRefusals} and must never be put there. See
   * `./outstandingWrites` for the whole argument and for both bounds.
   */
  readonly outstanding: OutstandingWrites;
  /**
   * Creates this pairing has STOPPED asking for, named, keyed by sync key.
   *
   * One map for elements and pages together, because a designer asking what did
   * not cross should have one place to look — the same rule the cut list
   * already follows. A page entry carries {@link SYNC_PAGE_KIND}, and it is fed
   * to the reconciler's `unavailablePages` door as well, so everything ON that
   * page is cut and named rather than silently dropped for want of a page to
   * put it on.
   *
   * It survives a document change, deliberately. A person nudging a rectangle
   * is not a reason to restart a loop that has already run its full course; a
   * client reconnecting and reporting its whole file is.
   */
  readonly abandoned: Map<string, RejectedNode>;
  /**
   * PAGES the client said it could not make, in sync-key space with its words.
   *
   * The same shape as a node refusal and for the same reason — without it the
   * reconciler would derive the same `create-page` on every pass, the client
   * would refuse it again, and the pairing would never go quiet. What is
   * different is the consequence: a refused page cuts everything on it, so this
   * is fed straight to the reconciler's `unavailablePages` door rather than
   * merely suppressing an operation.
   *
   * Forgotten together with the node refusals, because a fresh hand on either
   * document is a fresh reason to try — somebody may have deleted a page.
   */
  pageRefusals: readonly SyncRejection[];
  /**
   * The cut list as this client was last TOLD it, so news can be told apart
   * from a repetition.
   *
   * A client learns what Crystal cut from the reply to a frame it sent. Most
   * frames get one — but a write report deliberately does not, because an
   * acknowledgement of an acknowledgement is how a two-way channel talks
   * forever about nothing. That left one real gap: a page the client refuses is
   * reported in a write report, Crystal answers by cutting the page AND
   * everything on it, and the client heard only about the page until it happened
   * to send something else.
   *
   * So a write report gets a reply when, and only when, the cut list actually
   * MOVED. That is bounded by construction — the list is derived from state, so
   * it changes when something changed — and it cannot feed a loop, because a
   * client answers a `file.applied` with nothing at all.
   */
  lastToldRejected: string | null;
  /** What the first pass did to each side, or `null` after a restart. */
  readonly adoption: AdoptionPlan | null;
  /** The connection this pairing is reachable on, or `null` while it is away. */
  connectionId: string | null;
  unobserve: () => void;
}

/**
 * A first pairing held back, with everything needed to finish it later.
 *
 * The client's whole file is kept because it is what the pairing will be built
 * from and the client will not send it again — it believes it has asked. The
 * MAPPING is kept with it because the two are one thing: the sync keys in
 * `clientState` were minted into that mapping, and a fresh one would name the
 * same nodes differently.
 */
interface PendingProposal {
  readonly proposalId: string;
  readonly pairingId: string;
  readonly target: string;
  readonly fileKey: string;
  readonly fileName: string;
  readonly fileUrl: string | null;
  readonly documentId: string;
  readonly documentName: string;
  readonly requested: PageAdoption;
  readonly plans: readonly AdoptionPlan[];
  readonly mapping: Mapping;
  readonly boundary: SyncCapabilityBoundary;
  readonly clientState: SyncFileState;
  readonly dropped: readonly DroppedElement[];
  readonly unreadable: readonly UnreadableValue[];
  /** Where to answer, and under which correlation id, when this is decided. */
  readonly sessionToken: string;
  readonly correlationId: string;
  /**
   * Why the last answer did nothing, or `null`. The one mutable field here.
   *
   * Everything else describes the question, which cannot change while it is
   * being asked. This describes the last ATTEMPT to answer it, which is a
   * different fact and the only one a proposal accumulates.
   */
  refusal: string | null;
}

/**
 * A return held back until somebody here presses, with everything it will need.
 *
 * The client's whole file is kept for the reason {@link PendingProposal} keeps
 * one: it is what the resume will reconcile against and the client will not send
 * it again, because it believes it has asked. Everything else is a handle —
 * WHICH pairing, WHICH connection, and under which correlation id to answer.
 *
 * The pairing is named by its durable id rather than held by reference, so a
 * press arriving after somebody unpaired finds nothing instead of reviving a
 * correspondence a person ended.
 */
interface PendingReturn {
  readonly requestId: string;
  readonly pairingId: string;
  readonly target: string;
  readonly fileName: string;
  readonly documentName: string;
  /**
   * The client's whole file as it reported it, kept for the resume to reconcile
   * against.
   *
   * The link it presented is deliberately NOT lifted out beside this. It rides
   * inside the report, and `resumePairing` reads it through `parseFileLink`
   * there — a copy here would be a second place for "which address did this
   * client claim" to be answered, which is the thing a pairing must not have two
   * of.
   */
  readonly body: ReconnectReport;
  /** Where to answer, and under which correlation id, when this is decided. */
  readonly sessionToken: string;
  readonly connectionId: string;
  readonly correlationId: string;
  /** Why the last press did nothing, or `null`. The one mutable field. */
  refusal: string | null;
}

/** The half of a returning client's frame that a resume actually reads. */
interface ReconnectReport {
  readonly fileUrl?: string;
  readonly pages: readonly ObservedPage[];
  readonly nodes: readonly ObservedNode[];
  readonly dropped: readonly DroppedElement[];
  readonly unreadable?: readonly UnreadableValue[];
}

/**
 * Crystal's document in sync-key space: what it could describe, and what it
 * could not.
 *
 * The same two-part answer the client's own read gives, in the session's own
 * vocabulary — see `SyncDocumentRead` for why a read that could only report the
 * first half would be a read that deletes people's work.
 */
interface DocumentRead {
  readonly pages: SyncPageState[];
  readonly nodes: SyncNodeState[];
  readonly unreadable: SyncRejection[];
  /**
   * Values of nodes that DID cross which this side's read refused.
   *
   * Beside {@link unreadable} and not folded into it, because they are the two
   * halves of the distinction the read exists to draw: that list is elements
   * that did not cross, and this one is elements that did, with one value
   * missing and named.
   */
  readonly unreadableValues: UnreadableValue[];
}

function emptyMapping(): Mapping {
  return {
    syncOfClient: new Map(),
    clientOfSync: new Map(),
    syncOfDocument: new Map(),
    documentOfSync: new Map(),
    syncOfClientPage: new Map(),
    clientPageOfSync: new Map(),
    syncOfDocumentPage: new Map(),
    documentPageOfSync: new Map(),
  };
}

export function createCanvasSyncSession(options: CanvasSyncSessionOptions): CanvasSyncSession {
  const now = options.now ?? (() => Date.now());
  const timers: GestureTimers = options.timers ?? {
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  };
  const liveTickMs = options.liveTickMs ?? LIVE_TICK_INTERVAL_MS;
  /**
   * Every pairing, by its DURABLE id rather than by a session token.
   *
   * A pairing restored from the document has no token until its client comes
   * back, and it is still a pairing the designer can see, pause and unpair.
   */
  const pairings = new Map<string, Pairing>();
  /**
   * First pairings held back until somebody here answers, by their own id.
   *
   * Held rather than half-made. Nothing about a proposal exists in the pairing
   * map, in the record store or on the document — which is what makes declining
   * one a no-op instead of a cleanup, and what makes "nothing is written until a
   * person confirms" a structural fact rather than a sequence of undos.
   */
  const proposals = new Map<string, PendingProposal>();
  let proposalCounter = 0;
  /**
   * Returns waiting on a person here, at most one per pairing.
   *
   * Bounded that way deliberately. This map is fed from the wire — anything on
   * the machine that got through the bridge can send `session.reconnect` — so a
   * second frame about the same pairing REPLACES the question rather than adding
   * one, and a caller cannot fill a designer's panel by asking repeatedly.
   */
  const returns = new Map<string, PendingReturn>();
  let returnCounter = 0;
  const connections = new Map<string, string>();
  /**
   * Connections that authenticated with a STORED TOKEN and that nobody has since
   * confirmed.
   *
   * The shell's word, not the caller's, which is what makes it usable as a gate
   * at all — every other fact about a caller arrives on a socket anything on the
   * machine can answer.
   *
   * A connection LEAVES this set at `bindToken` and nowhere else, which is the
   * whole of what "confirmed" means here: every route to `bindToken` has already
   * passed a person. `decideReturn` is the press itself; a resuming `file.pair`
   * is refused below unless the connection redeemed a CODE, which is the same
   * human decision taken earlier and at more cost. So membership answers exactly
   * one question — "did this connection get in on a stored token, with nobody
   * having said it may be here?" — and that is the question the carry turns on,
   * in both directions, via {@link awaitingPress}.
   *
   * Membership is per CONNECTION rather than per pairing on purpose: a pairing
   * outlives the socket it was made on, so the thing needing confirmation is the
   * socket that came back, not the correspondence it wants.
   */
  const resumedConnections = new Set<string>();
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

  /** The pairing a live session token is currently bound to. */
  const pairingOf = (sessionToken: string): Pairing | undefined => {
    for (const pairing of pairings.values()) {
      if (pairing.sessionToken === sessionToken) return pairing;
    }
    return undefined;
  };

  /**
   * Give one connection to one pairing, and take it off every other.
   *
   * A token can only be talking to one pairing at a time, and pairings outlive
   * connections: pairing a client page against a SECOND Crystal page leaves the
   * first pairing intact and disconnected. Without this the token would name two
   * pairings at once, every later frame would land on whichever was created
   * first, and both would go on pushing writes at one client page.
   */
  const bindToken = (pairing: Pairing, sessionToken: string): void => {
    for (const other of pairings.values()) {
      if (other === pairing || other.sessionToken !== sessionToken) continue;
      other.sessionToken = null;
      other.connectionId = null;
    }
    pairing.sessionToken = sessionToken;
    pairing.connectionId = connectionFor(sessionToken);
    // The connection is CONFIRMED, and this is the one line that says so.
    //
    // Both routes here have already passed a person — `decideReturn` is the
    // press, and a resuming `file.pair` reaches this only on a connection that
    // redeemed a code — so "was bound by one of the two human routes" and "a
    // person has said this connection may be here" are the same fact. Recording
    // it at the single funnel rather than at each route is what stops a third
    // route being added later that binds without clearing the guard.
    if (pairing.connectionId !== null) resumedConnections.delete(pairing.connectionId);
  };

  const serialize = async <T>(sessionToken: string, task: () => Promise<T>): Promise<T> => {
    const queued = (queues.get(sessionToken) ?? Promise.resolve()).then(task, task);
    // A failed frame must not wedge the queue behind a rejected promise.
    queues.set(sessionToken, queued.catch(() => undefined));
    return queued;
  };

  const error = (id: string, code: LocalApiErrorCode, message: string): HostMessage[] => [
    hostMessage('session.error', id, { code, message }),
  ];

  /**
   * Writes produced while answering a pair request, kept back until the answer
   * has been returned.
   *
   * Keyed by PAIRING rather than kept as one slot: two clients can be pairing at
   * the same moment on two different connections — different session tokens mean
   * different queues, so their passes genuinely interleave across the await that
   * writes to the document. One slot would let the second pass overwrite the
   * first's, and the first client's answer would carry frames meant for the
   * second, on its own connection.
   */
  const heldWrites = new Map<Pairing, HostMessage[]>();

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

  /**
   * Is this client key already somebody else's?
   *
   * Asked before a bind that the CLIENT chose the key for. `bindClientTo` and
   * `bindClientPageTo` overwrite by construction, which is right when the
   * session is restoring its own record and wrong when a client is answering:
   * a claim naming a key this pairing already carries repoints `syncOfClient` at
   * the answering ref and leaves `clientOfSync` still naming it from the old
   * one. Two sync keys then claim one element, `prune` walks back through
   * `clientOfSync` and cannot reach the stranded entry, and every outbound
   * operation for the real element is translated onto a node nobody touched
   * while the one that moved stops hearing about it at all — and the whole
   * mapping is written into the stored record, so it outlives a restart.
   *
   * Rebinding a key to the SAME sync key is not a collision; it is the same
   * correspondence stated twice, which a re-sent report legitimately does.
   */
  const clientKeyIsSpokenFor = (held: string | undefined, syncKey: string): boolean =>
    held !== undefined && held !== syncKey;

  // The same four, for pages. Separate dictionaries rather than shared ones,
  // because the two sides' page ids and node ids are separate spaces on both
  // hosts — one dictionary would let a page id that happened to equal a node id
  // resolve to the wrong thing. The sync keys come from ONE counter, so a page
  // key can never also be a node key.

  const bindClientPage = (mapping: Mapping, clientPageKey: string): string => {
    const existing = mapping.syncOfClientPage.get(clientPageKey);
    if (existing !== undefined) return existing;
    const syncKey = mintSyncKey();
    mapping.syncOfClientPage.set(clientPageKey, syncKey);
    mapping.clientPageOfSync.set(syncKey, clientPageKey);
    return syncKey;
  };

  const bindDocumentPage = (mapping: Mapping, pageId: string): string => {
    const existing = mapping.syncOfDocumentPage.get(pageId);
    if (existing !== undefined) return existing;
    const syncKey = mintSyncKey();
    mapping.syncOfDocumentPage.set(pageId, syncKey);
    mapping.documentPageOfSync.set(syncKey, pageId);
    return syncKey;
  };

  const bindDocumentPageTo = (mapping: Mapping, syncKey: string, pageId: string): void => {
    mapping.syncOfDocumentPage.set(pageId, syncKey);
    mapping.documentPageOfSync.set(syncKey, pageId);
  };

  const bindClientPageTo = (mapping: Mapping, syncKey: string, clientPageKey: string): void => {
    mapping.syncOfClientPage.set(clientPageKey, syncKey);
    mapping.clientPageOfSync.set(syncKey, clientPageKey);
  };

  /**
   * The client's FILE in sync-key space. Every page and node it names gets a key.
   *
   * A node whose page the client did not report is DROPPED rather than given a
   * made-up page: the reconciler groups a parentless node by its page, and a
   * node pointing at a page nobody holds would be ranked against nothing. It
   * cannot happen through a well-formed client — a node is on a page by
   * construction — and dropping it is the reading that costs one node rather
   * than corrupting an order.
   */
  const clientStateFor = (
    mapping: Mapping,
    pages: readonly ObservedPage[],
    nodes: readonly ObservedNode[],
    observedAt: number,
  ): SyncFileState => {
    // Pages first, then two node passes: every node earns a key before any
    // parent is resolved, so a child that arrives before its parent finds one.
    for (const page of pages) bindClientPage(mapping, page.pageKey);
    for (const node of nodes) bindClient(mapping, node.nodeKey);
    return {
      observedAt,
      pages: pages.map((page) => ({
        pageKey: mapping.syncOfClientPage.get(page.pageKey)!,
        name: page.name,
        index: page.index,
      })),
      nodes: nodes.flatMap((node) => {
        const pageKey = mapping.syncOfClientPage.get(node.pageKey);
        if (pageKey === undefined) return [];
        return [
          {
            nodeKey: mapping.syncOfClient.get(node.nodeKey)!,
            pageKey,
            kind: node.kind,
            parentKey: node.parentKey === null ? null : (mapping.syncOfClient.get(node.parentKey) ?? null),
            index: node.index,
            properties: node.properties,
            // A component the client names but this file does not hold resolves
            // to `null`, which the reconciler reads as "an instance of nothing"
            // and cuts. That is the honest reading: we cannot carry what we
            // cannot name.
            ...(node.componentKey === undefined
              ? {}
              : {
                  componentKey:
                    node.componentKey === null ? null : (mapping.syncOfClient.get(node.componentKey) ?? null),
                }),
          },
        ];
      }),
    };
  };

  /**
   * Crystal's page in the same sync-key space, plus what its own read refused.
   *
   * A refused node earns a sync key like any other. Without one it could not be
   * named to the reconciler at all, and a node this side cannot describe still
   * has a counterpart over there that must not be deleted for it.
   */
  const documentStateFor = (mapping: Mapping): DocumentRead => {
    const read = options.document.read();
    for (const page of read.pages) bindDocumentPage(mapping, page.id);
    for (const node of read.nodes) bindDocument(mapping, node.id);
    for (const drop of read.dropped) bindDocument(mapping, drop.nodeId);
    return {
      pages: read.pages.map((page) => ({
        pageKey: mapping.syncOfDocumentPage.get(page.id)!,
        name: page.name,
        index: page.index,
      })),
      nodes: read.nodes.flatMap((node) => {
        // A node whose page this read did not report. It cannot happen through
        // the real port — `read()` walks the pages it returns, so every node it
        // yields names one of them — and it is left here as the defence it is:
        // inventing a page key would rank the node against nothing, and a
        // reconciler handed a node on a page nobody holds is worse than one
        // handed a node fewer. If a port ever DOES produce this, it is a port
        // that broke `SyncDocumentRead`'s own contract and the honest place to
        // notice is that port's own suite.
        const pageKey = mapping.syncOfDocumentPage.get(node.pageId);
        if (pageKey === undefined) return [];
        return [
          {
            nodeKey: mapping.syncOfDocument.get(node.id)!,
            pageKey,
            kind: node.kind,
            parentKey: node.parentId === null ? null : (mapping.syncOfDocument.get(node.parentId) ?? null),
            index: node.index,
            properties: node.properties,
            ...(node.componentId === undefined
              ? {}
              : {
                  componentKey:
                    node.componentId === null ? null : (mapping.syncOfDocument.get(node.componentId) ?? null),
                }),
          },
        ];
      }),
      unreadable: read.dropped.map((drop) => ({
        nodeKey: mapping.syncOfDocument.get(drop.nodeId)!,
        name: drop.name,
        kind: drop.kind,
        reason: drop.reason,
        detail: drop.detail,
      })),
      // A value refused on an element that DID cross. Named against the element
      // in the pairing's own key space, so the panel can show the two halves —
      // "these did not cross" and "these crossed without that" — apart.
      unreadableValues: read.nodes.flatMap((node) =>
        (node.unreadable ?? []).map((entry) => ({
          nodeKey: mapping.syncOfDocument.get(node.id)!,
          kind: node.kind,
          name: typeof node.properties.name === 'string' ? node.properties.name : '',
          property: entry.property,
          detail: entry.detail,
        })),
      ),
    };
  };

  /**
   * The baseline a pairing restored from the document starts its first pass
   * from — derived from what the record says each destination HELD.
   *
   * This is the one place the record is more than a status line, and the reason
   * it is worth keeping. After a restart there is no in-memory baseline: the two
   * sides report where they are, and a property they disagree about could have
   * been moved by either of them while Crystal was closed. Two clocks cannot
   * answer that — neither side can truthfully say when its page last changed
   * before anyone was listening — so guessing by time would revert somebody's
   * work about half the time.
   *
   * The record CAN answer it, per node:
   *
   * - Recorded SYNCHRONIZED means the two sides agreed about this node when
   *   Crystal closed, and Crystal has not run since — so the document still
   *   holds the agreed value, and any difference is the client's doing. The
   *   document's current state is therefore the honest baseline entry, and the
   *   client wins the difference.
   * - Recorded BEHIND means Crystal held a change this destination had not
   *   taken. The agreed value is older than what the document holds, so the
   *   document counts as moved and the client does not: the client's current
   *   state is the baseline entry, and the document wins.
   *
   * Only nodes BOTH sides currently hold get an entry, so existence is untouched
   * — nothing is deleted on the strength of a record, and nothing is dropped.
   */
  const resumeBaseline = (pairing: Pairing, client: SyncFileState): SyncBaseline => {
    const document = documentStateFor(pairing.mapping);
    const clientByKey = new Map(client.nodes.map((node) => [node.nodeKey, node]));
    const nodes: SyncNodeState[] = [];
    for (const node of document.nodes) {
      const counterpart = clientByKey.get(node.nodeKey);
      if (counterpart === undefined) continue;
      const nodeId = pairing.mapping.documentOfSync.get(node.nodeKey);
      const held = nodeId === undefined ? undefined : pairing.nodeSync.get(nodeId);
      if (held?.isSynchronized[pairing.target] !== true) {
        nodes.push(counterpart);
        continue;
      }
      nodes.push(
        pairing.seatOrderVersion < CURRENT_SEAT_ORDER_VERSION
          ? { ...node, pageKey: counterpart.pageKey, parentKey: counterpart.parentKey, index: counterpart.index }
          : node,
      );
    }

    // PAGES take the document's reading, always, and the difference from the
    // rule above is deliberate. The per-node record answers "did this node's
    // change reach the destination", and there is no per-page equivalent — a
    // page's two facts are its name and its order, and the record has never
    // carried either. So the honest baseline entry is the one thing both sides
    // are known to have had in common: that the page EXISTS on both. A name or
    // an order that differs after a restart is then a genuine simultaneous edit
    // and is settled by the clock, which is the same answer sync gives for a
    // property nobody recorded.
    //
    // Only pages BOTH sides hold get an entry, so existence is untouched:
    // nothing is deleted on the strength of a record.
    const clientPages = new Set(client.pages.map((page) => page.pageKey));
    const pages = document.pages.filter((page) => clientPages.has(page.pageKey));
    return { pages, nodes };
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
  /** Everything one side needs resolved for one node operation. */
  interface Translated {
    readonly target: string;
    readonly page: string;
    readonly parent: string | null;
    readonly after: string | null;
    readonly component: string | null;
  }

  const translate = <TOperation>(
    operations: readonly SyncOperation[],
    pageOperations: readonly SyncPageOperation[],
    idOf: ReadonlyMap<string, string>,
    pageIdOf: ReadonlyMap<string, string>,
    build: (operation: SyncOperation, resolved: Translated) => TOperation,
  ): TOperation[] => {
    const created = new Set(operations.flatMap((operation) => (operation.kind === 'create' ? [operation.nodeKey] : [])));
    const parentOf = (parentKey: string | null): { readonly parent: string | null } | null => {
      if (parentKey === null) return { parent: null };
      const known = idOf.get(parentKey);
      if (known !== undefined) return { parent: known };
      return created.has(parentKey) ? { parent: parentKey } : null;
    };
    // A page this same frame is about to CREATE has no id on that side yet, so
    // its `ref` — which is its sync key — travels instead, exactly as a parent's
    // does. Only a key that IS one of this frame's page creates falls through.
    const createdPages = new Set(
      pageOperations.flatMap((operation) => (operation.kind === 'create-page' ? [operation.pageKey] : [])),
    );
    const pageOf = (pageKey: string): string | undefined =>
      pageIdOf.get(pageKey) ?? (createdPages.has(pageKey) ? pageKey : undefined);

    return operations.flatMap((operation): TOperation[] => {
      // A key with no id on this side names a node that has gone between the
      // decision and the translation. Skipping it is not a silence: the
      // baseline only advances when there is nothing left to tell the client,
      // so the next report derives whatever is still outstanding again.
      const target = operation.kind === 'create' ? operation.nodeKey : idOf.get(operation.nodeKey);
      if (target === undefined) return [];
      if (operation.kind === 'delete' || operation.kind === 'update') {
        return [build(operation, { target, page: '', parent: null, after: null, component: null })];
      }
      // A page we cannot name on this side is the same class of miss as a
      // parent we cannot name: dropped and re-derived next pass, never guessed.
      const page = pageOf(operation.pageKey);
      if (page === undefined) return [];
      const parent = parentOf(operation.parentKey);
      if (parent === null) return [];
      // An anchor that does not resolve means "first": the neighbour we meant
      // is not on that side, so there is nothing to sit after.
      const after = operation.after === null ? null : (parentOf(operation.after)?.parent ?? null);
      const resolved = { target, page, parent: parent.parent, after };
      if (operation.kind !== 'create') return [build(operation, { ...resolved, component: null })];
      // The component, on the other hand, is NOT optional. A create that names
      // one we cannot resolve on this side would ask for an instance of nothing,
      // so it is dropped and re-derived next pass — the same rule the target and
      // the parent already follow, for the same reason.
      if (operation.componentKey === null) return [build(operation, { ...resolved, component: null })];
      const component = parentOf(operation.componentKey);
      if (component === null || component.parent === null) return [];
      return [build(operation, { ...resolved, component: component.parent })];
    });
  };

  /**
   * One page operation, in one side's own id space.
   *
   * ONE translator for both sides, like the node one beside it and for the same
   * reason: the two differ only in which dictionary they look in.
   *
   * A `create-page` is named by its sync key, which becomes the `ref` the side
   * reports back against. A `delete-page` / `rename-page` / `move-page` naming a
   * page this side does not hold is dropped and re-derived next pass.
   */
  const translatePages = <TOperation>(
    operations: readonly SyncPageOperation[],
    pageIdOf: ReadonlyMap<string, string>,
    build: (operation: SyncPageOperation, target: string, after: string | null) => TOperation,
  ): TOperation[] => {
    const created = new Set(
      operations.flatMap((operation) => (operation.kind === 'create-page' ? [operation.pageKey] : [])),
    );
    const anchorOf = (pageKey: string | null): string | null => {
      if (pageKey === null) return null;
      // An anchor that does not resolve means "first", exactly as a node's does.
      return pageIdOf.get(pageKey) ?? (created.has(pageKey) ? pageKey : null);
    };

    return operations.flatMap((operation): TOperation[] => {
      const target = operation.kind === 'create-page' ? operation.pageKey : pageIdOf.get(operation.pageKey);
      if (target === undefined) return [];
      const after = operation.kind === 'create-page' || operation.kind === 'move-page' ? anchorOf(operation.after) : null;
      return [build(operation, target, after)];
    });
  };

  const toDocumentOperations = (
    mapping: Mapping,
    operations: readonly SyncOperation[],
    pageOperations: readonly SyncPageOperation[],
  ): SyncDocumentOperation[] =>
    translate(
      operations,
      pageOperations,
      mapping.documentOfSync,
      mapping.documentPageOfSync,
      (operation, resolved): SyncDocumentOperation => {
        switch (operation.kind) {
          case 'create':
            return {
              kind: 'create',
              ref: resolved.target,
              nodeKind: operation.nodeKind,
              pageId: resolved.page,
              parentId: resolved.parent,
              after: resolved.after,
              componentId: resolved.component,
              properties: operation.properties,
            };
          case 'delete':
            return { kind: 'delete', nodeId: resolved.target };
          case 'place':
            return { kind: 'place', nodeId: resolved.target, pageId: resolved.page, parentId: resolved.parent, after: resolved.after };
          case 'update':
            return { kind: 'update', nodeId: resolved.target, properties: operation.properties };
        }
      },
    );

  const toDocumentPageOperations = (
    mapping: Mapping,
    operations: readonly SyncPageOperation[],
  ): SyncDocumentPageOperation[] =>
    translatePages(operations, mapping.documentPageOfSync, (operation, target, after): SyncDocumentPageOperation => {
      switch (operation.kind) {
        case 'create-page':
          return { kind: 'create-page', ref: target, name: operation.name, after };
        case 'delete-page':
          return { kind: 'delete-page', pageId: target };
        case 'rename-page':
          return { kind: 'rename-page', pageId: target, name: operation.name };
        case 'move-page':
          return { kind: 'move-page', pageId: target, after };
      }
    });

  const toClientOperations = (
    mapping: Mapping,
    operations: readonly SyncOperation[],
    pageOperations: readonly SyncPageOperation[],
  ): PageOperation[] =>
    translate(
      operations,
      pageOperations,
      mapping.clientOfSync,
      mapping.clientPageOfSync,
      (operation, resolved): PageOperation => {
        switch (operation.kind) {
          case 'create':
            return {
              kind: 'create',
              ref: resolved.target,
              nodeKind: operation.nodeKind,
              pageKey: resolved.page,
              parentKey: resolved.parent,
              after: resolved.after,
              componentKey: resolved.component,
              properties: operation.properties,
            };
          case 'delete':
            return { kind: 'delete', nodeKey: resolved.target };
          case 'place':
            return { kind: 'place', nodeKey: resolved.target, pageKey: resolved.page, parentKey: resolved.parent, after: resolved.after };
          case 'update':
            return { kind: 'update', nodeKey: resolved.target, properties: operation.properties };
        }
      },
    );

  const toClientPageOperations = (
    mapping: Mapping,
    operations: readonly SyncPageOperation[],
  ): FilePageOperation[] =>
    translatePages(operations, mapping.clientPageOfSync, (operation, target, after): FilePageOperation => {
      switch (operation.kind) {
        case 'create-page':
          return { kind: 'create-page', ref: target, name: operation.name, after };
        case 'delete-page':
          return { kind: 'delete-page', pageKey: target };
        case 'rename-page':
          return { kind: 'rename-page', pageKey: target, name: operation.name };
        case 'move-page':
          return { kind: 'move-page', pageKey: target, after };
      }
    });

  /**
   * Ask the client to make these changes.
   *
   * A pairing with nobody on it simply keeps them pending: the baseline has not
   * moved, so the next reconcile — after the client comes back and says where it
   * is — produces the same operations again.
   */
  const sendWrite = (
    pairing: Pairing,
    operations: readonly SyncOperation[],
    pageOperations: readonly SyncPageOperation[],
    phase: SyncWritePhase,
  ): void => {
    if (pairing.connectionId === null) return;
    const nodes = toClientOperations(pairing.mapping, operations, pageOperations);
    const pages = toClientPageOperations(pairing.mapping, pageOperations);
    // An EMPTY settle is worth sending when the last thing this client heard was
    // a live tick, and only then. It carries no change — the tick already put
    // the element where it ended up — and it carries the one fact the client
    // cannot work out for itself: that the hand has stopped, so what it has been
    // shown since the gesture began is now something a person should be able to
    // undo. Without it a drag that ended exactly where its last tick left it
    // would stay uncommitted in the far side's history for ever.
    const closingAGesture = phase === 'settle' && pairing.lastSentPhase === 'live';
    if (nodes.length === 0 && pages.length === 0 && !closingAGesture) return;
    pairing.lastSentPhase = phase;
    const frameId = nextHostFrameId();
    // Everything THIS FRAME asks to be created is a key we are now waiting to
    // hear about, recorded against the frame that asked. Two things follow, and
    // they are the whole reason the frame is the unit: nothing else may be
    // reported back against one of these keys, and no later pass asks for one of
    // them again before the client has had a chance to answer.
    awaitWrite(
      pairing.outstanding,
      frameId,
      nodes.flatMap((operation) => (operation.kind === 'create' ? [operation.ref] : [])),
      pages.flatMap((operation) => (operation.kind === 'create-page' ? [operation.ref] : [])),
    );
    const message = hostMessage('file.write', frameId, {
      fileKey: pairing.fileKey,
      phase,
      pages,
      operations: nodes,
    });
    // A write produced while ANSWERING a pair request must not overtake the
    // answer. The client only knows it is paired when `page.paired` arrives, so
    // a write that lands first describes a pairing it has never heard of and is
    // dropped — silently, and for good, because the client has no reason to ask
    // again. Held here and returned after the reply instead, in order.
    const holding = heldWrites.get(pairing);
    if (holding !== undefined) holding.push(message);
    else options.send(pairing.connectionId, message);
  };

  /**
   * Write this pairing's record into the document, if it says anything new.
   *
   * A document keeps its history, so a record written per pass would grow the
   * file for as long as anyone is editing. Two things are compared, and they are
   * compared separately because they change for different reasons.
   *
   * EVERYTHING BUT THE CLOCK — the mapping, the pause, and what each destination
   * holds — is written only when it differs. A pass that changes nothing (a
   * client re-reporting the page it already reported, a pause set twice) writes
   * nothing at all.
   *
   * THE CLOCK moves on every single edit, and would otherwise drag the whole
   * record into the document with it once per action. It is kept exact in
   * memory, where the tie-breaking happens, and persisted only coarsely: the
   * stored value exists to be read after a RESTART, and a second of drift there
   * cannot decide anything a restart did not already take longer than.
   */
  const persist = (pairing: Pairing): void => {
    // A pairing that has been UNPAIRED writes nothing, ever again.
    //
    // Not defensive: `onDocumentChanged` captures the pairing and queues a pass,
    // and a person who edits the canvas and then presses Unpair leaves that pass
    // in flight. It ends here, and without this line it puts the whole record
    // back — mapping, link and all — after `unpair` deleted it, so a restart
    // finds a pairing the designer ended. Unpairing has to be final on a busy
    // document as well as on a quiet one.
    if (pairings.get(pairing.pairingId) !== pairing) return;
    const record: StoredPairing = {
      version: STORED_PAIRING_VERSION,
      seatOrderVersion: pairing.seatOrderVersion,
      documentId: pairing.documentId,
      target: pairing.target,
      fileKey: pairing.fileKey,
      fileName: pairing.fileName,
      fileUrl: pairing.fileUrl,
      paused: pairing.paused,
      documentChangedAt: pairing.documentChangedAt,
      clientOfSync: Object.fromEntries(pairing.mapping.clientOfSync),
      documentOfSync: Object.fromEntries(pairing.mapping.documentOfSync),
      clientPageOfSync: Object.fromEntries(pairing.mapping.clientPageOfSync),
      documentPageOfSync: Object.fromEntries(pairing.mapping.documentPageOfSync),
      nodes: Object.fromEntries(pairing.nodeSync),
    };
    const { documentChangedAt, ...rest } = record;
    const serialized = JSON.stringify(rest);
    const drift = Math.abs(documentChangedAt - pairing.lastWrittenChangedAt);
    if (serialized === pairing.lastWritten && drift < PERSISTED_CLOCK_RESOLUTION_MS) return;
    pairing.lastWritten = serialized;
    pairing.lastWrittenChangedAt = documentChangedAt;
    options.records.write(pairing.pairingId, record);
  };

  /**
   * What each destination now holds of each node this pairing CARRIES.
   *
   * Derived from the pass that just ran, never accumulated: a node is behind
   * because an operation for it is outstanding, and it catches up because none
   * is. A node the boundary cut has no entry at all — it is not behind, it is
   * not carried, and it is already named in `rejected` with the reason.
   *
   * The timestamp says when a node's answer last CHANGED, so a node that has
   * been in agreement for an hour keeps saying since when rather than looking
   * as though it was only just checked.
   */
  const recordNodeSync = (
    pairing: Pairing,
    documentNodes: readonly SyncNodeState[],
    outstanding: readonly SyncOperation[],
    cut: ReadonlySet<string>,
  ): void => {
    const behind = new Set(outstanding.map((operation) => operation.nodeKey));
    const at = now();
    const next = new Map<string, NodeSyncState>();
    for (const node of documentNodes) {
      if (cut.has(node.nodeKey)) continue;
      const nodeId = pairing.mapping.documentOfSync.get(node.nodeKey);
      if (nodeId === undefined) continue;
      const held = !behind.has(node.nodeKey);
      const previous = pairing.nodeSync.get(nodeId);
      next.set(
        nodeId,
        previous !== undefined && previous.isSynchronized[pairing.target] === held
          ? previous
          : { isSynchronized: { ...previous?.isSynchronized, [pairing.target]: held }, syncedAt: at },
      );
    }
    pairing.nodeSync = next;
  };

  /**
   * Forget sync keys for nodes neither side holds any more.
   *
   * A node this side could not READ is still held — it is on the page, we simply
   * cannot describe it — so its key stays. Pruning it would forget the
   * correspondence, and the moment it became readable again the pairing would
   * treat it as a new node and duplicate it on the far side.
   */
  const prune = (
    pairing: Pairing,
    client: SyncFileState,
    document: DocumentRead,
  ): void => {
    const alive = new Set(
      [...client.nodes, ...document.nodes, ...document.unreadable].map((node) => node.nodeKey),
    );
    for (const syncKey of [...pairing.mapping.clientOfSync.keys(), ...pairing.mapping.documentOfSync.keys()]) {
      if (alive.has(syncKey)) continue;
      const clientKey = pairing.mapping.clientOfSync.get(syncKey);
      const nodeId = pairing.mapping.documentOfSync.get(syncKey);
      if (clientKey !== undefined) pairing.mapping.syncOfClient.delete(clientKey);
      if (nodeId !== undefined) pairing.mapping.syncOfDocument.delete(nodeId);
      pairing.mapping.clientOfSync.delete(syncKey);
      pairing.mapping.documentOfSync.delete(syncKey);
    }

    // Pages, the same way. A page key neither side holds any more names nothing,
    // and keeping it would make the record grow for the life of the pairing —
    // but a page a REFUSAL still names is kept, because the pairing goes on
    // saying that page did not cross and a forgotten key would leave the sentence
    // pointing at nothing.
    const refused = new Set(pairing.pageRefusals.map((refusal) => refusal.nodeKey));
    const alivePages = new Set([
      ...client.pages.map((page) => page.pageKey),
      ...document.pages.map((page) => page.pageKey),
      ...refused,
    ]);
    for (const syncKey of [...pairing.mapping.clientPageOfSync.keys(), ...pairing.mapping.documentPageOfSync.keys()]) {
      if (alivePages.has(syncKey)) continue;
      const clientPageKey = pairing.mapping.clientPageOfSync.get(syncKey);
      const pageId = pairing.mapping.documentPageOfSync.get(syncKey);
      if (clientPageKey !== undefined) pairing.mapping.syncOfClientPage.delete(clientPageKey);
      if (pageId !== undefined) pairing.mapping.syncOfDocumentPage.delete(pageId);
      pairing.mapping.clientPageOfSync.delete(syncKey);
      pairing.mapping.documentPageOfSync.delete(syncKey);
    }
  };

  /**
   * Stop asking for the creations that have used up their attempts, and NAME
   * them.
   *
   * The loud half of the runaway bound. Suppressing a create in flight keeps a
   * pairing from asking twice for something already on its way; it does nothing
   * about a create that is answered and still does not appear, which the next
   * pass derives again, and the one after that. Left alone the far side fills
   * with copies of one element until something breaks — a failure with nothing
   * in it for whoever hits it to read.
   *
   * So the attempts are counted, the count is bounded, and reaching the bound is
   * a CUT like any other: the element is named, the reason travels with it, and
   * both surfaces say so. See `./outstandingWrites` for why the number is an
   * operational claim rather than an opinion about whether the element could
   * cross.
   *
   * Worked out BEFORE the reconcile rather than after it, so that a PAGE this
   * pairing has given up on reaches `unavailablePages` in the same pass and cuts
   * its own content there, named. Recording it afterwards would leave everything
   * on that page merely pending for one more pass — and, if nothing else ever
   * changed, for good.
   *
   * A key is named only while this document still holds the thing it names. One
   * whose node has since been deleted here has nothing to cut and nobody to tell.
   */
  const abandonExhaustedCreates = (pairing: Pairing, document: DocumentRead): void => {
    for (const syncKey of pairing.outstanding.attempts.keys()) {
      if (!exhausted(pairing.outstanding, syncKey) || pairing.abandoned.has(syncKey)) continue;
      const detail = `asked for ${MAX_CREATE_ATTEMPTS} times and never appeared; sync has stopped asking`;
      const page = document.pages.find((entry) => entry.pageKey === syncKey);
      if (page !== undefined) {
        pairing.abandoned.set(syncKey, {
          nodeKey: syncKey,
          name: page.name,
          kind: SYNC_PAGE_KIND,
          reason: 'CreateAbandoned',
          detail,
        });
        continue;
      }
      const node = document.nodes.find((entry) => entry.nodeKey === syncKey);
      if (node === undefined) continue;
      const named = node.properties.name;
      pairing.abandoned.set(syncKey, {
        nodeKey: syncKey,
        name: typeof named === 'string' ? named : '',
        kind: node.kind,
        reason: 'CreateAbandoned',
        detail,
      });
    }
  };

  /**
   * The pages this pairing has given up asking for, in the reconciler's own
   * vocabulary.
   *
   * `UnavailablePage` is what that door means and it is exactly true here: the
   * page does not exist on the other side and is not going to be made there. The
   * abandonment is carried in the DETAIL, which is what a designer reads, so the
   * reconciler needs no word for a bound it has no part in.
   */
  const abandonedPages = (pairing: Pairing): SyncRejection[] =>
    [...pairing.abandoned.values()]
      .filter((cut) => cut.kind === SYNC_PAGE_KIND)
      .map((cut) => ({ ...cut, reason: 'UnavailablePage' as const }));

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
    clientState: SyncFileState | null,
    adopt?: PageAdoption,
  ): Promise<{ applied: number; rejected: RejectedNode[] }> => {
    // Three reasons to do nothing at all, and none of them is a filter applied
    // later.
    //
    // PAUSED is a deliberate stop: the point of it is to experiment in one tool
    // without polluting the other, so nothing may be applied here and nothing
    // may be sent there. The client's reports are still recorded, because they
    // are STATE — resuming reconciles the two pages as they are then, which is
    // why resuming is not a flush.
    //
    // NO CLIENT STATE is a pairing restored from the document whose client has
    // not come back. Treating that as an empty page would read as "the client
    // deleted everything", and the honest answer is that we have not heard.
    //
    // NOBODY HAS SAID THIS CLIENT MAY BE HERE is the press, and it is asked
    // HERE — at the funnel every carry comes through — rather than at the
    // callers, which is the whole of what this early-out is for.
    //
    // Asked at the callers it was a rule each of them had to remember, and what
    // that produced is worth keeping written down. Of the five routes here:
    // `handleState` asked. `syncSoon` asked on its ordinary route, where
    // `onDocumentChanged` gates it, and not through the live ticker, which
    // calls it directly and would go on ticking a gesture out at an unconfirmed
    // socket. `pairingPass` never asked and was safe by ACCIDENT of ordering —
    // both routes into it bind before they call, which is true today and is
    // nobody's stated invariant. And `handleWritten` and `resume` simply
    // carried: `file.written` is `file.state` wearing a different name and
    // applied a returning client's whole file, and pressing Resume ran a full
    // pass on a socket nobody had let back in.
    //
    // Asked here, none of that is something a sixth caller has to remember. It
    // is what carrying means.
    //
    // Asked of `pairing.connectionId` because that is the socket the carry
    // would go to and come from, and it is the socket whose presence a person
    // has or has not confirmed. A pairing outlives the connection it was made
    // on, so the thing needing confirmation is the socket that came back.
    //
    // The two inbound handlers ask the SAME predicate before they get here, and
    // that is not this rule said twice. This one stops the CARRY. Theirs stops
    // an unconfirmed caller's word being recorded as the pairing's memory of
    // the far side at all — `clientState`, the created-node bindings, the
    // discharge of outstanding writes — every one of which outlives the refusal
    // and would still be there after somebody eventually pressed.
    if (pairing.paused || clientState === null || awaitingPress(pairing, pairing.connectionId)) {
      persist(pairing);
      announcePairings();
      return { applied: 0, rejected: [...pairing.rejected] };
    }

    /**
     * Is either hand still moving?
     *
     * ONE bit for both sides, because everything this pass decides differently
     * about a gesture is decided the same way whichever side is making it: what
     * is applied here is a preview, what is sent there is a preview, the
     * baseline is not an agreement yet, and nothing is written into the record.
     * Two bits would let a pass be half of each.
     */
    const live = pairing.documentPhase === 'live' || pairing.clientPhase === 'live';
    const phase: SyncWritePhase = live ? 'live' : 'settle';

    // Whatever the CLIENT could not read is already a refusal, in the client's
    // own words. Re-deriving a reason for it here would put the wrong sentence
    // on the screen — "this kind cannot be created" for a gradient that simply
    // has no neutral reading.
    const droppedByClient: RejectedNode[] = pairing.droppedByClient.map((element) => ({ ...element }));
    // Crystal's own read has the same two answers the client's does: what it
    // could carry, and what it could not. The second goes to the reconciler as a
    // cut rather than being left out, so an angular gradient here loses one node
    // by name instead of stopping the pairing or deleting its counterpart.
    const document = documentStateFor(pairing.mapping);
    const { nodes: documentNodes, unreadable, unreadableValues } = document;
    // Replaced on every pass, never accumulated: a value stops being refused
    // because it changed, not because time passed. The client's half is fed the
    // same way, from its own reports.
    pairing.unreadableByDocument = unreadableValues;
    // Before the reconcile, so a page this pairing has stopped asking for cuts
    // its own content in this pass rather than the next one.
    abandonExhaustedCreates(pairing, document);
    const result = reconcile({
      baseline: pairing.baseline,
      client: clientState,
      // When this document last MOVED, not when it was last read. A read time is
      // always "now", which would win every simultaneous-edit tie for Crystal
      // whether or not Crystal was the later hand.
      document: { observedAt: pairing.documentChangedAt, pages: document.pages, nodes: documentNodes },
      boundary: pairing.boundary,
      unreadable,
      // A page the client has already refused is not asked for again until
      // something new happens — and, unlike a node refusal, it CUTS: everything
      // on that page is named as not crossing rather than derived and dropped.
      // Beside those, the pages this pairing has stopped asking for on its own
      // account: two different facts — what the client refused, and what we gave
      // up on — with the same consequence for the content on the page.
      unavailablePages: [...pairing.pageRefusals, ...abandonedPages(pairing)],
      ...(adopt === undefined ? {} : { adopt }),
    });

    const documentPageOperations = toDocumentPageOperations(pairing.mapping, result.documentPages);
    const documentOperations = toDocumentOperations(pairing.mapping, result.document, result.documentPages);
    // A settle with nothing to apply still has work to do when the pass before
    // it was live: the port is holding a preview it has to put back, and a
    // gesture that was undone or cancelled on the far side ends exactly there —
    // no operations, and a document that must not keep the last tick.
    const settlingAPreview = phase === 'settle' && pairing.appliedPhase === 'live';
    if (documentPageOperations.length > 0 || documentOperations.length > 0 || settlingAPreview) {
      pairing.applyingForClient = true;
      let created;
      try {
        created = await options.document.applyOperations(
          SYNC_UNDO_LABEL,
          documentPageOperations,
          documentOperations,
          phase,
        );
      } finally {
        pairing.applyingForClient = false;
      }
      pairing.appliedPhase = phase;
      // The correspondence exists from this moment, and it exists because we
      // built it — never because two nodes, or two pages, looked alike.
      for (const entry of created.pages) bindDocumentPageTo(pairing.mapping, entry.ref, entry.pageId);
      for (const entry of created.nodes) bindDocumentTo(pairing.mapping, entry.ref, entry.nodeId);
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
    //
    // Pages count here exactly as nodes do: a page we have asked for and not
    // heard about is something still to tell the client, so the baseline waits.
    //
    // A pass taken while the CLIENT is mid-gesture never advances it, and the
    // asymmetry with this document's own gesture is the point rather than an
    // oversight. What we have PREVIEWED OUT is something the far side was told
    // and applied, so the two really do share it — banking it is what stops the
    // far side reporting our own preview back as its news, which is how a
    // cancelled drag in Crystal used to be adopted FROM figma. What the client
    // is previewing IN is a picture of a pointer that has already moved on, and
    // banking that would tell the settle the two sides had agreed on a value
    // neither of them has finished choosing — leaving the one tracked write of
    // the gesture with nothing to say.
    //
    // The port keeps its side of it: a node it is previewing on the client's
    // behalf is READ as it was before the preview, so nothing in this pass ever
    // sees the picture and mistakes it for the document.
    // A node the client already refused is not asked again until something new
    // happens. It stays pending, so the product can say the two pages are not
    // equal rather than showing a silence that looks like agreement.
    // Three suppressions, and each answers a different question. A node the
    // client REFUSED is not asked for again until something new happens, or the
    // pairing never goes quiet. A node already IN FLIGHT is not asked for twice,
    // because a pass runs on every document change and the baseline cannot
    // advance until the client answers — see `./outstandingWrites`. A node this
    // pairing has GIVEN UP on is not asked for at all, and unlike the other two
    // that is a cut rather than a wait, so it is named.
    const allowed = result.client.filter(
      (operation) =>
        !pairing.refusedByClient.has(operation.nodeKey) &&
        !(operation.kind === 'create' && awaitingNode(pairing.outstanding, operation.nodeKey)) &&
        !(operation.kind === 'create' && pairing.abandoned.has(operation.nodeKey)),
    );
    // An operation whose NEIGHBOUR is a create still in flight waits for it.
    //
    // The anchor's own fallback rule is that an anchor which does not resolve
    // means "first" — right when the neighbour was CUT, because there is
    // genuinely nothing on that side to sit after, and wrong when it is a create
    // the far side simply has not answered yet. The element would land at the
    // front of the list and STAY there: each side then records its own order as
    // what the two agreed on, and nothing ever notices they differ.
    //
    // This only became reachable when the wait started surviving a document
    // change. Before that, an edit made while a create was outstanding re-derived
    // that create into the same frame, where its `ref` resolved — so the order
    // came out right and the far side got two of the element. The order was
    // never being kept; it was being bought with a duplicate.
    //
    // Deferring costs one round trip and nothing else: the operation is derived
    // again on the pass after the answer, with a neighbour it can name. It is
    // the rule the PARENT already follows one layer down, where `translate`
    // drops an operation whose parent it cannot resolve on that side.
    const madeInThisFrame = new Set(
      allowed.flatMap((operation) => (operation.kind === 'create' ? [operation.nodeKey] : [])),
    );
    const anchoredOnAWait = (after: string | null): boolean =>
      after !== null && !madeInThisFrame.has(after) && awaitingNode(pairing.outstanding, after);
    const askable = allowed.filter((operation) =>
      operation.kind === 'create' || operation.kind === 'place' ? !anchoredOnAWait(operation.after) : true,
    );
    const askablePages = result.clientPages.filter(
      (operation) =>
        !(operation.kind === 'create-page' && awaitingPage(pairing.outstanding, operation.pageKey)) &&
        !(operation.kind === 'create-page' && pairing.abandoned.has(operation.pageKey)),
    );
    sendWrite(pairing, askable, askablePages, phase);
    if (result.client.length === 0 && result.clientPages.length === 0 && pairing.clientPhase !== 'live') {
      pairing.baseline = result.baseline;
    }
    pairing.pendingClientOperations = result.client;

    const rejected = [
      ...droppedByClient,
      ...result.rejected.map((rejection): RejectedNode => ({
        // Named in the CLIENT's own id space when it has one, so a designer
        // looking at the plugin can find the element being talked about. A PAGE
        // cut is looked up in the page space for the same reason.
        nodeKey:
          rejection.kind === SYNC_PAGE_KIND
            ? (pairing.mapping.clientPageOfSync.get(rejection.nodeKey) ?? rejection.nodeKey)
            : (pairing.mapping.clientOfSync.get(rejection.nodeKey) ?? rejection.nodeKey),
        name: rejection.name,
        kind: rejection.kind,
        reason: rejection.reason,
        detail: rejection.detail,
      })),
      // Elements this pairing has stopped asking for. PAGES are deliberately
      // absent from this join: they went to the reconciler through
      // `unavailablePages`, so they are already in `result.rejected` above,
      // named ahead of the content they took with them. Adding them here would
      // say the same loss twice on the one surface a designer reads.
      ...[...pairing.abandoned.values()].filter((cut) => cut.kind !== SYNC_PAGE_KIND),
    ];
    pairing.rejected = rejected;
    prune(pairing, clientState, document);
    // Against the document as this pass FOUND it. Anything this pass just built
    // or removed lands in the record on the very next one, because applying to
    // the document is itself a document change and the observer answers it.
    recordNodeSync(
      pairing,
      documentNodes,
      result.client,
      new Set(result.rejected.map((rejection) => rejection.nodeKey)),
    );
    // A live pass writes NOTHING into the document. The record says what the two
    // sides have settled — which node each destination holds, and when this
    // document last moved — and a preview has settled nothing. Writing one would
    // also put the record into the document twice a second for as long as
    // somebody is dragging, into a file that keeps its history.
    if (!live) persist(pairing);
    // Every pass ends here, in both directions, so this is the one place a cut
    // computed mid-session can reach a surface without anyone asking for it.
    announcePairings();

    return { applied: documentOperations.length + documentPageOperations.length, rejected };
  };

  /**
   * Stop remembering what the client REFUSED — both halves of it.
   *
   * The set is what stops the same operation being asked for again; the list
   * beside it is what a person reads. They answer the same question, so they go
   * quiet together: a panel still naming a refusal the session has already
   * decided to retry is reporting something that is no longer true, which is the
   * dishonest status this whole feature refuses.
   *
   * **What the client has not yet ANSWERED does not belong here, and putting it
   * back would restore a defect rather than a behaviour.** A refusal goes quiet
   * because a fresh hand on either document is a fresh reason to try; an
   * outstanding write goes quiet because its answer arrived. This function runs
   * on EVERY document change, so folding the second into the first meant the
   * duplication guard was erased by the ordinary event it exists to survive —
   * one nudged rectangle during a first-pairing merge, and the whole outbound
   * half went out again. See `./outstandingWrites`.
   */
  const forgetRefusals = (pairing: Pairing): void => {
    pairing.refusedByClient.clear();
    pairing.writeRefusals = [];
    // Page refusals go quiet with the rest, and it matters more here: a page
    // refusal cuts a whole page's content, so leaving one standing after
    // somebody has plainly changed something would go on naming a loss the
    // pairing has already decided to retry. A designer who deletes a page to
    // make room gets that room on the next pass.
    pairing.pageRefusals = [];
  };

  /**
   * The client is starting over and will report its whole file.
   *
   * The one event that legitimately discharges every outstanding write at once,
   * because after it there is no frame left for an answer to correlate with:
   * whatever did not land is derived again from the file the client is about to
   * present. A connection closing, and a client pairing or returning, are the
   * whole of the list — a local document change is emphatically not on it.
   *
   * What has been GIVEN UP on goes too, and for the same reason rather than a
   * softer one: a fresh client and a fresh whole-file report are a genuinely new
   * attempt, not the thirty-third repeat of an old one.
   */
  const forgetOutstandingWrites = (pairing: Pairing): void => {
    forgetOutstanding(pairing.outstanding);
    pairing.abandoned.clear();
  };

  /**
   * Run one pass for this pairing, now, without anybody waiting for the answer.
   *
   * Through the same queue as an inbound frame, so a change we are still
   * applying cannot be reconciled against the state it is about to leave.
   *
   * A failure here has nowhere to be reported — nobody asked for this pass —
   * but it is not lost either: the baseline only advances on success, so the
   * next change or the client's next report derives the same operations again.
   */
  const syncSoon = (pairing: Pairing): void => {
    const sessionToken = pairing.sessionToken;
    if (sessionToken === null) return;
    void serialize(sessionToken, async () => {
      await syncPairing(pairing, pairing.clientState);
    }).catch(() => undefined);
  };

  /**
   * Ask for a pass, at the rate a gesture allows.
   *
   * While this document's own hand is moving, a pass reads the document AS IT IS
   * BEING DRAWN, so a pass triggered by the answer to the previous pass reads a
   * pointer that has moved again: write, acknowledge, read, write, as fast as
   * the socket goes. The ticker is what turns that into a rate — one pass per
   * {@link LIVE_TICK_INTERVAL_MS} — and the rate is the whole feature.
   *
   * When the hand is still there is nothing to pace: an ordinary edit is one
   * event and the pass runs immediately, exactly as it always has.
   */
  const scheduleSync = (pairing: Pairing): void => {
    if (pairing.documentPhase === 'live') pairing.liveTicker.announce();
    else syncSoon(pairing);
  };

  /**
   * One pairing's tick, built before the pairing it belongs to exists.
   *
   * It finds its pairing by id rather than holding it, which also settles what a
   * tick that fires after `unpair` does: it finds nothing and does nothing,
   * rather than reviving a correspondence a person ended.
   */
  const liveTickerFor = (pairingId: string): LiveTicker =>
    createLiveTicker({
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      tickMs: liveTickMs,
      tick: () => {
        const pairing = pairings.get(pairingId);
        if (pairing !== undefined) syncSoon(pairing);
      },
    });

  /**
   * Stop carrying a gesture nobody will ever finish.
   *
   * Called when a pairing loses the only thing that could tell it the hand
   * stopped: the connection dropped, or a person paused or unpaired. Whatever
   * this document was previewing on the far side's behalf goes back, because a
   * preview is not on the undo stack and nothing here is going to complete it.
   *
   * Deliberately unconditional. Working out whether there was a preview is the
   * port's business, and asking first would be a second opinion about it.
   */
  const abandonGesture = (pairing: Pairing): void => {
    pairing.liveTicker.cancel();
    pairing.documentPhase = DEFAULT_WRITE_PHASE;
    // The last thing a client mid-gesture told us was a PREVIEW, and a preview
    // is not a state to reconcile against. Forgetting it is the same answer the
    // session already gives a pairing whose client has not come back — "we have
    // not heard" — and it is the honest one here: putting the preview back and
    // then reading a half-finished drag out of the client's last report would
    // apply the very gesture that was just abandoned.
    if (pairing.clientPhase === 'live') pairing.clientState = null;
    pairing.clientPhase = DEFAULT_WRITE_PHASE;
    // Nothing outstanding to close: whatever this client was last told, it is
    // not talking to us now, and a client that comes back reports its whole file
    // rather than picking a gesture up where it left off.
    pairing.lastSentPhase = DEFAULT_WRITE_PHASE;
    if (pairing.appliedPhase === 'live') {
      options.document.abandonLive();
      pairing.appliedPhase = DEFAULT_WRITE_PHASE;
    }
  };

  /**
   * Crystal's own document moved, or the hand moving it did. Nothing asked us;
   * we noticed.
   *
   * The two are genuinely different events and the port tells them apart: a
   * committed change is `'settle'` by construction, and a gesture in progress is
   * `'live'` — including the moment it ENDS, committed or cancelled, which is
   * reported as `'settle'` so a gesture that was abandoned is not left showing
   * on the far side for ever.
   */
  const onDocumentChanged = (pairingId: string, phase: SyncWritePhase): void => {
    const pairing = pairings.get(pairingId);
    if (pairing === undefined) return;
    // See `applyingForClient`: a change this pairing is making on the client's
    // behalf is the CLIENT's hand, not this document's, and counting it would
    // let a preview beat the gesture it is a preview of.
    if (!pairing.applyingForClient) pairing.documentChangedAt = now();
    const wasLive = pairing.documentPhase === 'live';
    pairing.documentPhase = phase;
    // A settle supersedes a tick that has not fired: the pass is about to run
    // anyway, and it will read a state nothing is moving away from.
    if (phase === 'settle' && wasLive) pairing.liveTicker.cancel();
    // A fresh hand on this page is a fresh reason to try: whatever the client
    // refused last time, it is asked once more.
    forgetRefusals(pairing);

    // Nobody to reconcile with — a paused pairing, or one restored from the
    // document whose client has not come back. The page still MOVED, and that
    // has to be written down: reopening with a change time of "now" would make
    // Crystal the later hand in every tie it had no part in. A preview is not
    // such a move, so it is not written.
    // Nobody to reconcile with, OR nobody has said this client may be here yet.
    //
    // The last of those is the press, and it has to hold in THIS direction too.
    // A client whose socket dropped and came back on its stored token is rebound
    // by `open` before it has said a word, so without this a pairing waiting on
    // a person would go on pushing this document's every edit at it — the
    // consent enforced only by the far side choosing to drop what it is sent,
    // which is the one place this package never puts a rule. An unconfirmed
    // pairing carries nothing, exactly as a paused one does.
    //
    // Asked of the connection the write would GO to, which is the one whose
    // presence a person has or has not confirmed. A client that says nothing at
    // all is the case this must cover: it creates no question, so a rule reading
    // only the standing questions would push this document's every edit at a
    // socket nobody let back in.
    if (
      pairing.sessionToken === null
      || pairing.paused
      || pairing.clientState === null
      || awaitingPress(pairing, pairing.connectionId)
    ) {
      if (phase === 'settle') persist(pairing);
      return;
    }

    scheduleSync(pairing);
  };

  /**
   * What the client's own read lost, in the client's own words.
   *
   * Both halves together, on every report that carries a page, because they are
   * one answer to one question and a site that recorded only one of them would
   * leave the other showing whatever it said last. `unreadable` is optional on
   * the wire — a client built before it existed reports none, which is true of
   * it — and that normalization belongs here rather than at each caller.
   */
  const noteClientLosses = (
    pairing: Pairing,
    body: { readonly dropped: readonly DroppedElement[]; readonly unreadable?: readonly UnreadableValue[] },
  ): void => {
    pairing.droppedByClient = body.dropped;
    pairing.unreadableByClient = body.unreadable ?? [];
  };

  /**
   * What the client said about the pages it could not change, split by what the
   * answer MEANS.
   *
   * A refused page-CREATE is a page that does not exist over there and cannot be
   * made, so its content cannot cross either: it is cut, and everything on it is
   * cut with it. A refused DELETE, RENAME or MOVE is nothing of the sort — the
   * page is right there on both sides, and one change to it did not land. Cutting
   * its content for that would destroy the pairing's grip on a whole page over a
   * rename, which is worse than the loss it was reporting.
   *
   * The two are told apart by a fact already on the frame rather than by a new
   * field: a page the client still REPORTS is a page it still holds, so it cannot
   * be one that could not be made. A create's `pageKey` is the `ref` we sent —
   * which IS the sync key — and no reported page carries it.
   *
   * The client's own words are kept either way: it is the only side that knows
   * whether the file is out of pages or its document refused for some other
   * reason, and re-deriving a reason here would put the wrong sentence on screen.
   */
  /**
   * Has the cut list moved since this client was last told it?
   *
   * Records the answer as it gives it, so two callers in a row cannot both
   * decide it is news. Serialized rather than compared field by field because
   * the whole list is the fact — an element leaving it matters as much as one
   * arriving.
   */
  const cutListIsNews = (pairing: Pairing): boolean => {
    const told = JSON.stringify(pairing.rejected);
    if (told === pairing.lastToldRejected) return false;
    pairing.lastToldRejected = told;
    return true;
  };

  const notePageRefusals = (
    pairing: Pairing,
    refused: readonly RejectedPage[],
    reportedPages: readonly ObservedPage[],
  ): { readonly unavailable: SyncRejection[]; readonly unchanged: RejectedNode[] } => {
    const held = new Set(reportedPages.map((page) => page.pageKey));
    const unavailable: SyncRejection[] = [];
    const unchanged: RejectedNode[] = [];
    for (const refusal of refused) {
      const key = pairing.mapping.syncOfClientPage.get(refusal.pageKey) ?? refusal.pageKey;
      if (held.has(refusal.pageKey)) {
        // The page is still there; a change to it is what failed. Reported
        // through the same channel a refused node write is, so a designer reads
        // one list of "asked for, could not be applied over there".
        unchanged.push({
          nodeKey: key,
          name: refusal.name,
          kind: SYNC_PAGE_KIND,
          reason: 'WriteRefused',
          detail: refusal.detail,
        });
        continue;
      }
      unavailable.push({
        nodeKey: key,
        name: refusal.name,
        kind: SYNC_PAGE_KIND,
        reason: 'UnavailablePage',
        detail: refusal.detail,
      });
    }
    return { unavailable, unchanged };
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

  /** The same count for PAGES: one counterpart on each side, not one key minted. */
  const carriedPageCount = (mapping: Mapping): number =>
    [...mapping.clientPageOfSync.keys()].filter((syncKey) => mapping.documentPageOfSync.has(syncKey)).length;

  /** Every pairing as the product surfaces it. One place, so a push and a poll agree. */
  const snapshot = (): readonly CanvasSyncPairingStatus[] =>
    [...pairings.values()].map((pairing) => {
      const held = [...pairing.nodeSync.values()];
      const behind = held.filter((state) => state.isSynchronized[pairing.target] !== true);
      return {
        pairingId: pairing.pairingId,
        target: pairing.target,
        sessionToken: pairing.sessionToken,
        fileKey: pairing.fileKey,
        fileName: pairing.fileName,
        // Checked again on the way out. The stored value is one this side wrote,
        // but the document it lives in synchronizes to everyone who can open it,
        // so "we wrote it" and "we read it" are different claims.
        fileLink: storedFileLink(pairing.target, pairing.fileUrl),
        documentId: pairing.documentId,
        mappedNodes: carriedCount(pairing.mapping),
        mappedPages: carriedPageCount(pairing.mapping),
        // The same field the reverse direction sends on, so what the product
        // shows and where a frame goes cannot disagree.
        connected: pairing.connectionId !== null,
        paused: pairing.paused,
        // The same predicate `syncPairing` turns the carry on, so what a person
        // is shown and what actually crosses cannot come to disagree. A panel
        // deriving this for itself from the standing questions would miss the
        // window before a client has asked — which is the window the whole
        // guard exists for.
        awaitingPress: awaitingPress(pairing, pairing.connectionId),
        unsynchronizedNodes: behind.length,
        // Claimed only when there is nothing outstanding. A time attached to a
        // pairing that is still behind would read as "up to date as of then",
        // which is the one thing it is not.
        synchronizedAt:
          behind.length > 0 || held.length === 0
            ? null
            : held.reduce((latest, state) => Math.max(latest, state.syncedAt), 0),
        rejected: pairing.rejected,
        cutProperties: pairing.cutProperties,
        // Both sides' refusals, in one list. A designer asking "why is that
        // frame missing its layout" does not care which end could not describe
        // it, and two lists side by side would make them read both to find out.
        unreadableValues: [...pairing.unreadableByClient, ...pairing.unreadableByDocument],
        pendingClientOperations: pairing.pendingClientOperations,
        writeRefusals: pairing.writeRefusals,
        adoption: pairing.adoption,
      };
    });

  /** Tell whoever is showing the pairings that they have moved. */
  const announcePairings = (): void => options.onPairingsChanged?.(snapshot());

  /** Every first pairing waiting on a person here, as the product surfaces it. */
  const proposalSnapshot = (): readonly CanvasSyncProposal[] =>
    [...proposals.values()].map((proposal) => ({
      proposalId: proposal.proposalId,
      target: proposal.target,
      fileKey: proposal.fileKey,
      fileName: proposal.fileName,
      documentId: proposal.documentId,
      documentName: proposal.documentName,
      requested: proposal.requested,
      plans: proposal.plans,
      refusal: proposal.refusal,
    }));

  const announceProposals = (): void => options.onAdoptionProposed?.(proposalSnapshot());

  /** Every client waiting to come back, as the product surfaces it. */
  const returnSnapshot = (): readonly CanvasSyncReturnRequest[] =>
    [...returns.values()].map((request) => ({
      requestId: request.requestId,
      pairingId: request.pairingId,
      target: request.target,
      fileName: request.fileName,
      documentName: request.documentName,
      refusal: request.refusal,
    }));

  const announceReturns = (): void => options.onReturnRequested?.(returnSnapshot());

  /**
   * This press did nothing, and here is why — said to BOTH sides.
   *
   * The question STAYS, exactly as `refuseDecision` keeps an adoption standing:
   * nothing was bound when it was asked and nothing was bound now, so pressing
   * again once the situation has changed is a real recovery rather than a retry
   * of something that already happened.
   *
   * But the client is told as well, and that half is not optional. It is sitting
   * on "waiting for somebody in Crystal", with no timeout and no other exit,
   * while a person over here reads a sentence it cannot see — which is this
   * feature's own never-silent rule failing on the one screen where somebody is
   * deciding. It is told through `NotReconnectable`, whose meaning is exactly
   * this ("Crystal will not act on a return; take the ordinary route"), and in
   * Crystal's own words rather than a sentence the client invents, so the two
   * surfaces cannot come to describe one refusal in two ways.
   *
   * A person who then fixes the situation and presses again still reaches the
   * client: `resumePairing` answers under the original correlation id, and a
   * client that has gone back to offering the ordinary route takes `file.paired`
   * as the pairing it is.
   */
  const refuseReturn = (request: PendingReturn, refusal: string): void => {
    request.refusal = refusal;
    announceReturns();
    const connectionId = connectionFor(request.sessionToken);
    if (connectionId === null) return;
    options.send(
      connectionId,
      hostMessage('session.error', request.correlationId, { code: 'NotReconnectable', message: refusal }),
    );
  };

  /**
   * Drop every return question about ONE pairing, and say whether any went.
   *
   * Reports rather than announces, for the reason `dropProposalsFor` gives: one
   * caller replaces what it removed in the same breath, and announcing in
   * between would push out a state that never existed.
   */
  const dropReturnsFor = (pairingId: string): boolean => {
    let dropped = false;
    for (const [requestId, request] of returns) {
      if (request.pairingId !== pairingId) continue;
      returns.delete(requestId);
      dropped = true;
    }
    return dropped;
  };

  /** Is a person being asked, right now, whether this pairing may be rebound? */
  const awaitingReturn = (pairingId: string): boolean => {
    for (const request of returns.values()) {
      if (request.pairingId === pairingId) return true;
    }
    return false;
  };

  /**
   * Is this pairing waiting on a press before anything may cross it?
   *
   * The condition the press turns on. It is asked in three places and each of
   * them is a different act, which is worth being exact about — an earlier
   * version of this docblock claimed the gate was "asked in one place" while
   * two of the five routes into `syncPairing` reached it without asking at all,
   * and a claim written beside code the code contradicts is worse than no claim.
   *
   * - {@link syncPairing} is THE gate on the carry, in both directions. Every
   *   route by which content moves — an inbound frame, a change made here, a
   *   live tick, a press on Resume — ends up in that one function, so the rule
   *   is inherited rather than remembered. That is the site this predicate
   *   exists for, and the other two are about something else.
   * - {@link handleState} and {@link handleWritten} ask it before they record
   *   anything, and refuse the frame. Not the carry: what they are stopping is
   *   an unconfirmed caller writing itself into the pairing's memory of the far
   *   side, which the carry gate downstream cannot undo. Refusing rather than
   *   dropping is the other half — a client told nothing sits reporting into
   *   silence believing it is synchronised.
   * - {@link snapshot} reports it, so the one surface a person reads does not
   *   say "connected" about a pairing across which nothing can cross.
   *
   * The press guards a DOOR — `session.reconnect` and the resuming half of
   * `file.pair` — and the traffic does not use the door. `open` re-attaches a
   * returning socket before the client has said a word: the pairing kept its
   * token because `close` does not clear it, and it kept its memory of the
   * client's file too. So a client that reconnects and simply starts talking is
   * already, as far as everything downstream is concerned, the client that
   * paired. Gating the carry on a QUESTION standing does not cover that, because
   * a client that never asks never creates one — and it is worth being precise
   * about why the two conditions below are both here rather than one:
   *
   * - `awaitingReturn` is "a person is being asked about this pairing right
   *   now". It holds while a question stands whatever the connection did to get
   *   here, including a connection that redeemed a code and then asked anyway.
   * - `resumedConnections` is "this connection got in on a stored token and
   *   nobody has said it may be here". It holds from the moment the socket
   *   returns — before any frame, which is the window the first condition cannot
   *   see — and it keeps holding through a refusal, because being refused is not
   *   being confirmed.
   *
   * Neither implies the other, and a pairing is unconfirmed if EITHER does. The
   * consequence worth stating: a client cannot switch this off by sending a
   * frame that gets refused. Nothing a caller can send removes it, because the
   * only thing that does is a person, at `bindToken`.
   */
  const awaitingPress = (pairing: Pairing, connectionId: string | null): boolean =>
    awaitingReturn(pairing.pairingId)
    || (connectionId !== null && resumedConnections.has(connectionId));

  /**
   * The press, said to the client that ran into it.
   *
   * Written once and used by both frames that carry a file, because the two
   * frames run into the SAME wall for the same reason and a person reading the
   * plugin should get one sentence rather than two that drifted apart. The
   * sentence has three jobs: it says nothing was applied, it says why, and it
   * names the route back in — which is what keeps a refusal from reading as a
   * failure the client should retry its way out of.
   *
   * `NotReconnectable` is an existing code whose meaning is exactly this, so no
   * client frame kind and no error code is added to say it.
   */
  const refuseUntilPressed = (correlationId: string): HostMessage[] =>
    error(
      correlationId,
      'NotReconnectable',
      'Nothing has been applied. Somebody in Crystal is asked before this pairing is rebound — ask to return to it, and nothing crosses in either direction until they have pressed.',
    );

  /**
   * A frame that PAIRS answers any question standing about that pairing.
   *
   * Said in one place because it is one rule reached from two commitment points
   * — a resume and a first pairing — and because WHERE it is said is the whole
   * of the fix: it must run after every refusal, never before one. A question
   * dropped on the way to a refusal takes away the press a person was about to
   * give, and the carry would resume on a frame that was turned away.
   */
  const returnsAnsweredByPairing = (pairingId: string): void => {
    if (dropReturnsFor(pairingId)) announceReturns();
  };

  /** Drop every return asked on behalf of a connection that has gone. */
  const forgetReturnsOf = (sessionToken: string): void => {
    let dropped = false;
    for (const [requestId, request] of returns) {
      if (request.sessionToken !== sessionToken) continue;
      returns.delete(requestId);
      dropped = true;
    }
    if (dropped) announceReturns();
  };

  /**
   * This answer did nothing, and here is why — said to the person who gave it.
   *
   * The question STAYS. Nothing was written when it was asked and nothing was
   * written now, so every other answer on that panel is still available and
   * still means what it did; taking the question away would leave a person who
   * pressed one button unable to press any of the others.
   */
  const refuseDecision = (proposal: PendingProposal, refusal: string): void => {
    proposal.refusal = refusal;
    announceProposals();
  };

  /**
   * Drop every question about ONE pairing, and say whether any went.
   *
   * There is at most one question per pairing at a time, and both things that
   * end one land here. A pairing that has now HAPPENED answers its own question,
   * which is exactly what the consent round trip produces: Crystal asks the
   * client to choose a mode, the client sends an ordinary `file.pair` naming it,
   * and that pairs. And a client that asks AGAIN — because its person chose
   * differently — replaces the question rather than adding a second one built on
   * a snapshot of a file that has since moved.
   *
   * It reports rather than announces, because one caller replaces what it
   * removed in the same breath and announcing in between would push out a state
   * that never existed.
   */
  const dropProposalsFor = (pairingId: string): boolean => {
    let dropped = false;
    for (const [proposalId, proposal] of proposals) {
      if (proposal.pairingId !== pairingId) continue;
      proposals.delete(proposalId);
      dropped = true;
    }
    return dropped;
  };

  /** Drop every question asked on behalf of a connection that has gone. */
  const forgetProposalsOf = (sessionToken: string): void => {
    let dropped = false;
    for (const [proposalId, proposal] of proposals) {
      if (proposal.sessionToken !== sessionToken) continue;
      proposals.delete(proposalId);
      dropped = true;
    }
    if (dropped) announceProposals();
  };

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
    // Page changes are said in the same breath as the properties, because a
    // designer does not sort losses by which layer refused them: a pairing that
    // cannot carry a page is one where making a page will not travel. The label
    // comes from `SYNC_PAGE_STRUCTURE` rather than a second table here, so the
    // name a designer reads and the name `describeVerdict` renders into the
    // detail cannot come to disagree.
    ...(Object.keys(SYNC_PAGE_STRUCTURE) as SyncPageChange[]).flatMap((change) => {
      const verdict = boundary.pages(change);
      return verdict.carried ? [] : [{ property: SYNC_PAGE_STRUCTURE[change].label, detail: describeVerdict(verdict) }];
    }),
    ...(Object.keys(STRUCTURE_NAMES) as SyncStructuralChange[]).flatMap((change) => {
      const verdict = boundary.structure(change);
      return verdict.carried ? [] : [{ property: STRUCTURE_NAMES[change], detail: describeVerdict(verdict) }];
    }),
    ...[...SYNC_CUT_CAPABILITY_DECISIONS.values()].flatMap((decision) =>
      decision.audience === 'surface'
        ? [{ property: decision.label, detail: decision.reason }]
        : [],
    ),
  ];

  /**
   * Run one pairing pass, keeping back whatever it wants to write.
   *
   * The client only knows it is paired once `page.paired` arrives, so a write
   * that overtook the answer would describe a pairing it has never heard of and
   * be dropped — silently, and for good, because it has no reason to ask again.
   */
  const pairingPass = async (
    pairing: Pairing,
    clientState: SyncFileState,
    adopt?: PageAdoption,
  ): Promise<{ rejected: RejectedNode[]; afterwards: readonly HostMessage[] }> => {
    const frames: HostMessage[] = [];
    heldWrites.set(pairing, frames);
    try {
      const { rejected } = await syncPairing(pairing, clientState, adopt);
      return { rejected, afterwards: frames };
    } finally {
      heldWrites.delete(pairing);
    }
  };

  /**
   * Bring a pairing that already exists back to a client that is here now.
   *
   * The resume half of a pairing, with a name, because two frames arrive at it:
   * `file.pair` from a client that does not know it is resuming, and
   * `session.reconnect` from one that has been told it is. Everything they need
   * afterwards is identical — the same baseline decision, the same token
   * rebinding, the same fresh start for refusals, the same reply — and the only
   * thing that differs is how the caller EARNED its way here, which is decided
   * before this runs. Two copies of this walk would be two places for a step to
   * be added to one and missed by the other.
   *
   * ADOPTION is deliberately not a parameter. Re-adopting a pairing that already
   * exists would delete everything done on the non-authoritative side while the
   * client was away, which is right the first time and catastrophic the second.
   */
  const resumePairing = async (
    pairing: Pairing,
    sessionToken: string,
    file: SyncDocumentFile,
    correlationId: string,
    body: ReconnectReport,
  ): Promise<HostMessage[]> => {
    const clientState = clientStateFor(pairing.mapping, body.pages, body.nodes, now());
    const repairingLegacySeatOrder =
      pairing.clientState === null && pairing.seatOrderVersion < CURRENT_SEAT_ORDER_VERSION;
    // The FIRST meeting since a restart. There is no baseline in memory, and the
    // record is what says who moved what while Crystal was closed — see
    // `resumeBaseline`. A pairing that has been running all along keeps the
    // baseline it earned.
    if (pairing.clientState === null) {
      pairing.baseline = resumeBaseline(pairing, clientState);
    }
    bindToken(pairing, sessionToken);
    // A whole-file report is a settled state by construction, and a returning
    // client cannot be mid-gesture as far as this pairing is concerned: whatever
    // it was doing while it was away, what it is presenting now is where it
    // ended up. Any preview this side is still holding for the previous
    // connection goes back before that state is reconciled against.
    abandonGesture(pairing);
    pairing.clientState = clientState;
    // A returning client may know where its file lives when the one that paired
    // did not — a plugin rebuilt with the private API enabled, a file that
    // moved. Taken only when it says something readable; a client that names no
    // link is not saying the old one is wrong.
    const link = parseFileLink(pairing.target, body.fileUrl);
    if (link !== null) pairing.fileUrl = link.webUrl;
    noteClientLosses(pairing, body);
    forgetRefusals(pairing);
    // A client that is pairing or returning is starting over: it has just
    // presented its whole file and there is no frame left for an answer to
    // correlate with. Anything a write asked for and did not get is derived
    // again from the state it just reported.
    forgetOutstandingWrites(pairing);
    const resumed = await pairingPass(pairing, clientState);
    // Upgrade only after the reconnect pass has actually applied the repair.
    // `pairingPass` persisted the legacy marker while it ran, so a failure or
    // restart before this point will retry rather than bless reversed seats.
    if (repairingLegacySeatOrder) {
      pairing.seatOrderVersion = CURRENT_SEAT_ORDER_VERSION;
      persist(pairing);
    }

    cutListIsNews(pairing);
    return [
      hostMessage('file.paired', correlationId, {
        fileKey: pairing.fileKey,
        document: { id: file.id, name: file.name },
        mapped: carriedCount(pairing.mapping),
        mappedPages: carriedPageCount(pairing.mapping),
        rejected: resumed.rejected,
        cutProperties: pairing.cutProperties,
        // A resume adopts nothing, rebuilds nothing and merges nothing, so there
        // is no plan to report. Reporting one would describe a decision nobody
        // made — and the numbers would be a first pairing's, taken now, about
        // two files that met months ago.
        plan: null,
      }),
      ...resumed.afterwards,
    ];
  };

  const handlePair = async (
    connectionId: string,
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'file.pair' }>,
  ): Promise<HostMessage[]> => {
    const capabilityHost = clientCapabilityHost.get(sessionToken);
    if (capabilityHost === undefined) {
      return error(message.id, 'NoClientIdentity', 'Say hello before pairing — the boundary needs your host profile.');
    }
    const file = options.document.file();
    if (file === null) {
      return error(message.id, 'NoDocument', 'Crystal has no document open to pair with.');
    }

    // The DURABLE identity of a pairing: this document, and the destination the
    // client speaks for. A pairing found here has either been alive all along or
    // been read back out of the document since Crystal last started, and the two
    // cases are deliberately indistinguishable from this point on.
    const pairingId = pairingRecordKey(file.id, capabilityHost);
    const existing = pairings.get(pairingId);

    // THE SECOND DOOR INTO AN EXISTING PAIRING, and it has to answer to the
    // same two rules `session.reconnect` does — otherwise the press is a lock
    // on one door of a room with two.
    //
    // `fileKey` cannot tell the doors apart on its own: for the Figma client
    // it is `figma.root.id`, `0:0` in every file ever made, so EVERY figma
    // file matches this branch.
    //
    // A client presenting a DIFFERENT key does not match, and falls through to
    // the first-pairing path below — which is deliberate, and is where its own
    // gate lives: falling through reaches `makePairing`, which forgets the
    // existing pairing's record, so THE GATE down there asks a person whenever
    // `existing` is set. Re-pairing a document against a different file is a
    // real thing to want; doing it to somebody without asking is not.
    if (existing !== undefined && existing.fileKey === message.body.fileKey) {
      // 1. A CONTRADICTING ADDRESS is refused rather than resumed. The client
      //    is demonstrably in a different file from the one this pairing was
      //    made with, and resuming would reconcile that file against somebody
      //    else's correspondence AND move the stored link onto it. Nothing is
      //    written either way, and the person is told which file this document
      //    is already bound to.
      if (addressesContradict(existing, message.body.fileUrl)) {
        return error(
          message.id,
          'FileMismatch',
          `This document is already paired with ${existing.fileName}, which is a different file. Unpair it in Crystal before pairing this one.`,
        );
      }
      // 2. A STORED TOKEN cannot resume without the press. This is the ticket's
      //    own sentence — "a client connects with a stored session token and no
      //    pairing code" — and without it the press guards one door while this
      //    one stands open: a client could skip the question entirely, or take
      //    this way in after a person had pressed "Not now", which would make
      //    the refusal worth nothing.
      //
      //    A connection that redeemed a CODE is let through, and that is not a
      //    hole: the code was shown by Crystal and read out by a person here,
      //    which is the same human decision the press is, taken earlier and at
      //    more cost. Making them press again after typing six characters would
      //    be asking the same question twice.
      if (resumedConnections.has(connectionId)) {
        return error(
          message.id,
          'NotReconnectable',
          'This file has been paired with this document before. Ask to return to that pairing instead — somebody in Crystal is asked before it is rebound.',
        );
      }
      // Past every refusal, so this frame is now going to pair — which is what
      // answers a question standing about it. Deliberately HERE rather than at
      // the top of the handler, where it used to run: dropping the question
      // before the two gates above meant a client could raise a question with
      // `session.reconnect`, send a `file.pair` that was then refused, and be
      // left with the question gone and the carry running. The refusal has to
      // cost the caller something, not the person waiting to press.
      returnsAnsweredByPairing(pairingId);
      // A RESUME, not a first meeting. Adoption rebuilds one file from the
      // other, which is exactly right the first time and catastrophic the
      // second: the correspondence already exists, and re-adopting would
      // delete everything done on the non-authoritative side while the client
      // was away. The client cannot know it is resuming — it has a code and a
      // file, nothing more — so the session decides.
      //
      // After a restart the correspondence came from the document rather than
      // from memory, and that is the whole point: without it, every page and
      // every node on both sides would look new to the other and the pairing
      // would duplicate the lot.
      return resumePairing(existing, sessionToken, file, message.id, message.body);
    }

    const boundary = createCapabilityBoundary({
      registry: options.registry,
      hosts: [options.capabilityHost, capabilityHost],
    });
    const mapping = emptyMapping();
    const clientState = clientStateFor(mapping, message.body.pages, message.body.nodes, now());

    // WHAT WOULD THIS DO? Asked before anything is written, and asked of the
    // reconciler itself rather than of a second reading of its rules, so the
    // answer cannot describe something other than what will happen.
    //
    // Every mode, not only the one requested, because the panel that may refuse
    // this is offering the person an alternative and the sentence it needs — "a
    // rebuild removes 214 elements, a merge removes none" — has two numbers in
    // it. Three reconcile passes, once, at pairing time.
    const documentRead = documentStateFor(mapping);
    const plans = planEveryAdoption({
      baseline: EMPTY_BASELINE,
      client: clientState,
      document: {
        observedAt: now(),
        pages: documentRead.pages,
        nodes: documentRead.nodes,
      },
      boundary,
      unreadable: documentRead.unreadable,
      // What neither side's own read could describe, so that a plan's counts
      // stop asserting zero about a file full of work. Figma reports a `GROUP`
      // and everything under it as dropped — a real page is mostly groups — and
      // Crystal's own refusals are absent from `documentRead.nodes` for exactly
      // the same reason. Counted from the two reads themselves rather than
      // re-derived anywhere downstream: both surfaces read the resulting plan,
      // so one file cannot be described two ways.
      unreported: {
        client: message.body.dropped.length,
        document: documentRead.unreadable.length,
      },
    });
    const requestedPlan = planFor(plans, message.body.adopt);
    if (requestedPlan === undefined) {
      return error(message.id, 'MalformedFrame', 'file.pair asked for an adoption mode this session does not know.');
    }
    // The first-pairing path's own commitment point, and after its one refusal
    // for the reason the resume path gives. A question standing here is about a
    // pairing that is being replaced by this frame — either now or once somebody
    // confirms the adoption — so it is answered rather than left offering a
    // press about a correspondence on its way out.
    returnsAnsweredByPairing(pairingId);

    // THE GATE. A mode that would take content away from the open document does
    // not happen because a client asked for it — it happens because somebody
    // HERE said yes, having been shown what it costs.
    //
    // The condition is the CONSEQUENCE rather than the mode, and that is what
    // makes it bearable: "rebuild this document from the other file" removes
    // everything when this document holds a design, and removes nothing when it
    // is empty. The empty case is the common one and the one the feature was
    // built for; nobody should have to confirm it, and under this rule nobody
    // does. A merge removes nothing by construction and therefore never asks.
    //
    // The SECOND consequence is the pairing itself. Reaching here with a pairing
    // already on this document and this destination means this frame replaces
    // it: `makePairing` calls `records.forget`, and the correspondence that goes
    // with it is the one thing in this feature nothing can re-derive — a node's
    // could at least be re-established by adopting one side again, a PAGE's
    // could only be re-established by matching pages on their names, which is
    // the rule this feature does not have.
    //
    // Reachable by a caller varying one string it chose, because `fileKey` is
    // `0:0` in every Figma file and the branch above turns on it. What made that
    // silent was this gate reading only the DOCUMENT's loss: `adopt: 'document'`
    // takes nothing from the open document, so no question was raised and the
    // record went with nobody asked. Measuring the pairing's loss as well is
    // what closes it, and it closes it by ASKING rather than by refusing —
    // re-pairing a document against a different file is a real thing to want,
    // and it was already a person's decision whenever content was at stake.
    if (removesFromDocument(requestedPlan) || existing !== undefined) {
      const proposalId = `proposal-${++proposalCounter}`;
      // One question per pairing. This frame supersedes any earlier one — it
      // carries the client's file as it is NOW, and its person may have chosen a
      // different mode since — so the old question goes rather than standing
      // beside it offering a decision about a state nobody holds.
      dropProposalsFor(pairingId);
      proposals.set(proposalId, {
        proposalId,
        pairingId,
        target: capabilityHost,
        fileKey: message.body.fileKey,
        fileName: message.body.fileName,
        fileUrl: parseFileLink(capabilityHost, message.body.fileUrl)?.webUrl ?? null,
        documentId: file.id,
        documentName: file.name,
        requested: message.body.adopt,
        plans,
        mapping,
        boundary,
        clientState,
        dropped: message.body.dropped,
        unreadable: message.body.unreadable ?? [],
        sessionToken,
        correlationId: message.id,
        // Nothing has been answered yet, so there is nothing to explain.
        refusal: null,
      });
      announceProposals();
      return [
        hostMessage('file.proposed', message.id, {
          fileKey: message.body.fileKey,
          document: { id: file.id, name: file.name },
          requested: message.body.adopt,
          plans,
        }),
      ];
    }

    return makePairing({
      pairingId,
      capabilityHost,
      file,
      sessionToken,
      correlationId: message.id,
      fileKey: message.body.fileKey,
      fileName: message.body.fileName,
      fileUrl: parseFileLink(capabilityHost, message.body.fileUrl)?.webUrl ?? null,
      mapping,
      boundary,
      clientState,
      dropped: message.body.dropped,
      unreadable: message.body.unreadable ?? [],
      adopt: message.body.adopt,
      plan: requestedPlan,
    });
  };

  /** Everything building a pairing needs, from either of the two routes to it. */
  interface PairingBirth {
    readonly pairingId: string;
    readonly capabilityHost: string;
    readonly file: SyncDocumentFile;
    readonly sessionToken: string;
    readonly correlationId: string;
    readonly fileKey: string;
    readonly fileName: string;
    readonly fileUrl: string | null;
    readonly mapping: Mapping;
    readonly boundary: SyncCapabilityBoundary;
    readonly clientState: SyncFileState;
    readonly dropped: readonly DroppedElement[];
    readonly unreadable: readonly UnreadableValue[];
    readonly adopt: PageAdoption;
    /**
     * What this mode was measured to do, for the reply.
     *
     * The plan the DECISION was made against, carried through rather than
     * recomputed here, so what the person was shown and what the client is told
     * are the same numbers. A recomputation would be taken after the pass has
     * run, when both sides already agree and every count would read zero.
     */
    readonly plan: AdoptionPlan;
  }

  /**
   * Bring a first pairing into existence and run its first pass.
   *
   * Its own function because there are now two routes to it — a client's
   * `file.pair` that needed nobody's permission, and a person here answering
   * `decideAdoption` — and the two differ only in how they EARNED their way
   * here. Two copies of this would be two places for a field to be added to one
   * and missed by the other, which is the argument `resumePairing` beside it
   * already makes for the resume half.
   */
  const makePairing = async (birth: PairingBirth): Promise<HostMessage[]> => {
    const { pairingId, capabilityHost, file, boundary, mapping, clientState } = birth;
    // A DIFFERENT client file wants this Crystal document and this destination.
    // The old binding is replaced rather than kept beside it — a document is
    // paired with one file — and its record goes with it, so nothing outlives
    // the pairing it described.
    //
    // Done HERE rather than when the frame arrived, so a proposal that is
    // declined leaves the pairing it would have replaced exactly as it was.
    const existing = pairings.get(pairingId);
    if (existing !== undefined) {
      existing.unobserve();
      options.records.forget(existing.pairingId);
    }
    const pairing: Pairing = {
      pairingId,
      target: capabilityHost,
      // Both owned by `bindToken` below, which also takes this token off any
      // pairing that had it.
      sessionToken: null,
      connectionId: null,
      paused: false,
      fileKey: birth.fileKey,
      fileName: birth.fileName,
      // Rebuilt from the parts this side recognises, never taken as sent.
      fileUrl: birth.fileUrl,
      documentId: file.id,
      mapping,
      boundary,
      seatOrderVersion: CURRENT_SEAT_ORDER_VERSION,
      // Both sides start from nothing agreed. The adoption pass below is what
      // turns that into a full correspondence, by building one side from the
      // other rather than by matching them up — which is the whole of page
      // identity as well as node identity.
      baseline: EMPTY_BASELINE,
      clientState,
      nodeSync: new Map(),
      lastWritten: null,
      lastWrittenChangedAt: 0,
      documentChangedAt: now(),
      // A pairing begins settled on both sides: `file.pair` carries a whole
      // file, which is by definition a state nothing is currently moving away
      // from.
      documentPhase: DEFAULT_WRITE_PHASE,
      clientPhase: DEFAULT_WRITE_PHASE,
      appliedPhase: DEFAULT_WRITE_PHASE,
      lastSentPhase: DEFAULT_WRITE_PHASE,
      applyingForClient: false,
      liveTicker: liveTickerFor(pairingId),
      pendingClientOperations: [],
      rejected: [],
      droppedByClient: birth.dropped,
      unreadableByClient: birth.unreadable,
      unreadableByDocument: [],
      cutProperties: cutPropertiesFor(boundary),
      refusedByClient: new Set(),
      writeRefusals: [],
      pageRefusals: [],
      outstanding: createOutstandingWrites(),
      abandoned: new Map(),
      lastToldRejected: null,
      // The plan the DECISION was taken against, held rather than recomputed.
      // A plan taken after the pass has run would be measured against two files
      // that already agree, and every count in it would read zero.
      adoption: birth.plan,
      unobserve: () => undefined,
    };
    pairings.set(pairingId, pairing);
    // Whatever was still being ASKED about this pairing is now answered by the
    // pairing existing — including the question this call may itself be the
    // answer to, and the one the consent round trip leaves standing while the
    // client's person decides. Both routes into a first pairing land here, which
    // is why the sweep does too.
    if (dropProposalsFor(pairingId)) announceProposals();
    bindToken(pairing, birth.sessionToken);
    pairing.unobserve = options.document.observe((phase) => onDocumentChanged(pairingId, phase));

    const paired = await pairingPass(pairing, clientState, birth.adopt);

    cutListIsNews(pairing);
    return [
      hostMessage('file.paired', birth.correlationId, {
        fileKey: pairing.fileKey,
        document: { id: file.id, name: file.name },
        mapped: carriedCount(pairing.mapping),
        mappedPages: carriedPageCount(pairing.mapping),
        rejected: paired.rejected,
        cutProperties: pairing.cutProperties,
        // What this pairing DID, in the same numbers Crystal's own panel shows,
        // because they are the same plan. A person who chose "merge" is entitled
        // to be told that four pages and 214 elements arrived here from the
        // other file — a pairing that reported only "paired" would leave the one
        // event that can move a whole file's worth of content unremarked.
        plan: birth.plan,
      }),
      ...paired.afterwards,
    ];
  };

  /**
   * Is there a pairing Crystal could OFFER this caller a return to, and which?
   *
   * The single place the conditions are written down, because they are one
   * decision and two copies of it would be two places for one of them to be
   * dropped. `null` is a refusal, and a refusal is the default — every path out
   * of here that is not the last line asks for the code.
   *
   * ## What this decides, and what it deliberately does not
   *
   * It decides whether a QUESTION is worth putting to a person, not whether a
   * caller may bind. The bind is `decideReturn`, and the only thing that reaches
   * it is a press. That split is the whole of CRY-174 and it is what makes the
   * conditions below the shape they are: each one exists to keep a pointless or
   * misleading question off a designer's screen, and none of them is load-bearing
   * for security, because none of them is a fact this side can verify. The
   * security is the press.
   *
   * It matters that this is a TIGHTENING rather than a loosening, since it drops
   * conditions. Every field the old automatic gate turned on — the file key, the
   * link, the destination — was supplied by the CALLER, and a loopback socket can
   * be answered by any page the user is visiting. A person pressing a button is
   * the one condition a caller cannot supply.
   *
   * ## The conditions
   *
   * 1. **The caller has said hello.** A pairing carries to a named host profile
   *    and its boundary was derived from that profile, so a caller that has not
   *    said which tool it speaks for cannot be matched against one at all.
   *
   * 2. **A document is open, and a stored pairing exists for THIS document and
   *    THAT destination.** One exact lookup rather than a scan: a pairing's id is
   *    its document plus its destination, so this is total — there is exactly one
   *    candidate or none, and "which one did you mean" cannot arise. That is why
   *    the old `pairings.size !== 1` refusal is gone. It was right for an
   *    automatic bind, where a second pairing meant a choice nobody could make
   *    safely; it is wrong for a question, where a person can be shown which
   *    pairing is being offered and answer about that one.
   *
   *    Every pairing in `pairings` got there one of two ways: a person answered
   *    the adoption question in `file.pair`, or it was read back out of the
   *    document where that answer was written down. There is no third way to make
   *    one — `session.reconnect` deliberately cannot — so finding one is finding
   *    a human decision. A FIRST-time pair has no record and gets no offer.
   *
   *    Checking the DOCUMENT matters in one case and matters there completely: a
   *    Crystal document duplicated from another carries the original's record
   *    with it, naming a document nobody paired here.
   *
   * 3. **The caller names the file the pairing was made with.** `fileKey` is what
   *    a client calls its file internally, and for the Figma client that is
   *    `figma.root.id` — `0:0` in every Figma file ever made — so this is close
   *    to free for that client and is a real filter for one whose host mints a
   *    per-file identity.
   *
   * 4. **No CONTRADICTION between the two addresses.** If the pairing holds a
   *    readable link and the caller presents a readable link and they name
   *    different files, this is a different file and the question would be a
   *    misleading one. An ABSENT link on either side refuses nothing.
   *
   *    That asymmetry is the point of the ticket. Requiring a link is requiring
   *    `figma.fileKey`, which Figma grants only under `enablePrivatePluginApi`,
   *    which a public Community artifact cannot ask for — so the old rule was
   *    unconditionally off everywhere the plugin will actually be installed.
   *    Silence is not evidence of anything; a link that says something else is.
   */
  /**
   * Do the two sides' addresses CONTRADICT each other?
   *
   * One predicate, read by both doors into an existing pairing, because they are
   * one question and two copies would be two places for the answer to drift. It
   * is deliberately not "do they agree": an absent address on either side
   * contradicts nothing, which is what lets a client whose host will not name
   * its file — every public Figma Community build — come home at all.
   *
   * Both are read through `parseFileLink`, so what is compared is a value this
   * side rebuilt rather than a string somebody sent.
   */
  const addressesContradict = (pairing: Pairing, claimedUrl: string | undefined): boolean => {
    const held = storedFileLink(pairing.target, pairing.fileUrl);
    const claimed = parseFileLink(pairing.target, claimedUrl);
    return held !== null && claimed !== null && held.key !== claimed.key;
  };

  const offerableReturn = (
    fileKey: string,
    fileUrl: string | undefined,
    capabilityHost: string | undefined,
  ): { readonly pairing: Pairing; readonly file: SyncDocumentFile } | null => {
    if (capabilityHost === undefined) return null;
    const file = options.document.file();
    if (file === null) return null;
    // The pairing THIS document has with THAT destination, by its durable id.
    // Exact rather than searched: a pairing is keyed by exactly those two facts,
    // so a hit is the only candidate there can be.
    const pairing = pairings.get(pairingRecordKey(file.id, capabilityHost));
    if (pairing === undefined || pairing.fileKey !== fileKey) return null;
    // Only a disagreement counts — see `addressesContradict`.
    if (addressesContradict(pairing, fileUrl)) return null;
    // The file rides back rather than being read again by the caller, so there
    // is one reading of "which document is open" per decision. Two would be two
    // chances for the pairing that was checked and the document it is bound to
    // to be different things.
    return { pairing, file };
  };

  /**
   * The one frame an UNPAIRED caller may send, answered with the least that
   * makes the flow work.
   *
   * What the client needs is whether to show a code field and an adoption
   * question, which is one boolean. So one boolean is what it gets: not the
   * document's name, not the file's name, not how many pairings exist, not which
   * destination they carry to. Every one of those is a fact a hostile local page
   * would also learn, and none of them is needed.
   *
   * What a caller CAN infer is stated rather than glossed: since
   * `offerableReturn` also refuses when no document is open or the open one is a
   * different one, a caller that already knows a file key can watch
   * `reconnectable` flip when the paired document is closed or switched. That is
   * the smallest answer that still makes the flow work — a smaller one could not
   * be acted on — and it tells nobody anything about what is IN the document.
   *
   * The press did NOT widen it. Crystal now names the file, the document and the
   * destination to the person who has to decide, and none of those three is
   * added here: the person is at the keyboard, and this frame goes to whatever
   * answered a loopback socket. One boolean about the file the caller named is
   * still the whole answer.
   *
   * ASKING never creates the question, either. Only `session.reconnect` does, so
   * a caller cannot put anything on a designer's screen by polling this.
   *
   * It answers `false` rather than an error when there is nothing to return to,
   * because "no" is the answer to the question rather than a fault, and an error
   * code would be a second channel saying the same thing differently.
   */
  const handleStatus = (
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'session.status' }>,
  ): HostMessage[] => [
    hostMessage('session.active', message.id, {
      protocolVersion: message.protocolVersion,
      reconnectable:
        offerableReturn(message.body.fileKey, message.body.fileUrl, clientCapabilityHost.get(sessionToken)) !== null,
    }),
  ];

  /**
   * ASK to return to a pairing this file has been in before, without a code.
   *
   * It binds nothing. What it does is put a question to somebody in Crystal,
   * naming the file the pairing is bound to and the document it would be bound
   * back to, and the answer to that question is the only thing that reaches
   * `resumePairing`. A client is told it is waiting — `session.returning` — and
   * hears `file.paired` when, and only when, a person has pressed.
   *
   * Two properties survive from the frame's own shape rather than from a check
   * here: it cannot adopt, because the body has no field for it, and it cannot
   * create a pairing, because the only success path rebinds one that already
   * exists.
   */
  // Synchronous, and that is worth one line: nothing is read, decided or written
  // here, so there is no await for a second caller to interleave across. The
  // work happens in `decideReturn`, after a person.
  const handleReconnect = (
    connectionId: string,
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'session.reconnect' }>,
  ): HostMessage[] => {
    const capabilityHost = clientCapabilityHost.get(sessionToken);
    if (capabilityHost === undefined) {
      return error(message.id, 'NoClientIdentity', 'Say hello before reconnecting — the boundary needs your host profile.');
    }
    // ONE refusal for every way of not qualifying, including "no document is
    // open". A separate `NoDocument` here would tell an unpaired caller
    // something about Crystal that it cannot otherwise learn, and it would tell
    // it nothing it could act on differently: either way the route in is a code.
    const qualified = offerableReturn(message.body.fileKey, message.body.fileUrl, capabilityHost);
    if (qualified === null) {
      return error(
        message.id,
        'NotReconnectable',
        'Crystal has no pairing for this document and this file to return to. Pair with a code.',
      );
    }
    // A pairing somebody is CURRENTLY on is not one to offer. Asking about it
    // would put a question on screen whose yes takes a live pairing away from
    // the client that holds it — and that client would learn about it only by
    // its next frame being refused. Checked again when the press arrives, because
    // a connection can arrive while the question is on screen.
    if (qualified.pairing.connectionId !== null && qualified.pairing.connectionId !== connectionId) {
      return error(message.id, 'NotReconnectable', 'Another client is on that pairing. Pair with a code.');
    }
    const { pairing, file } = qualified;
    const requestId = `return-${++returnCounter}`;
    // One question per pairing. A second frame about the same pairing carries a
    // fresher reading of the client's file, so it REPLACES the standing question
    // rather than standing beside it offering a decision about a state nobody
    // holds — the same rule `dropProposalsFor` states for adoption.
    dropReturnsFor(pairing.pairingId);
    returns.set(requestId, {
      requestId,
      pairingId: pairing.pairingId,
      target: pairing.target,
      // The pairing's own words for the file, not the caller's. A question that
      // named what the CALLER said it was would be a question about a claim.
      fileName: pairing.fileName,
      documentName: file.name,
      body: message.body,
      sessionToken,
      connectionId,
      correlationId: message.id,
      refusal: null,
    });
    announceReturns();
    return [hostMessage('session.returning', message.id, { fileKey: message.body.fileKey })];
  };

  const handleState = async (
    connectionId: string,
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'file.state' }>,
  ): Promise<HostMessage[]> => {
    const pairing = pairingOf(sessionToken);
    if (pairing === undefined) {
      return error(message.id, 'NotPaired', 'Pair a file before reporting its state.');
    }
    if (pairing.fileKey !== message.body.fileKey) {
      return error(message.id, 'FileMismatch', 'That file is not the one this session paired.');
    }
    // THE PRESS, on the inbound half. This frame carries the client's whole file
    // and everything below it applies that file to the open document, so a
    // returning socket that simply starts reporting would write into a document
    // nobody has let it near — the exact traffic the press exists to hold, going
    // the other way.
    //
    // `syncPairing` would refuse the carry on its own now, and this is still
    // here because it stops something that gate cannot: `clientState` is
    // recorded BELOW, and a mirror of the far side written from an unconfirmed
    // caller's word would still be sitting there when somebody eventually
    // pressed. The carry gate is about what crosses; this is about what the
    // pairing comes to believe.
    if (awaitingPress(pairing, connectionId)) return refuseUntilPressed(message.id);

    // Recorded even while paused. A mirror of the far side is STATE, not a
    // queue: keeping it current is what lets resuming reconcile the two files
    // as they are then, in one pass, instead of replaying a pause.
    const clientState = clientStateFor(
      pairing.mapping,
      message.body.pages,
      message.body.nodes,
      message.body.observedAt,
    );
    pairing.clientState = clientState;
    // What the client believes about its own hand. A client that does not speak
    // of gestures says nothing and is read as settled, which is exactly true of
    // every report it makes.
    pairing.clientPhase = message.body.phase ?? DEFAULT_WRITE_PHASE;
    noteClientLosses(pairing, message.body);
    // The client is reporting of its own accord, so whatever it refused before
    // is worth one more try.
    //
    // The outstanding WRITES are deliberately untouched, and the difference
    // matters. This report was not asked for, so it may perfectly well have been
    // on the wire before our write reached the client — it describes a file that
    // predates the write, and reading it as "everything we asked for has been
    // answered" is exactly how a creation gets asked for twice. The frame that
    // asked is discharged by the frame that answers it, and by nothing else.
    forgetRefusals(pairing);
    const { applied, rejected } = await syncPairing(pairing, clientState);
    cutListIsNews(pairing);

    return [
      hostMessage('file.applied', message.id, {
        fileKey: pairing.fileKey,
        applied,
        rejected,
        // Said on every reply rather than announced once. A client that heard a
        // one-off announcement and then reconnected would believe sync was
        // running while nothing crossed, which is the dishonest status this
        // whole ticket is about.
        paused: pairing.paused,
      }),
    ];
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
    connectionId: string,
    sessionToken: string,
    message: Extract<ClientMessage, { kind: 'file.written' }>,
  ): Promise<HostMessage[]> => {
    const pairing = pairingOf(sessionToken);
    if (pairing === undefined) {
      return error(message.id, 'NotPaired', 'Pair a file before reporting a write.');
    }
    if (pairing.fileKey !== message.body.fileKey) {
      return error(message.id, 'FileMismatch', 'That file is not the one this session paired.');
    }
    // THE PRESS, on the frame that reads like an acknowledgement and is not one.
    //
    // `FileWrittenBody` carries `pages` and `nodes` — the client's whole file,
    // after applying — so this is `file.state` under another name and reaches
    // the document by exactly the same route. `writeId` does not make it an
    // answer to anything: it is optional, and an unknown one discharges nothing
    // and stops nothing. The only reason the gate below is a separate line from
    // the one in `handleState` is that this handler needed the connection id
    // threaded in to be able to ask at all — which is why the gate here was not
    // merely unchecked but unreachable, and why the ticket that closed the
    // sibling route left this one open.
    //
    // Refused HERE, at the top, and not left to `syncPairing`, because
    // everything between the two would already have happened on an unconfirmed
    // caller's word: node and page correspondences bound from the keys it
    // supplied, outstanding writes discharged, refusals recorded, and the
    // pairing's mirror of the far side replaced. None of that is the carry, so
    // the carry gate does not see it, and all of it survives the refusal.
    if (awaitingPress(pairing, connectionId)) return refuseUntilPressed(message.id);

    pairing.pendingClientOperations = [];
    // Bind BEFORE reading the reported file, so the pages and nodes the client
    // just built arrive under the keys we asked for rather than under fresh
    // ones. Pages first, because a node names the page it is on.
    //
    // Binding is gated on WAITING for the ref rather than on the frame this
    // report answers, and the two are different questions on purpose: a `ref`
    // this pairing never sent is not a correspondence, it is a claim, and
    // binding it would repoint a key — a page's, and everything on that page,
    // or a node's — at whatever the client named. A ref from an EARLIER frame
    // whose report was lost is a correspondence we asked for and are still
    // owed, so it binds.
    //
    // BOTH loops, and the node half is the one that was missing. A claim naming
    // a key this pairing already carries repoints `clientOfSync` at the node the
    // client chose, and strands the real node's `syncOfClient` entry where
    // `prune` cannot reach it — `prune` walks back through `clientOfSync`, which
    // no longer names it. Every outbound operation is translated through that
    // map, so the next edit made in Crystal is delivered to a node nobody
    // touched while the one that moved stops hearing about it at all. And the
    // whole mapping is written into the stored record, so it outlives a restart.
    //
    // `noteCreated` is gated with it, which is narrower than it looks: an
    // element the pairing has GIVEN UP on is latched in `pairing.abandoned`
    // independently of the attempt count, so resetting the count does not
    // revive it. What the gate stops is the count being discharged for a key
    // nothing was ever asked about.
    //
    // The REF is checked against what this pairing asked for, and the KEY the
    // client answers with is checked against what this pairing already holds.
    // Both, because they are different claims and only one of them was ours: a
    // legitimately outstanding ref answered with the key of an already-mapped
    // element is a collision reached through a question we really did ask, which
    // the ref check alone cannot see. The page half matters more than the node
    // half rather than less — a mis-bound page moves everything on it.
    //
    // Left outstanding rather than discharged, so `noteCreated` does not run and
    // the ref is derived again on the next pass. That cannot spin: the attempt
    // count is what `MAX_CREATE_ATTEMPTS` bounds, and a client that keeps
    // answering this way exhausts it and has the element reported as a refusal.
    for (const created of message.body.createdPages) {
      if (!awaitingPage(pairing.outstanding, created.ref)) continue;
      if (clientKeyIsSpokenFor(pairing.mapping.syncOfClientPage.get(created.pageKey), created.ref)) continue;
      bindClientPageTo(pairing.mapping, created.ref, created.pageKey);
      // It exists now, so the attempts that led here are spent rather than
      // counting towards a bound on a loop that plainly settled.
      noteCreated(pairing.outstanding, created.ref);
    }
    const reportedNodeKeys = new Set(message.body.nodes.map((node) => node.nodeKey));
    for (const created of message.body.created) {
      if (!awaitingNode(pairing.outstanding, created.ref)) continue;
      // A creation exists only when the claim and the client's whole-file
      // report agree; otherwise a broken client can reset this retry forever.
      if (!reportedNodeKeys.has(created.nodeKey)) continue;
      if (clientKeyIsSpokenFor(pairing.mapping.syncOfClient.get(created.nodeKey), created.ref)) continue;
      bindClientTo(pairing.mapping, created.ref, created.nodeKey);
      noteCreated(pairing.outstanding, created.ref);
    }
    // The write this report answers is now discharged, and so is every write
    // sent before it — see `answerWrite` for why "and before it" is the rule
    // that keeps a frame the client never answered from suppressing a creation
    // for ever. Deliberately AFTER the binding above, which reads the same
    // state.
    answerWrite(pairing.outstanding, message.body.writeId);
    // Kept whole, not reduced to a set of keys. The set is what stops the same
    // refusal being asked for again; the REASON is what lets a person find out
    // why an edit they made is not on the other canvas, and dropping it is what
    // made a dead direction look like a healthy one. Assigned below, together
    // with the page changes that could not be applied, so the panel shows one
    // list of "asked for, refused over there" rather than two.
    for (const refusal of message.body.rejected) {
      const syncKey = pairing.mapping.syncOfClient.get(refusal.nodeKey) ?? refusal.nodeKey;
      pairing.refusedByClient.add(syncKey);
    }
    // A page the client could not MAKE is used for more than suppression: it
    // cuts everything on that page, named. A page it still holds and could not
    // CHANGE is an ordinary write refusal and must not cut anything — see
    // `notePageRefusals`, which is where the two are told apart.
    const pageAnswers = notePageRefusals(pairing, message.body.rejectedPages, message.body.pages);
    pairing.pageRefusals = pageAnswers.unavailable;
    pairing.writeRefusals = [...message.body.rejected, ...pageAnswers.unchanged];

    const clientState = clientStateFor(
      pairing.mapping,
      message.body.pages,
      message.body.nodes,
      message.body.observedAt,
    );
    pairing.clientState = clientState;
    noteClientLosses(pairing, message.body);
    // Reconciled at the gesture's RATE while this document's own hand is moving,
    // rather than the moment the answer arrives.
    //
    // This is the one place the reverse direction could feed itself: a pass run
    // here reads the document as it is being drawn NOW, so it derives an
    // operation for a pointer that has moved since the write this frame is
    // acknowledging — write, acknowledge, read, write, as fast as the socket
    // goes, none of it wrong and all of it unbounded. Deferring to the ticker
    // makes it a rate. Nothing is lost by waiting: the outstanding work is
    // derived from state on every pass, so the next tick derives whatever is
    // still true then.
    if (pairing.documentPhase === 'live') scheduleSync(pairing);
    else await syncPairing(pairing, clientState);

    // Normally no reply: an acknowledgement of an acknowledgement is how a
    // two-way channel talks forever about nothing. The exception is the cut
    // list actually MOVING — which is the only news a write report can produce
    // that the client cannot work out for itself, and the case that matters is
    // a page it refused: Crystal answers by cutting the page AND everything on
    // it, and without this the client would name the page and never the
    // elements. Bounded by construction, and it cannot loop: a client answers a
    // `file.applied` with nothing at all.
    if (!cutListIsNews(pairing)) return [];
    return [
      hostMessage('file.applied', message.id, {
        fileKey: pairing.fileKey,
        applied: 0,
        rejected: pairing.rejected,
        paused: pairing.paused,
      }),
    ];
  };

  /**
   * Bring one stored record back to life.
   *
   * Everything the record holds is restored; the BASELINE deliberately is not.
   * A reconnecting client reports its whole page, which re-establishes it —
   * exactly the full read a first connection already does — and what the mapping
   * gives in the meantime is the thing that actually matters: both sides' nodes
   * land on the same sync keys, so a node present on both is one node rather
   * than two, and nothing is duplicated.
   *
   * The pairing watches its page straight away even though it will not reconcile
   * until its client returns: a change made now still MOVED the page, and losing
   * that would hand Crystal every simultaneous-edit tie on reconnect.
   */
  const restore = (stored: StoredPairing): void => {
    const mapping = emptyMapping();
    for (const [syncKey, clientKey] of Object.entries(stored.clientOfSync)) {
      bindClientTo(mapping, syncKey, clientKey);
    }
    for (const [syncKey, nodeId] of Object.entries(stored.documentOfSync)) {
      bindDocumentTo(mapping, syncKey, nodeId);
    }
    // The PAGE correspondence, which is the half nothing could re-derive. Every
    // other restored fact could in principle be rebuilt by adopting one side;
    // this one could only be rebuilt by matching pages on their names, and that
    // is the rule this feature does not have.
    for (const [syncKey, clientPageKey] of Object.entries(stored.clientPageOfSync)) {
      bindClientPageTo(mapping, syncKey, clientPageKey);
    }
    for (const [syncKey, pageId] of Object.entries(stored.documentPageOfSync)) {
      bindDocumentPageTo(mapping, syncKey, pageId);
    }
    // A minted key must never collide with a restored one, so the counter starts
    // above every number already in use — all FOUR dictionaries, not the
    // client's two. A node or a page Crystal created and sent but the client has
    // not acknowledged has a key in the document half alone, and re-issuing it
    // would give two different things one name.
    const restoredKeys = [
      ...mapping.clientOfSync.keys(),
      ...mapping.documentOfSync.keys(),
      ...mapping.clientPageOfSync.keys(),
      ...mapping.documentPageOfSync.keys(),
    ];
    for (const syncKey of restoredKeys) {
      const minted = /^sk-(\d+)$/.exec(syncKey);
      if (minted !== null) syncKeyCounter = Math.max(syncKeyCounter, Number(minted[1]));
    }

    const boundary = createCapabilityBoundary({
      registry: options.registry,
      hosts: [options.capabilityHost, stored.target],
    });
    const pairing: Pairing = {
      pairingId: pairingRecordKey(stored.documentId, stored.target),
      target: stored.target,
      sessionToken: null,
      paused: stored.paused,
      fileKey: stored.fileKey,
      fileName: stored.fileName,
      fileUrl: stored.fileUrl,
      documentId: stored.documentId,
      mapping,
      boundary,
      seatOrderVersion: stored.seatOrderVersion,
      // Not stored, and deliberately: the record holds the CORRESPONDENCE two
      // files built, not the history of how they came to have one. A plan read
      // back after a restart would report counts measured against a state
      // nobody can see any more, on a decision taken who knows when.
      adoption: null,
      baseline: EMPTY_BASELINE,
      clientState: null,
      nodeSync: new Map(Object.entries(stored.nodes)),
      lastWritten: null,
      lastWrittenChangedAt: stored.documentChangedAt,
      documentChangedAt: stored.documentChangedAt,
      // A restored pairing has no gesture in flight: the record deliberately
      // holds no preview, and the client re-establishes where it is by
      // reporting its whole file when it comes back.
      documentPhase: DEFAULT_WRITE_PHASE,
      clientPhase: DEFAULT_WRITE_PHASE,
      appliedPhase: DEFAULT_WRITE_PHASE,
      lastSentPhase: DEFAULT_WRITE_PHASE,
      applyingForClient: false,
      liveTicker: liveTickerFor(pairingRecordKey(stored.documentId, stored.target)),
      pendingClientOperations: [],
      rejected: [],
      droppedByClient: [],
      unreadableByClient: [],
      unreadableByDocument: [],
      cutProperties: cutPropertiesFor(boundary),
      refusedByClient: new Set(),
      writeRefusals: [],
      pageRefusals: [],
      outstanding: createOutstandingWrites(),
      abandoned: new Map(),
      lastToldRejected: null,
      connectionId: null,
      unobserve: () => undefined,
    };
    pairings.set(pairing.pairingId, pairing);
    pairing.unobserve = options.document.observe((phase) => onDocumentChanged(pairing.pairingId, phase));
  };

  for (const stored of readStoredPairings(options.records)) restore(stored);

  return {
    open(connectionId, sessionToken, resumed = false) {
      connections.set(connectionId, sessionToken);
      if (resumed) resumedConnections.add(connectionId);
      else resumedConnections.delete(connectionId);
      const pairing = pairingOf(sessionToken);
      if (pairing !== undefined) pairing.connectionId = connectionId;
      // `connected` is one of the three facts the panel shows separately, so it
      // moves the pairing list even though nothing was reconciled.
      announcePairings();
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
          case 'session.status':
            return handleStatus(sessionToken, message);
          case 'session.reconnect':
            return handleReconnect(connectionId, sessionToken, message);
          case 'file.pair':
            return handlePair(connectionId, sessionToken, message);
          case 'file.state':
            return handleState(connectionId, sessionToken, message);
          case 'file.written':
            return handleWritten(connectionId, sessionToken, message);
        }
      });
    },

    close(connectionId) {
      const sessionToken = connections.get(connectionId);
      connections.delete(connectionId);
      resumedConnections.delete(connectionId);
      const pairing = sessionToken === undefined ? undefined : pairingOf(sessionToken);
      if (pairing !== undefined && pairing.connectionId === connectionId) {
        pairing.connectionId = null;
        // A gesture interrupted by a disconnection is one nobody will ever
        // finish: the far side's hand may still be moving and this side will
        // never hear where it stopped. So the preview goes back rather than
        // being left in the document, where it would be a change with no author,
        // no undo entry and nothing on its way to supersede it.
        abandonGesture(pairing);
        // Nothing outstanding can be answered now, and a client that comes back
        // reports its whole file rather than picking up a frame it may never
        // have received. Holding the wait open across a disconnection would
        // suppress those creations for the rest of the pairing's life.
        forgetOutstandingWrites(pairing);
      }
      // A proposal is a question asked of a person about a client that is on the
      // other end of THIS connection. Once the connection is gone there is
      // nobody to pair with and nobody to answer, and the client's state — which
      // is what the pairing would have been built from — is a snapshot of a file
      // that is no longer being watched. So the question goes with the
      // connection rather than lingering as a button that would pair a document
      // with a file nobody is holding open.
      if (sessionToken !== undefined) forgetProposalsOf(sessionToken);
      // The same rule for a return question, and the same reason: it is a
      // question about a client on the other end of THIS connection. Once the
      // connection is gone there is nobody to bind, and the file state the
      // resume would reconcile against is a snapshot of a file nobody is
      // watching any more.
      if (sessionToken !== undefined) forgetReturnsOf(sessionToken);
      announcePairings();
    },

    pairings: snapshot,

    proposals: proposalSnapshot,

    async decideAdoption(proposalId, mode) {
      const proposal = proposals.get(proposalId);
      // A stale press. A surface can be a frame behind a connection that
      // dropped, and answering a question that is no longer being asked is not
      // an error a person should be shown.
      if (proposal === undefined) return;

      const connectionId = connectionFor(proposal.sessionToken);
      if (mode === null) {
        // Refused. NOTHING was created when the proposal was made, so there is
        // nothing to undo — the two files are exactly as they were, unpaired.
        // This is the one answer that consumes the question, because it is the
        // one that settles it: there is nothing further to decide here.
        proposals.delete(proposalId);
        announceProposals();
        // The client is told in its own frame's reply so its panel can offer a
        // different mode rather than sitting on "connecting".
        if (connectionId !== null) {
          options.send(
            connectionId,
            hostMessage('session.error', proposal.correlationId, {
              code: 'AdoptionDeclined',
              message:
                'Somebody in Crystal declined this pairing, because it would have removed content from the open document. Nothing was changed in either file. Choose how the two should meet and connect again.',
            }),
          );
        }
        return;
      }

      // A mode this session never planned. Only a caller can produce it — the
      // panel offers what `plans` holds — so it is a bug rather than a choice,
      // and it is still said out loud: returning here in silence is how a press
      // came to have no effect and no message.
      const plan = planFor(proposal.plans, mode);
      if (plan === undefined) {
        refuseDecision(
          proposal,
          'Not applied. That is not one of the ways these two files were offered to meet, so nothing has been changed.',
        );
        return;
      }

      // The connection died while the question was on screen. The client is not
      // listening, its file has not been watched since, and the state this would
      // pair from is a snapshot of a moment that has passed — so this pairs
      // nothing rather than binding a document to a file nobody is holding open.
      //
      // BEFORE the consent gate below, which is the ordering `decideReturn`
      // already has. The gate's refusal ends "they have been asked", and the
      // frame that asks them is sent on this connection — so with the two the
      // other way round, a press against a dead connection printed a sentence
      // asserting something the same branch had just declined to do. Ordering
      // it here makes the claim structurally true rather than usually true, and
      // it tells the person the thing they can actually act on.
      if (connectionId === null) {
        refuseDecision(
          proposal,
          'Not applied. The paired file is no longer connected, so there is nothing to pair with and nothing has been changed.',
        );
        return;
      }

      // THE MIRROR GATE, and the whole of this ticket.
      //
      // The gate above — in `handlePair` — asks whether a mode takes content
      // away from the open document, and holds it for somebody HERE. This asks
      // the same question about the client's file, and the answer cannot be
      // given here: a person in Crystal answering "rebuild this document from
      // the other file" with its opposite would rebuild a file they cannot see,
      // belonging to somebody who asked for the other direction and was never
      // asked about this one. Confirmed only by the side NOT being rebuilt is
      // not confirmed.
      //
      // The client asking for the mode itself is the exemption, and it is why
      // this is a round trip rather than a wall: Crystal proposes, the client's
      // own person reads what it costs their file, and if they agree they send
      // an ordinary `file.pair` naming that mode. That frame already exists and
      // already means "this is how I want the two files to meet", so the consent
      // costs no new frame — nothing was added to the surface a hostile local
      // page can reach.
      if (needsClientConsent(plan, proposal.requested)) {
        refuseDecision(proposal, describeAdoptionNeedsConsent(plan, 'document'));
        // Unconditional, and provably so: the dead-connection case returned
        // above. A guard here would be one that can never be false, which reads
        // as though it can and invites the refusal's promise to drift back into
        // being conditional.
        options.send(
          connectionId,
          hostMessage('session.error', proposal.correlationId, {
            code: 'AdoptionNeedsClientConsent',
            message: describeAdoptionNeedsConsent(plan, 'client'),
          }),
        );
        return;
      }

      // A confirmed mode is applied against the document as it is NOW. The plans
      // were a snapshot for a person to read; the work is the ordinary reconcile
      // pass, so a document edited while the question was on screen behaves
      // correctly rather than against a stale reading of itself.
      const file = options.document.file();
      if (file === null) {
        refuseDecision(
          proposal,
          'Not applied. Crystal no longer has a document open to pair with, so nothing has been changed.',
        );
        options.send(
          connectionId,
          hostMessage('session.error', proposal.correlationId, {
            code: 'NoDocument',
            message: 'Crystal no longer has a document open to pair with.',
          }),
        );
        return;
      }

      // Past every refusal, so the question is finally being answered rather
      // than merely pressed — and it is taken NOW, synchronously, before the
      // first await. That is what makes a second press of the same button find
      // nothing: two answers in flight would both reach `makePairing`, and the
      // second would replace the pairing the first had just built, dropping its
      // record on the way through.
      proposals.delete(proposalId);
      announceProposals();
      const replies = await serialize(proposal.sessionToken, () =>
        makePairing({
          pairingId: proposal.pairingId,
          capabilityHost: proposal.target,
          file,
          sessionToken: proposal.sessionToken,
          correlationId: proposal.correlationId,
          fileKey: proposal.fileKey,
          fileName: proposal.fileName,
          fileUrl: proposal.fileUrl,
          mapping: proposal.mapping,
          boundary: proposal.boundary,
          clientState: proposal.clientState,
          dropped: proposal.dropped,
          unreadable: proposal.unreadable,
          adopt: mode,
          plan,
        }),
      );
      // Pushed rather than returned: the frame this answers was replied to long
      // ago with `file.proposed`, and the client has been waiting on a person
      // since. It is sent under the ORIGINAL correlation id, so a client that
      // matches replies to requests still finds this one.
      for (const reply of replies) options.send(connectionId, reply);
    },

    returnRequests: returnSnapshot,

    async decideReturn(requestId, allow) {
      const request = returns.get(requestId);
      // A stale press. A surface can be a frame behind a connection that
      // dropped, and answering a question nobody is asking any more is not an
      // error a person should be shown.
      if (request === undefined) return;

      const connectionId = connectionFor(request.sessionToken);
      if (!allow) {
        // Turned away. NOTHING was bound when the question was asked, so there
        // is nothing to undo: the pairing is exactly as it was and both files
        // are untouched. This is the answer that consumes the question, because
        // it is the one that settles it.
        returns.delete(requestId);
        announceReturns();
        // The client is told in its own frame's reply so its panel can put the
        // ordinary route back rather than sitting on "waiting".
        if (connectionId !== null) {
          options.send(
            connectionId,
            hostMessage('session.error', request.correlationId, {
              code: 'ReturnDeclined',
              message:
                'Somebody in Crystal declined this return. Nothing was changed in either file, and the two are not connected. Choose how the two should meet and connect again.',
            }),
          );
        }
        return;
      }

      // Everything the question was asked ON is checked again, because the
      // question stood while a person read it and the world moves during that.
      // Each refusal keeps the question up with its reason — the press did
      // nothing, and a press that does nothing in silence is the defect this
      // feature's own never-silent rule exists to prevent.
      const pairing = pairings.get(request.pairingId);
      if (pairing === undefined) {
        refuseReturn(
          request,
          'Not applied. That pairing no longer exists — somebody unpaired it — so there is nothing to return to.',
        );
        return;
      }
      if (connectionId === null || connectionId !== request.connectionId) {
        refuseReturn(
          request,
          'Not applied. The file that asked is no longer connected, so there is nothing to bind and nothing has been changed.',
        );
        return;
      }
      // Somebody took the pairing while the question was on screen. Saying yes
      // now would take it off them with no notice to either side.
      if (pairing.connectionId !== null && pairing.connectionId !== connectionId) {
        refuseReturn(
          request,
          'Not applied. Another client is on that pairing now, so nothing has been changed.',
        );
        return;
      }
      const file = options.document.file();
      if (file === null || file.id !== pairing.documentId) {
        refuseReturn(
          request,
          'Not applied. The document this pairing belongs to is no longer the one that is open, so nothing has been changed.',
        );
        return;
      }

      // Past every refusal, so the press is finally being acted on — and the
      // question is consumed NOW, synchronously, before the first await. That is
      // what makes a second press find nothing: two answers in flight would both
      // reach `resumePairing` for one pairing.
      returns.delete(requestId);
      announceReturns();
      const replies = await serialize(request.sessionToken, () =>
        // The one function both routes into a resume arrive at. What made this
        // caller eligible was decided above; what happens afterwards is the same
        // walk a resuming `file.pair` takes, because afterwards the two are the
        // same thing.
        resumePairing(pairing, request.sessionToken, file, request.correlationId, request.body),
      );
      // Pushed rather than returned, under the ORIGINAL correlation id: the
      // frame this answers was replied to with `session.returning`, and the
      // client has been waiting on a person since.
      for (const reply of replies) options.send(connectionId, reply);
    },

    pause(pairingId) {
      const pairing = pairings.get(pairingId);
      if (pairing === undefined || pairing.paused) return;
      pairing.paused = true;
      // A pause applies nothing, which has to include a gesture already half
      // applied: leaving a preview standing would be the pause carrying the one
      // change it was pressed to stop.
      abandonGesture(pairing);
      persist(pairing);
      announcePairings();
    },

    async resume(pairingId) {
      const pairing = pairings.get(pairingId);
      if (pairing === undefined || !pairing.paused) return;
      pairing.paused = false;
      // Whatever the client refused before the pause is worth asking again: the
      // pause is itself the fresh event.
      forgetRefusals(pairing);
      persist(pairing);
      announcePairings();
      // ONE reconcile against the two pages as they are now. There is no queue
      // to drain, because a pause never built one — what happened on either side
      // is in that side's state, and the reconciler settles it in a single pass
      // whether the gap was a second or a week.
      if (pairing.sessionToken === null) return;
      await serialize(pairing.sessionToken, async () => {
        await syncPairing(pairing, pairing.clientState);
      });
    },

    unpair(pairingId) {
      const pairing = pairings.get(pairingId);
      if (pairing === undefined) return;
      // Before the correspondence is forgotten, because after it there is
      // nothing left that knows the preview was somebody else's.
      abandonGesture(pairing);
      pairing.unobserve();
      pairings.delete(pairingId);
      options.records.forget(pairingId);
      // A question about a pairing a person has just ended. Leaving it standing
      // would offer them a press that rebinds what they deliberately let go.
      if (dropReturnsFor(pairingId)) announceReturns();
      announcePairings();
    },

    dispose() {
      for (const pairing of pairings.values()) {
        abandonGesture(pairing);
        pairing.unobserve();
      }
      // A question nobody is listening for. The bridge is going, so the client
      // that asked is unreachable and the person who would answer has left the
      // editor; a proposal that survived would be a button that pairs a document
      // with a file whose state was read before any of that happened.
      if (proposals.size > 0) {
        proposals.clear();
        announceProposals();
      }
      // And the same for a return waiting on a press. The bridge is going, so
      // the client that asked is unreachable and the person who would answer has
      // left the editor.
      if (returns.size > 0) {
        returns.clear();
        announceReturns();
      }
    },
  };
}
