import {
  DEFAULT_PROTOTYPE_DIRECTION,
  type PrototypeAction,
  type PrototypeDirection,
  type PrototypeEasing,
  type PrototypeInteraction,
  type PrototypeOverlayPosition,
  type PrototypeTransition,
} from '@repo/engine/nodes';
import {
  isPrototypeScreen,
  prototypeOf,
  rootOf,
  type PrototypeScene,
} from './prototypeTypes';

/**
 * The prototype player's state machine: which screen is shown, the screens
 * behind it, the overlays over it, the transition in flight and the
 * after-delay interactions waiting to fire. Pure and framework-free — every
 * function takes the state and the current time and returns the next state
 * (the SAME object when nothing changed), so it is driven by a clock and an
 * input stream and never by a timer of its own.
 *
 * It reads the document as node VALUES (`PrototypeScene`) and never writes it.
 * A target frame that is missing or is not a screen makes its interaction do
 * nothing: `frameId` is a soft reference.
 */

/** One showing of a frame. `seq` tells two showings of the same frame apart. */
export interface PrototypeShownScreen {
  readonly frameId: string;
  readonly seq: number;
}

/**
 * A screen `back` can return to, with the transition that first brought it
 * in, so going back to it later and then back again replays that one too.
 */
export interface PrototypeHistoryEntry {
  readonly frameId: string;
  /** How the screen came in; null for the flow start and instant arrivals. */
  readonly arrivedBy: PrototypeTransition | null;
}

export interface PrototypeShownOverlay extends PrototypeShownScreen {
  readonly position: PrototypeOverlayPosition;
  readonly closeOnOutsideClick: boolean;
}

/** A transition bringing in one layer; `instant` never becomes one. */
export interface PrototypeActiveTransition {
  readonly target: 'screen' | 'overlay';
  /** The `seq` of the layer coming in. */
  readonly seq: number;
  /** The screen going out (`target: 'screen'` only). */
  readonly fromScreenId: string | null;
  readonly kind: 'dissolve' | 'slide-in' | 'push';
  readonly direction: PrototypeDirection;
  readonly durationMs: number;
  readonly easing: PrototypeEasing;
  readonly startedAt: number;
  /**
   * Played backwards: `back` undoing the transition that brought the screen
   * it leaves. The screen going out leaves the way it came in; the one it
   * returns to is underneath (a push runs the other way).
   */
  readonly reverse: boolean;
}

/** An after-delay interaction armed by the showing `ownerSeq`. */
export interface PrototypePendingTimer {
  readonly ownerSeq: number;
  readonly nodeId: string;
  readonly interactionId: string;
  readonly dueAt: number;
  readonly action: PrototypeAction;
}

export interface PrototypePlayerState {
  readonly flowStartId: string;
  readonly screen: PrototypeShownScreen;
  /** The transition that brought the current screen in, or null. */
  readonly arrivedBy: PrototypeTransition | null;
  /** Screens `back` returns to, oldest first. */
  readonly history: readonly PrototypeHistoryEntry[];
  /** Bottom to top. */
  readonly overlays: readonly PrototypeShownOverlay[];
  readonly transition: PrototypeActiveTransition | null;
  readonly timers: readonly PrototypePendingTimer[];
  readonly nextSeq: number;
}

/**
 * The shortest time an after-delay interaction waits after its screen is
 * shown: one frame. A showing is therefore always on screen before its own
 * after-delay can replace it, and a cycle of zero delays (A → B → A …)
 * advances one frame at a time instead of firing endlessly within one instant.
 */
export const MIN_AFTER_DELAY_MS = 1000 / 60;

/**
 * How many after-delay interactions may fire in one `advancePrototype` call,
 * so catching up after a long gap (a backgrounded tab) stays bounded.
 */
export const MAX_TIMER_FIRINGS_PER_ADVANCE = 64;

/**
 * How many screens `back` can return through. Older entries are dropped, so
 * an auto-advancing carousel left playing does not grow history forever.
 */
export const MAX_PROTOTYPE_HISTORY = 50;

export function startPrototype(
  scene: PrototypeScene,
  flowStartId: string,
  now: number,
): PrototypePlayerState | null {
  if (!isPrototypeScreen(scene.getNode(flowStartId))) return null;
  const screen = { frameId: flowStartId, seq: 0 };
  return {
    flowStartId,
    screen,
    arrivedBy: null,
    history: [],
    overlays: [],
    transition: null,
    timers: armTimers(scene, flowStartId, 0, now),
    nextSeq: 1,
  };
}

export function restartPrototype(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  now: number,
): PrototypePlayerState | null {
  return startPrototype(scene, state.flowStartId, now);
}

/**
 * The player's own Back (the HUD, a key): close the top overlay, else return
 * to the previous screen — exactly what a `back` interaction does.
 */
export function backPrototype(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  now: number,
): PrototypePlayerState {
  return performAction(
    advancePrototype(state, scene, now),
    scene,
    { kind: 'back' },
    now,
  );
}

