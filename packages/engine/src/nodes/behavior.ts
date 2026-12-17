import { generateId } from '@repo/shared';

/**
 * Behavior: per-node interaction entries (CSS / JS / HTML / navigate) an
 * agent authors and the HTML twin renders. Pure data: the canvas never
 * executes any of it.
 */
export type BehaviorKind =
  'hover' | 'press' | 'scroll' | 'load' | 'always' | 'navigate' | 'custom';

/** The unit a number param is emitted with; `''` is a bare number. */
export type BehaviorParamUnit = 'px' | 'ms' | 's' | '%' | 'deg' | '';

export type BehaviorParamType = 'number' | 'color' | 'select' | 'toggle';

interface BehaviorParamBase {
  /** CSS custom-property safe slug: the entry's CSS reads it as `var(--<key>)`. */
  readonly key: string;
  /** What the panel shows beside the field. */
  readonly label: string;
}

export interface BehaviorNumberParam extends BehaviorParamBase {
  readonly type: 'number';
  readonly value: number;
  readonly unit?: BehaviorParamUnit;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

export interface BehaviorColorParam extends BehaviorParamBase {
  readonly type: 'color';
  /** `#RRGGBB` or `#RRGGBBAA`, either case. */
  readonly value: string;
}

export interface BehaviorSelectParam extends BehaviorParamBase {
  readonly type: 'select';
  readonly value: string;
  readonly options: readonly string[];
}

export interface BehaviorToggleParam extends BehaviorParamBase {
  readonly type: 'toggle';
  readonly value: boolean;
}

/**
 * One agent-authored, designer-tunable value of a behavior entry. The HTML
 * export emits it as the CSS custom property `--<key>` on the entry's node and
 * hands it to the entry's script as `crystal.params[<key>]`.
 */
export type BehaviorParam =
  | BehaviorNumberParam
  | BehaviorColorParam
  | BehaviorSelectParam
  | BehaviorToggleParam;

/** A param's typed value as the entry's script reads it. */
export type BehaviorParamValue = BehaviorParam['value'];

export interface BehaviorEntry {
  readonly id: string;
  readonly kind: BehaviorKind;
  readonly title: string;
  readonly enabled: boolean;
  /** Plain-language intent, trimmed, 1..`MAX_BEHAVIOR_DESCRIPTION_LENGTH` characters. */
  readonly description?: string;
  /** At most `MAX_BEHAVIOR_PARAMS`, keys unique within the entry. */
  readonly params?: readonly BehaviorParam[];
  /** Named structural targets, remapped with a copied forest and exposed as `crystal.refs`. */
  readonly nodeRefs?: Readonly<Record<string, string>>;
  readonly css?: string;
  readonly js?: string;
  readonly html?: string;
  readonly navigate?: { readonly frameId: string };
}

export interface BehaviorComponent {
  readonly entries: readonly BehaviorEntry[];
}

export const BEHAVIOR_KINDS: readonly BehaviorKind[] = [
  'hover',
  'press',
  'scroll',
  'load',
  'always',
  'navigate',
  'custom',
];

export const MAX_BEHAVIOR_ENTRIES_PER_NODE = 32;
/** Per css / js / html field, measured in UTF-8 bytes. */
export const MAX_BEHAVIOR_CODE_BYTES = 16_384;
export const MAX_BEHAVIOR_TITLE_LENGTH = 120;
/** UTF-16 units of a trimmed description. */
export const MAX_BEHAVIOR_DESCRIPTION_LENGTH = 500;
export const MAX_BEHAVIOR_PARAMS = 8;
export const MAX_BEHAVIOR_PARAM_LABEL_LENGTH = 40;
export const MAX_BEHAVIOR_SELECT_OPTIONS = 12;
/** Fits a captured scene's 128 controls, 24 variants and owner without unbounded metadata. */
export const MAX_BEHAVIOR_NODE_REFS = 160;
export const MAX_BEHAVIOR_NODE_REF_ID_LENGTH = 256;

export const BEHAVIOR_PARAM_TYPES: readonly BehaviorParamType[] = [
  'number',
  'color',
  'select',
  'toggle',
];
export const BEHAVIOR_PARAM_UNITS: readonly BehaviorParamUnit[] = [
  'px',
  'ms',
  's',
  '%',
  'deg',
  '',
];

/** A param key: safe as the name of a CSS custom property (`--<key>`). */
export const BEHAVIOR_PARAM_KEY_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/**
 * A select option, emitted verbatim as a CSS value (`ease-out`,
 * `cubic-bezier(0.2, 0, 0, 1)`). Its parentheses must also balance, so an
 * option can never open a block that swallows the rule's closing brace.
 */
export const BEHAVIOR_SELECT_OPTION_PATTERN = /^[A-Za-z0-9.,()% -]{1,48}$/;
export const BEHAVIOR_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

const ENTRY_KEYS: ReadonlySet<string> = new Set([
  'id',
  'kind',
  'title',
  'enabled',
  'description',
  'params',
  'nodeRefs',
  'css',
  'js',
  'html',
  'navigate',
]);

const CODE_FIELDS = ['css', 'js', 'html'] as const;

type MutableBehaviorEntry = {
  -readonly [K in keyof BehaviorEntry]: BehaviorEntry[K];
};

const utf8 = new TextEncoder();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isBehaviorKind(value: unknown): value is BehaviorKind {
  return (
    typeof value === 'string' &&
    (BEHAVIOR_KINDS as readonly string[]).includes(value)
  );
}

/** The size a css / js / html field is measured in: its UTF-8 bytes. */
export function behaviorCodeByteLength(value: string): number {
  return utf8.encode(value).byteLength;
}

/** Whether one css / js / html field fits `MAX_BEHAVIOR_CODE_BYTES`. */
export function isBehaviorCodeWithinCap(value: string): boolean {
  // UTF-8 spends at most 3 bytes per UTF-16 code unit, so a string
  // whose code-unit length already fits under cap / 3 cannot exceed the cap.
  if (value.length * 3 <= MAX_BEHAVIOR_CODE_BYTES) return true;
  if (value.length > MAX_BEHAVIOR_CODE_BYTES) return false;
  return behaviorCodeByteLength(value) <= MAX_BEHAVIOR_CODE_BYTES;
}

function validateNavigate(value: unknown): { frameId: string } | null {
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== 'frameId') return null;
  const { frameId } = value;
  if (typeof frameId !== 'string' || frameId.length === 0) return null;
  return { frameId };
}

