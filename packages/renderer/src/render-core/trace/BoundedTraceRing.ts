export type TraceRingPriority = 'performance' | 'correctness' | 'health';

export interface BoundedTraceRingOptions {
  readonly maxAgeMs: number;
  readonly maxBytes: number;
  readonly now: () => number;
}

export interface TraceRingEntry<T> {
  readonly record: T;
  readonly priority: TraceRingPriority;
  readonly encodedBytes: number;
  readonly dropScope?: string;
}

export interface BoundedTraceRingSnapshot<T> {
  readonly records: readonly T[];
  readonly dropped: Readonly<Partial<Record<TraceRingPriority, number>>>;
}

export interface TraceRingDroppedScope {
  readonly scope: string;
  readonly priority: TraceRingPriority;
  readonly count: number;
}

interface RetainedEntry<T> extends TraceRingEntry<T> {
  readonly admittedAtMs: number;
}

const PRIORITY_LANES: readonly TraceRingPriority[] = [
  'performance',
  'correctness',
  'health',
];

function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function requireBound(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return value;
}

export class BoundedTraceRing<T> {
  readonly #maxAgeMs: number;
  readonly #maxBytes: number;
  readonly #now: () => number;
  readonly #entries: RetainedEntry<T>[] = [];
  readonly #dropped: Partial<Record<TraceRingPriority, number>> = {};
  readonly #droppedByScope = new Map<string, TraceRingDroppedScope>();
  #retainedBytes = 0;

  constructor(options: BoundedTraceRingOptions) {
    this.#maxAgeMs = requireBound(options.maxAgeMs, 'maxAgeMs');
    this.#maxBytes = requireBound(options.maxBytes, 'maxBytes');
    this.#now = options.now;
  }

  push(entry: TraceRingEntry<T>): boolean {
    const now = this.#readNow();
    const encodedBytes = requireBound(entry.encodedBytes, 'encodedBytes');
    this.#evictExpired(now);

    const incomingRank = PRIORITY_LANES.indexOf(entry.priority);
    if (incomingRank === -1)
      throw new TypeError(`unknown trace priority: ${entry.priority}`);

    while (this.#retainedBytes + encodedBytes > this.#maxBytes) {
      const evictionIndex = this.#findOldestLowerPriority(incomingRank);
      if (evictionIndex === -1) {
        this.#incrementDropped(entry.priority, entry.dropScope);
        return false;
      }
      this.#dropAt(evictionIndex);
    }

    this.#entries.push({ ...entry, encodedBytes, admittedAtMs: now });
    this.#retainedBytes += encodedBytes;
    return true;
  }

  snapshot(): BoundedTraceRingSnapshot<T> {
    this.#evictExpired(this.#readNow());
    return {
      records: this.#entries.map((entry) => entry.record),
      dropped: { ...this.#dropped },
    };
  }

  retainedBytes(): number {
    this.#evictExpired(this.#readNow());
    return this.#retainedBytes;
  }

  droppedByScope(): readonly TraceRingDroppedScope[] {
    return [...this.#droppedByScope.values()].sort(
      (left, right) =>
        compareStable(left.scope, right.scope) ||
        PRIORITY_LANES.indexOf(left.priority) -
          PRIORITY_LANES.indexOf(right.priority),
    );
  }

  clear(): void {
    this.#entries.length = 0;
    this.#retainedBytes = 0;
    for (const priority of PRIORITY_LANES) delete this.#dropped[priority];
    this.#droppedByScope.clear();
  }

  #readNow(): number {
    const now = this.#now();
    if (!Number.isFinite(now))
      throw new TypeError('now() must return a finite number');
    return now;
  }

  #evictExpired(now: number): void {
    const cutoff = now - this.#maxAgeMs;
    for (let index = this.#entries.length - 1; index >= 0; index -= 1) {
      const candidate = this.#entries[index]!;
      if (candidate.admittedAtMs < cutoff) {
        this.#entries.splice(index, 1);
        this.#retainedBytes -= candidate.encodedBytes;
      }
    }
  }

  #findOldestLowerPriority(incomingRank: number): number {
    for (let laneRank = 0; laneRank < incomingRank; laneRank += 1) {
      const candidateIndex = this.#entries.findIndex(
        (entry) => entry.priority === PRIORITY_LANES[laneRank],
      );
      if (candidateIndex !== -1) return candidateIndex;
    }
    return -1;
  }

  #dropAt(index: number): void {
    const [dropped] = this.#entries.splice(index, 1);
    if (dropped === undefined) return;
    this.#retainedBytes -= dropped.encodedBytes;
    this.#incrementDropped(dropped.priority, dropped.dropScope);
  }

  #incrementDropped(priority: TraceRingPriority, scope?: string): void {
    this.#dropped[priority] = (this.#dropped[priority] ?? 0) + 1;
    if (scope === undefined) return;
    const key = `${priority}\u0000${scope}`;
    const previous = this.#droppedByScope.get(key);
    this.#droppedByScope.set(key, {
      scope,
      priority,
      count: (previous?.count ?? 0) + 1,
    });
  }
}