/** Whether Back has anything to undo: an overlay to close or a screen to return to. */
export function canGoBackPrototype(state: PrototypePlayerState): boolean {
  return state.overlays.length > 0 || state.history.length > 0;
}

/** What a click on `nodeId` would do — the interaction, an outside close, or nothing. */
export type PrototypeClickOutcome =
  | { readonly kind: 'interaction'; readonly interaction: PrototypeInteraction }
  | { readonly kind: 'close-outside' }
  | null;

export function prototypeClickOutcome(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  nodeId: string | null,
): PrototypeClickOutcome {
  const root = nodeId === null ? null : rootOf(scene, nodeId);
  const top = state.overlays.at(-1);
  if (top) {
    if (root === top.frameId) return clickInteraction(scene, nodeId!, root);
    // Outside the top overlay: the screen and any overlay beneath are covered.
    return top.closeOnOutsideClick ? { kind: 'close-outside' } : null;
  }
  if (root !== state.screen.frameId) return null;
  return clickInteraction(scene, nodeId!, root);
}

/**
 * A click on the drawn node `nodeId` (`null`: nothing under the pointer).
 * The nearest ancestor-or-self carrying a click interaction answers it, with
 * its first click interaction in list order.
 */
export function clickPrototype(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  nodeId: string | null,
  now: number,
): PrototypePlayerState {
  const settled = advancePrototype(state, scene, now);
  const outcome = prototypeClickOutcome(settled, scene, nodeId);
  if (!outcome) return settled;
  if (outcome.kind === 'close-outside') return closeTopOverlay(settled);
  return performAction(settled, scene, outcome.interaction.action, now);
}

/**
 * Bring the state up to `now`: close an overlay whose frame has gone (nothing
 * of it is drawn, so nothing of it may cover the screen), fire every due
 * after-delay interaction (at its own due time, so what it starts is timed
 * from then) and end a transition whose duration has passed.
 */
export function advancePrototype(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  now: number,
): PrototypePlayerState {
  let next = withoutGoneOverlays(state, scene);
  for (let fired = 0; fired < MAX_TIMER_FIRINGS_PER_ADVANCE; fired++) {
    const due = earliest(next.timers);
    if (!due || due.dueAt > now) break;
    const rest = next.timers.filter((timer) => timer !== due);
    next = performAction(
      { ...next, timers: rest },
      scene,
      due.action,
      due.dueAt,
    );
  }
  if (next.transition && transitionEnd(next.transition) <= now) {
    next = { ...next, transition: null };
  }
  return next;
}

/** When the state next changes on its own, or null when it never will. */
export function nextPrototypeWakeAt(
  state: PrototypePlayerState,
): number | null {
  const times = state.timers.map((timer) => timer.dueAt);
  if (state.transition) times.push(transitionEnd(state.transition));
  return times.length ? Math.min(...times) : null;
}

export function performAction(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  action: PrototypeAction,
  now: number,
): PrototypePlayerState {
  switch (action.kind) {
    case 'navigate':
      return navigate(state, scene, action.frameId, action.transition, now);
    case 'back':
      return back(state, scene, now);
    case 'open-overlay':
      return openOverlay(state, scene, action, now);
    case 'close-overlay':
      return closeTopOverlay(state);
  }
}

function navigate(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  frameId: string,
  transition: PrototypeTransition,
  now: number,
): PrototypePlayerState {
  if (!isPrototypeScreen(scene.getNode(frameId))) return state;
  if (frameId === state.screen.frameId) {
    // Already here: only the overlays over it go.
    return state.overlays.length ? closeAllOverlays(state) : state;
  }
  const seq = state.nextSeq;
  return {
    ...state,
    screen: { frameId, seq },
    arrivedBy: timed(transition),
    history: pushHistory(state.history, {
      frameId: state.screen.frameId,
      arrivedBy: state.arrivedBy,
    }),
    overlays: [],
    transition: activeTransition(
      transition,
      'screen',
      seq,
      state.screen.frameId,
      now,
    ),
    timers: armTimers(scene, frameId, seq, now),
    nextSeq: seq + 1,
  };
}

function back(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  now: number,
): PrototypePlayerState {
  if (state.overlays.length) return closeTopOverlay(state);
  // A screen in history may have gone since it was left; skip it.
  const history = [...state.history];
  while (history.length) {
    const entry = history.pop()!;
    if (!isPrototypeScreen(scene.getNode(entry.frameId))) continue;
    const seq = state.nextSeq;
    return {
      ...state,
      screen: { frameId: entry.frameId, seq },
      arrivedBy: entry.arrivedBy,
      history,
      // What brought the screen being left plays backwards.
      transition: state.arrivedBy
        ? activeTransition(
            state.arrivedBy,
            'screen',
            seq,
            state.screen.frameId,
            now,
            true,
          )
        : null,
      timers: armTimers(scene, entry.frameId, seq, now),
      nextSeq: seq + 1,
    };
  }
  return state;
}

