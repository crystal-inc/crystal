import { generateId } from '@repo/shared';

/**
 * Prototype — how a node behaves when its design is PLAYED: which screen a
 * click takes the viewer to, which overlay it opens, when the viewer goes
 * back. Pure data, like every other component: the editor never runs it; the
 * prototype player in `@repo/product` reads it while a flow plays.
 *
 * A screen is a top-level frame. `frameId` is a SOFT reference: nothing
 * removes or rewrites it when the frame goes away, so every reader tolerates
 * a missing target (the player ignores the interaction; the editor shows the
 * connection as broken). Copying a forest remaps a target that was copied
 * with it and keeps one outside it.
 */

/** What starts an interaction. */
export type PrototypeTrigger =
  | { readonly kind: 'click' }
  /** Fires once the screen holding the node has been shown for `delayMs`. */
  | { readonly kind: 'after-delay'; readonly delayMs: number };

export type PrototypeTransitionKind =
  'instant' | 'dissolve' | 'slide-in' | 'push';
export type PrototypeDirection = 'left' | 'right' | 'up' | 'down';
export type PrototypeEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';

/** How the next screen (or overlay) arrives. `instant` ignores the rest. */
export interface PrototypeTransition {
  readonly kind: PrototypeTransitionKind;
  /** The side the incoming screen enters FROM; `slide-in` and `push` only. */
  readonly direction?: PrototypeDirection;
  /** 0..`MAX_PROTOTYPE_DURATION_MS`. */
  readonly durationMs: number;
  readonly easing: PrototypeEasing;
}

/** Where an overlay sits over the screen that opened it. */
export type PrototypeOverlayPosition = 'center' | 'top' | 'bottom';

export type PrototypeAction =
  /** Replace the current screen with `frameId`, pushing history. */
  | {
      readonly kind: 'navigate';
      readonly frameId: string;
      readonly transition: PrototypeTransition;
    }
  /** Return to the previous screen (or close the top overlay first). */
  | { readonly kind: 'back' }
  /** Show `frameId` above the current screen, dimming it. */
  | {
      readonly kind: 'open-overlay';
      readonly frameId: string;
      readonly position: PrototypeOverlayPosition;
      /** Clicking outside the overlay closes it. */
      readonly closeOnOutsideClick: boolean;
      readonly transition: PrototypeTransition;
    }
  /** Close the topmost overlay. */
  | { readonly kind: 'close-overlay' };

export interface PrototypeInteraction {
  readonly id: string;
  readonly trigger: PrototypeTrigger;
  readonly action: PrototypeAction;
}

/** A named entry point into the prototype; only on a top-level frame. */
export interface PrototypeFlowStart {
  /** Trimmed, 1..`MAX_PROTOTYPE_FLOW_NAME_LENGTH` characters. */
  readonly name: string;
}

/**
 * Stored as ONE value (`prototype` key). An empty component — no interactions
 * and no flow start — is no component at all: it is stored as absent.
 */
export interface PrototypeComponent {
  /** At most `MAX_PROTOTYPE_INTERACTIONS_PER_NODE`, ids unique. Click order = list order. */
  readonly interactions: readonly PrototypeInteraction[];
  readonly flowStart?: PrototypeFlowStart;
}

export const MAX_PROTOTYPE_INTERACTIONS_PER_NODE = 16;
export const MAX_PROTOTYPE_DURATION_MS = 10_000;
export const MAX_PROTOTYPE_DELAY_MS = 600_000;
export const MAX_PROTOTYPE_FLOW_NAME_LENGTH = 80;
export const MAX_PROTOTYPE_ID_LENGTH = 256;

export const DEFAULT_PROTOTYPE_TRANSITION: PrototypeTransition = {
  kind: 'instant',
  durationMs: 300,
  easing: 'ease-out',
};

/**
 * The side a `slide-in` or `push` with no `direction` enters FROM: the right,
 * as the next screen of a forward flow does. Every reader (the player, the
 * editor's defaults and its panel) reads this one value.
 */
export const DEFAULT_PROTOTYPE_DIRECTION: PrototypeDirection = 'right';

