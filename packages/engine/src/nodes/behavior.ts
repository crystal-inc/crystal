import { generateId } from '@repo/shared';

/**
 * Behavior — per-node interaction entries (CSS / JS / HTML / navigate) an
 * agent authors and the HTML twin renders. Pure data: the canvas never
 * executes any of it.
 */
export type BehaviorKind =
  | 'hover'
  | 'press'
  | 'scroll'
  | 'load'
  | 'always'
  | 'navigate'
  | 'custom';

export interface BehaviorEntry {
  readonly id: string;
  readonly kind: BehaviorKind;
  readonly title: string;
  readonly enabled: boolean;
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

const ENTRY_KEYS: ReadonlySet<string> = new Set([
  'id',
  'kind',
  'title',
  'enabled',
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

/**
 * Total, closed-shape validation of one untrusted behavior entry. Returns a
 * fresh copy holding only the present fields, or `null` when the value must be
 * dropped. A key whose value is `undefined` counts as absent. Never throws.
 */
export function validateBehaviorEntry(value: unknown): BehaviorEntry | null {
  // Untrusted input can carry throwing getters or Proxy traps; any throw while
  // inspecting it means the entry cannot be trusted, so it is dropped.
  try {
    return readBehaviorEntry(value);
  } catch {
    return null;
  }
}

function readBehaviorEntry(value: unknown): BehaviorEntry | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (value[key] !== undefined && !ENTRY_KEYS.has(key)) return null;
  }

  const { id, kind, title, enabled } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (!isBehaviorKind(kind)) return null;
  if (typeof title !== 'string' || title.length > MAX_BEHAVIOR_TITLE_LENGTH) {
    return null;
  }
  if (typeof enabled !== 'boolean') return null;

  const entry: MutableBehaviorEntry = { id, kind, title, enabled };

  for (const field of CODE_FIELDS) {
    const code = value[field];
    if (code === undefined) continue;
    if (typeof code !== 'string' || !isBehaviorCodeWithinCap(code)) return null;
    entry[field] = code;
  }

  if (value.navigate !== undefined) {
    const navigate = validateNavigate(value.navigate);
    if (navigate === null) return null;
    entry.navigate = navigate;
  }

  return entry;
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
  for (const field of CODE_FIELDS) {
    const code = init[field];
    if (code !== undefined) entry[field] = code;
  }
  if (init.navigate !== undefined) {
    entry.navigate = { frameId: init.navigate.frameId };
  }
  return entry;
}
