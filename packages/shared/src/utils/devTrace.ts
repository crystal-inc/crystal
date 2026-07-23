export interface DevTraceEntry {
  readonly sequence: number;
  readonly elapsedMs: number;
  readonly channel: string;
  readonly event: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface DevTraceOptions {
  readonly capacity?: number;
  readonly channels?: readonly string[] | null;
}

export interface DevTraceDumpOptions {
  readonly channels?: readonly string[];
}

export type DevTraceListener = (entry: DevTraceEntry) => void;
export type DevTraceDetails = Readonly<Record<string, unknown>>;
export type DevTraceDetailsFactory = () => DevTraceDetails;

/**
 * Development-only structured trace bus. Lower-level packages can publish
 * without depending on the product profiler; a DEV product boundary installs
 * the store and any profiler/debug panel can subscribe as a sink.
 */
export interface DevTraceStore {
  readonly entries: readonly DevTraceEntry[];
  readonly startedAt: number;
  echoToConsole: boolean;
  clear(): void;
  dump(options?: DevTraceDumpOptions): string;
  subscribe(listener: DevTraceListener): () => void;
  setChannels(channels: readonly string[] | null): void;
  dispose(): void;
}

interface InternalDevTraceStore extends DevTraceStore {
  nextSequence: number;
  nextId: number;
  readonly capacity: number;
  channels: ReadonlySet<string> | null;
  readonly listeners: Set<DevTraceListener>;
  readonly objectIds: WeakMap<object, string>;
}

type DevTraceGlobal = typeof globalThis & {
  __GLAZE_DEV_TRACE__?: InternalDevTraceStore;
};

const DEFAULT_CAPACITY = 4_000;

function globalStore(): InternalDevTraceStore | undefined {
  return (globalThis as DevTraceGlobal).__GLAZE_DEV_TRACE__;
}

/** Read the installed store so a DEV profiler/debug panel can attach a sink. */
export function getDevTraceStore(): DevTraceStore | null {
  return globalStore() ?? null;
}

function normalize(
  value: unknown,
  seen = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  if (typeof value === 'symbol') return String(value);
  if (typeof value === 'function')
    return `[Function ${value.name || 'anonymous'}]`;
  if (typeof value === 'bigint') return String(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 4) return '[Max depth]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    return Object.freeze(
      value.map((entry) => normalize(entry, seen, depth + 1)),
    );
  }
  const normalized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    normalized[key] = normalize(entry, seen, depth + 1);
  }
  return Object.freeze(normalized);
}

function eventChannel(event: string): string {
  const separator = event.indexOf('.');
  return separator > 0 ? event.slice(0, separator) : 'general';
}

/** Install once behind a build-time DEV guard at the product boundary. */
export function installDevTrace(options: DevTraceOptions = {}): DevTraceStore {
  const target = globalThis as DevTraceGlobal;
  const existing = target.__GLAZE_DEV_TRACE__;
  if (existing) return existing;

  const entries: DevTraceEntry[] = [];
  const listeners = new Set<DevTraceListener>();
  const capacity = Math.max(
    1,
    Math.floor(options.capacity ?? DEFAULT_CAPACITY),
  );
  const store: InternalDevTraceStore = {
    entries,
    startedAt: Date.now(),
    echoToConsole: false,
    nextSequence: 0,
    nextId: 0,
    capacity,
    channels:
      options.channels === null || options.channels === undefined
        ? null
        : new Set(options.channels),
    listeners,
    objectIds: new WeakMap(),
    clear() {
      entries.length = 0;
      this.nextSequence = 0;
    },
    dump(dumpOptions = {}) {
      const selected =
        dumpOptions.channels === undefined
          ? entries
          : entries.filter((entry) =>
              dumpOptions.channels!.includes(entry.channel),
            );
      return JSON.stringify(selected, null, 2);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setChannels(channels) {
      this.channels = channels === null ? null : new Set(channels);
    },
    dispose() {
      if (target.__GLAZE_DEV_TRACE__ !== store) return;
      listeners.clear();
      entries.length = 0;
      delete target.__GLAZE_DEV_TRACE__;
    },
  };
  target.__GLAZE_DEV_TRACE__ = store;
  return store;
}

/** Emit one JSON-safe event when the development trace store is installed. */
export function devTrace(
  event: string,
  details: DevTraceDetails | DevTraceDetailsFactory = {},
): void {
  const store = globalStore();
  if (!store) return;
  const channel = eventChannel(event);
  if (store.channels !== null && !store.channels.has(channel)) return;
  const resolvedDetails = typeof details === 'function' ? details() : details;
  const entry: DevTraceEntry = Object.freeze({
    sequence: ++store.nextSequence,
    elapsedMs: Date.now() - store.startedAt,
    channel,
    event,
    details: normalize(resolvedDetails) as DevTraceDetails,
  });
  const entries = store.entries as DevTraceEntry[];
  entries.push(entry);
  if (entries.length > store.capacity) {
    entries.splice(0, entries.length - store.capacity);
  }
  for (const listener of store.listeners) listener(entry);
  // Console logging is opt-in because DevTools I/O can materially perturb the
  // timing-sensitive operation being traced.
  if (store.echoToConsole) console.info(`[dev-trace] ${JSON.stringify(entry)}`);
}

/** Stable readable identity for correlating object instances across layers. */
export function devTraceObjectId(
  value: object | null | undefined,
  prefix = 'object',
): string | null {
  if (!value) return null;
  const store = globalStore();
  if (!store) return `${prefix}-inactive`;
  const existing = store.objectIds.get(value);
  if (existing) return existing;
  const id = `${prefix}-${++store.nextId}`;
  store.objectIds.set(value, id);
  return id;
}

/** Readable id for one logical diagnostic operation. */
export function devTraceId(prefix: string): string {
  const store = globalStore();
  return `${prefix}-${store ? ++store.nextId : 'inactive'}`;
}