/** A bounded plain record of slug aliases and structural node IDs, copied without shared state. Never throws. */
export function readBehaviorNodeRefs(
  value: unknown,
): Record<string, string> | null {
  try {
    if (!isPlainObject(value)) return null;
    const keys = Reflect.ownKeys(value);
    if (keys.length > MAX_BEHAVIOR_NODE_REFS) return null;
    const refs: Record<string, string> = {};
    for (const key of keys) {
      if (typeof key !== 'string' || !BEHAVIOR_PARAM_KEY_PATTERN.test(key))
        return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !('value' in descriptor)) return null;
      const target: unknown = descriptor.value;
      if (
        typeof target !== 'string' ||
        target.length === 0 ||
        target.length > MAX_BEHAVIOR_NODE_REF_ID_LENGTH
      )
        return null;
      refs[key] = target;
    }
    return refs;
  } catch {
    return null;
  }
}

/** Something `repairBehaviorEntry` dropped or changed while keeping the entry. */
export interface BehaviorEntryRepair {
  readonly field: 'description' | 'params';
  /** Position of the param in the authored `params` array, for a param repair. */
  readonly index?: number;
  /** The param's key when it carried a usable one. */
  readonly key?: string;
  readonly message: string;
}

export interface RepairedBehaviorEntry {
  readonly entry: BehaviorEntry;
  /** Empty when the entry was already canonical. */
  readonly repairs: readonly BehaviorEntryRepair[];
}

/**
 * Total, closed-shape validation of one untrusted behavior entry. Returns a
 * fresh copy holding only the present fields, or `null` when the value must be
 * dropped. A key whose value is `undefined` counts as absent. Never throws.
 *
 * The optional `description` and `params` never cost the entry: an invalid
 * description and each invalid param are dropped on their own, and a number
 * param outside its `min`/`max` is clamped. `repairBehaviorEntry` reports
 * those changes; this is its entry alone.
 */
export function validateBehaviorEntry(value: unknown): BehaviorEntry | null {
  return repairBehaviorEntry(value)?.entry ?? null;
}

/**
 * `validateBehaviorEntry` plus what it had to drop or change to keep the
 * entry: what a strict boundary refuses and a lenient one reports.
 */
export function repairBehaviorEntry(
  value: unknown,
): RepairedBehaviorEntry | null {
  const result = diagnoseBehaviorEntry(value);
  return result.ok ? { entry: result.entry, repairs: result.repairs } : null;
}

