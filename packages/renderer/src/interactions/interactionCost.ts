// packages/renderer/src/interactions/interactionCost.ts
//
// What one pointer event COST, per event.
//
// The latency probe says a drag felt slow; this says why. Two different
// questions, and the second is answered mostly by COUNTS rather than by
// milliseconds: the renderer audit's claim about this path was that one idle
// `pointermove` derives the effective scene graph three times. Three
// derivations is the finding. The microseconds they took would look
// unremarkable and would say nothing about why there were three.
//
// Zero cost when nobody is watching: recording is one array-index increment
// behind one boolean test, and the per-event projection is built only where a
// profiler has already asked for it.

/** The operations worth counting on the interaction path. */
export const INTERACTION_OPS = Object.freeze([
  /** A full read-only projection of the committed scene + the overlay. */
  'effectiveSceneGraph',
  /** Fully resolving a selected or hit target during a routed interaction. */
  'resolveSceneTarget',
  /** Hit-testing a grab handle against the current selection chrome. */
  'hitTestGrab',
] as const);

export type InteractionOp = (typeof INTERACTION_OPS)[number];

/** Per-op counts for one event. A sparse record — an op that did not run is absent. */
export type InteractionOpCounts = Readonly<
  Partial<Record<InteractionOp, number>>
>;

/** What one routed pointer event cost. */
export interface InteractionEventCost {
  /** The DOM event type — `pointerdown` / `pointermove` / `pointerup` / … */
  readonly type: string;
  /** The handler that owned the event, or `null` when none claimed it. */
  readonly handler: string | null;
  /** Wall time inside the synchronous event dispatch bracket (ms). */
  readonly routeMs: number;
  /** How many times each counted operation ran while routing it. */
  readonly ops: InteractionOpCounts;
}

/** The empty cost list — shared so an unmeasured frame allocates nothing. */
export const NO_INTERACTION_COSTS: readonly InteractionEventCost[] =
  Object.freeze([]);

// Routing scopes keep unrelated frame/projection work out of the next event.
// A nested route gets exclusive counts and restores its caller on drain.
const scopes: Int32Array[] = [];
const opIndex = new Map<InteractionOp, number>(
  INTERACTION_OPS.map((op, index) => [op, index]),
);

let recording = false;

/**
 * Start or stop counting. Off by default; the engine turns it on with the
 * development profiler sink. Shared geometry callers do not require a bundler
 * environment; the engine owns whether that recording capability is available.
 */
export function setInteractionCostRecording(on: boolean): void {
  recording = on;
  if (!recording) {
    scopes.length = 0;
    events = [];
  }
}

/** Is anything counting? Read by the routing bracket before it takes a clock. */
export function isInteractionCostRecording(): boolean {
  return recording;
}

/** Open one synchronous routing scope; pair with drain even when routing throws. */
export function beginInteractionOps(): void {
  if (!recording) return;
  scopes.push(new Int32Array(INTERACTION_OPS.length));
}

/**
 * Record one run of `op`.
 *
 * Called from the operations themselves rather than from their callers: a
 * caller-side count answers "how often did I ask", and the question here is
 * "how often did it happen", which is the one that turns up a derivation nobody
 * intended.
 */
export function noteInteractionOp(op: InteractionOp): void {
  if (!recording) return;
  const counts = scopes.at(-1);
  if (counts === undefined) return;
  const index = opIndex.get(op);
  if (index === undefined) return;
  counts[index] = (counts[index] ?? 0) + 1;
}

/** Close this routing scope and project its exclusive counts into a sparse record. */
export function drainInteractionOps(): InteractionOpCounts {
  const drained: Partial<Record<InteractionOp, number>> = {};
  const counts = scopes.pop();
  if (counts === undefined) return drained;
  for (let i = 0; i < counts.length; i++) {
    const value = counts[i]!;
    if (value === 0) continue;
    drained[INTERACTION_OPS[i]!] = value;
  }
  return drained;
}

/**
 * Events recorded since the last drain. Bounded: a drag produces one per
 * pointermove, and a profiler reading them once per frame wants the frame's
 * worth, not the session's.
 */
let events: InteractionEventCost[] = [];

/** Cap on retained events between drains — a stalled reader cannot grow the heap. */
const MAX_RETAINED_EVENTS = 256;

/** Record one routed event. No-op unless recording. */
export function recordInteractionEventCost(cost: InteractionEventCost): void {
  if (!recording) return;
  if (events.length >= MAX_RETAINED_EVENTS) events.shift();
  events.push(cost);
}

/**
 * Take the events routed since the last call.
 *
 * Draining, like every other per-frame accumulator here: a frame reports the
 * events that happened on it, and a frame nobody touched reports none rather
 * than repeating the last drag's.
 */
export function drainInteractionEventCosts(): readonly InteractionEventCost[] {
  if (events.length === 0) return NO_INTERACTION_COSTS;
  const drained = events;
  events = [];
  return drained;
}