function openOverlay(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  action: Extract<PrototypeAction, { kind: 'open-overlay' }>,
  now: number,
): PrototypePlayerState {
  const { frameId } = action;
  if (
    !isPrototypeScreen(scene.getNode(frameId)) ||
    frameId === state.screen.frameId ||
    state.overlays.some((overlay) => overlay.frameId === frameId)
  )
    return state;
  const seq = state.nextSeq;
  const overlay: PrototypeShownOverlay = {
    frameId,
    seq,
    position: action.position,
    closeOnOutsideClick: action.closeOnOutsideClick,
  };
  return {
    ...state,
    overlays: [...state.overlays, overlay],
    transition: activeTransition(action.transition, 'overlay', seq, null, now),
    timers: [...state.timers, ...armTimers(scene, frameId, seq, now)],
    nextSeq: seq + 1,
  };
}

function closeTopOverlay(state: PrototypePlayerState): PrototypePlayerState {
  const top = state.overlays.at(-1);
  if (!top) return state;
  return withoutShowings(state, new Set([top.seq]));
}

function withoutGoneOverlays(
  state: PrototypePlayerState,
  scene: PrototypeScene,
): PrototypePlayerState {
  const gone = state.overlays.filter(
    (overlay) => !isPrototypeScreen(scene.getNode(overlay.frameId)),
  );
  return gone.length
    ? withoutShowings(state, new Set(gone.map((overlay) => overlay.seq)))
    : state;
}

function closeAllOverlays(state: PrototypePlayerState): PrototypePlayerState {
  return withoutShowings(
    state,
    new Set(state.overlays.map((overlay) => overlay.seq)),
  );
}

function withoutShowings(
  state: PrototypePlayerState,
  seqs: ReadonlySet<number>,
): PrototypePlayerState {
  return {
    ...state,
    overlays: state.overlays.filter((overlay) => !seqs.has(overlay.seq)),
    transition:
      state.transition && seqs.has(state.transition.seq)
        ? null
        : state.transition,
    timers: state.timers.filter((timer) => !seqs.has(timer.ownerSeq)),
  };
}

function activeTransition(
  transition: PrototypeTransition,
  target: PrototypeActiveTransition['target'],
  seq: number,
  fromScreenId: string | null,
  now: number,
  reverse = false,
): PrototypeActiveTransition | null {
  if (transition.kind === 'instant' || !(transition.durationMs > 0))
    return null;
  return {
    target,
    seq,
    fromScreenId,
    kind: transition.kind,
    direction: transition.direction ?? DEFAULT_PROTOTYPE_DIRECTION,
    durationMs: transition.durationMs,
    easing: transition.easing,
    startedAt: now,
    reverse,
  };
}

/** The transition when it animates; null for an instant (or zero-length) one. */
function timed(transition: PrototypeTransition): PrototypeTransition | null {
  return transition.kind === 'instant' || !(transition.durationMs > 0)
    ? null
    : transition;
}

function transitionEnd(transition: PrototypeActiveTransition): number {
  return transition.startedAt + transition.durationMs;
}

function clickInteraction(
  scene: PrototypeScene,
  nodeId: string,
  root: string,
): PrototypeClickOutcome {
  const seen = new Set<string>();
  let node = scene.getNode(nodeId);
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    const interaction = prototypeOf(node)?.interactions.find(
      (candidate) => candidate.trigger.kind === 'click',
    );
    if (interaction) return { kind: 'interaction', interaction };
    if (node.id === root || node.parentId === null) return null;
    node = scene.getNode(node.parentId);
  }
  return null;
}

/**
 * Every after-delay interaction in the frame's subtree, armed from `now`. A
 * hidden layer and what it holds arm nothing, as they answer no click.
 */
function armTimers(
  scene: PrototypeScene,
  frameId: string,
  ownerSeq: number,
  now: number,
): PrototypePendingTimer[] {
  const timers: PrototypePendingTimer[] = [];
  const seen = new Set<string>();
  const stack = [frameId];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = scene.getNode(id);
    if (node?.components.appearance.visible === false) continue;
    for (const interaction of prototypeOf(node)?.interactions ?? []) {
      if (interaction.trigger.kind !== 'after-delay') continue;
      timers.push({
        ownerSeq,
        nodeId: id,
        interactionId: interaction.id,
        dueAt: now + Math.max(MIN_AFTER_DELAY_MS, interaction.trigger.delayMs),
        action: interaction.action,
      });
    }
    const children = scene.getChildIds(id);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
  }
  return timers;
}

function pushHistory(
  history: readonly PrototypeHistoryEntry[],
  entry: PrototypeHistoryEntry,
): readonly PrototypeHistoryEntry[] {
  const next = [...history, entry];
  return next.length > MAX_PROTOTYPE_HISTORY
    ? next.slice(next.length - MAX_PROTOTYPE_HISTORY)
    : next;
}

function earliest(
  timers: readonly PrototypePendingTimer[],
): PrototypePendingTimer | undefined {
  let best: PrototypePendingTimer | undefined;
  for (const timer of timers)
    if (!best || timer.dueAt < best.dueAt) best = timer;
  return best;
}