export const PROTOTYPE_TRANSITION_KINDS: readonly PrototypeTransitionKind[] = [
  'instant',
  'dissolve',
  'slide-in',
  'push',
];
export const PROTOTYPE_DIRECTIONS: readonly PrototypeDirection[] = [
  'left',
  'right',
  'up',
  'down',
];
export const PROTOTYPE_EASINGS: readonly PrototypeEasing[] = [
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
];
export const PROTOTYPE_OVERLAY_POSITIONS: readonly PrototypeOverlayPosition[] =
  ['center', 'top', 'bottom'];

/** Transition kinds that read `direction`. */
const DIRECTIONAL_TRANSITIONS: ReadonlySet<PrototypeTransitionKind> = new Set([
  'slide-in',
  'push',
]);

/** Something `repairPrototypeComponent` dropped or changed. */
export interface PrototypeRepair {
  /** `component` when the value as a whole (or one of its own keys) was the problem. */
  readonly field: 'component' | 'interactions' | 'flowStart';
  /** Position of the interaction in the authored `interactions` array. */
  readonly index?: number;
  /** The interaction's id when it carried a usable one. */
  readonly id?: string;
  /** `true` when the interaction itself was dropped, not merely corrected. */
  readonly dropped?: boolean;
  readonly message: string;
}

export interface RepairedPrototypeComponent {
  /** `null` when nothing survives: an empty component is no component. */
  readonly component: PrototypeComponent | null;
  /** Empty when the value was already canonical. */
  readonly repairs: readonly PrototypeRepair[];
}

/**
 * Total validation of an untrusted `prototype` value. Returns a fresh copy
 * holding only what is valid, or `null` when nothing survives (an empty
 * component is stored as absent). Never throws.
 */
export function validatePrototypeComponent(
  value: unknown,
): PrototypeComponent | null {
  return repairPrototypeComponent(value).component;
}

/**
 * `validatePrototypeComponent` plus everything it dropped or changed — what a
 * strict boundary refuses and a lenient one reports. Invalid interactions are
 * dropped one by one (as is a repeated id, or one past
 * `MAX_PROTOTYPE_INTERACTIONS_PER_NODE`); a duration or a delay outside its
 * range is clamped; a `direction` on a transition that reads none is dropped;
 * the flow name is trimmed, and dropped when empty or too long. Never throws.
 */
export function repairPrototypeComponent(
  value: unknown,
): RepairedPrototypeComponent {
  const repairs: PrototypeRepair[] = [];
  try {
    return readComponent(value, repairs);
  } catch {
    // Throwing getters or Proxy traps: nothing in the value can be trusted.
    return {
      component: null,
      repairs: [{ field: 'component', message: 'unreadable' }],
    };
  }
}

/** One field of the component read on its own. */
export interface RepairedPrototypeField {
  /** `undefined` when nothing in the value is valid. */
  readonly value: PrototypeInteraction[] | PrototypeFlowStart | undefined;
  /** Empty when the value was already canonical. */
  readonly repairs: readonly PrototypeRepair[];
}

/**
 * `repairPrototypeComponent` for ONE field's value: an instance's own
 * prototype is stored field by field, as root overrides. An empty
 * `interactions` list is canonical here: it says the instance has none.
 */
export function repairPrototypeField(
  field: keyof PrototypeComponent,
  value: unknown,
): RepairedPrototypeField {
  const { component, repairs } = repairPrototypeComponent(
    field === 'interactions'
      ? { interactions: value ?? null }
      : { interactions: [], flowStart: value ?? null },
  );
  if (field === 'flowStart') return { value: component?.flowStart, repairs };
  return {
    value: component
      ? [...component.interactions]
      : repairs.length === 0
        ? []
        : undefined,
    repairs,
  };
}

/**
 * One interaction checked on its own, with the corrections it needed, or why
 * it must be dropped. Never throws.
 */
export type PrototypeInteractionValidation =
  | {
      readonly ok: true;
      readonly interaction: PrototypeInteraction;
      /** Messages for every correction (a clamp, a dropped `direction`). */
      readonly repairs: readonly string[];
    }
  | { readonly ok: false; readonly reason: string };

