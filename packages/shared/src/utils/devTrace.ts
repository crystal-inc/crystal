export const DEV_TRACE_CHANNELS = Object.freeze([
  'absorb',
  'action-queue',
  'atomic',
  'atomic-context',
  'autocomplete',
  'bootstrap',
  'canvas-output',
  'cleanup',
  'code-project',
  'creation',
  'current-doc',
  'delta-serializer',
  'design-agent',
  'interaction',
  'live-draft',
  'live-edit',
  'local-scene',
  'mutation-context',
  'node-live-edit',
  'node-projection',
  'pointer',
  'properties-panel',
  'scene-geometry',
  'scene-graph',
  'state-provider',
  'workspace',
  'workspace-actions',
  'workspace-runner',
] as const);

export type DevTraceChannel = (typeof DEV_TRACE_CHANNELS)[number];
export type DevTraceEvent = `${DevTraceChannel}.${string}`;

export interface DevTraceEntry {
  readonly sequence: number;
  readonly elapsedMs: number;
  readonly channel: DevTraceChannel;
  readonly event: DevTraceEvent;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface DevTraceOptions {
  readonly capacity?: number;
  readonly installationId?: string;
}

export interface DevTraceDumpOptions {
  readonly channels?: readonly DevTraceChannel[];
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
  readonly capacity: number;
  readonly installationId: string | undefined;
  readonly droppedEntries: number;
  clear(): void;
  dump(options?: DevTraceDumpOptions): string;
  subscribe(listener: DevTraceListener): () => void;
  dispose(): void;
}

interface InternalDevTraceStore extends DevTraceStore {
  nextSequence: number;
  nextId: number;
  readonly capacity: number;
  readonly listeners: Set<DevTraceListener>;
  readonly objectIds: WeakMap<object, string>;
}

const DEFAULT_CAPACITY = 4_000;
const runtimeChannels = new Set<string>(DEV_TRACE_CHANNELS);

let installedStore: InternalDevTraceStore | undefined;
const entryAppenders = new WeakMap<
  InternalDevTraceStore,
  (entry: DevTraceEntry) => void
>();

function currentStore(): InternalDevTraceStore | undefined {
  return installedStore;
}

/** Read the installed store so a DEV profiler/debug panel can attach a sink. */
export function getDevTraceStore(): DevTraceStore | null {
  return currentStore() ?? null;
}

function normalize(
  value: unknown,
  seen = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (value instanceof Error) {
    return Object.freeze({
      name: value.name,
      message: value.message,
      stack: value.stack,
    });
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

function normalizeCapacity(capacity: number | undefined): number {
  if (capacity === undefined || !Number.isFinite(capacity)) {
    return DEFAULT_CAPACITY;
  }
  return Math.max(1, Math.floor(capacity));
}

function eventChannel(event: string): DevTraceChannel | null {
  const separator = event.indexOf('.');
  if (separator <= 0) return null;
  const channel = event.slice(0, separator);
  return runtimeChannels.has(channel) ? (channel as DevTraceChannel) : null;
}

/** Install once behind a build-time DEV guard at the product boundary. */
export function installDevTrace(options: DevTraceOptions = {}): DevTraceStore {
  if (installedStore) return installedStore;

  const entries: DevTraceEntry[] = [];
  const listeners = new Set<DevTraceListener>();
  const capacity = normalizeCapacity(options.capacity);
  let droppedEntries = 0;
  let entriesSnapshot: readonly DevTraceEntry[] = Object.freeze([]);
  let entriesSnapshotDirty = false;
  const getEntriesSnapshot = (): readonly DevTraceEntry[] => {
    if (entriesSnapshotDirty) {
      entriesSnapshot = Object.freeze([...entries]);
      entriesSnapshotDirty = false;
    }
    return entriesSnapshot;
  };
  const appendEntry = (entry: DevTraceEntry): void => {
    entries.push(entry);
    if (entries.length > capacity) {
      const evicted = entries.length - capacity;
      entries.splice(0, evicted);
      droppedEntries += evicted;
    }
    entriesSnapshotDirty = true;
  };
  const store: InternalDevTraceStore = {
    get entries() {
      return getEntriesSnapshot();
    },
    startedAt: Date.now(),
    installationId: options.installationId,
    get droppedEntries() {
      return droppedEntries;
    },
    nextSequence: 0,
    nextId: 0,
    capacity,
    listeners,
    objectIds: new WeakMap(),
    clear() {
      if (entries.length > 0) {
        entries.length = 0;
        entriesSnapshotDirty = true;
      }
      this.nextSequence = 0;
      droppedEntries = 0;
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
    dispose() {
      if (installedStore !== store) return;
      listeners.clear();
      if (entries.length > 0) {
        entries.length = 0;
        entriesSnapshotDirty = true;
      }
      entryAppenders.delete(store);
      installedStore = undefined;
    },
  };
  Object.defineProperty(store, 'installationId', {
    configurable: false,
    enumerable: true,
    value: options.installationId,
    writable: false,
  });
  entryAppenders.set(store, appendEntry);
  installedStore = store;
  return store;
}

/** Emit one JSON-safe event when the development trace store is installed. */
export function devTrace(
  event: DevTraceEvent,
  details: DevTraceDetails | DevTraceDetailsFactory = {},
): void {
  const store = currentStore();
  if (!store) return;
  const appendEntry = entryAppenders.get(store);
  if (!appendEntry) return;
  const channel = eventChannel(event);
  if (!channel) return;
  const resolvedDetails = typeof details === 'function' ? details() : details;
  const entry: DevTraceEntry = Object.freeze({
    sequence: ++store.nextSequence,
    elapsedMs: Date.now() - store.startedAt,
    channel,
    event,
    details: normalize(resolvedDetails) as DevTraceDetails,
  });
  appendEntry(entry);
  for (const listener of store.listeners) listener(entry);
}

/** Stable readable identity for correlating object instances across layers. */
export function devTraceObjectId(
  value: object | null | undefined,
  prefix = 'object',
): string | null {
  if (!value) return null;
  const store = currentStore();
  if (!store) return `${prefix}-inactive`;
  const existing = store.objectIds.get(value);
  if (existing) return existing;
  const id = `${prefix}-${++store.nextId}`;
  store.objectIds.set(value, id);
  return id;
}

/** Readable id for one logical diagnostic operation. */
export function devTraceId(prefix: string): string {
  const store = currentStore();
  return `${prefix}-${store ? ++store.nextId : 'inactive'}`;
}