export type BehaviorEntryValidation =
  | ({ readonly ok: true } & RepairedBehaviorEntry)
  | { readonly ok: false; readonly reason: string };

/**
 * `repairBehaviorEntry`, saying WHY an entry must be dropped: an unknown key,
 * a missing or wrong-typed required field, a title or code field over its cap,
 * a malformed `navigate`. The reason is a short phrase for an author to act on.
 */
export function diagnoseBehaviorEntry(value: unknown): BehaviorEntryValidation {
  // Untrusted input can carry throwing getters or Proxy traps; any throw while
  // inspecting it means the entry cannot be trusted, so it is dropped.
  try {
    return readBehaviorEntry(value);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

function readBehaviorEntry(value: unknown): BehaviorEntryValidation {
  const fail = (reason: string): BehaviorEntryValidation => ({
    ok: false,
    reason,
  });
  if (!isPlainObject(value)) return fail('not an object');
  for (const key of Object.keys(value)) {
    if (value[key] !== undefined && !ENTRY_KEYS.has(key)) {
      return fail(
        `unknown key "${key}" (allowed: ${[...ENTRY_KEYS].join(', ')})`,
      );
    }
  }

  const { id, kind, title, enabled } = value;
  if (typeof id !== 'string' || id.length === 0) {
    return fail('id must be a non-empty string');
  }
  if (!isBehaviorKind(kind)) {
    return fail(`kind must be one of ${BEHAVIOR_KINDS.join(', ')}`);
  }
  if (typeof title !== 'string') return fail('title must be a string');
  if (title.length > MAX_BEHAVIOR_TITLE_LENGTH) {
    return fail(
      `title is ${title.length} characters (max ${MAX_BEHAVIOR_TITLE_LENGTH})`,
    );
  }
  if (typeof enabled !== 'boolean') {
    return fail('enabled must be true or false');
  }

  const entry: MutableBehaviorEntry = { id, kind, title, enabled };
  const repairs: BehaviorEntryRepair[] = [];

  for (const field of CODE_FIELDS) {
    const code = value[field];
    if (code === undefined) continue;
    if (typeof code !== 'string') return fail(`${field} must be a string`);
    if (!isBehaviorCodeWithinCap(code)) {
      return fail(
        `${field} is ${behaviorCodeByteLength(code)} bytes (max ${MAX_BEHAVIOR_CODE_BYTES})`,
      );
    }
    entry[field] = code;
  }

  if (value.navigate !== undefined) {
    const navigate = validateNavigate(value.navigate);
    if (navigate === null) {
      return fail('navigate must be {"frameId":"<frame id>"}');
    }
    entry.navigate = navigate;
  }

  if (value.description !== undefined) {
    const description = readDescription(value.description);
    if (typeof description === 'string') {
      entry.description = description;
      if (description !== value.description) {
        repairs.push({
          field: 'description',
          message: 'description was trimmed',
        });
      }
    } else repairs.push({ field: 'description', message: description.reason });
  }

  if (value.params !== undefined) {
    const params = readParams(value.params, repairs);
    if (params !== null) entry.params = params;
  }

  if (value.nodeRefs !== undefined) {
    const nodeRefs = readBehaviorNodeRefs(value.nodeRefs);
    if (nodeRefs === null)
      return fail(
        'nodeRefs must be a bounded record of slug aliases and non-empty node IDs',
      );
    entry.nodeRefs = nodeRefs;
  }

  return { ok: true, entry, repairs };
}

function readDescription(value: unknown): string | { reason: string } {
  if (typeof value !== 'string') {
    return { reason: 'description dropped: not a string' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return { reason: 'description dropped: empty' };
  if (trimmed.length > MAX_BEHAVIOR_DESCRIPTION_LENGTH) {
    return {
      reason: `description dropped: longer than ${MAX_BEHAVIOR_DESCRIPTION_LENGTH} characters`,
    };
  }
  return trimmed;
}

function readParams(
  value: unknown,
  repairs: BehaviorEntryRepair[],
): BehaviorParam[] | null {
  if (!Array.isArray(value)) {
    repairs.push({ field: 'params', message: 'params dropped: not an array' });
    return null;
  }
  const params: BehaviorParam[] = [];
  const keys = new Set<string>();
  (value as readonly unknown[]).forEach((raw, index) => {
    const rawKey = isPlainObject(raw) ? raw.key : undefined;
    const key = typeof rawKey === 'string' ? rawKey : undefined;
    const drop = (reason: string): void => {
      repairs.push({
        field: 'params',
        index,
        ...(key === undefined ? {} : { key }),
        message: `param ${index}${key === undefined ? '' : ` "${key}"`} dropped: ${reason}`,
      });
    };
    const result = readBehaviorParam(raw);
    if (!result.ok) return drop(result.reason);
    const { param } = result;
    if (keys.has(param.key)) return drop('repeats a key');
    if (params.length >= MAX_BEHAVIOR_PARAMS) {
      return drop(`at most ${MAX_BEHAVIOR_PARAMS} params`);
    }
    if (result.clamped) {
      repairs.push({
        field: 'params',
        index,
        key: param.key,
        message: `param ${index} "${param.key}" value clamped into its range`,
      });
    }
    keys.add(param.key);
    params.push(param);
  });
  return params;
}

const PARAM_KEYS: Readonly<Record<BehaviorParamType, ReadonlySet<string>>> = {
  number: new Set([
    'key',
    'label',
    'type',
    'value',
    'unit',
    'min',
    'max',
    'step',
  ]),
  color: new Set(['key', 'label', 'type', 'value']),
  select: new Set(['key', 'label', 'type', 'value', 'options']),
  toggle: new Set(['key', 'label', 'type', 'value']),
};

export type BehaviorParamValidation =
  | {
      readonly ok: true;
      readonly param: BehaviorParam;
      readonly clamped: boolean;
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Closed-shape validation of one untrusted param: a fresh copy holding only
 * its present fields, with a number value clamped into `[min, max]`
 * (`clamped` says so), or the reason it must be dropped. Never throws.
 */
export function validateBehaviorParam(value: unknown): BehaviorParamValidation {
  try {
    return readBehaviorParam(value);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

function readBehaviorParam(value: unknown): BehaviorParamValidation {
  const fail = (reason: string): BehaviorParamValidation => ({
    ok: false,
    reason,
  });
  if (!isPlainObject(value)) return fail('not an object');
  const { key, label, type } = value;
  if (
    typeof type !== 'string' ||
    !(BEHAVIOR_PARAM_TYPES as readonly string[]).includes(type)
  ) {
    return fail('unknown type');
  }
  const paramType = type as BehaviorParamType;
  for (const field of Object.keys(value)) {
    if (value[field] !== undefined && !PARAM_KEYS[paramType].has(field)) {
      return fail(`unknown field "${field}"`);
    }
  }
  if (typeof key !== 'string' || !BEHAVIOR_PARAM_KEY_PATTERN.test(key)) {
    return fail('key is not a lowercase slug of at most 32 characters');
  }
  if (
    typeof label !== 'string' ||
    label.trim().length === 0 ||
    label.length > MAX_BEHAVIOR_PARAM_LABEL_LENGTH
  ) {
    return fail(
      `label must be 1..${MAX_BEHAVIOR_PARAM_LABEL_LENGTH} characters`,
    );
  }
  const raw = value.value;
  switch (paramType) {
    case 'number': {
      if (!isFiniteNumber(raw)) return fail('value is not a finite number');
      const param: {
        -readonly [K in keyof BehaviorNumberParam]: BehaviorNumberParam[K];
      } = {
        key,
        label,
        type: 'number',
        value: raw,
      };
      const { unit, min, max, step } = value;
      if (unit !== undefined) {
        if (
          typeof unit !== 'string' ||
          !(BEHAVIOR_PARAM_UNITS as readonly string[]).includes(unit)
        ) {
          return fail('unknown unit');
        }
        param.unit = unit as BehaviorParamUnit;
      }
      if (min !== undefined) {
        if (!isFiniteNumber(min)) return fail('min is not a finite number');
        param.min = min;
      }
      if (max !== undefined) {
        if (!isFiniteNumber(max)) return fail('max is not a finite number');
        param.max = max;
      }
      if (
        param.min !== undefined &&
        param.max !== undefined &&
        param.min > param.max
      ) {
        return fail('min is greater than max');
      }
      if (step !== undefined) {
        if (!isFiniteNumber(step) || step <= 0)
          return fail('step is not a positive number');
        param.step = step;
      }
      const clampedValue = clampBehaviorNumber(param, raw);
      param.value = clampedValue;
      return { ok: true, param, clamped: !Object.is(clampedValue, raw) };
    }
    case 'color':
      if (typeof raw !== 'string' || !BEHAVIOR_COLOR_PATTERN.test(raw)) {
        return fail('value is not a #RRGGBB or #RRGGBBAA color');
      }
      return {
        ok: true,
        param: { key, label, type: 'color', value: raw },
        clamped: false,
      };
    case 'select': {
      const { options } = value;
      if (
        !Array.isArray(options) ||
        options.length === 0 ||
        options.length > MAX_BEHAVIOR_SELECT_OPTIONS
      ) {
        return fail(
          `options must hold 1..${MAX_BEHAVIOR_SELECT_OPTIONS} strings`,
        );
      }
      const copy: string[] = [];
      for (const option of options as readonly unknown[]) {
        if (!isBehaviorSelectOption(option))
          return fail('an option is not a safe CSS value');
        copy.push(option);
      }
      if (typeof raw !== 'string' || !copy.includes(raw)) {
        return fail('value is not one of its options');
      }
      return {
        ok: true,
        param: { key, label, type: 'select', value: raw, options: copy },
        clamped: false,
      };
    }
    case 'toggle':
      if (typeof raw !== 'boolean') return fail('value is not a boolean');
      return {
        ok: true,
        param: { key, label, type: 'toggle', value: raw },
        clamped: false,
      };
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Whether `value` may be a select option: the option pattern, parentheses balanced. */
export function isBehaviorSelectOption(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !BEHAVIOR_SELECT_OPTION_PATTERN.test(value)
  ) {
    return false;
  }
  let depth = 0;
  for (const char of value) {
    if (char === '(') depth++;
    else if (char === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

/** `value` held to a number param's `[min, max]` (each bound optional). */
export function clampBehaviorNumber(
  param: Pick<BehaviorNumberParam, 'min' | 'max'>,
  value: number,
): number {
  let out = value;
  if (param.min !== undefined && out < param.min) out = param.min;
  if (param.max !== undefined && out > param.max) out = param.max;
  return out;
}

/**
 * The CSS value `--<key>` carries: number + unit (`2px`, `150ms`, `96%`), the
 * color hex, the select option verbatim, a toggle as `1` / `0`. Defined only
 * for a validated param.
 */
export function behaviorParamCssValue(param: BehaviorParam): string {
  switch (param.type) {
    case 'number':
      return `${String(param.value)}${param.unit ?? ''}`;
    case 'color':
    case 'select':
      return param.value;
    case 'toggle':
      return param.value ? '1' : '0';
  }
}

/** The typed `{ key: value }` record an entry's script reads as `crystal.params`. */
export function behaviorParamValues(
  params: readonly BehaviorParam[] | undefined,
): Record<string, BehaviorParamValue> {
  const out: Record<string, BehaviorParamValue> = {};
  for (const param of params ?? []) out[param.key] = param.value;
  return out;
}

/** A deep copy of one param: nothing nested is shared with the source. */
export function cloneBehaviorParam(param: BehaviorParam): BehaviorParam {
  return param.type === 'select'
    ? { ...param, options: [...param.options] }
    : { ...param };
}

/** A new entry with a fresh id; enabled with an empty title unless `init` says otherwise. */
export function createBehaviorEntry(
  init: Partial<Omit<BehaviorEntry, 'id'>> & { kind: BehaviorKind },
): BehaviorEntry {
  const entry: MutableBehaviorEntry = {
    id: generateId(),
    kind: init.kind,
    title: init.title ?? '',
    enabled: init.enabled ?? true,
  };
  if (init.description !== undefined) entry.description = init.description;
  for (const field of CODE_FIELDS) {
    const code = init[field];
    if (code !== undefined) entry[field] = code;
  }
  if (init.navigate !== undefined) {
    entry.navigate = { frameId: init.navigate.frameId };
  }
  if (init.params !== undefined)
    entry.params = init.params.map(cloneBehaviorParam);
  if (init.nodeRefs !== undefined) entry.nodeRefs = { ...init.nodeRefs };
  return entry;
}

/**
 * `nodeRefs` with every target `remap` names replaced, or the very same object
 * when nothing changed. Targets `remap` does not name are kept: a structural
 * reference follows a copied node and stays on one outside the copy.
 */
export function remapBehaviorNodeRefs(
  nodeRefs: Readonly<Record<string, string>>,
  remap: (nodeId: string) => string | undefined,
): Readonly<Record<string, string>> {
  let changed = false;
  const next: Record<string, string> = {};
  for (const [alias, sourceId] of Object.entries(nodeRefs)) {
    const targetId = remap(sourceId) ?? sourceId;
    next[alias] = targetId;
    if (targetId !== sourceId) changed = true;
  }
  return changed ? next : nodeRefs;
}