export function diagnosePrototypeInteraction(
  value: unknown,
): PrototypeInteractionValidation {
  try {
    return readInteraction(value);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

/** A new interaction with a fresh id; nothing nested is shared with `init`. */
export function createPrototypeInteraction(
  init: Omit<PrototypeInteraction, 'id'>,
): PrototypeInteraction {
  return clonePrototypeInteraction({ ...init, id: generateId() });
}

/** A deep copy: nothing nested is shared with the source. */
export function clonePrototypeComponent(
  component: PrototypeComponent,
): PrototypeComponent {
  const copy: {
    -readonly [K in keyof PrototypeComponent]: PrototypeComponent[K];
  } = {
    interactions: component.interactions.map(clonePrototypeInteraction),
  };
  if (component.flowStart !== undefined) {
    copy.flowStart = { name: component.flowStart.name };
  }
  return copy;
}

function clonePrototypeInteraction(
  interaction: PrototypeInteraction,
): PrototypeInteraction {
  return {
    id: interaction.id,
    trigger: { ...interaction.trigger },
    action: cloneAction(interaction.action),
  };
}

function cloneAction(action: PrototypeAction): PrototypeAction {
  switch (action.kind) {
    case 'navigate':
    case 'open-overlay':
      return { ...action, transition: { ...action.transition } };
    case 'back':
    case 'close-overlay':
      return { kind: action.kind };
  }
}

/** The screen an action opens, or `null` for `back` / `close-overlay`. */
export function prototypeActionTarget(action: PrototypeAction): string | null {
  return action.kind === 'navigate' || action.kind === 'open-overlay'
    ? action.frameId
    : null;
}

/**
 * The component with every target `remap` names replaced, or the very same
 * object when nothing changed. Targets `remap` does not name are kept.
 */
export function remapPrototypeTargets(
  component: PrototypeComponent,
  remap: (frameId: string) => string | undefined,
): PrototypeComponent {
  let changed = false;
  const interactions = component.interactions.map((interaction) => {
    const { action } = interaction;
    if (action.kind !== 'navigate' && action.kind !== 'open-overlay') {
      return interaction;
    }
    const next = remap(action.frameId);
    if (next === undefined || next === action.frameId) return interaction;
    changed = true;
    return { ...interaction, action: { ...action, frameId: next } };
  });
  return changed ? { ...component, interactions } : component;
}

/**
 * A stored `interactions` list (untrusted, e.g. an instance override payload)
 * with every target `remap` names replaced, or the very same value when
 * nothing changed or it is not a valid list. A valid list that does change is
 * returned in its canonical form.
 */
export function remapPrototypeInteractionsValue(
  value: unknown,
  remap: (frameId: string) => string | undefined,
): unknown {
  const component = validatePrototypeComponent({ interactions: value });
  if (component === null) return value;
  const remapped = remapPrototypeTargets(component, remap);
  return remapped === component ? value : remapped.interactions;
}

// ── reading ──

const COMPONENT_KEYS: ReadonlySet<string> = new Set([
  'interactions',
  'flowStart',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Own keys whose value is not `undefined` (a key holding `undefined` is absent). */
function presentKeys(value: Record<string, unknown>): string[] {
  return Object.keys(value).filter((key) => value[key] !== undefined);
}

function isId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_PROTOTYPE_ID_LENGTH
  );
}

function oneOf<T extends string>(
  options: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === 'string' && (options as readonly string[]).includes(value)
  );
}

function readComponent(
  value: unknown,
  repairs: PrototypeRepair[],
): RepairedPrototypeComponent {
  if (!isPlainObject(value)) {
    return {
      component: null,
      repairs: [{ field: 'component', message: 'not an object' }],
    };
  }
  for (const key of presentKeys(value)) {
    if (!COMPONENT_KEYS.has(key)) {
      repairs.push({ field: 'component', message: `unknown key "${key}"` });
    }
  }

  const interactions: PrototypeInteraction[] = [];
  const raw = value.interactions;
  if (raw !== undefined && !Array.isArray(raw)) {
    repairs.push({
      field: 'interactions',
      message: 'interactions must be an array',
    });
  } else if (raw !== undefined) {
    const ids = new Set<string>();
    raw.forEach((entry: unknown, index) => {
      const result = readInteraction(entry);
      if (!result.ok) {
        const id =
          isPlainObject(entry) && isId(entry.id) ? entry.id : undefined;
        repairs.push({
          field: 'interactions',
          index,
          ...(id === undefined ? {} : { id }),
          dropped: true,
          message: result.reason,
        });
        return;
      }
      const { interaction } = result;
      const base = {
        field: 'interactions',
        index,
        id: interaction.id,
      } as const;
      if (ids.has(interaction.id)) {
        repairs.push({
          ...base,
          dropped: true,
          message: `duplicate id "${interaction.id}"`,
        });
        return;
      }
      if (interactions.length >= MAX_PROTOTYPE_INTERACTIONS_PER_NODE) {
        repairs.push({
          ...base,
          dropped: true,
          message: `more than ${MAX_PROTOTYPE_INTERACTIONS_PER_NODE} interactions`,
        });
        return;
      }
      for (const message of result.repairs) repairs.push({ ...base, message });
      ids.add(interaction.id);
      interactions.push(interaction);
    });
  } else {
    repairs.push({ field: 'interactions', message: 'interactions is missing' });
  }

  const flowStart = readFlowStart(value.flowStart, repairs);
  if (interactions.length === 0 && flowStart === undefined) {
    return { component: null, repairs };
  }
  return {
    component:
      flowStart === undefined ? { interactions } : { interactions, flowStart },
    repairs,
  };
}

function readFlowStart(
  value: unknown,
  repairs: PrototypeRepair[],
): PrototypeFlowStart | undefined {
  if (value === undefined) return undefined;
  const fail = (message: string): undefined => {
    repairs.push({ field: 'flowStart', dropped: true, message });
    return undefined;
  };
  if (!isPlainObject(value)) return fail('flowStart must be an object');
  const keys = presentKeys(value);
  const unknown = keys.find((key) => key !== 'name');
  if (unknown !== undefined) return fail(`unknown key "${unknown}"`);
  if (typeof value.name !== 'string') return fail('name must be a string');
  const name = value.name.trim();
  if (name.length === 0) return fail('name is empty');
  if (name.length > MAX_PROTOTYPE_FLOW_NAME_LENGTH) {
    return fail(
      `name is longer than ${MAX_PROTOTYPE_FLOW_NAME_LENGTH} characters`,
    );
  }
  if (name !== value.name) {
    repairs.push({ field: 'flowStart', message: 'name was trimmed' });
  }
  return { name };
}

const INTERACTION_KEYS: ReadonlySet<string> = new Set([
  'id',
  'trigger',
  'action',
]);

function readInteraction(value: unknown): PrototypeInteractionValidation {
  const fail = (reason: string): PrototypeInteractionValidation => ({
    ok: false,
    reason,
  });
  if (!isPlainObject(value)) return fail('not an object');
  const unknown = presentKeys(value).find((key) => !INTERACTION_KEYS.has(key));
  if (unknown !== undefined) return fail(`unknown key "${unknown}"`);
  if (!isId(value.id)) {
    return fail(
      `id must be a string of 1..${MAX_PROTOTYPE_ID_LENGTH} characters`,
    );
  }
  const repairs: string[] = [];
  const trigger = readTrigger(value.trigger, repairs);
  if (typeof trigger === 'string') return fail(trigger);
  const action = readAction(value.action, repairs);
  if (typeof action === 'string') return fail(action);
  return { ok: true, interaction: { id: value.id, trigger, action }, repairs };
}

/** A finite number held to `[0, max]`, the clamp reported; a reason when not a number. */
function readBoundedNumber(
  value: unknown,
  label: string,
  max: number,
  repairs: string[],
): number | { reason: string } {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { reason: `${label} must be a finite number` };
  }
  const clamped = Math.min(max, Math.max(0, value));
  if (clamped !== value)
    repairs.push(`${label} ${value} clamped to ${clamped}`);
  return clamped;
}

