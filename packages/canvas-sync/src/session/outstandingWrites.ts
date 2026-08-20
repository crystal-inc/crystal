/**
 * What a pairing has ASKED the far side to create and not yet heard about.
 *
 * A fact about FRAMES, not about the pairing, and that distinction is the whole
 * of this module. The baseline cannot advance while a write is outstanding —
 * banking an agreement the far side has not heard of is how its next report
 * reads as a move back and wins — so every pass until the answer arrives derives
 * the same creations again. A pass runs whenever the Crystal document changes.
 * Without a record of "we have asked for this", an unacknowledged creation is
 * indistinguishable from an unsent one, and the second pass sends it again.
 *
 * The record therefore has to survive the thing that triggers the second pass.
 * It used to be cleared by `forgetRefusals`, which runs on EVERY document change
 * — so it survived only by an ordering accident, and one concurrent edit during
 * a first-pairing merge was enough to erase it. What the client REFUSED and what
 * the client has NOT YET ANSWERED are different facts about different things:
 * the first goes quiet when a fresh hand gives a fresh reason to try, the second
 * goes quiet when the answer arrives. They must not go quiet together.
 *
 * ## Two bounds, answering two different questions
 *
 * Neither is a second opinion about the other, and neither is a second opinion
 * about what the capability boundary decides.
 *
 * {@link MAX_OUTSTANDING_WRITES} bounds the MEMORY and the WAIT. A frame the
 * client never answers would otherwise suppress its creations for ever — the
 * defect this module's page half shipped with — and the maps would grow for as
 * long as the pairing lived.
 *
 * {@link MAX_CREATE_ATTEMPTS} bounds the RUNAWAY. It is the operational
 * question — has this loop run more times than any correct settlement could
 * need? — and it exists because the failure mode without it is not a wrong
 * picture but an exhausted machine, which tells whoever hits it nothing at all.
 *
 * Pure data and pure functions: no clock, no socket, no document. Every rule
 * here is a table test.
 */

/**
 * How many `file.write` frames one pairing may have outstanding at once.
 *
 * Reached only when Crystal has produced this many separate batches of new work
 * and the far side has answered none of them, which is a client that is gone
 * rather than one that is busy — a busy client is still answering, and an idle
 * one is being sent nothing. Exceeding it presumes the OLDEST frame lost, which
 * is the same reaping a later answer would have performed, taken early so the
 * maps cannot grow without limit.
 *
 * The consequence of reaping is a RETRY rather than a loss, so it is not
 * reported as a refusal. If the retry keeps failing, `MAX_CREATE_ATTEMPTS` is
 * what names it.
 */
export const MAX_OUTSTANDING_WRITES = 32;

/**
 * How many times one element may be asked for before the pairing stops asking.
 *
 * A correct settlement needs ONE successful create. An attempt is counted when
 * the create is actually put on the wire, and the count is reset the moment the
 * far side reports having made the element — so this is consecutive attempts
 * that produced nothing, not attempts over the life of a pairing.
 *
 * Thirty-two is generous by design: every one of them is a complete round trip
 * in which the far side answered and the element still was not there. It is a
 * backstop against a loop, not a retry policy, and reaching it is a fact worth
 * telling somebody rather than one to keep quiet about.
 */
export const MAX_CREATE_ATTEMPTS = 32;

/** One `file.write` sent and not yet answered. */
interface OutstandingWrite {
  /** The envelope id of the frame, which its answer names back. */
  readonly frameId: string;
  /** Node sync keys this frame asked the far side to CREATE. */
  readonly nodeRefs: readonly string[];
  /** Page sync keys this frame asked the far side to CREATE. */
  readonly pageRefs: readonly string[];
}

/**
 * One pairing's outstanding writes, and what it has given up on.
 *
 * `nodes` and `pages` are indices into `frames`: a ref maps to the frame that
 * asked for it, so discharging a frame is a bounded delete rather than a scan.
 * A ref can only ever belong to ONE outstanding frame, because a create for a
 * ref already outstanding is exactly what this state suppresses.
 *
 * `attempts` is keyed by sync key across BOTH kinds, and that is safe rather
 * than lucky: page keys and node keys are minted from one counter, so no page
 * key is ever also a node key.
 */
export interface OutstandingWrites {
  frames: readonly OutstandingWrite[];
  readonly nodes: Map<string, string>;
  readonly pages: Map<string, string>;
  readonly attempts: Map<string, number>;
}

export function createOutstandingWrites(): OutstandingWrites {
  return { frames: [], nodes: new Map(), pages: new Map(), attempts: new Map() };
}

/** Drop one frame's entry and every ref that named it. */
function releaseFrame(state: OutstandingWrites, frame: OutstandingWrite): void {
  for (const ref of frame.nodeRefs) {
    if (state.nodes.get(ref) === frame.frameId) state.nodes.delete(ref);
  }
  for (const ref of frame.pageRefs) {
    if (state.pages.get(ref) === frame.frameId) state.pages.delete(ref);
  }
}

/**
 * Record a frame that has just gone out, and count what it asked for.
 *
 * Returns nothing, because a caller has nothing to do about the frames this may
 * presume lost: the creations they carried simply become askable again, which is
 * the state they would have been in had the answer arrived.
 */
export function awaitWrite(
  state: OutstandingWrites,
  frameId: string,
  nodeRefs: readonly string[],
  pageRefs: readonly string[],
): void {
  if (nodeRefs.length === 0 && pageRefs.length === 0) return;
  const frame: OutstandingWrite = { frameId, nodeRefs, pageRefs };
  for (const ref of nodeRefs) state.nodes.set(ref, frameId);
  for (const ref of pageRefs) state.pages.set(ref, frameId);
  for (const ref of [...nodeRefs, ...pageRefs]) {
    state.attempts.set(ref, (state.attempts.get(ref) ?? 0) + 1);
  }
  state.frames = [...state.frames, frame];
  while (state.frames.length > MAX_OUTSTANDING_WRITES) {
    const [oldest, ...rest] = state.frames;
    if (oldest === undefined) break;
    releaseFrame(state, oldest);
    state.frames = rest;
  }
}

/** Is this node create one the far side has been asked for and not answered? */
export function awaitingNode(state: OutstandingWrites, syncKey: string): boolean {
  return state.nodes.has(syncKey);
}

/** Is this page create one the far side has been asked for and not answered? */
export function awaitingPage(state: OutstandingWrites, syncKey: string): boolean {
  return state.pages.has(syncKey);
}

/**
 * The far side has answered a frame. Discharge it and everything sent before it.
 *
 * "And everything before it" is the rule that makes a lost frame temporary. The
 * socket is ordered and the far side answers each write with one report, so a
 * frame still outstanding when a LATER one is answered was not going to be
 * answered — the far side declined it (`applyWrite` returns without reporting
 * when the file is not the paired one) or never received it. Waiting on it after
 * that is how the page half used to suppress a create for ever.
 *
 * `frameId` is absent when the far side does not say which write it answered. A
 * client built before the field reports none, and the honest reading of silence
 * is the OLDEST outstanding frame: one ordered socket, one report per write. The
 * assumption is stated here rather than buried, and it is the only place in this
 * module that guesses at all.
 */
export function answerWrite(state: OutstandingWrites, frameId: string | undefined): void {
  const index = frameId === undefined ? 0 : state.frames.findIndex((frame) => frame.frameId === frameId);
  // A frame we are not waiting on — already reaped, or never ours. Nothing is
  // discharged on the strength of a name we do not recognise.
  if (index < 0) return;
  for (const frame of state.frames.slice(0, index + 1)) releaseFrame(state, frame);
  state.frames = state.frames.slice(index + 1);
}

/**
 * The far side made this element, so the attempts that led here are spent.
 *
 * What makes {@link MAX_CREATE_ATTEMPTS} a count of CONSECUTIVE failures rather
 * than a lifetime quota: an element created, deleted by a person and created
 * again starts from zero, which is the only reading under which the bound means
 * "this loop is not settling".
 */
export function noteCreated(state: OutstandingWrites, syncKey: string): void {
  state.attempts.delete(syncKey);
}

/**
 * Has this element been asked for as many times as it is ever going to be?
 *
 * Asked BEFORE the create goes on the wire, so the bound cuts rather than sends
 * the attempt that would have exceeded it.
 */
export function exhausted(state: OutstandingWrites, syncKey: string): boolean {
  return (state.attempts.get(syncKey) ?? 0) >= MAX_CREATE_ATTEMPTS;
}

/**
 * Forget every outstanding write, without forgetting what has been given up on.
 *
 * For the moments when the far side is starting over and will report its whole
 * file: a connection closing, and a client pairing or returning. Deliberately
 * NOT for a local document change, which is the event this whole module exists
 * to survive.
 */
export function forgetOutstanding(state: OutstandingWrites): void {
  state.frames = [];
  state.nodes.clear();
  state.pages.clear();
  state.attempts.clear();
}