function readTrigger(
  value: unknown,
  repairs: string[],
): PrototypeTrigger | string {
  if (!isPlainObject(value)) return 'trigger must be an object';
  const keys = presentKeys(value);
  if (value.kind === 'click') {
    const unknown = keys.find((key) => key !== 'kind');
    return unknown === undefined
      ? { kind: 'click' }
      : `trigger: unknown key "${unknown}"`;
  }
  if (value.kind === 'after-delay') {
    const unknown = keys.find((key) => key !== 'kind' && key !== 'delayMs');
    if (unknown !== undefined) return `trigger: unknown key "${unknown}"`;
    const delayMs = readBoundedNumber(
      value.delayMs,
      'trigger.delayMs',
      MAX_PROTOTYPE_DELAY_MS,
      repairs,
    );
    if (typeof delayMs !== 'number') return delayMs.reason;
    return { kind: 'after-delay', delayMs };
  }
  return 'trigger.kind must be "click" or "after-delay"';
}

const TRANSITION_KEYS: ReadonlySet<string> = new Set([
  'kind',
  'direction',
  'durationMs',
  'easing',
]);

function readTransition(
  value: unknown,
  repairs: string[],
): PrototypeTransition | string {
  if (!isPlainObject(value)) return 'action.transition must be an object';
  const unknown = presentKeys(value).find((key) => !TRANSITION_KEYS.has(key));
  if (unknown !== undefined)
    return `action.transition: unknown key "${unknown}"`;
  if (!oneOf(PROTOTYPE_TRANSITION_KINDS, value.kind)) {
    return `action.transition.kind must be one of ${PROTOTYPE_TRANSITION_KINDS.join(', ')}`;
  }
  const durationMs = readBoundedNumber(
    value.durationMs,
    'action.transition.durationMs',
    MAX_PROTOTYPE_DURATION_MS,
    repairs,
  );
  if (typeof durationMs !== 'number') return durationMs.reason;
  if (!oneOf(PROTOTYPE_EASINGS, value.easing)) {
    return `action.transition.easing must be one of ${PROTOTYPE_EASINGS.join(', ')}`;
  }
  const transition: {
    -readonly [K in keyof PrototypeTransition]: PrototypeTransition[K];
  } = {
    kind: value.kind,
    durationMs,
    easing: value.easing,
  };
  if (value.direction !== undefined) {
    if (!oneOf(PROTOTYPE_DIRECTIONS, value.direction)) {
      return `action.transition.direction must be one of ${PROTOTYPE_DIRECTIONS.join(', ')}`;
    }
    if (DIRECTIONAL_TRANSITIONS.has(value.kind))
      transition.direction = value.direction;
    else
      repairs.push(
        `action.transition.direction dropped: "${value.kind}" reads none`,
      );
  }
  return transition;
}

function readAction(
  value: unknown,
  repairs: string[],
): PrototypeAction | string {
  if (!isPlainObject(value)) return 'action must be an object';
  const keys = presentKeys(value);
  const allowOnly = (allowed: readonly string[]): string | null => {
    const unknown = keys.find((key) => !allowed.includes(key));
    return unknown === undefined ? null : `action: unknown key "${unknown}"`;
  };
  switch (value.kind) {
    case 'back':
    case 'close-overlay':
      return allowOnly(['kind']) ?? { kind: value.kind };
    case 'navigate': {
      const unknown = allowOnly(['kind', 'frameId', 'transition']);
      if (unknown !== null) return unknown;
      if (!isId(value.frameId)) {
        return `action.frameId must be a string of 1..${MAX_PROTOTYPE_ID_LENGTH} characters`;
      }
      const transition = readTransition(value.transition, repairs);
      if (typeof transition === 'string') return transition;
      return { kind: 'navigate', frameId: value.frameId, transition };
    }
    case 'open-overlay': {
      const unknown = allowOnly([
        'kind',
        'frameId',
        'position',
        'closeOnOutsideClick',
        'transition',
      ]);
      if (unknown !== null) return unknown;
      if (!isId(value.frameId)) {
        return `action.frameId must be a string of 1..${MAX_PROTOTYPE_ID_LENGTH} characters`;
      }
      if (!oneOf(PROTOTYPE_OVERLAY_POSITIONS, value.position)) {
        return `action.position must be one of ${PROTOTYPE_OVERLAY_POSITIONS.join(', ')}`;
      }
      if (typeof value.closeOnOutsideClick !== 'boolean') {
        return 'action.closeOnOutsideClick must be true or false';
      }
      const transition = readTransition(value.transition, repairs);
      if (typeof transition === 'string') return transition;
      return {
        kind: 'open-overlay',
        frameId: value.frameId,
        position: value.position,
        closeOnOutsideClick: value.closeOnOutsideClick,
        transition,
      };
    }
    default:
      return 'action.kind must be one of navigate, back, open-overlay, close-overlay';
  }
}
